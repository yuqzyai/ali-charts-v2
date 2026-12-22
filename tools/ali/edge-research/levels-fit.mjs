// BSL/SSL: which inputs add take-out skill over distance + volatility + price momentum? Forward selection on Aug–Sep (each candidate try
// counted), a step kept only if its Brier gain's 90 % day-block CI is above 0; the chosen set refitted on Jan–Sep and judged once on the
// hold-out (Oct 1 – Nov 20). Also the shipped 3-input model on the same rows, and the sweep-reversal check. Out: results/levels.json.
import fs from 'node:fs'; import { rows, HZ } from './levels.mjs'; import { ROOT } from './data.mjs';
import { splitOf, fitLogit, sig, dot, brierBoot, meanBoot, diffBoot, calib, DAY } from './stats.mjs';
const all = []; for (const sym of ['BTCUSDT', 'XAUUSDT']) for (const r of rows(sym)) { r.gold = sym === 'XAUUSDT' ? 1 : 0; r.sym = sym; all.push(r); }
const ix = (r, k) => { const f = r.f; switch (k) {
  case 'liqShare*oi4h': return f.liqShare * f.oi4h; case 'liqShare*absAt': return f.liqShare * f.absAt; case 'path*oi4h': return f.path * f.oi4h; case 'liqShare*oi1h': return f.liqShare * f.oi1h;
  default: return f[k]; } };
const CANDS = ['path', 'liqShare', 'oi4h', 'oi1h', 'liqLog', 'cvd1h', 'cvd4h', 'oiCvd', 'fund', 'absAt', 'absWay', 'absPush', 'stkToward', 'stkWay', 'big1', 'big4', 'liqOther', 'imb1', 'tt', 'ny',
  'liqShare*oi4h', 'liqShare*absAt', 'path*oi4h', 'liqShare*oi1h'];
const out = { tries: 0, horizons: {} };
for (const H of HZ) {
  const h = H.id, R = all.filter(r => r.z[h] >= 0.35 && r.z[h] <= 3 && r.f.seas !== null && r.f.rv !== null);
  const sp = s => R.filter(r => splitOf(r.t, H.bars * 300_000) === s);
  const tr = sp('train'), va = sp('val'), ho = sp('hold'), trva = [...tr, ...va];
  const B0 = r => { const z = Math.max(1e-3, r.z[h]); return [1, Math.log(z), z, Math.log(Math.max(1e-3, r.zw)), r.gold]; };
  const B1 = r => [...B0(r), Math.log(Math.max(0.2, r.f.seas)), Math.log(Math.max(0.2, r.f.rv)), Math.max(-4, Math.min(4, r.f.ret1h)), Math.max(-4, Math.min(4, r.f.ret4h))];
  const stats = (rs, ks) => Object.fromEntries(ks.map(k => { const xs = rs.map(r => ix(r, k)).filter(Number.isFinite), m = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length); return [k, [m, Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length)) || 1]]; }));
  const Z = (r, ks, st) => [1, ...ks.map(k => { const v = ix(r, k); return Number.isFinite(v) ? Math.max(-4, Math.min(4, (v - st[k][0]) / st[k][1])) : 0; })];
  const model = (fitRows, ks, base) => { const wb = fitLogit(fitRows.map(base), fitRows.map(r => r.hit[h]), 1e-4); const off = fitRows.map(r => dot(wb, base(r))); const st = stats(fitRows, ks);
    const wa = ks.length ? fitLogit(fitRows.map(r => Z(r, ks, st)), fitRows.map(r => r.hit[h]), 1e-3, off) : [0];
    return { wb, wa, st, ks, pb: r => sig(dot(wb, base(r))), pm: r => sig(dot(wb, base(r)) + (ks.length ? dot(wa, Z(r, ks, st)) : 0)) }; };
  const judge = (m, rs, ref) => brierBoot(rs.map(m.pm), rs.map(ref ?? m.pb), rs.map(r => r.hit[h]), rs.map(r => r.t), DAY, 500);
  // forward selection on val
  let chosen = [], log = [];
  for (let step = 0; step < 6; step++) {
    const cur = model(tr, chosen, B1), curP = va.map(cur.pm); let best = null;
    for (const k of CANDS.filter(c => !chosen.includes(c))) { out.tries++;
      const m = model(tr, [...chosen, k], B1), b = brierBoot(va.map(m.pm), curP, va.map(r => r.hit[h]), va.map(r => r.t), DAY, 300);
      if (!best || b.skill > best.b.skill) best = { k, b }; }
    log.push({ step, best: best.k, skill: +best.b.skill.toFixed(5), lo: +best.b.lo.toFixed(5), hi: +best.b.hi.toFixed(5) });
    if (!(best.b.lo > 0)) break; chosen.push(best.k);
  }
  // the shipped inputs on the same rows (refit here, over B0 as the app does)
  const shipped = model(trva, ['path', 'liqShare', 'oi4h'], B0), final = model(trva, chosen, B1), base1 = model(trva, [], B1);
  const res = { n: { train: tr.length, val: va.length, hold: ho.length }, selection: log, chosen,
    hold: { chosenVsB1: judge(final, ho), shippedVsB0: judge(shipped, ho), shippedVsB1: judge(shipped, ho, base1.pb), b1VsB0: brierBoot(ho.map(base1.pb), ho.map(shipped.pb), ho.map(r => r.hit[h]), ho.map(r => r.t), DAY, 300) },
    calib: calib(ho.map(final.pm), ho.map(r => r.hit[h])), fit: { base: final.wb, adj: final.wa, stats: final.st, ks: chosen } };
  // edge buckets on the hold-out (model − its own baseline, in points)
  const bk = [[-100, -3], [-3, 3], [3, 10], [10, 100]].map(([a, b]) => { const s = ho.filter(r => { const e = (final.pm(r) - final.pb(r)) * 100; return e >= a && e < b; }); return { range: [a, b], n: s.length, seen: s.length ? +(s.reduce((x, r) => x + r.hit[h], 0) / s.length).toFixed(4) : null, base: s.length ? +(s.reduce((x, r) => x + final.pb(r), 0) / s.length).toFixed(4) : null }; });
  res.buckets = bk;
  // per coin
  res.perCoin = Object.fromEntries(['BTCUSDT', 'XAUUSDT'].map(s => { const hs = ho.filter(r => r.sym === s); return [s, hs.length ? judge(final, hs) : null]; }));
  out.horizons[h] = res;
  const f = b => b ? `${(b.skill * 100).toFixed(2)}%[${(b.lo * 100).toFixed(2)},${(b.hi * 100).toFixed(2)}] auc ${b.aucB.toFixed(3)}→${b.aucM.toFixed(3)}` : '-';
  console.log(h, 'n', res.n, 'chosen', chosen.join(','), '| hold chosen vs B1', f(res.hold.chosenVsB1), '| shipped vs B0', f(res.hold.shippedVsB0), '| shipped vs B1', f(res.hold.shippedVsB1), '| B1 vs B0', f(res.hold.b1VsB0));
  console.log('   selection', JSON.stringify(log)); console.log('   buckets', JSON.stringify(bk)); console.log('   perCoin', Object.entries(res.perCoin).map(([s, b]) => `${s} ${f(b)}`).join(' | '));
}
// sweep reversal: after a level is taken (within 4 h), the next hour's move back (σ1h units). Big clusters (≥ 10 % of their side) vs the rest.
const sw = all.filter(r => r.rev !== null), splitRows = s => sw.filter(r => splitOf(r.t, DAY) === s);
out.sweep = {}; for (const s of ['train', 'val', 'hold']) { const S = splitRows(s), big = S.filter(r => r.f.liqShare >= 0.1), small = S.filter(r => r.f.liqShare < 0.1);
  out.sweep[s] = { big: meanBoot(big.map(r => r.rev), big.map(r => r.t), DAY, 400), small: meanBoot(small.map(r => r.rev), small.map(r => r.t), DAY, 400), diff: diffBoot(big.map(r => r.rev), big.map(r => r.t), small.map(r => r.rev), small.map(r => r.t), DAY, 400) };
  console.log('sweep', s, JSON.stringify(out.sweep[s])); }
console.log('candidate tries (hypotheses)', out.tries);
fs.writeFileSync(`${ROOT}/results/levels.json`, JSON.stringify(out));
