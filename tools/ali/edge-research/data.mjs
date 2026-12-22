// Loads one symbol onto a 5-minute grid (Dec 2025 – Nov 20 2026, free Binance bulk files): klines with taker buys, metrics (OI, top-trader
// and global long/short ratios, taker vol ratio), funding, bookDepth (±0.2…5 %), and — where aggTrades were processed (agg.mjs) — per-5m
// big-trade flow, the footprint and the absorption candidates. Everything keyed by the bar's OPEN time; a value "at bar i" is known at its close.
import fs from 'node:fs'; import { execSync } from 'node:child_process';
export const ROOT = process.env.AC_RESEARCH_DIR ?? 'research-data/edge', RAW = `${ROOT}/raw`, M5 = 300_000;
const utc = s => Date.parse(s.replace(' ', 'T') + 'Z');
const unz = f => execSync(`unzip -p ${f}`, { maxBuffer: 1 << 30 }).toString();
const files = (pre) => fs.readdirSync(RAW).filter(f => f.startsWith(pre) && f.endsWith('.zip')).sort();
export function loadBase(sym) {
  const cache = `${ROOT}/cache/${sym}.base.json`;
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  const kl = new Map();
  for (const f of files(`${sym}-5m-`)) for (const line of unz(`${RAW}/${f}`).split('\n')) {
    const c = line.split(','); let t = +c[0]; if (!(t > 0)) continue; if (t > 1e14) t = Math.floor(t / 1000); // spot files in µs since 2025
    kl.set(t, [t, +c[1], +c[2], +c[3], +c[4], +c[7], +c[10]]);
  }
  const bars = [...kl.values()].sort((a, b) => a[0] - b[0]);
  const met = {};
  for (const f of files(`${sym}-metrics-`)) for (const line of unz(`${RAW}/${f}`).split('\n').slice(1)) {
    const c = line.split(','); if (c.length < 8) continue; const t = Math.floor(utc(c[0]) / M5) * M5;
    met[t] = [+c[2], +c[3], +c[4], +c[5], +c[6], +c[7]];   // oi, oiUsd, ttAcct, ttPos, globalAcct, takerVolRatio
  }
  const fund = [];
  for (const f of files(`${sym}-fundingRate-`)) for (const line of unz(`${RAW}/${f}`).split('\n').slice(1)) { const c = line.split(','); if (c.length >= 3 && +c[0] > 0) fund.push([+c[0], +c[2]]); }
  fund.sort((a, b) => a[0] - b[0]);
  const PCTS = [-5, -4, -3, -2, -1, -0.2, 0.2, 1, 2, 3, 4, 5], book = {};
  for (const f of files(`${sym}-bookDepth-`)) {
    let cur = null, ct = 0;
    for (const line of unz(`${RAW}/${f}`).split('\n').slice(1)) {
      const c = line.split(','); if (c.length < 4) continue; const ts = utc(c[0]);
      if (ts !== ct) { if (cur && cur.every(x => x > 0)) book[Math.floor(ct / M5) * M5] = cur; cur = new Array(12).fill(0); ct = ts; }
      const i = PCTS.indexOf(+c[1]); if (i >= 0) cur[i] = +c[3];
    }
    if (cur && cur.every(x => x > 0)) book[Math.floor(ct / M5) * M5] = cur;
  }
  const out = { sym, bars, met, fund, book, PCTS };
  fs.mkdirSync(`${ROOT}/cache`, { recursive: true }); fs.writeFileSync(cache, JSON.stringify(out));
  return out;
}
/** The processed aggTrades of a symbol, merged: m1 bars, 5m footprints, absorption groups and minute moments. */
export function loadAgg(sym) {
  const dir = `${ROOT}/agg`, fl = fs.readdirSync(dir).filter(f => f.startsWith(`${sym}-aggTrades-`)).sort();
  const m1 = [], fp = [], mom = [], groups = []; let step = 0;
  for (const f of fl) { const d = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')); step = d.step; m1.push(...d.m1); fp.push(...d.fp); mom.push(...d.mom); for (const g of d.groups) groups.push(g); }
  const by = (a) => a.sort((x, y) => x[0] - y[0]);
  return { step, m1: by(m1), fp: by(fp), mom: by(mom), groups: by(groups) };
}
