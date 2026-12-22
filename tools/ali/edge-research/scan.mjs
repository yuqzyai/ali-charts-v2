// The wide scan: every candidate signal × horizon × coin, rank IC against the forward return in σ units AFTER the trivial baseline
// (OLS on past returns at 15m/1h/4h/1d, volatility regime and hour-of-week seasonality, fitted on train only). Pre-registered rule:
// kept only if BH q ≤ 0.10 on the selection period (Aug–Sep) with the train sign, and then p ≤ 0.05 one-sided, same sign, on the untouched
// hold-out (Oct 1 – Nov 20). Out: results/scan.json.
import fs from 'node:fs'; import { build, HS } from './panel.mjs'; import { ROOT, M5 } from './data.mjs';
import { splitOf, icBoot, bh, ols, DAY, meanBoot } from './stats.mjs';
const SYMS = (process.argv[2] ?? 'BTCUSDT,XAUUSDT').split(',');
const BASE = ['ret_15m', 'ret_1h', 'ret_4h', 'ret_1d', 'rv', 'seas'];
const results = [];
for (const sym of SYMS) {
  const p = build(sym), n = p.t.length, F = { ...p.F };
  // sessions (UTC hour of the next bar) and weekend
  F.sessAsia = p.F.hour.map(h => h === null ? null : h < 7 ? 1 : 0); F.sessLondon = p.F.hour.map(h => h === null ? null : h >= 7 && h < 13 ? 1 : 0); F.sessNY = p.F.hour.map(h => h === null ? null : h >= 13 && h < 21 ? 1 : 0);
  F.weekend = p.t.map(t => { const d = new Date(t + M5).getUTCDay(); return d === 0 || d === 6 ? 1 : 0; });
  const feats = Object.keys(F).filter(k => !['sd5', 'hour', 'seas', 'rv'].includes(k));
  for (const [h, H] of Object.entries(HS)) {
    const y = p.T[`fwd_${h}`], step = Math.max(1, Math.floor(H / 4)), idx = { train: [], val: [], hold: [] };
    for (let i = 0; i < n; i += step) { if (y[i] === null || BASE.some(b => F[b][i] === null)) continue; const s = splitOf(p.t[i], H * M5); if (s) idx[s].push(i); }
    const X = i => [1, ...BASE.map(b => Math.max(-6, Math.min(6, F[b][i])))], w = ols(idx.train.map(X), idx.train.map(i => Math.max(-8, Math.min(8, y[i]))));
    const res = new Float64Array(n); for (const s of Object.values(idx)) for (const i of s) res[i] = y[i] - X(i).reduce((a, v, k) => a + v * w[k], 0);
    const blk = Math.max(DAY, 2 * H * M5);
    for (const f of feats) {
      const r = { sym, f, h, trivial: f.startsWith('ret_') };
      for (const s of ['train', 'val', 'hold']) { const ii = idx[s].filter(i => F[f][i] !== null); r[s] = icBoot(ii.map(i => F[f][i]), ii.map(i => res[i]), ii.map(i => p.t[i]), blk, 600);
        if (r[s]) { r[s].raw = icBoot(ii.map(i => F[f][i]), ii.map(i => y[i]), ii.map(i => p.t[i]), blk, 1)?.ic; for (const k of ['ic', 'lo', 'hi', 'raw']) r[s][k] = +r[s][k].toFixed(4); } }
      results.push(r);
    }
    console.error(sym, h, feats.length, 'features', idx.train.length, idx.val.length, idx.hold.length);
  }
}
// multiple testing over every non-trivial test, one family per instrument (each instrument is tuned on its own data only;
// no cross-asset features, Ali 2026-11-21)
const tested = results.filter(r => !r.trivial && r.train && r.val && r.hold), q = new Array(tested.length);
for (const sym of SYMS) { const ii = tested.map((r, k) => r.sym === sym ? k : -1).filter(k => k >= 0), qs = bh(ii.map(k => tested[k].val.p)); ii.forEach((k, j) => { q[k] = qs[j]; }); }
tested.forEach((r, k) => { r.qVal = +q[k].toFixed(4); r.selected = q[k] <= 0.1 && Math.sign(r.train.ic) === Math.sign(r.val.ic);
  r.confirmed = r.selected && Math.sign(r.hold.ic) === Math.sign(r.val.ic) && r.hold.p / 2 <= 0.05; });
fs.mkdirSync(`${ROOT}/results`, { recursive: true }); fs.writeFileSync(`${ROOT}/results/scan.json`, JSON.stringify({ tests: tested.length, results }, null, 0));
for (const sym of SYMS) console.log(sym, 'tests', tested.filter(r => r.sym === sym).length);
console.log('tests', tested.length, 'selected', tested.filter(r => r.selected).length, 'confirmed', tested.filter(r => r.confirmed).length);
for (const r of tested.filter(r => r.selected).sort((a, b) => a.qVal - b.qVal)) console.log(r.confirmed ? 'KEEP' : 'drop', r.sym, r.f, r.h, 'train', r.train.ic, 'val', r.val.ic, `[${r.val.lo},${r.val.hi}]`, 'q', r.qVal, 'hold', r.hold.ic, `[${r.hold.lo},${r.hold.hi}]`, 'p', r.hold.p);
