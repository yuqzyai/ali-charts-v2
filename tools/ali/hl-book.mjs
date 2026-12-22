// Ali Charts: Hyperliquid L2 book recorder (started by hl-recorder.mjs; 2026-11-21). Free WebSocket l2Book (no info weight) for
// ALI_HL_BOOK_COINS (BTC,ETH,SOL,xyz:GOLD), two views each: the native top 20 levels a side ('n') and a coarse one whose bands are about
// 0.1-0.3 % of the price ('c', about ±2-5 %). Written for later wall and pull backtests:
//   <dir>/<COIN>/<day>.snap.jsonl.gz   a snapshot of both views every 30 s (ALI_HL_BOOK_EVERY_S) ({t, v, b: [[px, sz, n]...], a: [...]}), gzip members of 10 min
//   <dir>/<COIN>/<day>.ev.jsonl        walls (a level ≥ 5× the view's median level and ≥ $50k) added, pulled (gone while still inside the
//                                      view's price range and not traded through) or traded through, as they happen
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const WS = 'wss://api.hyperliquid.xyz/ws';
const NAMES = { 'xyz:GOLD': 'XAU', 'xyz:SILVER': 'XAG', 'xyz:XYZ100': 'NAS100', 'xyz:EUR': 'EURUSD' };
const dayOf = t => new Date(t).toISOString().slice(0, 10);
const EVERY = Number(process.env.ALI_HL_BOOK_EVERY_S ?? 30) * 1000;

export function startBook({ dir, log, coins = (process.env.ALI_HL_BOOK_COINS ?? 'BTC,ETH,SOL,xyz:GOLD').split(',').filter(Boolean) }) {
  if (!coins.length) return;
  const st = new Map(); // `${coin}|${view}` → { book, walls: Map(px → {usd, t}), med }
  const snaps = new Map(), events = new Map();
  const push = (map, coin, x) => { const a = map.get(coin) ?? []; a.push(x); map.set(coin, a); };
  const coarse = new Map();
  let ws;
  const open = () => {
    ws = new WebSocket(WS);
    ws.onopen = () => {
      for (const c of coins) {
        ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'l2Book', coin: c } }));
        // Coarse: significant figures giving bands near 0.2 % of the price (set once the native book told the price).
        if (coarse.has(c)) ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'l2Book', coin: c, nSigFigs: coarse.get(c) } }));
      }
      log('book feed open', coins.join(','));
    };
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.channel !== 'l2Book' || !m.data) return;
      const d = m.data, c = d.coin, [bids, asks] = d.levels ?? [[], []];
      if (!bids.length || !asks.length) return;
      const best = [Number(bids[0].px), Number(asks[0].px)], mid = (best[0] + best[1]) / 2;
      // Native and coarse share the channel: told apart by the bands' width (coarse bands are ≥ 10 native ticks).
      const gap = Math.abs(Number(bids[0].px) - Number(bids[Math.min(1, bids.length - 1)].px));
      const view = coarse.has(c) && gap >= mid * 0.0008 ? 'c' : 'n';
      if (!coarse.has(c)) {
        const n = Math.max(2, Math.min(5, Math.floor(Math.log10(mid)) + 1 - Math.round(Math.log10(mid * 0.002))));
        coarse.set(c, n); try { ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'l2Book', coin: c, nSigFigs: n } })); } catch { /* */ }
      }
      const key = `${c}|${view}`, s = st.get(key) ?? { walls: new Map(), med: 0, last: 0 }; st.set(key, s);
      const lv = side => side.map(l => [Number(l.px), Number(l.sz), l.n]);
      const b = lv(bids), a = lv(asks), now = d.time ?? Date.now();
      // Walls: ≥ 5× the median level (smoothed) and ≥ $50k.
      const all = [...b, ...a].map(l => l[0] * l[1]).sort((x, y) => x - y), med = all[all.length >> 1] ?? 0;
      s.med = s.med ? s.med * 0.98 + med * 0.02 : med;
      const min = Math.max(50_000, s.med * 5), name = NAMES[c] ?? c, seen = new Set();
      for (const [side, lvls] of [['b', b], ['a', a]]) for (const [px, sz] of lvls) {
        const usd = px * sz; if (usd < min) continue;
        const k = `${side}${px}`; seen.add(k);
        if (!s.walls.has(k)) { s.walls.set(k, { usd, t: now, side, px }); push(events, name, { t: now, v: view, e: 'add', s: side, px, usd: Math.round(usd) }); }
        else s.walls.get(k).usd = usd;
      }
      const loB = b[b.length - 1][0], hiA = a[a.length - 1][0];
      for (const [k, w] of s.walls) {
        if (seen.has(k)) continue;
        s.walls.delete(k);
        const through = w.side === 'b' ? best[0] < w.px : best[1] > w.px, inRange = w.side === 'b' ? w.px >= loB : w.px <= hiA;
        if (!through && !inRange) continue; // only left the view's window as price moved
        push(events, name, { t: now, v: view, e: through ? 'through' : 'pull', s: w.side, px: w.px, usd: Math.round(w.usd), age: Math.round((now - w.t) / 1000), bps: Math.round((w.px - mid) / mid * 1e5) / 10 });
      }
      if (now - s.last >= EVERY) { s.last = now; push(snaps, name, JSON.stringify({ t: now, v: view, b, a })); }
    };
    ws.onclose = () => { log('book feed closed; reopening'); setTimeout(open, 5000); };
    ws.onerror = () => { try { ws.close(); } catch { /* */ } };
  };
  open();
  setInterval(() => { try { ws?.send(JSON.stringify({ method: 'ping' })); } catch { /* */ } }, 30_000);
  const flush = () => {
    const day = dayOf(Date.now());
    for (const [coin, a] of snaps) { if (!a.length) continue; const d = path.join(dir, coin); fs.mkdirSync(d, { recursive: true }); fs.appendFileSync(path.join(d, `${day}.snap.jsonl.gz`), zlib.gzipSync(a.join('\n') + '\n', { level: 9 })); a.length = 0; }
    for (const [coin, a] of events) { if (!a.length) continue; const d = path.join(dir, coin); fs.mkdirSync(d, { recursive: true }); fs.appendFileSync(path.join(d, `${day}.ev.jsonl`), a.map(e => JSON.stringify(e)).join('\n') + '\n'); a.length = 0; }
  };
  setInterval(flush, 600_000);
  process.on('SIGTERM', () => { flush(); process.exit(0); });
  process.on('SIGINT', () => { flush(); process.exit(0); });
}
