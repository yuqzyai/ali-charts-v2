// One aggTrades zip (Binance USD-M, data.binance.vision) → compact research file: 1-minute bars with big-trade flow, the 5-minute footprint
// (buy/sell USD per fine row), and the app's absorption candidates (shared/absorption.ts rule: same-side fills at one price within 10 ms,
// each fill credited the largest window sum it belonged to; a group = a run with gaps ≤ 10 ms) with each minute's window-sum moments.
// usage: node agg.mjs <zip> <out.json>
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import readline from 'node:readline';
const [zip, out] = process.argv.slice(2), sym = zip.split('/').pop().split('-')[0];
const CFG = { BTCUSDT: { step: 5, big: [100_000, 1_000_000] }, XAUUSDT: { step: 0.1, big: [25_000, 250_000] } }[sym];
const WIN = 10, FLOOR = 10_000, PER_MIN = 10, M1 = 60_000, M5 = 300_000;
const m1 = new Map();                 // minute → [o,h,l,c,qv,bq,n,big1Buy,big1Sell,big2Buy,big2Sell]
const fp = new Map();                 // 5m bar → Map(row → [buyUsd, sellUsd])
const mom = new Map();                // minute → [n, mean, m2] of window sums
const groups = [];                    // [t0, t1, side, price, peak, usd]
const runs = new Map();               // key price|side → { fills:[{t,usd,credit}], last, win:{open,sum} }
let lastT = 0;
const addMom = (t, x) => { const k = Math.floor(t / M1) * M1; let m = mom.get(k); if (!m) mom.set(k, m = [0, 0, 0]); m[0]++; const d = x - m[1]; m[1] += d / m[0]; m[2] += d * (x - m[1]); };
const minuteGroups = new Map();
function closeRun(key, r) {
  if (r.win) addMom(r.win.open, r.win.sum);
  let peak = 0, usd = 0; for (const f of r.fills) { if (f.credit > peak) peak = f.credit; usd += f.usd; }
  if (peak >= FLOOR) { const [p, s] = key.split('|'); const g = [r.fills[0].t, r.last, +s, +p, peak, usd]; const mk = Math.floor(g[0] / M1); let a = minuteGroups.get(mk); if (!a) minuteGroups.set(mk, a = []); a.push(g); }
  runs.delete(key);
}
function sweep(now) { for (const [k, r] of runs) if (now - r.last > WIN) closeRun(k, r); }
const p = spawn('unzip', ['-p', zip]); const rl = readline.createInterface({ input: p.stdout, crlfDelay: Infinity });
let n = 0;
for await (const line of rl) {
  const c = line.split(','); if (c.length < 7 || c[0] === 'agg_trade_id') continue;
  const px = +c[1], q = +c[2], t = +c[5], buy = c[6] === 'false', usd = px * q; if (!(t > 0 && usd > 0)) continue;
  n++; if (t - lastT > WIN || n % 2000 === 0) sweep(t); lastT = t;
  // 1m bar
  const mk = Math.floor(t / M1) * M1; let b = m1.get(mk);
  if (!b) m1.set(mk, b = [px, px, px, px, 0, 0, 0, 0, 0, 0, 0]);
  if (px > b[1]) b[1] = px; if (px < b[2]) b[2] = px; b[3] = px; b[4] += usd; if (buy) b[5] += usd; b[6]++;
  if (usd >= CFG.big[0]) b[buy ? 7 : 8] += usd; if (usd >= CFG.big[1]) b[buy ? 9 : 10] += usd;
  // footprint
  const fk = Math.floor(t / M5) * M5; let f = fp.get(fk); if (!f) fp.set(fk, f = new Map());
  const row = Math.floor(px / CFG.step + 1e-9); let cell = f.get(row); if (!cell) f.set(row, cell = [0, 0]); cell[buy ? 0 : 1] += usd;
  // absorption
  const key = `${px}|${buy ? 1 : -1}`; let r = runs.get(key);
  if (r && t - r.last > WIN) { closeRun(key, r); r = undefined; }
  if (!r) runs.set(key, r = { fills: [], last: t, win: null });
  const fill = { t, usd, credit: 0 }; r.fills.push(fill); r.last = t;
  let sum = 0, from = r.fills.length - 1; while (from > 0 && r.fills[from - 1].t >= t - WIN) from--;
  for (let i = from; i < r.fills.length; i++) sum += r.fills[i].usd;
  for (let i = from; i < r.fills.length; i++) if (r.fills[i].credit < sum) r.fills[i].credit = sum;
  if (!r.win || t > r.win.open + WIN) { if (r.win) addMom(r.win.open, r.win.sum); r.win = { open: t, sum: 0 }; }
  r.win.sum += usd;
}
sweep(Infinity);
for (const [, a] of minuteGroups) { a.sort((x, y) => y[4] - x[4]); for (const g of a.slice(0, PER_MIN)) groups.push(g); }
groups.sort((a, b) => a[0] - b[0]);
const fpOut = [...fp].sort((a, b) => a[0] - b[0]).map(([t, f]) => { const rows = [...f].sort((a, b) => a[0] - b[0]); return [t, rows[0][0], rows.map(r => [Math.round(r[1][0]), Math.round(r[1][1])]).flatMap(x => x)] });
// rows of a bar are contiguous from its lowest: fill gaps
for (const x of fpOut) { const rows = [...fp.get(x[0])].sort((a, b) => a[0] - b[0]); const lo = rows[0][0], hi = rows[rows.length - 1][0], arr = new Array((hi - lo + 1) * 2).fill(0); for (const [rw, [bu, se]] of rows) { arr[(rw - lo) * 2] = Math.round(bu); arr[(rw - lo) * 2 + 1] = Math.round(se); } x[2] = arr; }
fs.writeFileSync(out, JSON.stringify({ sym, step: CFG.step, m1: [...m1].sort((a, b) => a[0] - b[0]).map(([t, b]) => [t, ...b.map((v, i) => i >= 4 && i !== 6 ? Math.round(v) : v)]), fp: fpOut,
  mom: [...mom].sort((a, b) => a[0] - b[0]).map(([t, m]) => [t, m[0], Math.round(m[1]), Math.round(m[2])]), groups: groups.map(g => [g[0], g[1], g[2], g[3], Math.round(g[4]), Math.round(g[5])]) }));
console.error(out, 'trades', n, 'groups', groups.length);
