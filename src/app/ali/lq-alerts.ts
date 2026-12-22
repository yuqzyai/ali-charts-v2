import { prefs } from './prefs.ts';
import { scaledUsd } from '../coin.ts';
import { price as fmtPrice } from '../format.ts';
import { amount } from './layers.ts';
import { lqNow, LQ_NAMES, type LqFeed } from './liquidity.ts';
import type { HlwFeed } from './hl-wallets.ts';

/**
 * Liquidity alerts (Ali, approved 2026-11-21): checked each time the Liquidity map's data comes (about every 15 s) on the coin on screen.
 *  - Near a cluster: the price within `nearPct` % of a stop-loss, take-profit or liquidation level of at least `minUsd` (each layer that is
 *    on). Once a cluster has fired it is quiet for 15 minutes, and again only after the price has gone twice as far away and come back.
 *  - A wall pulled (BTC, MarketLens): a book bucket of at least `pullUsd` within 2 % that lost most of it between two reads while the price
 *    stayed short of it (an order cancelled, not filled).
 * Fired through the page's alarms (`fire`: the chime, a toast, a notification where allowed, the log).
 */
const QUIET_MS = 15 * 60_000;
type Armed = { at: number; armed: boolean };

export class LqAlerter {
  #near = new Map<string, Armed>();
  #walls = new Map<number, number>();
  #wallsAt = 0;
  #coin = '';
  #primed = '';
  constructor(private readonly fire: (text: string, key: string, coin: string) => void) {}

  check(coin: string, feed: LqFeed, hlw: HlwFeed, price: number): void {
    const a = prefs().lq.alerts, lq = prefs().lq;
    if (coin !== this.#coin) { this.#coin = coin; this.#near.clear(); this.#walls.clear(); this.#wallsAt = 0; this.#primed = ''; }
    if (!a.on || !(price > 0)) { this.#primed = ''; return; }
    // The first look after the alerts are switched on, set anew or the coin changes only notes what is already near: an alert is for a
    // cluster the price comes to, not a list of everything around it (the first try fired thirty at once).
    const setting = `${a.minUsd}|${a.nearPct}|${lq.sl}|${lq.tp}|${lq.liq}`, quiet = this.#primed !== setting;
    this.#primed = setting;
    const fired: { usd: number; text: string; key: string }[] = [];
    const min = scaledUsd(a.minUsd), near = a.nearPct / 100, now = Date.now();
    for (const kind of (['sl', 'tp', 'liq'] as const)) {
      if (!lq[kind]) continue;
      const got = lqNow(kind, feed, hlw, price); if (!got) continue;
      for (const l of got.levels) {
        if (l.usd < min) continue;
        const dist = Math.abs(l.px / price - 1), key = `${coin}:${kind}:${Math.round(l.px / got.step)}`, held = this.#near.get(key);
        if (dist > near * 2) { if (held) held.armed = true; continue; }
        if (dist > near || (held && (!held.armed || now - held.at < QUIET_MS))) continue;
        this.#near.set(key, { at: now, armed: false });
        if (quiet) continue;
        const side = l.px > price ? 'above' : 'below';
        fired.push({ usd: l.usd, text: `${LQ_NAMES[kind]} cluster $${amount(l.usd)} at ${fmtPrice(Math.round(l.px / got.step) * got.step)} (${(dist * 100).toFixed(2)}% ${side})`, key: `lq:${key}` });
      }
    }
    // At most three at once, the largest first.
    for (const f of fired.sort((x, y) => y.usd - x.usd).slice(0, 3)) this.fire(f.text, f.key, coin);
    const ml = feed.ml;
    if (!a.pulls || !ml) return;
    if (ml.updated === this.#wallsAt) return;
    const next = new Map<number, number>(), pull = scaledUsd(a.pullUsd);
    // In Hyperliquid's prices (its mid), the walls' own; the 40 largest buckets within 5 % are all the feed lists, so a bucket gone from the
    // list counts as pulled only where a smaller one is still listed (else it may just have been outgrown).
    const mid = ml.mid > 0 ? ml.mid : price;
    let smallest = Infinity;
    for (const w of ml.walls) { const px = Number(w[0]) * ml.step, usd = Number(w[1]) + Number(w[2]); smallest = Math.min(smallest, usd); if (Math.abs(px / mid - 1) <= 0.02) next.set(px, usd); }
    if (this.#wallsAt && now - ml.updated < 120_000) {
      for (const [px, was] of this.#walls) {
        if (was < pull) continue;
        const listed = next.get(px);
        if (listed === undefined && smallest > was * 0.35) continue;
        const left = listed ?? 0;
        // Most of it gone while the price is still short of it (beyond the bucket by more than a step it was traded through).
        if (left > was * 0.35) continue;
        const reached = px > mid ? mid >= px - ml.step : mid <= px + ml.step;
        if (reached) continue;
        this.fire(`Wall pulled: $${amount(was - left)} ${px > mid ? 'ask' : 'bid'} at ${fmtPrice(px)} (${(Math.abs(px / mid - 1) * 100).toFixed(2)}% away)`, `lq:pull:${coin}:${px}`, coin);
      }
    }
    this.#walls = next; this.#wallsAt = ml.updated;
  }
}
