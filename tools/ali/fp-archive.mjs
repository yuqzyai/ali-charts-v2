#!/usr/bin/env node
/**
 * Ali Charts footprint archive (the Mac): every trade of the coin's Binance USD-M perpetual, summed per minute into price rows, so the
 * footprint shows on any past candle at any timeframe (1m to 1M), on any device, not only on the hours a page or the Mac recorded.
 *
 * Sources (free, public, no key):
 *  - finished UTC days: Binance's daily aggTrades files (data.binance.vision, out the morning after), read once and dropped;
 *  - today (and yesterday until its file is out): /fapi/v1/aggTrades paged by id, at most one request a second (weight 20: 1,200 of the
 *    2,400 a minute Binance allows), then followed every 30 s.
 * Each UTC day is one file, ~/charting/fp-archive/<coin>/<YYYY-MM-DD>.bin (format in `writeDay`); tools/ali/server.mjs answers
 * /ali-fp/v1/<coin> from them. Only trades: the book (heatmap) has no free history.
 *
 * Env: ALI_FP_DIR (~/charting/fp-archive), ALI_FP_COINS (BTC,ETH,SOL,XAU), ALI_FP_DAYS (45: older days are read back to this, older files deleted).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const SYMBOLS = { BTC: 'BTCUSDT', ETH: 'ETHUSDT', SOL: 'SOLUSDT', XAU: 'XAUUSDT', BNB: 'BNBUSDT', XRP: 'XRPUSDT', DOGE: 'DOGEUSDT', HYPE: 'HYPEUSDT' };
const DAY = 86_400_000, MIN = 60_000;
const DIR = process.env.ALI_FP_DIR ?? path.join(os.homedir(), 'charting', 'fp-archive');
const COINS = (process.env.ALI_FP_COINS ?? 'BTC,ETH,SOL,XAU').split(',').map(s => s.trim().toUpperCase()).filter(c => SYMBOLS[c]);
/** The coins whose day so far is paged from REST (the rest wait for the next morning's daily file): Ali's two, to stay well inside the weight. */
const REST_COINS = (process.env.ALI_FP_REST_COINS ?? 'BTC,XAU').split(',').map(s => s.trim().toUpperCase()).filter(c => COINS.includes(c));
const DAYS = Math.max(1, Math.min(400, Number(process.env.ALI_FP_DAYS ?? 45)));
const log = (...a) => console.log(new Date().toISOString(), ...a);
const dayName = t => new Date(t).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The row size for a coin at a price: about 1/100,000 of it, rounded to 1, 2 or 5 (BTC $0.5, gold $0.05). */
export function fineFor(price) { const x = price * 1e-5, e = 10 ** Math.floor(Math.log10(x)), m = x / e; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e; }

/** A day being summed: minute start -> Map(bin -> [buyUsd, sellUsd]). */
export class DayAcc {
  constructor(start) { this.start = start; this.fine = 0; this.minutes = new Map(); this.from = start; this.to = start; }
  add(t, price, qty, buyerMaker) {
    if (!(price > 0) || !(qty > 0)) return;
    if (!this.fine) this.fine = fineFor(price);
    const m = Math.floor(t / MIN) * MIN; let rows = this.minutes.get(m); if (!rows) this.minutes.set(m, rows = new Map());
    const k = Math.floor(price / this.fine + 1e-9), c = rows.get(k) ?? [0, 0], usd = price * qty;
    if (buyerMaker) c[1] += usd; else c[0] += usd; // the buyer was the maker: the taker sold
    rows.set(k, c); if (t + 1 > this.to) this.to = t + 1;
  }
}

/**
 * The day file: 'FPA1', f64 fine, f64 covered from, f64 covered to, u32 minutes; then each minute: f64 start, i32 first bin, u16 bins,
 * f32 buy × bins, f32 sell × bins (USD, rows from the first bin up, `fine` apart).
 */
export function writeDay(file, acc, coveredTo) {
  const mins = [...acc.minutes.keys()].sort((a, b) => a - b), parts = [];
  const head = Buffer.alloc(32); head.write('FPA1', 0, 'latin1'); head.writeDoubleLE(acc.fine || 0, 4); head.writeDoubleLE(acc.from, 12); head.writeDoubleLE(coveredTo, 20); head.writeUInt32LE(mins.length, 28); parts.push(head);
  for (const m of mins) {
    const rows = acc.minutes.get(m), ks = [...rows.keys()], lo = Math.min(...ks), hi = Math.max(...ks), n = Math.min(65535, hi - lo + 1);
    const b = Buffer.alloc(14 + n * 8); b.writeDoubleLE(m, 0); b.writeInt32LE(lo, 8); b.writeUInt16LE(n, 12);
    for (let i = 0; i < n; i++) { const c = rows.get(lo + i); b.writeFloatLE(c ? c[0] : 0, 14 + i * 4); b.writeFloatLE(c ? c[1] : 0, 14 + n * 4 + i * 4); }
    parts.push(b);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, Buffer.concat(parts)); fs.renameSync(`${file}.tmp`, file);
}
/** A day file read back into a DayAcc (to carry on a day being paged after a restart), or null. */
export function readDay(file, start) {
  let b; try { b = fs.readFileSync(file); } catch { return null; }
  if (b.length < 32 || b.toString('latin1', 0, 4) !== 'FPA1') return null;
  const acc = new DayAcc(start); acc.fine = b.readDoubleLE(4); acc.from = b.readDoubleLE(12); acc.to = b.readDoubleLE(20);
  for (let o = 32, n = b.readUInt32LE(28), i = 0; i < n && o + 14 <= b.length; i++) {
    const t = b.readDoubleLE(o), lo = b.readInt32LE(o + 8), k = b.readUInt16LE(o + 12), rows = new Map();
    for (let j = 0; j < k; j++) { const buy = b.readFloatLE(o + 14 + j * 4), sell = b.readFloatLE(o + 14 + k * 4 + j * 4); if (buy || sell) rows.set(lo + j, [buy, sell]); }
    acc.minutes.set(t, rows); o += 14 + k * 8;
  }
  return acc;
}
/** The day file's head: its row size and the span it covers (null: none or unreadable). */
export function dayHead(file) {
  try { const fd = fs.openSync(file, 'r'), b = Buffer.alloc(32); fs.readSync(fd, b, 0, 32, 0); fs.closeSync(fd); if (b.toString('latin1', 0, 4) !== 'FPA1') return null; return { fine: b.readDoubleLE(4), from: b.readDoubleLE(12), to: b.readDoubleLE(20), minutes: b.readUInt32LE(28) }; } catch { return null; }
}

/** One finished day from Binance's daily file: downloaded, read line by line through unzip, summed, written; false when the file is not out yet. */
/** Deletes a file only if it sits directly inside dir and its name matches what this archive writes. */
function safeRemove(dir, file, pattern) {
  const d = path.resolve(dir), f = path.resolve(file);
  if (path.dirname(f) !== d || !pattern.test(path.basename(f))) { log('cleanup skipped, unexpected path:', f); return; }
  fs.rmSync(f, { force: true });
}

async function fromDailyFile(coin, day) {
  const sym = SYMBOLS[coin], name = `${sym}-aggTrades-${dayName(day)}`, url = `https://data.binance.vision/data/futures/um/daily/aggTrades/${sym}/${name}.zip`;
  const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (r.status === 404) return false;
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  const tmp = path.join(os.tmpdir(), `${name}.zip`);
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(tmp));
  const acc = new DayAcc(day), unzip = spawn('unzip', ['-p', tmp], { stdio: ['ignore', 'pipe', 'ignore'] });
  let n = 0;
  for await (const line of readline.createInterface({ input: unzip.stdout, crlfDelay: Infinity })) {
    const c = line.split(','); if (c.length < 7) continue;
    const t = Number(c[5]); if (!(t >= day && t < day + DAY)) continue;
    acc.add(t, Number(c[1]), Number(c[2]), c[6] === 'true' || c[6] === 'True'); n++;
  }
  safeRemove(os.tmpdir(), tmp, /^[A-Z0-9]+-aggTrades-\d{4}-\d{2}-\d{2}\.zip$/);
  if (!n) throw new Error(`${name}: no trades read`);
  writeDay(path.join(DIR, coin.toLowerCase(), `${dayName(day)}.bin`), acc, day + DAY);
  safeRemove(path.join(DIR, coin.toLowerCase()), path.join(DIR, coin.toLowerCase(), `${dayName(day)}.bin.next`), /^\d{4}-\d{2}-\d{2}\.bin\.next$/);
  log(`${coin} ${dayName(day)}: ${n} trades from the daily file`);
  return true;
}

/**
 * Binance REST, at most one call every 3 s for the whole process (aggTrades weighs 20: 400 of the IP's 2,400 a minute). The page's relay
 * shares the Mac's address with this: at one call a second, with the page's klines on top, Binance banned the address for 25 minutes
 * (2026-11-21), which stopped the page's candles too. The used weight it reports is watched as well: over half the limit, it waits a minute.
 */
let lastCall = 0;
async function binance(pathq) {
  const wait = lastCall + 3000 - Date.now(); if (wait > 0) await sleep(wait); lastCall = Date.now();
  const r = await fetch(`https://fapi.binance.com${pathq}`, { signal: AbortSignal.timeout(20_000) });
  if (r.status === 429 || r.status === 418) { const s = Number(r.headers.get('retry-after') ?? 60); log(`binance asks to wait ${s} s`); await sleep(s * 1000); return null; }
  if (Number(r.headers.get('x-mbx-used-weight-1m') ?? 0) > 1200) { log('binance weight over half the limit: waiting a minute'); await sleep(60_000); }
  if (!r.ok) throw new Error(`HTTP ${r.status} ${pathq}`);
  return r.json();
}

/** A day still under way (or not yet in a daily file), paged from REST and followed: its file is written every two minutes. */
class Live {
  constructor(coin, day) {
    this.coin = coin; this.day = day; this.acc = new DayAcc(day); this.nextId = null; this.done = false; this.wrote = 0; this.file = path.join(DIR, coin.toLowerCase(), `${dayName(day)}.bin`);
    // After a restart: carry on from the trade after the last one written (kept beside the file), not from midnight again.
    try { const next = Number(fs.readFileSync(`${this.file}.next`, 'utf8')); const acc = next > 0 ? readDay(this.file, day) : null; if (acc) { this.acc = acc; this.nextId = next; this.wrote = Date.now(); } } catch { /* a fresh day */ }
  }
  async step() {
    const sym = SYMBOLS[this.coin];
    if (this.nextId === null) {
      const first = await binance(`/fapi/v1/aggTrades?symbol=${sym}&startTime=${this.day}&endTime=${this.day + 3_599_999}&limit=1`);
      if (!Array.isArray(first)) return false;
      if (!first.length) { this.nextId = -1; return false; }
      this.nextId = first[0].a;
    }
    if (this.nextId < 0) return false;
    const page = await binance(`/fapi/v1/aggTrades?symbol=${sym}&fromId=${this.nextId}&limit=1000`);
    if (!Array.isArray(page) || !page.length) return false;
    for (const x of page) {
      if (x.T >= this.day + DAY) { this.done = true; break; }
      this.acc.add(x.T, Number(x.p), Number(x.q), x.m);
      this.nextId = x.a + 1;
    }
    if (this.done) this.acc.to = this.day + DAY;
    if (this.done || Date.now() - this.wrote > 120_000) this.flush();
    return page.length === 1000 && !this.done;
  }
  flush() {
    if (!this.acc.minutes.size) return;
    // The daily file came out meanwhile (written whole): a partial day from REST must not replace it.
    const head = dayHead(this.file); if (head && head.to >= this.day + DAY && this.acc.to < this.day + DAY) return;
    writeDay(this.file, this.acc, this.acc.to); this.wrote = Date.now();
    if (this.nextId > 0) fs.writeFileSync(`${this.file}.next`, String(this.nextId));
  }
}

async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  log(`footprint archive: ${COINS.join(', ')}, ${DAYS} days, into ${DIR}`);
  const live = new Map(); // coin -> Live for today; yesterday's too until its file is out
  const today = () => Math.floor(Date.now() / DAY) * DAY;
  // Stopped (a deploy, a restart): what was paged is written first, so the next start carries on from it.
  const stop = () => { for (const l of live.values()) { try { l.flush(); } catch { /* best effort */ } } process.exit(0); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  // REST: today's (and a missing yesterday's) trades, caught up then followed.
  void (async () => {
    for (;;) {
      let busy = false;
      for (const coin of REST_COINS) {
        const t0 = today();
        for (const d of [t0, t0 - DAY]) {
          const key = `${coin}|${d}`, head = dayHead(path.join(DIR, coin.toLowerCase(), `${dayName(d)}.bin`));
          if (d < t0 && head && head.to >= d + DAY) { live.delete(key); continue; }
          if (d < t0 && !live.has(key)) continue; // yesterday: only when the daily file was not out (set below)
          let l = live.get(key); if (!l) live.set(key, l = new Live(coin, d));
          try { if (await l.step()) busy = true; } catch (e) { log(`${coin} ${dayName(d)}: ${e.message}`); }
          if (l.done) { log(`${coin} ${dayName(d)}: complete from REST`); live.delete(key); }
        }
        for (const [key, l] of live) if (l.day < today() - DAY) { l.flush(); live.delete(key); }
      }
      if (!busy) { for (const l of live.values()) l.flush(); await sleep(30_000); }
    }
  })();
  // Daily files: the newest missing day first, back to DAYS; again every hour (a new day's file comes out each morning).
  for (;;) {
    for (const coin of COINS) {
      const t0 = today();
      for (let i = 1; i <= DAYS; i++) {
        const d = t0 - i * DAY, file = path.join(DIR, coin.toLowerCase(), `${dayName(d)}.bin`), head = dayHead(file);
        if (head && head.to >= d + DAY) continue;
        try {
          const ok = await fromDailyFile(coin, d);
          if (!ok && i <= 2 && REST_COINS.includes(coin) && !live.has(`${coin}|${d}`)) { live.set(`${coin}|${d}`, new Live(coin, d)); log(`${coin} ${dayName(d)}: no daily file yet, paging it from REST`); }
          if (!ok && i > 2) log(`${coin} ${dayName(d)}: no daily file (not listed then?)`);
        } catch (e) { log(`${coin} ${dayName(d)}: ${e.message}`); await sleep(10_000); }
      }
      // Older than kept: deleted.
      try { for (const n of fs.readdirSync(path.join(DIR, coin.toLowerCase()))) { const m = /^(\d{4}-\d{2}-\d{2})\.bin(\.next)?$/.exec(n); if (m && Date.parse(m[1]) < t0 - (DAYS + 2) * DAY) safeRemove(path.join(DIR, coin.toLowerCase()), path.join(DIR, coin.toLowerCase(), n), /^\d{4}-\d{2}-\d{2}\.bin(\.next)?$/); } } catch { /* none yet */ }
    }
    await sleep(3_600_000);
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) main();
