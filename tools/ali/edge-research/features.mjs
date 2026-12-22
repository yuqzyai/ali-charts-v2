// Per-5m-bar order-flow summaries and level events from the processed aggTrades (agg.mjs), month by month (light on memory).
// Out: cache/<SYM>.bar.json (columns keyed by bar open time) and cache/<SYM>.events.json (absorption marks, stacked-imbalance zones).
// Absorption threshold as the app's auto mode: mean + k·sd of every 10-ms window sum in the previous `sdMinutes` minutes (current minute
// excluded: no look-ahead). Stacked zones as bar-stats.ts: diagonal imbalances (buy at a row vs sell one row lower and the reverse) ≥ ratio,
// n adjacent rows on one side; a zone is known at its bar's close.
import fs from 'node:fs'; import { ROOT, M5 } from './data.mjs';
const sym = process.argv[2], dir = `${ROOT}/agg`, fl = fs.readdirSync(dir).filter(f => f.startsWith(`${sym}-aggTrades-`)).sort();
export const KS = [3, 5, 10, 20], SDM = [30, 60], RATIOS = [2.5, 3, 4], NS = [2, 3, 4], MULTS = [2, 4];
const bar = new Map();      // t5 → { big1, big2, abs:{k_sdm: [net, cnt]}, stk: {combo: net}, trap, n }
const absEv = [], zones = [];
let momHist = [];           // trailing minute moments [t, n, mean, m2]
const merge = (ms) => { let n = 0, mean = 0, m2 = 0; for (const [, bn, bm, b2] of ms) { if (!bn) continue; const N = n + bn, d = bm - mean; mean += d * bn / N; m2 += b2 + d * d * n * bn / N; n = N; } return n ? { n, mean, sd: Math.sqrt(m2 / n) } : null; };
const B = t => { let b = bar.get(t); if (!b) bar.set(t, b = { big1: 0, big2: 0, abs: {}, stk: {}, trap: 0, vol: 0 }); return b; };
let step = 0;
for (const f of fl) {
  const d = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')); step = d.step;
  for (const m of d.m1) { const b = B(Math.floor(m[0] / M5) * M5); b.big1 += m[8] - m[9]; b.big2 += m[10] - m[11]; b.vol += m[5]; }
  // absorption: thresholds from the minutes before each group's minute
  const mom = d.mom; let mi = 0; const thrCache = new Map();
  const thrAt = (minute) => { if (thrCache.has(minute)) return thrCache.get(minute);
    while (mi < mom.length && mom[mi][0] < minute) momHist.push(mom[mi++]);
    if (momHist.length > 200) momHist = momHist.slice(-120);
    const o = {}; for (const s of SDM) { const ms = momHist.filter(x => x[0] >= minute - s * 60_000 && x[0] < minute); o[s] = merge(ms); }
    thrCache.set(minute, o); return o; };
  for (const g of d.groups) {
    const minute = Math.floor(g[0] / 60_000) * 60_000, th = thrAt(minute), b = B(Math.floor(g[0] / M5) * M5);
    let best = 0;
    for (const s of SDM) { const st = th[s]; if (!st) continue; for (const k of KS) if (g[4] >= st.mean + k * st.sd) {
      const key = `${k}_${s}`, a = b.abs[key] ?? (b.abs[key] = [0, 0]); a[0] += -g[2] * g[4]; a[1]++; if (s === 30) best = Math.max(best, k); } }
    if (best >= 3) absEv.push([g[0], g[2], g[3], g[4], best]);   // t, aggressor side (+1 buy), price, credit, highest k passed (30 min)
  }
  // footprint
  for (const [t, lo, arr] of d.fp) {
    const rowsN = arr.length / 2, b = B(t);
    let tot = 0; for (let i = 0; i < arr.length; i++) tot += arr[i];
    // trapped: aggressive buys in the top fifth of the bar's rows minus aggressive sells in the bottom fifth, over the bar's volume
    const q = Math.max(1, Math.floor(rowsN / 5)); let topBuy = 0, botSell = 0;
    for (let r = 0; r < q; r++) { botSell += arr[r * 2 + 1]; topBuy += arr[(rowsN - 1 - r) * 2]; }
    b.trap = tot > 0 ? (topBuy - botSell) / tot : 0;
    for (const m of MULTS) {
      const c0 = Math.floor(lo / m), c1 = Math.floor((lo + rowsN - 1) / m), nC = c1 - c0 + 1, buy = new Float64Array(nC), sell = new Float64Array(nC);
      for (let r = 0; r < rowsN; r++) { const c = Math.floor((lo + r) / m) - c0; buy[c] += arr[r * 2]; sell[c] += arr[r * 2 + 1]; }
      for (const ratio of RATIOS) {
        const fb = new Uint8Array(nC), fs_ = new Uint8Array(nC);
        for (let c = 0; c < nC; c++) {
          if (c > 0 && buy[c] > 0 && sell[c - 1] > 0 && buy[c] >= ratio * sell[c - 1]) fb[c] = 1;
          if (c < nC - 1 && sell[c] > 0 && buy[c + 1] > 0 && sell[c] >= ratio * buy[c + 1]) fs_[c] = 1;
        }
        for (const n of NS) { let net = 0;
          for (const [flags, side] of [[fb, 1], [fs_, -1]]) { let s = -1;
            for (let c = 0; c <= nC; c++) { if (c < nC && flags[c]) { if (s < 0) s = c; continue; }
              if (s >= 0 && c - s >= n) { net += side; if (ratio === 3 || n === 3) zones.push([t, side, (c0 + s) * m * step, (c0 + c) * m * step, m, ratio, n]); }
              s = -1; } }
          b.stk[`${m}_${ratio}_${n}`] = net; }
      }
    }
  }
  console.error(f, bar.size, absEv.length, zones.length);
}
const ts = [...bar.keys()].sort((a, b) => a - b), cols = { t: ts, big1: [], big2: [], trap: [] };
for (const t of ts) { const b = bar.get(t); cols.big1.push(Math.round(b.big1)); cols.big2.push(Math.round(b.big2)); cols.trap.push(+b.trap.toFixed(4));
  for (const s of SDM) for (const k of KS) { const key = `${k}_${s}`, a = b.abs[key] ?? [0, 0]; (cols[`absNet_${key}`] ??= []).push(Math.round(a[0])); (cols[`absCnt_${key}`] ??= []).push(a[1]); }
  for (const m of MULTS) for (const r of RATIOS) for (const n of NS) (cols[`stk_${m}_${r}_${n}`] ??= []).push(b.stk[`${m}_${r}_${n}`] ?? 0); }
fs.writeFileSync(`${ROOT}/cache/${sym}.bar.json`, JSON.stringify(cols));
fs.writeFileSync(`${ROOT}/cache/${sym}.events.json`, JSON.stringify({ step, abs: absEv, zones }));
console.error('done', sym, ts.length, 'bars', absEv.length, 'abs marks', zones.length, 'zones');
