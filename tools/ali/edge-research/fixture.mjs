// Writes tests/fixtures/ali-level-edge-sample.mts: 3,000 hold-out (Oct 1 – Nov 20 2026) 4h level-samples with the fair inputs, and the
// distance-only fit (Jan–Sep) the test compares against. Run after levels-ship.mjs.
import fs from 'node:fs'; import { rows } from './levels.mjs'; import { loadBase } from './data.mjs'; import { splitOf, fitLogit, rnd } from './stats.mjs';
const HOUR = 3_600_000, out = [], fit = [];
for (const sym of ['BTCUSDT', 'XAUUSDT']) {
  const B = loadBase(sym).bars, hc = new Map(); for (const b of B) if ((b[0] + 300_000) % HOUR === 0) hc.set(b[0] + 300_000, b[4]);
  const seasAt = T => { let s = 0, ns = 0, a = 0, na = 0; for (let k = 1; k <= 840; k++) { const t1 = T - (k - 1) * HOUR, c1 = hc.get(t1), c0 = hc.get(t1 - HOUR); if (!c1 || !c0) continue; const r = Math.log(c1 / c0) ** 2; a += r; na++; if (k % 168 === 0) { s += r; ns++; } } return ns >= 3 && na > 200 ? Math.sqrt(s / ns) / Math.sqrt(a / na) : null; };
  for (const r of rows(sym)) { if (!(r.z['4h'] >= 0.35 && r.z['4h'] <= 3)) continue; const sp = splitOf(r.t, 4 * HOUR); if (sp === 'hold') { if (rnd() < 0.25) { const se = seasAt(r.t + 300_000); if (se !== null) out.push([sym === 'XAUUSDT' ? 1 : 0, r.z['1h'], r.z['4h'], r.zw, r.f.path ?? 0, r.f.liqShare ?? 0, r.f.oi4h ?? 0, +se.toFixed(4), r.f.ret1h ?? 0, r.f.ret4h ?? 0, r.hit['4h']]); } } else if (sp) fit.push({ ...r, sym }); }
}
const B0 = r => [1, Math.log(r.z['4h']), r.z['4h'], Math.log(Math.max(1e-3, r.zw)), r.sym === 'XAUUSDT' ? 1 : 0];
const w0 = fitLogit(fit.map(B0), fit.map(r => r.hit['4h']), 1e-4);
const pick = out.filter(() => rnd() < 3000 / out.length);
fs.writeFileSync('tests/fixtures/ali-level-edge-sample.mts', `/** Oct 1 – Nov 20 2026 (hold-out) 4h level samples from tools/ali/edge-research (levels.mjs): [gold, z1h, z4h, zw, path, liqShare, oi4h, seas, mom1h, mom4h, touched within 4h]. */
export const LEVEL_SAMPLES: readonly (readonly number[])[] = ${JSON.stringify(pick.map(r => r.map(v => +(+v).toPrecision(5))))};
/** The distance-only fit (Jan–Sep 2026, 4h): [1, ln z4h, z4h, ln zw, gold]. */
export const DISTANCE_ONLY_4H: readonly number[] = ${JSON.stringify(w0.map(x => +x.toPrecision(6)))};
`);
console.log(pick.length, w0);
