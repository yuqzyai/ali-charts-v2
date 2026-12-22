#!/usr/bin/env node
// Ali Charts: MarketLens L4 aggregator (2026-11-21, the Liquidity layers). MarketLens serves Hyperliquid's L4 data from its own node over a
// public WebSocket (free and keyless for BTC and HYPE; other markets need a key): every resting order with its wallet (order_book), every
// wallet's take-profit and stop-loss triggers (tpsl) and every open position at its liquidation price (liquidations, refreshed ~15 s).
// Each binary frame is one Parquet file (read with the vendored hyparquet): key-value metadata snapshot / channel / coin / epoch / seq / ts;
// rows id, ts, price, size (negative: ask or short), user (20 bytes), position_size. A delta's removals are rows with only the key (id, or
// user for liquidations). A seq gap reconnects (a fresh snapshot). Text {"ping":n} is answered {"pong":n}.
//
// Nothing raw is kept (~3.5 MB a minute arrive): it writes
//   <dir>/ml/<COIN>.json                 every 10 s: stops, take-profits, liquidations and the book by price bucket, the walls' make-up
//   <dir>/hist-ml/<COIN>/<day>.jsonl     every minute: the same buckets (±10 %, the book ±2 %), gzipped once the day is over
//   <dir>/book-ml/<COIN>/<day>.jsonl     big orders added, pulled (cancelled away from the touch) or gone at the touch, as they happen
// Env: ALI_HL_DIR (~/charting/hl-data), ALI_ML_COINS (BTC), ALI_ML_CHANNELS (order_book,tpsl,liquidations), ALI_ML_WALL_USD (1000000),
// ALI_ML_HIST_DAYS (120).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { maintain } from './retention.mjs';
import { WebSocket } from 'ws';
import { parquetMetadata, parquetReadObjects } from './vendor/hyparquet/index.js';

const DIR = process.env.ALI_HL_DIR ?? path.join(os.homedir(), 'charting', 'hl-data');
const COINS = (process.env.ALI_ML_COINS ?? 'BTC').split(',').filter(Boolean);
const CHANNELS = (process.env.ALI_ML_CHANNELS ?? 'order_book,tpsl,liquidations').split(',').filter(Boolean);
const WALL_USD = Number(process.env.ALI_ML_WALL_USD ?? 1_000_000);
const HIST_DAYS = Number(process.env.ALI_ML_HIST_DAYS ?? 120);
const BASE = 'wss://api.marketlens.app/data/hyperliquid/l4';
const log = (...a) => console.log(new Date().toISOString(), ...a);
const num = v => typeof v === 'bigint' ? Number(v) : v;
const hex = u => u instanceof Uint8Array ? Buffer.from(u).toString('hex') : u ? String(u) : '';
const dayOf = t => new Date(t).toISOString().slice(0, 10);
const niceStep = x => { const e = Math.pow(10, Math.floor(Math.log10(x))); for (const m of [1, 2, 2.5, 5, 10]) if (m * e >= x) return m * e; return 10 * e; };

/** One market: per channel the live rows by key (order id; wallet for liquidations). */
function market(coin) {
  const m = { coin, sets: { order_book: new Map(), stop_losses: new Map(), take_profits: new Map(), liquidations: new Map() }, snap: {}, seq: {}, at: {}, frames: 0, bytes: 0, step: 0, stepDay: '' };
  m.mid = () => {
    let bid = 0, ask = Infinity;
    for (const r of m.sets.order_book.values()) { if (r.sz > 0) { if (r.px > bid) bid = r.px; } else if (r.px < ask) ask = r.px; }
    return bid > 0 && ask < Infinity && ask > bid ? (bid + ask) / 2 : m.lastMid ?? 0;
  };
  return m;
}
const M = new Map(COINS.map(c => [c, market(c)]));
let midCache = new Map();

function connect(m, ch) {
  const ws = new WebSocket(`${BASE}/${ch}/${m.coin}`);
  let alive = Date.now();
  const watchdog = setInterval(() => { if (Date.now() - alive > 90_000) { log(m.coin, ch, 'silent 90 s: reconnecting'); ws.terminate(); } }, 15_000);
  ws.on('open', () => log(m.coin, ch, 'open'));
  ws.on('message', async (data, binary) => {
    alive = Date.now();
    if (!binary) { try { const j = JSON.parse(String(data)); if (j.ping !== undefined) ws.send(JSON.stringify({ pong: j.ping })); } catch { /* */ } return; }
    m.frames++; m.bytes += data.length;
    try {
      const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      const md = parquetMetadata(ab), kv = Object.fromEntries((md.key_value_metadata ?? []).map(x => [x.key, x.value]));
      const channel = kv.channel, seq = Number(kv.seq), snap = kv.snapshot === 'true', set = m.sets[channel];
      if (!set) return;
      const sk = `${channel}:${kv.epoch}`;
      if (!snap && m.seq[sk] !== undefined && seq !== m.seq[sk] + 1) { log(m.coin, channel, `seq gap ${m.seq[sk]} → ${seq}: reconnecting`); m.seq = {}; ws.terminate(); return; }
      if (!snap && m.seq[sk] === undefined) return; // a delta before its snapshot
      m.seq[sk] = seq;
      const rows = await parquetReadObjects({ file: ab });
      const big = channel === "order_book";
      if (snap) set.clear();
      const ts = Number(kv.ts) || Date.now();
      for (const r of rows) {
        const key = channel === 'liquidations' ? hex(r.user) : String(num(r.id));
        if (r.price == null) {
          if (big) { const was = set.get(key); if (was) gone(m, was, ts); }
          set.delete(key); continue;
        }
        const row = { px: num(r.price), sz: num(r.size) ?? 0, pos: num(r.position_size) ?? 0, user: hex(r.user), t: r.ts ? +new Date(r.ts) : ts };
        if (big && !snap) { const usd = Math.abs(row.sz) * row.px, was = set.get(key); if (usd >= WALL_USD && !was) event(m, { t: ts, e: 'add', s: row.sz > 0 ? 'b' : 'a', px: row.px, usd: Math.round(usd), w: row.user.slice(0, 8) }); }
        set.set(key, row);
      }
      if (snap) { m.snap[channel] = ts; log(m.coin, channel, 'snapshot', set.size); }
      m.at[channel] = ts;
      if (channel === 'order_book') { const mid = m.mid(); if (mid > 0) m.lastMid = mid; }
    } catch (e) { log(m.coin, ch, 'frame', e?.message ?? e); }
  });
  ws.on('close', () => { clearInterval(watchdog); for (const k of Object.keys(m.seq)) delete m.seq[k]; setTimeout(() => connect(m, ch), 5000); });
  ws.on('error', e => { log(m.coin, ch, 'error', e?.message); try { ws.terminate(); } catch { /* */ } });
}

// ---- big orders: added, pulled, gone at the touch ----------------------------------------------------------------------------------
function gone(m, r, t) {
  const usd = Math.abs(r.sz) * r.px; if (usd < WALL_USD) return;
  const mid = m.lastMid ?? 0, dist = mid > 0 ? (r.px - mid) / mid * 1e4 : 0, bid = r.sz > 0;
  // Within 3 bps of the mid, or already through it: taken by trades (most likely); farther away on its own side: cancelled (pulled).
  const touch = Math.abs(dist) <= 3 || (bid ? dist >= 0 : dist <= 0);
  event(m, { t, e: touch ? 'touch' : 'pull', s: bid ? 'b' : 'a', px: r.px, usd: Math.round(usd), bps: Math.round(dist * 10) / 10, age: Math.round((t - r.t) / 1000), w: r.user.slice(0, 8) });
}
const evBuf = new Map();
function event(m, e) { const a = evBuf.get(m.coin) ?? []; a.push(e); evBuf.set(m.coin, a); }
// Market makers move their big orders all the time (a pull and an add by the same wallet seconds apart, near the same price and size):
// in the first hour of recording that was ~1,000 events a minute, ~140 MB a day. Such a pair is a requote, not a wall pulled: both are dropped and
// only counted (one `requotes` line a flush). An event is written once it is 10 s old, so its pair has had time to come.
const REQUOTE_MS = 10_000;
const isPair = (x, y) => x.w === y.w && x.s === y.s && Math.abs(x.t - y.t) <= REQUOTE_MS && Math.abs(x.px - y.px) / x.px <= 0.005 && Math.abs(x.usd - y.usd) <= 0.5 * Math.max(x.usd, y.usd);
function flushEvents(all = false) {
  const now = Date.now();
  for (const [coin, a] of evBuf) {
    if (!a.length) continue;
    const dropped = new Set();
    for (let i = 0; i < a.length; i++) {
      if (dropped.has(i) || a[i].e === 'touch') continue;
      for (let j = i + 1; j < a.length && a[j].t - a[i].t <= REQUOTE_MS; j++) {
        if (dropped.has(j) || a[j].e === 'touch' || a[j].e === a[i].e) continue;
        if (isPair(a[i], a[j])) { dropped.add(i); dropped.add(j); break; }
      }
    }
    const ready = [], keep = []; let requotes = 0;
    a.forEach((e, i) => { if (!all && now - e.t < REQUOTE_MS) { if (!dropped.has(i)) keep.push(e); } else if (dropped.has(i)) requotes++; else ready.push(e); });
    // A pair half written stays whole: an unpaired event still young waits; a dropped pair's younger half is dropped too.
    if (requotes) ready.push({ t: now, e: 'requotes', n: Math.ceil(requotes / 2) });
    evBuf.set(coin, keep);
    if (!ready.length) continue;
    const dir = path.join(DIR, 'book-ml', coin); fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${dayOf(now)}.jsonl`), ready.map(e => JSON.stringify(e)).join('\n') + '\n');
  }
}

// ---- aggregates --------------------------------------------------------------------------------------------------------------------
/** Notional and the side a trigger closes: size 0 means the whole position (position_size's sign is the position's side). */
function trigger(r) {
  const q = r.sz !== 0 ? r.sz : -r.pos; // a sell (negative) closes a long
  return { usd: Math.abs(q) * r.px, closesLong: q < 0 };
}
function aggregate(m, band, bookBand) {
  const mid = m.lastMid ?? 0; if (!(mid > 0)) return null;
  const day = dayOf(Date.now()); if (m.stepDay !== day || !m.step) { m.step = niceStep(mid * 0.00015); m.stepDay = day; } // BTC $10, MarketLens's own step
  const step = m.step, lo = mid * (1 - band), hi = mid * (1 + band), out = { sl: new Map(), tp: new Map(), liq: new Map(), bk: new Map() };
  const add = (map, i, f) => { let e = map.get(i); if (!e) { e = [i, 0, 0, 0, 0]; map.set(i, e); } f(e); };
  for (const [ch, k] of [['stop_losses', 'sl'], ['take_profits', 'tp']]) for (const r of m.sets[ch].values()) {
    if (r.px < lo || r.px > hi) continue;
    const { usd, closesLong } = trigger(r); if (!(usd > 0)) continue;
    add(out[k], Math.round(r.px / step), e => { e[1] += usd; e[2]++; if (closesLong) e[3] += usd; else e[4] += usd; });
  }
  for (const r of m.sets.liquidations.values()) {
    if (r.px < lo || r.px > hi || !r.sz) continue;
    const usd = Math.abs(r.sz) * mid; // the position at the mark
    add(out.liq, Math.round(r.px / step), e => { e[1] += usd; e[2]++; if (r.sz > 0) e[3] += usd; else e[4] += usd; });
  }
  const blo = mid * (1 - bookBand), bhi = mid * (1 + bookBand), walls = new Map();
  for (const r of m.sets.order_book.values()) {
    if (r.px < blo || r.px > bhi) continue;
    const usd = Math.abs(r.sz) * r.px, i = Math.round(r.px / step);
    // [bucket, bids usd, asks usd, orders, wallets] (wallets counted below)
    add(out.bk, i, e => { if (r.sz > 0) e[1] += usd; else e[2] += usd; e[3]++; });
    let w = walls.get(i); if (!w) { w = new Map(); walls.set(i, w); } w.set(r.user, (w.get(r.user) ?? 0) + usd);
  }
  for (const [i, w] of walls) out.bk.get(i)[4] = w.size;
  return { mid, step, out, walls };
}
const rnd = e => e.map((x, j) => j === 0 ? x : Math.round(x));

function writeLive() {
  for (const m of M.values()) {
    const a = aggregate(m, 0.25, 0.05); if (!a) continue;
    const { mid, step, out, walls } = a;
    // The walls' make-up: the 40 largest book buckets, their orders and wallets and the largest wallet's share.
    const make = [...out.bk.values()].map(e => ({ e, usd: e[1] + e[2] })).sort((x, y) => y.usd - x.usd).slice(0, 40).map(({ e, usd }) => {
      const w = [...walls.get(e[0]).entries()].sort((x, y) => y[1] - x[1]);
      return [e[0], Math.round(e[1]), Math.round(e[2]), e[3], e[4], usd > 0 ? Math.round(w[0][1] / usd * 1000) / 1000 : 0, w[0][0].slice(0, 6) + '…' + w[0][0].slice(-4)];
    });
    const doc = {
      coin: m.coin, source: 'MarketLens L4 (Hyperliquid node)', updated: Date.now(), mid, step,
      counts: { orders: m.sets.order_book.size, stops: m.sets.stop_losses.size, takes: m.sets.take_profits.size, positions: m.sets.liquidations.size },
      fresh: Object.fromEntries(Object.entries(m.at).map(([k, t]) => [k, t])),
      // [bucket, usd, count, usd closing / of longs, usd closing / of shorts]; price = bucket × step
      sl: [...out.sl.values()].map(rnd), tp: [...out.tp.values()].map(rnd), liq: [...out.liq.values()].map(rnd),
      // [bucket, bids usd, asks usd, orders, wallets, largest wallet's share, that wallet]
      walls: make,
    };
    const dir = path.join(DIR, 'ml'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${m.coin}.tmp`), JSON.stringify(doc)); fs.renameSync(path.join(dir, `${m.coin}.tmp`), path.join(dir, `${m.coin}.json`));
  }
}
function writeHistory() {
  for (const m of M.values()) {
    const a = aggregate(m, 0.1, 0.02); if (!a) continue;
    const { mid, step, out } = a, now = Date.now();
    const line = { t: now, mid, step, sl: [...out.sl.values()].map(e => rnd(e).slice(0, 3)), tp: [...out.tp.values()].map(e => rnd(e).slice(0, 3)),
      liq: [...out.liq.values()].map(e => [e[0], Math.round(e[3]), Math.round(e[4]), e[2]]), bk: [...out.bk.values()].map(e => rnd(e).slice(0, 3)) };
    const dir = path.join(DIR, 'hist-ml', m.coin); fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${dayOf(now)}.jsonl`), JSON.stringify(line) + '\n');
  }
}
function tidy() {
  for (const top of ['hist-ml','hist-mlg','book-ml']) maintain(path.join(DIR, top), HIST_DAYS);
}


for (const m of M.values()) for (const ch of CHANNELS) connect(m, ch);
setInterval(writeLive, 10_000);
setInterval(writeHistory, 60_000);
setInterval(flushEvents, 15_000);
setInterval(tidy, 3600_000); tidy();
setInterval(() => { for (const m of M.values()) { log(m.coin, `orders ${m.sets.order_book.size} stops ${m.sets.stop_losses.size} takes ${m.sets.take_profits.size} positions ${m.sets.liquidations.size} mid ${m.lastMid ?? 0} in ${(m.bytes / 1048576).toFixed(1)} MB/min`); m.bytes = 0; } }, 60_000);
const stop = () => { flushEvents(true); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
