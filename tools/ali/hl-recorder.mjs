#!/usr/bin/env node
// Ali Charts: Hyperliquid wallet recorder. Polls Hyperliquid's free public info API (no key) and writes, per chart symbol, the
// liquidation prices, stop-losses and take-profits of the wallets it follows to <dir>/<COIN>.json, which the dev server serves at
// /ali-hl/<COIN>.json for the "Hyperliquid Wallets" layer.
//
// Wallets: "profitable" ones from Hyperliquid's public leaderboard (positive month and all-time PnL), plus every wallet seen trading the
// followed markets on the public trades feed (whose trades carry both users). Hyperliquid has no endpoint listing all positions, so
// "All wallets" means every wallet this recorder has seen trade, not every holder.
//
// Rate limit: Hyperliquid allows 1200 weight per minute per IP; clearinghouseState weighs 2, frontendOpenOrders 20 (docs). This uses
// ALI_HL_WEIGHT (default 600) a minute, leaving the rest for the chart itself on the same machine, and backs off on HTTP 429.
//
// History for backtests (2026-11-21, the Liquidity layers): every minute each market's stops, take-profits and liquidation prices summed
// by price bucket go to <dir>/hist/<COIN>/<day>.jsonl (gzipped once the day is over; the server answers /ali-hl/hist/<COIN>.json).
// Book (hl-book.mjs): Hyperliquid's L2 book (two views: the native top 20 levels and a coarse one about ±2-5 %) every 30 s, and wall
// pulls / adds / fills as they happen, to <dir>/book/<COIN>/<day>.*.jsonl.gz. Free WebSocket data: it costs no info weight.
//
// Gold (2026-11-22): xyz:GOLD's traders (trades feed, and recentTrades every 5 min) are looked at within a minute of trading, and kept
// two days, so XAU's Liquidity map has every wallet seen trading gold since the recorder started, not only leaderboard wallets.
//
// Run: node tools/ali/hl-recorder.mjs   (env: ALI_HL_FOCUS, ALI_HL_DIR, ALI_HL_WEIGHT, ALI_HL_PROFIT_N, ALI_HL_SEEN_N, ALI_HL_HIST_DAYS, ALI_HL_BOOK_COINS)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { maintain } from './retention.mjs';
import { startBook } from './hl-book.mjs';

const DIR = process.env.ALI_HL_DIR ?? path.join(os.homedir(), 'charting', 'hl-data');
const WEIGHT = Number(process.env.ALI_HL_WEIGHT ?? 600);
const PROFIT_N = Number(process.env.ALI_HL_PROFIT_N ?? 300);
const SEEN_N = Number(process.env.ALI_HL_SEEN_N ?? 1500);
const API = 'https://api.hyperliquid.xyz/info', WS = 'wss://api.hyperliquid.xyz/ws';
const LEADERBOARD = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard';
fs.mkdirSync(DIR, { recursive: true });

/** Chart symbol → Hyperliquid market (dex '' = the main perps; 'xyz' = trade.xyz's HIP-3 markets: gold, indices, FX). */
const MARKETS = {
  XAU: { hl: 'xyz:GOLD', dex: 'xyz' }, XAG: { hl: 'xyz:SILVER', dex: 'xyz' }, NAS100: { hl: 'xyz:XYZ100', dex: 'xyz' },
  SPX: { hl: 'xyz:SP500', dex: 'xyz' }, EURUSD: { hl: 'xyz:EUR', dex: 'xyz' }, WTI: { hl: 'xyz:CL', dex: 'xyz' },
  BTC: { hl: 'BTC', dex: '' }, ETH: { hl: 'ETH', dex: '' }, SOL: { hl: 'SOL', dex: '' }, HYPE: { hl: 'HYPE', dex: '' },
};
/** Markets whose traders are looked at first (gold: its Liquidity map rests on these wallets alone). */
const FOCUS = new Set((process.env.ALI_HL_FOCUS ?? 'xyz:GOLD').split(',').filter(Boolean));
const byHl = new Map(Object.entries(MARKETS).map(([coin, m]) => [m.hl, coin]));
const DEXES = [...new Set(Object.values(MARKETS).map(m => m.dex))];
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---- rate limit ------------------------------------------------------------------------------------------------------------------
let tokens = 0, pausedUntil = 0;
setInterval(() => { tokens = Math.min(WEIGHT / 6, tokens + WEIGHT / 60); }, 1000);
async function take(w) { while (tokens < w || Date.now() < pausedUntil) await sleep(250); tokens -= w; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function info(body, w) {
  await take(w);
  try {
    const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    if (r.status === 429) { pausedUntil = Date.now() + 60_000; tokens = 0; log('429: pausing 60 s'); return null; }
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

// ---- wallets ---------------------------------------------------------------------------------------------------------------------
/** address → { prof: profitable on the leaderboard, month, all, av, seen: last trade seen, pos: {dex: t}, ord: t, data: {hl: {...}} } */
const W = new Map();
const STATE = path.join(DIR, 'state.json');
try { for (const [a, w] of JSON.parse(fs.readFileSync(STATE, 'utf8'))) W.set(a, w); log('state', W.size, 'wallets'); } catch { /* first run */ }
const wallet = a => { let w = W.get(a); if (!w) { w = { prof: 0, seen: 0, pos: {}, ord: 0, data: {} }; W.set(a, w); } return w; };
let board = new Map(), boardAt = 0;

async function loadLeaderboard() {
  try {
    const r = await fetch(LEADERBOARD, { signal: AbortSignal.timeout(120_000) });
    const rows = (await r.json()).leaderboardRows ?? [];
    board = new Map();
    const perf = (row, k) => Number((row.windowPerformances.find(x => x[0] === k) ?? [0, {}])[1].pnl ?? 0);
    const good = [];
    for (const row of rows) {
      const a = row.ethAddress.toLowerCase(), month = perf(row, 'month'), all = perf(row, 'allTime'), av = Number(row.accountValue);
      board.set(a, { month, all, av });
      if (month > 0 && all > 0 && av >= 5000) good.push([a, month]);
    }
    good.sort((x, y) => y[1] - x[1]);
    const top = new Set(good.slice(0, PROFIT_N).map(x => x[0]));
    for (const [a, w] of W) { const b = board.get(a); w.prof = b && b.month > 0 && b.all > 0 ? 1 : 0; if (!top.has(a) && !w.seen && !hasPos(w)) W.delete(a); }
    for (const a of top) wallet(a).prof = 1;
    boardAt = Date.now(); log('leaderboard', rows.length, 'rows,', top.size, 'profitable followed');
  } catch (e) { log('leaderboard failed', String(e)); }
}

function trades() {
  let ws;
  const open = () => {
    ws = new WebSocket(WS);
    ws.onopen = () => { for (const m of Object.values(MARKETS)) ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: m.hl } })); log('trades feed open'); };
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.channel !== 'trades') return;
      for (const t of m.data ?? []) for (const u of t.users ?? []) {
        const a = u.toLowerCase(), w = wallet(a); w.seen = t.time;
        const dex = MARKETS[byHl.get(t.coin)]?.dex; if (dex !== undefined) { w.dx ??= {}; w.dx[dex] = t.time; }
        if (FOCUS.has(t.coin)) w.g = t.time;
        const b = board.get(a); if (b) w.prof = b.month > 0 && b.all > 0 ? 1 : 0;
      }
    };
    ws.onclose = () => { log('trades feed closed; reopening'); setTimeout(open, 5000); };
    ws.onerror = () => { try { ws.close(); } catch { /* */ } };
  };
  open();
  setInterval(() => { try { ws?.send(JSON.stringify({ method: 'ping' })); } catch { /* */ } }, 30_000);
}

const hasPos = w => Object.values(w.data).some(d => d.szi);
function trim() {
  // Keep the most recently seen traders (and every holder and profitable wallet, and anyone who traded gold in the last two days).
  const gCut = Date.now() - 2 * 86400_000;
  const seen = [...W].filter(([, w]) => !w.prof && !hasPos(w) && !((w.g ?? 0) > gCut)).sort((a, b) => b[1].seen - a[1].seen);
  for (const [a] of seen.slice(SEEN_N)) W.delete(a);
}

// ---- polling ---------------------------------------------------------------------------------------------------------------------
async function pollPositions(a, w, dex) {
  const s = await info(dex ? { type: 'clearinghouseState', user: a, dex } : { type: 'clearinghouseState', user: a }, 2);
  if (!s) return;
  w.pos[dex] = Date.now();
  for (const [hl, d] of Object.entries(w.data)) if ((MARKETS[byHl.get(hl)]?.dex ?? '') === dex) delete w.data[hl];
  for (const { position: p } of s.assetPositions ?? []) {
    if (!byHl.has(p.coin)) continue;
    const szi = Number(p.szi); if (!szi) continue;
    w.data[p.coin] = { szi, entry: Number(p.entryPx), liq: p.liquidationPx ? Number(p.liquidationPx) : 0, lev: p.leverage?.value ?? 0, ntl: Math.abs(Number(p.positionValue)), upnl: Number(p.unrealizedPnl), orders: w.data[p.coin]?.orders ?? [] };
  }
}
async function pollOrders(a, w) {
  for (const dex of new Set(Object.keys(w.data).map(hl => MARKETS[byHl.get(hl)].dex))) {
    const list = await info(dex ? { type: 'frontendOpenOrders', user: a, dex } : { type: 'frontendOpenOrders', user: a }, 20);
    if (!list) return;
    for (const [hl, d] of Object.entries(w.data)) if (MARKETS[byHl.get(hl)].dex === dex) d.orders = [];
    for (const o of list) {
      const d = w.data[o.coin]; if (!d) continue;
      const trig = o.isTrigger && Number(o.triggerPx) > 0, px = trig ? Number(o.triggerPx) : Number(o.limitPx);
      if (!trig && !o.reduceOnly) continue; // an opening limit order is not a stop or a target
      const closesLong = o.side === 'A';
      if ((d.szi > 0) !== closesLong) continue; // only orders that close this position
      let k = /take profit/i.test(o.orderType) ? 'tp' : /stop/i.test(o.orderType) ? 'sl' : null;
      if (!k) k = (d.szi > 0 ? px > d.entry : px < d.entry) ? 'tp' : 'sl';
      d.orders.push({ px, k, sz: Number(o.sz) || Math.abs(d.szi) });
    }
  }
  w.ord = Date.now();
}

/** The dexes a wallet is polled on: every dex for a leaderboard wallet, else those it was seen trading or holds (`dx`, `data`). */
function dexesOf(w) {
  if (w.prof || !w.dx) return DEXES;
  const held = new Set(Object.keys(w.data).map(hl => MARKETS[byHl.get(hl)]?.dex ?? ''));
  return DEXES.filter(d => d in w.dx || held.has(d));
}
const ntlOf = w => Object.values(w.data).reduce((a, d) => a + (d.ntl || 0), 0);
let turn = 0;
async function loop() {
  for (;;) {
    const now = Date.now();
    if (now - boardAt > 6 * 3600_000) await loadLeaderboard();
    // Most urgent first: holders' stops and targets (4 min for $250k+ held, else 10), holders' positions on the dexes they hold (3 min),
    // then everyone else oldest first (15 min). Every fourth turn goes to the oldest due non-holder first, so new holders keep being found
    // (before 2026-11-21 the holders took the whole budget and no new wallet was looked at: 187 holders, flat for hours).
    let best = null, score = -Infinity, scout = null, scoutAge = -1;
    for (const [a, w] of W) {
      const holder = hasPos(w);
      // Gold first (Ali, 2026-11-22): a wallet that traded xyz:GOLD since its last look on the xyz dex is looked at within a minute, so
      // new gold positions (and their liquidation prices) are found as they open. Two weight a look.
      if ((w.g ?? 0) > (w.pos.xyz ?? 0) && now - (w.pos.xyz ?? 0) > 60_000) { const s = 2.5e9 + Math.min(now - w.g, 9e8); if (s > score) { score = s; best = () => pollPositions(a, w, 'xyz'); } }
      if (holder) {
        const due = ntlOf(w) >= 250_000 ? 240_000 : 600_000;
        if (now - w.ord > due) { const s = 3e9 + (now - w.ord); if (s > score) { score = s; best = () => pollOrders(a, w); } }
      }
      const held = new Set(Object.keys(w.data).map(hl => MARKETS[byHl.get(hl)]?.dex ?? ''));
      for (const dex of dexesOf(w)) {
        const age = now - (w.pos[dex] ?? 0), mine = holder && held.has(dex), due = mine ? 180_000 : 900_000;
        if (age < due) continue;
        const s = (mine ? 2e9 : 1e9) + Math.min(age, 9e8);
        if (s > score) { score = s; best = () => pollPositions(a, w, dex); }
        if (!holder && age > scoutAge) { scoutAge = age; scout = () => pollPositions(a, w, dex); }
      }
    }
    turn++;
    const pick = turn % 4 === 0 && scout ? scout : best;
    if (pick) await pick(); else await sleep(1000);
  }
}

// ---- output ----------------------------------------------------------------------------------------------------------------------
let mids = {};
async function pollMids() { for (const dex of DEXES) { const m = await info(dex ? { type: 'allMids', dex } : { type: 'allMids' }, 2); if (m) Object.assign(mids, m); } }

function write() {
  const now = Date.now();
  for (const [coin, m] of Object.entries(MARKETS)) {
    const levels = [];
    let holders = 0, profHolders = 0, longNtl = 0, shortNtl = 0;
    for (const [a, w] of W) {
      const d = w.data[m.hl]; if (!d) continue;
      holders++; if (w.prof) profHolders++;
      if (d.szi > 0) longNtl += d.ntl; else shortNtl += d.ntl;
      const side = d.szi > 0 ? 'L' : 'S', base = { side, p: w.prof, w: a.slice(0, 6) + '…' + a.slice(-4), lev: d.lev, entry: d.entry };
      if (d.liq > 0) levels.push({ ...base, px: d.liq, k: 'liq', ntl: Math.round(d.ntl) });
      for (const o of d.orders ?? []) levels.push({ ...base, px: o.px, k: o.k, ntl: Math.round(o.sz * o.px) });
    }
    const followed = [...W.values()].filter(w => (w.pos[m.dex] ?? 0) > now - 3600_000);
    const out = { coin, hl: m.hl, updated: now, mid: Number(mids[m.hl] ?? 0), wallets: { followed: followed.length, profitable: followed.filter(w => w.prof).length, holders, profHolders }, longNtl: Math.round(longNtl), shortNtl: Math.round(shortNtl), levels };
    fs.writeFileSync(path.join(DIR, `${coin}.tmp`), JSON.stringify(out)); fs.renameSync(path.join(DIR, `${coin}.tmp`), path.join(DIR, `${coin}.json`));
  }
}

// ---- history ---------------------------------------------------------------------------------------------------------------------
const HIST = path.join(DIR, 'hist'), HIST_DAYS = Number(process.env.ALI_HL_HIST_DAYS ?? 120);
/** A bucket as a round number near 0.05 % of the price (1, 2, 2.5 or 5 times a power of ten), fixed per market for the day. */
const niceStep = x => { const e = Math.pow(10, Math.floor(Math.log10(x))); for (const m of [1, 2, 2.5, 5, 10]) if (m * e >= x) return m * e; return 10 * e; };
const steps = new Map();
const dayOf = t => new Date(t).toISOString().slice(0, 10);
function writeHistory() {
  const now = Date.now(), day = dayOf(now);
  for (const [coin, m] of Object.entries(MARKETS)) {
    const mid = Number(mids[m.hl] ?? 0); if (!(mid > 0)) continue;
    let st = steps.get(coin); if (!st || st.day !== day) { st = { day, step: niceStep(mid * 0.0005) }; steps.set(coin, st); }
    const K = { liq: 0, sl: 1, tp: 2 }, b = new Map();
    for (const w of W.values()) {
      const d = w.data[m.hl]; if (!d) continue;
      const add = (px, k, usd) => {
        if (!(px > 0) || !(usd > 0) || px < mid * 0.5 || px > mid * 2) return;
        const i = Math.round(px / st.step), key = i * 4 + K[k], e = b.get(key) ?? [i, K[k], 0, 0, 0, 0, 0];
        e[2] += usd; if (w.prof) e[3] += usd; e[4]++; if (d.szi > 0) e[5] += usd; else e[6] += usd; b.set(key, e);
      };
      if (d.liq > 0) add(d.liq, 'liq', d.ntl);
      for (const o of d.orders ?? []) add(o.px, o.k, o.sz * o.px);
    }
    // [bucket, kind 0 liq / 1 stop / 2 take profit, usd all, usd profitable wallets, orders, usd closing longs, usd closing shorts]
    const rows = [...b.values()].map(e => [e[0], e[1], Math.round(e[2]), Math.round(e[3]), e[4], Math.round(e[5]), Math.round(e[6])]);
    const dir = path.join(HIST, coin); fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${day}.jsonl`), JSON.stringify({ t: now, mid, step: st.step, b: rows }) + '\n');
  }
}
/** Days before today: gzipped (about a tenth), and older than ALI_HL_HIST_DAYS removed. */
function tidyHistory() { maintain(HIST, HIST_DAYS); }

trades();
// Trades the feed missed (a reconnect, the recorder's restart): the focus markets' recent public trades every 5 minutes (20 weight each).
async function recentFocus() {
  for (const hl of FOCUS) {
    const list = await info({ type: 'recentTrades', coin: hl }, 20); if (!Array.isArray(list)) continue;
    for (const t of list) for (const u of t.users ?? []) { const w = wallet(u.toLowerCase()); w.seen = Math.max(w.seen, t.time); w.dx ??= {}; w.dx.xyz = Math.max(w.dx.xyz ?? 0, t.time); if (!w.g || t.time > w.g) w.g = t.time; }
  }
}
setInterval(() => void recentFocus(), 300_000); void recentFocus();
startBook({ dir: path.join(DIR, 'book'), log });
setInterval(writeHistory, 60_000);
setInterval(tidyHistory, 3600_000); tidyHistory();
setInterval(() => { pollMids(); }, 30_000); pollMids();
setInterval(write, 20_000);
setInterval(() => { trim(); fs.writeFileSync(STATE+'.tmp', JSON.stringify([...W]), {mode:0o600}); fs.renameSync(STATE+'.tmp', STATE); }, 300_000);
setInterval(() => { const h = [...W.values()].filter(hasPos).length; log(`wallets ${W.size}, holders ${h}, tokens ${tokens.toFixed(0)}`); }, 60_000);
loop();
