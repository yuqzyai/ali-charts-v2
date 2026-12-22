/**
 * Ali's fork: open every market the built-in non-crypto coins (XAU, NAS100, EURUSD) list, with the page's own connectors, and say per
 * market whether its book and trades arrive and at what price. `node build/tools/scripts/extra-markets-smoke.mjs [seconds] [coins]`.
 */
import { EXTRA_COINS } from '../src/shared/coins.ts';
import { browserVenues } from '../src/shared/venues.ts';
import type { BookConnector } from '../src/shared/connector.ts';

const seconds = Number(process.argv[2] ?? 30) || 30;
const wanted = (process.argv[3] ?? 'XAU,NAS100,EURUSD').split(',');
interface Row { coin: string; venue: string; book: BookConnector; trades: number; volume: number; lastPrice: number }
const rows: Row[] = [];
for (const coin of EXTRA_COINS.filter(c => wanted.includes(c.coin))) {
  for (const v of browserVenues(coin)) {
    if (!v.listed) continue;
    const made = v.make();
    const row: Row = { coin: coin.coin, venue: v.id, book: made.book, trades: 0, volume: 0, lastPrice: 0 };
    for (const c of [made.book, ...made.feeds]) {
      c.onTrade = t => { row.trades++; row.volume += t.amount; row.lastPrice = t.price; };
      c.start();
    }
    rows.push(row);
  }
}
await new Promise(r => setTimeout(r, seconds * 1000));
const fmt = (n: number): string => Number.isFinite(n) && n > 0 ? Number(n.toPrecision(7)).toString() : '-';
console.log(`after ${seconds}s`);
for (const r of rows) {
  const s = r.book.status(), b = r.book.valued(Date.now());
  const bids = b?.bids.lo.length ?? 0, asks = b?.asks.lo.length ?? 0;
  const bestBid = b && bids ? Math.max(...b.bids.lo) : NaN, bestAsk = b && asks ? Math.min(...b.asks.lo) : NaN;
  const depthUsd = b ? [...b.bids.usd, ...b.asks.usd].reduce((a, x) => a + x, 0) : 0;
  console.log([r.coin.padEnd(7), r.book.instrumentId.padEnd(34), s.state.padEnd(10), `levels ${bids}/${asks}`.padEnd(16), `bid ${fmt(bestBid)} ask ${fmt(bestAsk)}`.padEnd(30), `book $${fmt(depthUsd)}`.padEnd(18), `trades ${r.trades} (${fmt(r.volume)} units, last ${fmt(r.lastPrice)})`, s.lastError ? `err: ${s.lastError}` : ''].join(' '));
}
for (const r of rows) r.book.stop();
process.exit(0);
