// Loads the months-long inputs for one coin onto a 5-minute grid: klines (taker buys), OI + top-trader ratio (metrics), funding, bookDepth.
import fs from 'node:fs'; import { execSync } from 'node:child_process';
const LBT = process.env.AC_LBT_DIR ?? 'research-data/lbt', RAW = `${LBT}/raw`, OFBT = process.env.AC_OFBT_DIR ?? 'research-data/ofbt', M5 = 300_000;
const utc = s => Date.parse(s.replace(' ', 'T') + 'Z');
const unz = f => execSync(`unzip -p ${f}`, { maxBuffer: 1 << 30 }).toString();
export function load(sym) {
  const cache = `${LBT}/${sym}.cache.json`;
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  const kl = new Map();
  for (const f of fs.readdirSync(OFBT).filter(f => f.startsWith(`${sym}-5m`) && f.endsWith('.csv'))) for (const line of fs.readFileSync(`${OFBT}/${f}`, 'utf8').split('\n')) {
    const c = line.split(','); const t = +c[0]; if (!(t > 0)) continue; kl.set(t, [t, +c[1], +c[2], +c[3], +c[4], +c[7], +c[10]]); // t o h l c quoteVol takerBuyQuote
  }
  const bars = [...kl.values()].sort((a, b) => a[0] - b[0]);
  const oi = {}, tt = {};
  for (const f of fs.readdirSync(RAW).filter(f => f.startsWith(`${sym}-metrics`))) for (const line of unz(`${RAW}/${f}`).split('\n').slice(1)) {
    const c = line.split(','); if (c.length < 6) continue; const t = Math.floor(utc(c[0]) / M5) * M5; oi[t] = +c[2]; tt[t] = +c[4];
  }
  const fund = [];
  for (const f of fs.readdirSync(RAW).filter(f => f.startsWith(`${sym}-fundingRate`))) for (const line of unz(`${RAW}/${f}`).split('\n').slice(1)) { const c = line.split(','); if (c.length >= 3 && +c[0] > 0) fund.push([+c[0], +c[2]]); }
  fund.sort((a, b) => a[0] - b[0]);
  // bookDepth: the last snapshot of every 5 minutes, cumulative notional at -5..-0.2 and 0.2..5 %.
  const PCTS = [-5, -4, -3, -2, -1, -0.2, 0.2, 1, 2, 3, 4, 5], book = {};
  for (const f of fs.readdirSync(RAW).filter(f => f.startsWith(`${sym}-bookDepth`)).sort()) {
    let cur = null, ct = 0;
    for (const line of unz(`${RAW}/${f}`).split('\n').slice(1)) {
      const c = line.split(','); if (c.length < 4) continue; const ts = utc(c[0]);
      if (ts !== ct) { if (cur && cur.every(x => x > 0)) book[Math.floor(ct / M5) * M5] = cur; cur = new Array(12).fill(0); ct = ts; }
      const i = PCTS.indexOf(+c[1]); if (i >= 0) cur[i] = +c[3];
    }
    if (cur && cur.every(x => x > 0)) book[Math.floor(ct / M5) * M5] = cur;
  }
  const out = { sym, bars, oi, tt, fund, book, PCTS };
  fs.writeFileSync(cache, JSON.stringify(out));
  return out;
}
