#!/usr/bin/env node
/**
 * Ali Charts server (the Mac): one process on 127.0.0.1:5180 (behind Tailscale Serve, https://<mac>.<tailnet>.ts.net:8443) that
 *  - serves the built page (`dist/`, built by `vite build`): a few compressed files instead of the dev server's ~500 modules, which
 *    Tailscale Serve answered with 502s when a phone asked for them all at once;
 *  - relays every exchange request: REST at /ali-relay/h/<host>/<path>, sockets at /ali-relay/w/<host>/<path> (src/app/ali/relay.ts),
 *    so a phone only ever talks to the Mac;
 *  - serves the Hyperliquid wallet recorder's files at /ali-hl/<COIN>.json and the recorded history at /ali-history/v1/<coin>/...
 *  - answers past footprint bars at /ali-fp/v1/<coin>?tf=&off=&from=&to=&step= from the footprint archive (tools/ali/fp-archive.mjs:
 *    Binance USD-M aggTrades by the minute), so candles from before the page recorded still have their cells.
 *
 * Env: PORT (5180), HOST (127.0.0.1), ALI_DIST (./dist), ALI_HL_DIR (~/charting/hl-data), ALI_HISTORY_DIR (~/charting/history),
 * ALI_FP_DIR (~/charting/fp-archive).
 * No secrets, no keys: public market data only.
 */
import http from 'node:http';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream';
import { destination, localPolicy, safePath, outputType, readBounded, symbols } from './policy.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { WebSocket, WebSocketServer } from 'ws';
import { liquidityHistory } from './hl-hist.mjs';

const PORT = Number(process.env.PORT ?? 5180), HOST = process.env.HOST ?? '127.0.0.1';
const DIST = path.resolve(process.env.ALI_DIST ?? 'dist');
const HL_DIR = process.env.ALI_HL_DIR ?? path.join(os.homedir(), 'charting', 'hl-data');
const HISTORY_DIR = process.env.ALI_HISTORY_DIR ?? path.join(os.homedir(), 'charting', 'history');
const FP_DIR = process.env.ALI_FP_DIR ?? path.join(os.homedir(), 'charting', 'fp-archive');
const log = (...a) => console.log(new Date().toISOString(), ...a);

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json', '.woff2': 'font/woff2', '.bin': 'application/octet-stream' };
const COMPRESS = /\.(html|js|mjs|css|json|webmanifest|wasm|svg|txt|map|bin)$/;

/** Compressed copies of the page's files, by path and modification time (the build is a few MB; compressed once each). */
const zipped = new Map();
function inside(root, file) {
  try { return fs.realpathSync(file).startsWith(fs.realpathSync(root) + path.sep); }
  catch { return false; }
}
function sendFile(req, res, file, cache, root = DIST) {
  if (!inside(root, file)) return fail(res, 404);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    const type = MIME[path.extname(file)] ?? 'application/octet-stream';
    const headers = { 'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff', vary: 'accept-encoding' };
    const gz = st.size <= 2 * 1024 * 1024 && COMPRESS.test(file) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    if (!gz) { res.writeHead(200, { ...headers, 'content-length': st.size }); pipeline(fs.createReadStream(file), res, () => {}); return; }
    const key = `${file}:${st.mtimeMs}`;
    const hit = zipped.get(key);
    const send = buf => { res.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': buf.length }); res.end(req.method === 'HEAD' ? undefined : buf); };
    if (hit) { send(hit); return; }
    fs.readFile(file, (e, raw) => {
      if (e) { res.writeHead(500); res.end(); return; }
      zlib.gzip(raw, { level: 9 }, (ze, buf) => { if (ze) { res.writeHead(500); res.end(); return; } zipped.set(key, buf); for (const k of zipped.keys()) { if (zipped.size <= 48) break; zipped.delete(k); } send(buf); });
    });
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  if (/\.(map|env|pem|key|sqlite|log)$/i.test(rel)) return fail(res, 404);
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST + path.sep)) { res.writeHead(403); res.end(); return; }
  // Hashed build files never change; everything else (the page, the manifest, icons) is checked every time.
  const cache = /\/assets\//.test(rel) ? 'public, max-age=31536000, immutable' : 'no-cache';
  fs.stat(file, (err, st) => {
    if (err) return fail(res, 404);
    try { if (!fs.realpathSync(file).startsWith(fs.realpathSync(DIST) + path.sep)) return fail(res, 403); } catch { return fail(res, 404); }
    if (st.isDirectory()) { sendFile(req, res, path.join(file, 'index.html'), 'no-cache'); return; }
    sendFile(req, res, file, cache);
  });
}

const admit = localPolicy(HOST, process.env.ALI_TRUSTED_ORIGIN);
function limit(key, fallback) {
  const n = Number(process.env[key] ?? fallback);
  if (!Number.isSafeInteger(n) || n <= 0) throw new RangeError('Invalid limit for ' + key);
  return n;
}
const MAX_HTTP = limit('ALI_RELAY_MAX_HTTP', 32);
const MAX_WS = limit('ALI_RELAY_MAX_SOCKETS', 64);
const MAX_REQUEST = limit('ALI_RELAY_MAX_REQUEST', 1024 * 1024);
const MAX_RESPONSE = limit('ALI_RELAY_MAX_RESPONSE', 16 * 1024 * 1024);
const QUEUE = 2 * 1024 * 1024;
const gzip = promisify(zlib.gzip);
const closeCode = c => (c === 1000 || (c >= 1001 && c <= 1014 && c !== 1005 && c !== 1006) || (c >= 3000 && c <= 4999) ? c : 1000);
const stats = { started: Date.now(), http: 0, httpErrors: 0, sockets: 0, socketsOpen: 0 };
let inflight = 0;
function fail(res, status) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'text/plain', connection: 'close' });
  res.end(http.STATUS_CODES[status]);
}
async function relayHttp(req, res, rest) {
  const target = destination(rest, false, req.method);
  if (!target) return fail(res, 403);
  if (inflight >= MAX_HTTP) return fail(res, 503);
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(20_000)]);
  const cancel = () => stop.abort();
  res.once('close', cancel);
  inflight++;
  try {
    const headers = { 'user-agent': 'AliCharts/1 (+relay)', accept: 'application/json, application/octet-stream, application/zip' };
    let body;
    if (req.method === 'POST') {
      if (Number(req.headers['content-length']) > MAX_REQUEST) return fail(res, 413);
      const parts = []; let bytes = 0;
      for await (const part of req.iterator({ destroyOnReturn: false })) {
        if ((bytes += part.length) > MAX_REQUEST) return fail(res, 413);
        parts.push(part);
      }
      body = Buffer.concat(parts);
      if (body.length) {
        try { JSON.parse(body.toString('utf8')); } catch { return fail(res, 400); }
        headers['content-type'] = 'application/json';
      }
    }
    const r = await fetch(target, {method:req.method, body, headers, redirect:'error', signal});
    const type = outputType(r.headers.get('content-type'), target.pathname);
    if (!type && r.status !== 204) return fail(res, r.ok ? 502 : r.status);
    const max = MAX_RESPONSE;
    if (Number(r.headers.get('content-length')) > max) return fail(res, 502);
    const buf = await readBounded(r.body, max, signal);
    const out = {'content-type': type || 'application/octet-stream', 'cache-control':'no-store',
      'content-security-policy':"default-src 'none'; sandbox; frame-ancestors 'none'"};
    for (const h of ['retry-after','x-mbx-used-weight-1m']) if (r.headers.has(h)) out[h] = r.headers.get(h);
    const compress = buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    const payload = compress ? await gzip(buf, { level: 5 }) : buf;
    if (compress) out['content-encoding'] = 'gzip';
    if (req.method !== 'HEAD' && r.status !== 204) out['content-length'] = payload.length;
    res.writeHead(r.status, out);
    res.end(req.method === 'HEAD' ? undefined : payload);
  } catch {
    stats.httpErrors++;
    fail(res, signal.aborted ? 504 : 502);
  } finally {
    stop.abort();
    res.off('close', cancel);
    inflight--;
  }
}
const wss = new WebSocketServer({noServer:true, perMessageDeflate:false, maxPayload: 1024 * 1024});
const refuse = (socket, code = 403) => socket.end('HTTP/1.1 ' + code + ' ' + http.STATUS_CODES[code] + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
function relaySocket(req, socket, head, rest) {
  const target = destination(rest, true, req.method);
  if (!target) return refuse(socket);
  if (stats.socketsOpen >= MAX_WS) return refuse(socket, 503);
  wss.handleUpgrade(req, socket, head, client => {
    let up;
    try {
      up = new WebSocket(target, {perMessageDeflate:true, headers:{'user-agent':'AliCharts/1 (+relay)'}, followRedirects:false, maxPayload: 8*1024*1024, handshakeTimeout:15000});
    } catch { client.terminate(); return; }
    stats.sockets++; stats.socketsOpen++;
    const queue = [];
    let done = false, alive = true, bytes = 0;
    const end = (code = 1000) => {
      if (done) return;
      done = true; stats.socketsOpen--; clearInterval(beat); queue.length = 0;
      if (client.readyState === WebSocket.OPEN) client.close(code); else client.terminate();
      up.terminate();
    };
    function send(to, d, b) {
      if (done || to.readyState !== WebSocket.OPEN) return;
      if (to.bufferedAmount + d.length > 8*1024*1024) return end(1013);
      to.send(d, { binary:b }, err => { if (err) end(1011); });
    }
    const beat = setInterval(() => {
      if (!alive || client.readyState !== WebSocket.OPEN) return end();
      alive = false; client.ping();
    }, 25_000);
    client.on('pong', () => { alive = true; });
    up.on('open', () => { for (const [d,b] of queue.splice(0)) send(up,d,b); });
    up.on('message', (d,b) => send(client,d,b));
    up.on('close', code => end(closeCode(code)));
    up.on('error', () => end(1011));
    up.on('unexpected-response', (_req, response) => {
      response.destroy(); end([403,451].includes(response.statusCode) ? 4003 : 1011);
    });
    client.on('message', (d,b) => {
      if (up.readyState === WebSocket.OPEN) send(up,d,b);
      else if (!done && up.readyState === WebSocket.CONNECTING) {
        if (queue.length >= 100 || (bytes += d.length) > QUEUE) return end(1013);
        queue.push([d,b]);
      }
    });
    client.on('close', () => end());
    client.on('error', () => end(1011));
  });
}

/** The recorded history (src/server/ali/history-recorder.mts writes it): latest.json and the hour files, per coin. */
function serveHistory(req, res, rest) {
  const m = /^\/v1\/([a-z0-9]{1,15})\/(latest\.json|m1\/\d{13}\.bin|tiles\/[\w./-]+)$/.exec(rest);
  if (!m || rest.includes('..')) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
  const file = path.join(HISTORY_DIR, 'v1', m[1], m[2]);
  // The open hour changes while it is written: never cached. An hour sealed (over, and its last minutes written) does not change again,
  // and is answered `immutable`, which tells the page it need not read it again (history-import.ts).
  const sealed = m[2].startsWith('m1/') && isSealed(m[2]);
  sendFile(req, res, file, sealed ? 'public, max-age=604800, immutable' : 'no-store', HISTORY_DIR);
}
const isSealed = name => { const h = /m1\/(\d{13})\.bin$/.exec(name); return !!h && Number(h[1]) + 3_600_000 + 180_000 < Date.now(); };

/** The footprint archive's day files, read once per change: the minutes, each with its first row and both sides' dollars per fine row. */
const fpDays = new Map();
function fpDay(coin, day) {
  const file = path.join(FP_DIR, coin, `${new Date(day).toISOString().slice(0, 10)}.bin`);
  let st; try { st = fs.statSync(file); } catch { return null; }
  if (!st.isFile() || st.size > 64 * 1024 * 1024 || !inside(FP_DIR, file)) return null;
  const key = `${file}:${st.mtimeMs}`, hit = fpDays.get(file);
  if (hit && hit.key === key) { fpDays.delete(file); fpDays.set(file, hit); return hit; }
  let b; try { b = fs.readFileSync(file); } catch { return null; }
  if (b.length < 32 || b.toString('latin1', 0, 4) !== 'FPA1') return null;
  const out = { key, fine: b.readDoubleLE(4), from: b.readDoubleLE(12), to: b.readDoubleLE(20), minutes: [] };
  for (let o = 32, n = b.readUInt32LE(28), i = 0; i < n && o + 14 <= b.length; i++) {
    const t = b.readDoubleLE(o), lo = b.readInt32LE(o + 8), k = b.readUInt16LE(o + 12), buy = new Float32Array(k), sell = new Float32Array(k);
    if (!Number.isSafeInteger(t) || o + 14 + k * 8 > b.length || !Number.isFinite(out.fine) || out.fine <= 0) return null;
    for (let j = 0; j < k; j++) { buy[j] = b.readFloatLE(o + 14 + j * 4); sell[j] = b.readFloatLE(o + 14 + k * 4 + j * 4); }
    out.minutes.push({ t, lo, buy, sell }); o += 14 + k * 8;
  }
  fpDays.set(file, out);
  for (const k of fpDays.keys()) { if (fpDays.size <= 40) break; fpDays.delete(k); }
  return out;
}
/**
 * Past footprint bars from the archive: the minutes in [from, to) added up into candles of `tf` ms (starting at `off` modulo tf, the chart's
 * own candle starts) on rows of `step` (row k is [k*step, (k+1)*step)); a fine row wider than the step is shared evenly among the rows it
 * covers. Dollars on both sides. `spans`: what the archive covers in the window, so the page knows which candles it answered.
 */
function serveFootprint(req, res, coin, q) {
  const json = (code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  const tf = Number(q.get('tf')), off = Number(q.get('off') ?? 0), step = Number(q.get('step') ?? 0);
  const from = Number(q.get('from')), to = Math.min(Number(q.get('to')), Date.now());
  if (![tf, off, step, from, to, Number(q.get('to'))].every(Number.isFinite) || from < 0 || Math.abs(off) > 7 * 86_400_000 || step < 0 || !(tf >= 60_000 && tf <= 7 * 86_400_000) || !(to > from) || (to - from) / tf > 2000 || to - from > 60 * 86_400_000) { json(400, { error: 'bad window' }); return; }
  const DAY = 86_400_000, bars = new Map(), spans = [];
  let fine = 0, work = 0;
  for (let day = Math.floor(from / DAY) * DAY; day < to; day += DAY) {
    const d = fpDay(coin, day); if (!d) continue;
    fine = fine || d.fine;
    const a = Math.max(from, d.from), z = Math.min(to, d.to);
    if (z > a) { const last = spans[spans.length - 1]; if (last && last[1] >= a) last[1] = Math.max(last[1], z); else spans.push([a, z]); }
    const s = step > 0 ? step : d.fine, wide = d.fine > s * 1.0001, parts = wide ? Math.max(1, Math.round(d.fine / s)) : 1;
    if (parts > 128) return json(400, {error:'resolution limit'});
    for (const m of d.minutes) {
      if (m.t < from || m.t >= to) continue;
      if ((work += parts * m.buy.length) > 2_000_000) return json(413, {error:'work limit'});
      const t = Math.floor((m.t - off) / tf) * tf + off;
      let bar = bars.get(t); if (!bar) bars.set(t, bar = { minutes: 0, cells: new Map() });
      bar.minutes++;
      for (let j = 0; j < m.buy.length; j++) {
        const buy = m.buy[j], sell = m.sell[j]; if (!buy && !sell) continue;
        const low = (m.lo + j) * d.fine;
        for (let i = 0; i < parts; i++) {
          const k = Math.floor((low + (i + 0.5) * d.fine / parts) / s + 1e-9), c = bar.cells.get(k) ?? [0, 0];
          if (!Number.isSafeInteger(k) || bar.cells.size > 4000) return json(400, {error:'row limit'});
          c[0] += buy / parts; c[1] += sell / parts; bar.cells.set(k, c);
        }
      }
    }
  }
  const out = [];
  for (const [t, bar] of [...bars].sort((x, y) => x[0] - y[0])) {
    const ks = [...bar.cells.keys()]; if (!ks.length) continue;
    const lo = Math.min(...ks), hi = Math.max(...ks); if (hi - lo > 4000) continue;
    const buy = [], sell = [];
    for (let k = lo; k <= hi; k++) { const c = bar.cells.get(k); buy.push(c ? Math.round(c[0]) : 0); sell.push(c ? Math.round(c[1]) : 0); }
    out.push([t, bar.minutes, lo, buy, sell]);
  }
  json(200, { coin, fine, step: step > 0 ? step : fine, source: 'Binance USD-M aggTrades', spans, bars: out });
}

function dispatch(req, res) {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
  if (!admit(req)) return fail(res,403);
  const url = safePath(req);
  if (!url) return fail(res,400);
  if (!['GET','HEAD','POST'].includes(req.method)) return fail(res,405);
  if (req.method !== 'POST' && (req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0)) return fail(res,400);
  if (req.method === 'POST' && !url.pathname.startsWith('/ali-relay/h/')) return fail(res,405);
  const p = url.pathname;
  if (p === '/ali-relay/ping') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify({ relay: 1, ...stats, uptimeS: Math.round((Date.now() - stats.started) / 1000) })); return; }
  if (p.startsWith('/ali-relay/h/')) { stats.http++; return relayHttp(req, res, p.slice('/ali-relay/h'.length) + url.search); }
  if (req.method === 'POST') return fail(res,405);
  if (p.startsWith('/ali-history/')) { serveHistory(req, res, p.slice('/ali-history'.length)); return; }
  const fp = /^\/ali-fp\/v1\/([a-z0-9]{1,15})$/.exec(p);
  if (fp) { try { serveFootprint(req, res, fp[1], url.searchParams); } catch (e) { log('footprint archive:', e?.message); res.writeHead(500); res.end(); } return; }
  // The Liquidity layers: the MarketLens L4 aggregate (tools/ali/ml-l4.mjs) and the layers' history (tools/ali/hl-hist.mjs).
  const ml = /^\/ali-hl\/ml\/([A-Z0-9]{2,12})\.json$/.exec(p);
  if (ml) {
    const file = path.join(HL_DIR, 'ml', `${ml[1]}.json`);
    if (!inside(HL_DIR, file)) return fail(res,404);
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}'); return; }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(buf);
    });
    return;
  }
  const lh = /^\/ali-hl\/hist\/([A-Z0-9]{2,12})\.json$/.exec(p);
  if (lh) {
    let out = null; try { out = liquidityHistory(HL_DIR, lh[1], Number(url.searchParams.get('hours') ?? 48), url.searchParams.get('wallets') === 'profitable' ? 'profitable' : 'all', Number(url.searchParams.get('dt') ?? 0)); } catch (e) { log('liquidity history:', e?.message); }
    const body = JSON.stringify(out ?? {}), gz = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    res.writeHead(out ? 200 : 404, { 'content-type': 'application/json', 'cache-control': 'no-store', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    res.end(gz ? zlib.gzipSync(body) : body);
    return;
  }
  const hl = /^\/ali-hl\/([A-Z0-9]{2,12})\.json$/.exec(p);
  if (hl && symbols.has(hl[1])) {
    const file = path.join(HL_DIR, `${hl[1]}.json`);
    if (!inside(HL_DIR, file)) return fail(res,404);
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}'); return; }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(buf);
    });
    return;
  }
  if (p.startsWith('/ali-hl/')) return fail(res,404);
  if (p.startsWith('/api/')) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('no legacy server here'); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  serveStatic(req, res, p);
}
const server = http.createServer({ requestTimeout: 20000, headersTimeout: 10000 }, (req,res) => {
  try { Promise.resolve(dispatch(req,res)).catch(() => fail(res,500)); }
  catch { fail(res,400); }
});
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  try {
    const url = safePath(req);
    if (!url || !admit(req,true) || !url.pathname.startsWith('/ali-relay/w/')) return refuse(socket);
    relaySocket(req,socket,head,url.pathname.slice('/ali-relay/w'.length) + url.search);
  } catch { socket.destroy(); }
});
server.maxConnections = MAX_HTTP + MAX_WS + 64;
server.setTimeout(65000);
server.keepAliveTimeout = 5000;
server.listen(PORT, HOST, () => log(`Ali Charts server on http://${HOST}:${server.address().port} (dist ${DIST})`));
const stop = () => { log('stopping'); server.close(); for (const c of wss.clients) c.terminate(); setTimeout(() => process.exit(0), 500).unref(); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
