/**
 * Ali's shell: the 24 h figures of the watchlist and the header (last price, change, volume), read from Bitget's public USDT-futures tickers:
 * one request for every market (gold, the Nasdaq 100, the euro and the coins all list there), answered to any page (CORS *). The price on the
 * chart's own header is the page's live mark; this is only the day's change and volume beside it.
 */
export interface Ticker { last: number; open24h: number; change: number; volumeUsd: number; high24h: number; low24h: number }

/** The Bitget symbol of a coin of this page (its own names for the non-crypto markets; `${coin}USDT` for the coins). */
export function bitgetSymbol(coin: string): string {
  return ({ XAU: 'XAUUSDT', NAS100: 'NDX100USDT', EURUSD: 'EURUSDUSDT', XAG: 'XAGUSDT', GBPUSD: 'GBPUSDUSDT', USDJPY: 'USDJPYUSDT' } as Record<string, string>)[coin] ?? `${coin}USDT`;
}

const URL = 'https://api.bitget.com/api/v2/mix/market/tickers?productType=USDT-FUTURES';
const EVERY_MS = 5_000;

const num = (v: unknown): number => { const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN; return Number.isFinite(n) ? n : NaN; };

/** Reads the tickers every few seconds while the page is shown, and tells its listeners. */
export class Tickers {
  #by = new Map<string, Ticker>();
  #listeners = new Set<() => void>();
  #timer = 0;

  start(): void {
    if (this.#timer) return;
    const run = (): void => { if (document.visibilityState === 'visible') void this.#read(); };
    run();
    this.#timer = window.setInterval(run, EVERY_MS);
  }
  subscribe(listener: () => void): () => void { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
  of(coin: string): Ticker | null { return this.#by.get(bitgetSymbol(coin)) ?? null; }

  async #read(): Promise<void> {
    try {
      const response = await fetch(URL, { cache: 'no-store', signal: AbortSignal.timeout(6_000) });
      if (!response.ok) return;
      const body: unknown = await response.json();
      const data = body && typeof body === 'object' ? (body as { data?: unknown }).data : null;
      if (!Array.isArray(data)) return;
      for (const row of data) {
        if (!row || typeof row !== 'object') continue;
        const r = row as Record<string, unknown>, symbol = r.symbol;
        if (typeof symbol !== 'string') continue;
        const last = num(r.lastPr), open24h = num(r.open24h);
        if (!(last > 0)) continue;
        this.#by.set(symbol, { last, open24h, change: open24h > 0 ? last / open24h - 1 : num(r.change24h), volumeUsd: num(r.usdtVolume), high24h: num(r.high24h), low24h: num(r.low24h) });
      }
      for (const listener of this.#listeners) listener();
    } catch { /* offline or refused: the figures stay as they were */ }
  }
}
