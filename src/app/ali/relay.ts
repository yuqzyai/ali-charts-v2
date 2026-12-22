/**
 * Ali Charts: every exchange request through the Mac. Served by `tools/ali/server.mjs`, the page (and its feeds worker) sends its REST
 * calls to `/ali-relay/h/<host>/<path>` and opens its sockets on `/ali-relay/w/<host>/<path>` of its own origin, so a phone only ever talks
 * to the Mac over Tailscale: a carrier that blocks or throttles an exchange, or a browser that refuses one, no longer matters. The relay is
 * used only where `/ali-relay/ping` answers (a plain file host or the Vite dev server does not), and `?relay=0` turns it off.
 */

/** The exchanges (and their data hosts) the relay forwards to; the server allows the same list. */
export const RELAY_HOSTS = /(^|\.)(binance\.com|binance\.us|binance\.vision|bybit\.com|okx\.com|bitget\.com|deribit\.com|hyperliquid\.xyz|kraken\.com|coinbase\.com|hbdm\.com|bitmex\.com|whitebit\.com|kucoin\.com|crypto\.com|mexc\.com|dydx\.trade|phemex\.com|asterdex\.com|bitstamp\.net|gateio\.ws|gate\.io|bitfinex\.com|hitbtc\.com|bitunix\.com|poloniex\.com|hiverust\.dev)$/;

/** The relayed address of an exchange URL, or null for any other address (left as it is). `origin` is the page's, e.g. https://mac:8443. */
export function relayUrl(url: string, origin: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (!RELAY_HOSTS.test(u.hostname)) return null;
  const host = u.port ? `${u.hostname}:${u.port}` : u.hostname;
  if (u.protocol === 'https:' || u.protocol === 'http:') return `${origin}/ali-relay/h/${host}${u.pathname}${u.search}`;
  if (u.protocol === 'wss:' || u.protocol === 'ws:') return `${origin.replace(/^http/, 'ws')}/ali-relay/w/${host}${u.pathname}${u.search}`;
  return null;
}

/** Whether this page is served with the relay (the Mac's server answers its ping with JSON). */
export async function relayAvailable(search: string = location.search): Promise<boolean> {
  const asked = new URLSearchParams(search).get('relay');
  if (asked === '0' || location.protocol === 'file:') return false;
  try {
    const r = await fetch('/ali-relay/ping', { cache: 'no-store', signal: AbortSignal.timeout(1_500) });
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return false;
    return (await r.json() as { relay?: unknown }).relay === 1;
  } catch { return false; }
}

const installed = new WeakSet<object>();
/** Sends this scope's exchange fetches and sockets through the relay at `origin` (the window or a worker; once per scope). */
export function installRelay(scope: typeof globalThis, origin: string): void {
  if (installed.has(scope)) return;
  installed.add(scope);
  const realFetch = scope.fetch.bind(scope);
  scope.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const to = relayUrl(url, origin);
    if (!to) return realFetch(input, init);
    if (typeof input === 'string' || input instanceof URL) return realFetch(to, { ...init, credentials: 'same-origin' });
    return realFetch(new Request(to, input), init);
  }) as typeof fetch;
  const Real = scope.WebSocket;
  if (!Real) return;
  class Relayed extends Real {
    constructor(url: string | URL, protocols?: string | string[]) {
      const href = typeof url === 'string' ? url : url.href;
      super(relayUrl(href, origin) ?? href, protocols);
    }
  }
  scope.WebSocket = Relayed as typeof WebSocket;
}
