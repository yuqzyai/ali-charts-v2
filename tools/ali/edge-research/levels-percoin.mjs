// Per-instrument BSL/SSL fair chance (Ali 2026-11-21: tune every system on each instrument's own data). For each horizon and coin:
// pooled B1app (both coins, a gold intercept) vs B1app fitted on that coin alone. Decided on validation (fit Jan–Jul, judge Aug–Sep:
// per-coin kept only if its Brier gain over pooled has p ≤ 0.10), then refitted on Jan–Sep and judged once on the hold-out
// (Oct 1 – Nov 20) against distance alone and against pooled. Out: results/levels-percoin.json (the per-coin fits the app uses).
import fs from 'node:fs'; import { rows, HZ } from './levels.mjs'; import { loadBase, ROOT } from './data.mjs'; import { splitOf, fitLogit, sig, dot, brierBoot, DAY } from './stats.mjs';
const HOUR = 3_600_000, all = [], SYMS = ['BTCUSDT', 'XAUUSDT'];
for (const sym of SYMS) {
  const B = loadBase(sym).bars, hc = new Map(); for (const b of B) if ((b[0] + 300_000) % HOUR === 0) hc.set(b[0] + 300_000, b[4]);
  const seasAt = T => { let s = 0, ns = 0, a = 0, na = 0; for (let k = 1; k <= 840; k++) { const t1 = T - (k - 1) * HOUR, c1 = hc.get(t1), c0 = hc.get(t1 - HOUR); if (!c1 || !c0) continue; const r = Math.log(c1 / c0) ** 2; a += r; na++; if (k % 168 === 0) { s += r; ns++; } } return ns >= 3 && na > 200 ? Math.sqrt(s / ns) / Math.sqrt(a / na) : null; };
  for (const r of rows(sym)) { r.gold = sym === 'XAUUSDT' ? 1 : 0; r.sym = sym; r.seasApp = seasAt(r.t + 300_000); all.push(r); }
}
const c4 = x => Math.max(-4, Math.min(4, x)), out = { rule: 'per-coin if val gain over pooled p<=0.10', fit: {} };
for (const H of HZ) {
  const h = H.id, R = all.filter(r => r.z[h] >= 0.35 && r.z[h] <= 3 && r.seasApp !== null), y = r => r.hit[h];
  const sp = (s, sym) => R.filter(r => splitOf(r.t, H.bars * 300_000) === s && (!sym || r.sym === sym));
  const B0 = r => { const z = Math.max(1e-3, r.z[h]); return [1, Math.log(z), z, Math.log(Math.max(1e-3, r.zw)), r.gold]; };
  const B1 = r => [...B0(r), Math.log(Math.max(0.3, Math.min(3, r.seasApp))), c4(r.f.ret1h ?? 0), c4(r.f.ret4h ?? 0)];
  const fit = (rs, f) => { const w = fitLogit(rs.map(f), rs.map(y), 1e-4); return r => sig(dot(w, f(r))); };
  const fitW = rs => fitLogit(rs.map(B1), rs.map(y), 1e-4);
  const j = (a, b, rs) => brierBoot(rs.map(a), rs.map(b), rs.map(y), rs.map(r => r.t), DAY, 500);
  const pooledTr = fit(sp('train'), B1), pooledFit = fit([...sp('train'), ...sp('val')], B1), wPooled = fitW([...sp('train'), ...sp('val')]);
  out[h] = {}; out.fit[h] = { pooled: wPooled.map(x => +x.toPrecision(6)) };
  for (const sym of SYMS) {
    const coinTr = fit(sp('train', sym), B1), val = j(coinTr, pooledTr, sp('val', sym)), perCoin = val.skill > 0 && val.p <= 0.10;
    const fitRows = [...sp('train', sym), ...sp('val', sym)], ho = sp('hold', sym), coinFit = fit(fitRows, B1), d0 = fit(fitRows, B0);
    const chosen = perCoin ? coinFit : pooledFit;
    out[h][sym] = { n: ho.length, valCoinVsPooled: val, perCoin, holdCoinVsPooled: j(coinFit, pooledFit, ho), holdChosenVsDistance: j(chosen, d0, ho) };
    if (perCoin) out.fit[h][sym] = fitW(fitRows).map(x => +x.toPrecision(6));
    const f = b => `${(b.skill * 100).toFixed(2)}%[${(b.lo * 100).toFixed(2)},${(b.hi * 100).toFixed(2)}] p${b.p.toFixed(3)}`;
    console.log(h, sym, 'n', ho.length, '| val coin vs pooled', f(val), perCoin ? 'PER-COIN' : 'pooled', '| hold coin vs pooled', f(out[h][sym].holdCoinVsPooled), '| hold chosen vs distance', f(out[h][sym].holdChosenVsDistance));
  }
}
fs.writeFileSync(`${ROOT}/results/levels-percoin.json`, JSON.stringify(out));
