import fs from 'node:fs'; import { fit, design, statsOf } from './bt.mjs';
const all = []; for (const s of ['BTCUSDT', 'XAUUSDT']) for (const x of JSON.parse(fs.readFileSync(`rows-${s}.json`, 'utf8'))) all.push(x);
const F = ['path', 'liqShare', 'oi4h'], out = {};
for (const [hz, bars] of [['1h', 12], ['4h', 48]]) {
  const A = all.filter(r => r.z[hz] >= 0.35 && r.z[hz] <= 3 && r.t + bars * 3e5 < Date.UTC(2026, 10, 20));
  const st = statsOf(A, F), ys = A.map(r => r.hit[hz]), XB = design(A, hz, [], st), wb = fit(XB, ys);
  const off = XB.map(x => x.reduce((s, v, k) => s + v * wb[k], 0)), wf = fit(design(A, hz, F, st).map(x => [1, ...x.slice(5)]), ys, 1e-3, off);
  out[hz] = { n: A.length, base: wb.map(v => +v.toFixed(5)), adj: wf.map(v => +v.toFixed(5)), stats: F.map(f => [+st[f].m.toFixed(5), +st[f].s.toFixed(5)]) };
}
console.log(JSON.stringify(out));
