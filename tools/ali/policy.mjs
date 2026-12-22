// Public data endpoints only. Do not derive server permissions from browser input.
import { isIP } from 'node:net';
const RELAY_HOSTS = /(^|\.)(binance\.com|binance\.us|binance\.vision|bybit\.com|okx\.com|bitget\.com|deribit\.com|hyperliquid\.xyz|kraken\.com|coinbase\.com|hbdm\.com|bitmex\.com|whitebit\.com|kucoin\.com|crypto\.com|mexc\.com|dydx\.trade|phemex\.com|asterdex\.com|bitstamp\.net|gateio\.ws|gate\.io|bitfinex\.com|hitbtc\.com|bitunix\.com|poloniex\.com|hiverust\.dev)$/;
export function destination(rest, socket, method) {
  if (rest.length > 8192 || /[\s\\#]/.test(rest)) return null;
  const parts = /^\/([a-z0-9.-]+)(?::([0-9]+))?(\/[^?]*)?(\?.*)?$/.exec(rest);
  if (!parts) return null;
  const [, host, port, path = '/'] = parts;
  if (port && port !== '443' && !(socket && port === '9443' && ['stream.binance.com','stream.binance.us'].includes(host))) return null;
  if (/\/\.{1,2}(\/|$)|%(?:2e|2f|5c|00|25)|\/\//i.test(path)) return null;
  if (!RELAY_HOSTS.test(host) || host.includes('..')) return null;
  if (socket) {
    if (method !== 'GET') return null;
  } else {
    if (path === '/') return null;
    const post = (host === 'api.hyperliquid.xyz' && path === '/info') ||
      (host === 'api.kucoin.com' && path === '/api/v1/bullet-public') ||
      (host === 'www.deribit.com' && /^\/api\/v2\/public\/[a-z_]+$/.test(path)) ||
      (host === 'plus.hiverust.dev' && path === '/v1/pass/renew');
    if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && post)) return null;
  }
  return new URL((socket ? 'wss:/' : 'https:/') + rest);
}
export function localPolicy(host, remote) {
  if (!remote && !['localhost','127.0.0.1','::1'].includes(host)) throw new Error('Use a loopback bind address with an authenticated private reverse proxy.');
  const proxy = remote ? new URL(remote) : null;
  if (proxy && (proxy.protocol !== 'https:' || proxy.origin !== remote || isIP(proxy.hostname) || proxy.host.includes('*'))) throw new Error('Expected one exact HTTPS origin without a trailing slash');
  return (req, socket = false) => {
    const {host: authority, origin, 'sec-fetch-site': site} = req.headers;
    const port = req.socket.localPort;
    const local = ['127.0.0.1','localhost','[::1]'].some(h => authority === h + ':' + port || (port === 80 && authority === h));
    // Serve preserves Host. The implicit exception is only for the documented private port.
    const fromLoopback = ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    const serve = !proxy && fromLoopback && /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net:8443$/i.test(authority);
    const proxied = serve || (!!proxy && authority === proxy.host);
    if (!local && !proxied) return false;
    if (site && !['same-origin','none'].includes(site)) return false;
    if (origin !== undefined) return origin === ((proxied ? 'https://' : 'http://') + authority);
    return !socket && ['GET','HEAD'].includes(req.method);
  };
}
export function safePath(req) {
  const raw = req.url;
  if (!raw?.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || raw.includes('#')) return null;
  try {
    const url = new URL(raw, 'http://localhost');
    const name = decodeURIComponent(url.pathname);
    if (/[\x00-\x1f\\:]/.test(name) || name.split('/').some(p => p.startsWith('.') || /[ .]$/.test(p))) return null;
    return url;
  } catch { return null; }
}
export const symbols = new Set('XAU XAG NAS100 SPX EURUSD WTI BTC ETH SOL HYPE'.split(' '));
export async function readBounded(stream, limit, signal) {
  const chunks = [];
  let bytes = 0;
  if (stream) for await (const value of stream) {
    signal.throwIfAborted();
    bytes += value.byteLength;
    if (bytes > limit) throw new RangeError('Body limit');
    chunks.push(value);
  }
  return Buffer.concat(chunks, bytes);
}
export function outputType(contentType, path) {
  const mime = (contentType ?? '').split(';')[0].trim().toLowerCase();
  if (/^application\/(?:json|[a-z0-9.-]+\+json)$/.test(mime)) return 'application/json';
  if (mime === 'text/plain') return mime;
  if (mime === 'application/octet-stream') return mime;
  if (/\.(bin|gz|zip|zst|br)$/.test(path) && ['application/zip','application/x-zip-compressed','application/octet-stream','application/gzip','application/zstd'].includes(mime)) return 'application/octet-stream';
  return null;
}
