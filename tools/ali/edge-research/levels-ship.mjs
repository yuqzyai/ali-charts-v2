// The BSL/SSL model as it can run in the app, judged once on the hold-out:
//   base "B1app" = distance (B0) + this hour-of-week's usual 1h volatility over the last 5 weeks of 1h closes (vs all hours in them) +
//   momentum toward the level (1h and 4h return in 5m-σ units) — all from the klines the app already reads (1h ×1000, 5m ×600);
//   model = B1app + the liquidation inputs (path, liqShare, oi4h), fitted on top as a fixed offset (the edge can only come from them).
// Fitted on Jan–Sep, judged on Oct 1 – Nov 20; Skeptic: walk-forward per month, per coin, the show threshold ±1, calibration.
// Out: results/levels-ship.json (the fit the app uses).
import fs from 'node:fs'; import { rows, HZ } from './levels.mjs'; import { loadBase, ROOT } from './data.mjs'; import { splitOf, fitLogit, sig, dot, brierBoot, diffBoot, meanBoot, calib, DAY } from './stats.mjs';
const HOUR = 3_600_000, all = [];
for (const sym of ['BTCUSDT', 'XAUUSDT']) {
  const B = loadBase(sym).bars, hc = new Map(); for (const b of B) if ((b[0] + 300_000) % HOUR === 0) hc.set(b[0] + 300_000, b[4]);   // 1h closes at the top of each hour
  const seasAt = T => {   // T: the decision time (top of an hour). Same hour-of-week as the hour starting at T, the last 5 weeks, vs every hour in them
    let s = 0, ns = 0, a = 0, na = 0;
    for (let k = 1; k <= 5 * 168; k++) { const t1 = T - (k - 1) * HOUR, t0 = t1 - HOUR, c1 = hc.get(t1), c0 = hc.get(t0); if (!c1 || !c0) continue; const r = Math.log(c1 / c0) ** 2; a += r; na++; if (k % 168 === 0) { s += r; ns++; } }
    return ns >= 3 && na > 200 ? Math.sqrt(s / ns) / Math.sqrt(a / na) : null; };
  // note: k % 168 === 0 ⇒ the hour [T−k·H, T−(k−1)·H] = the hour starting at T, k/168 weeks ago
  for (const r of rows(sym)) { r.gold = sym === 'XAUUSDT' ? 1 : 0; r.sym = sym; r.seasApp = seasAt(r.t + 300_000); all.push(r); }
}
const c4 = x => Math.max(-4, Math.min(4, x)), out = { fit: {} };
const KS = ['path', 'liqShare', 'oi4h'];
for (const H of HZ) {
  const h = H.id, R = all.filter(r => r.z[h] >= 0.35 && r.z[h] <= 3 && r.seasApp !== null), y = r => r.hit[h];
  const sp = s => R.filter(r => splitOf(r.t, H.bars * 300_000) === s), fitR = [...sp('train'), ...sp('val')], ho = sp('hold');
  const B0 = r => { const z = Math.max(1e-3, r.z[h]); return [1, Math.log(z), z, Math.log(Math.max(1e-3, r.zw)), r.gold]; };
  const B1 = r => [...B0(r), Math.log(Math.max(0.3, Math.min(3, r.seasApp))), c4(r.f.ret1h ?? 0), c4(r.f.ret4h ?? 0)];
  const train = (rs) => { const wb = fitLogit(rs.map(B1), rs.map(y), 1e-4), w0 = fitLogit(rs.map(B0), rs.map(y), 1e-4);
    const st = KS.map(k => { const xs = rs.map(r => r.f[k]).filter(Number.isFinite), m = xs.reduce((a, b) => a + b, 0) / xs.length; return [m, Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) || 1]; });
    const Z = r => [1, ...KS.map((k, i) => Number.isFinite(r.f[k]) ? c4((r.f[k] - st[i][0]) / st[i][1]) : 0)];
    const wa = fitLogit(rs.map(Z), rs.map(y), 1e-3, rs.map(r => dot(wb, B1(r))));
    return { wb, w0, st, wa, p0: r => sig(dot(w0, B0(r))), pb: r => sig(dot(wb, B1(r))), pm: r => sig(dot(wb, B1(r)) + dot(wa, Z(r))) }; };
  const m = train(fitR), j = (a, b, rs) => brierBoot(rs.map(a), rs.map(b), rs.map(y), rs.map(r => r.t), DAY, 500);
  const o = { n: { fit: fitR.length, hold: ho.length }, baseVsB0: j(m.pb, m.p0, ho), modelVsBase: j(m.pm, m.pb, ho), perCoin: {}, months: [], buckets: [] };
  for (const s of ['BTCUSDT', 'XAUUSDT']) { const q = ho.filter(r => r.sym === s); o.perCoin[s] = { baseVsB0: j(m.pb, m.p0, q), modelVsBase: j(m.pm, m.pb, q) }; }
  for (let mo = 2; mo < 11; mo++) { const a = Date.UTC(2026, mo, 1), b = Date.UTC(2026, mo + 1, 1), tr = R.filter(r => r.t + H.bars * 3e5 < a), te = R.filter(r => r.t >= a && r.t < b); if (te.length < 200) continue; const mm = train(tr);
    let s0 = 0, sb = 0, sm = 0; for (const r of te) { s0 += (mm.p0(r) - y(r)) ** 2; sb += (mm.pb(r) - y(r)) ** 2; sm += (mm.pm(r) - y(r)) ** 2; } o.months.push({ m: mo + 1, base: +(1 - sb / s0).toFixed(4), model: +(1 - sm / sb).toFixed(4) }); }
  // shown-edge buckets on the hold-out (model − base, points) with the seen − base gap's CI
  for (const [a, b] of [[-100, -3], [-3, 3], [3, 4], [4, 5], [5, 10], [4, 100], [10, 100]]) { const s = ho.filter(r => { const e = (m.pm(r) - m.pb(r)) * 100; return e >= a && e < b; });
    o.buckets.push({ range: [a, b], n: s.length, seen: s.length ? +(s.reduce((x, r) => x + y(r), 0) / s.length).toFixed(4) : null, base: s.length ? +(s.reduce((x, r) => x + m.pb(r), 0) / s.length).toFixed(4) : null, model: s.length ? +(s.reduce((x, r) => x + m.pm(r), 0) / s.length).toFixed(4) : null,
      gap: s.length > 30 ? meanBoot(s.map(r => y(r) - m.pb(r)), s.map(r => r.t), DAY, 400) : null }); }
  o.calib = calib(ho.map(m.pm), ho.map(y));
  out[h] = o; out.fit[h] = { base: m.wb.map(x => +x.toPrecision(6)), adj: m.wa.map(x => +x.toPrecision(6)), stats: m.st.map(s => s.map(x => +x.toPrecision(6))) };
  const f = b => `${(b.skill * 100).toFixed(2)}%[${(b.lo * 100).toFixed(2)},${(b.hi * 100).toFixed(2)}] auc ${b.aucB.toFixed(3)}→${b.aucM.toFixed(3)}`;
  console.log(h, JSON.stringify(o.n), '| base vs B0', f(o.baseVsB0), '| model vs base', f(o.modelVsBase));
  console.log('   coins', Object.entries(o.perCoin).map(([s, x]) => `${s} base ${f(x.baseVsB0)} model ${f(x.modelVsBase)}`).join(' || '));
  console.log('   walk-forward months', JSON.stringify(o.months));
  console.log('   buckets', o.buckets.map(b => `${b.range}: n${b.n} seen ${b.seen} base ${b.base} model ${b.model}${b.gap ? ` gap ${(b.gap.mean * 100).toFixed(1)}[${(b.gap.lo * 100).toFixed(1)},${(b.gap.hi * 100).toFixed(1)}]` : ''}`).join(' | '));
}
fs.writeFileSync(`${ROOT}/results/levels-ship.json`, JSON.stringify(out));
