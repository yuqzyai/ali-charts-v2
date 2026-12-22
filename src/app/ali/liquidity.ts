import type { LayerFrame } from './layers.ts';
import { amount } from './layers.ts';
import type { HlwFeed, HlwData } from './hl-wallets.ts';
import { HL_MARKETS } from './hl-wallets.ts';
import { currentCoin } from '../coin.ts';
import { price as fmtPrice } from '../format.ts';
import { fillRound, strokeRound, R, plateFill, plateEdge, plateText, plateInk } from '../round.ts';
import { prefs, setPrefs, LQ_SWEPT_FADE_MS, LQ_PRESETS, LQ_DEFAULTS, LQ_ALERT_PRESETS, type LqLayer, type LqPreset, type LqRange, type LqPrefs, type LqAlerts, type LqAlertPreset } from './prefs.ts';
import { h, btn, toggle, popover, sheet, checkbox, segmented, note } from './ui.ts';
import { isPhone } from '../device.ts';

/**
 * The Liquidity map (Ali, 2026-11-21, after MarketLens): four layers, each shown alone or together, each with a two-handle range (the low
 * handle hides small levels, the high one sets where the colour tops out) with named presets, Custom and number boxes.
 *  - Order Book: the resting book heatmap the page already draws (its threshold and contrast are this layer's range).
 *  - Stop Losses, Take Profits: Hyperliquid trigger orders. BTC: every wallet's, from MarketLens's L4 feed of its own Hyperliquid node
 *    (tools/ali/ml-l4.mjs on the Mac); other markets: the wallets the Hyperliquid recorder follows (tools/ali/hl-recorder.mjs,
 *    frontendOpenOrders). Drawn as heat over the time they rested (the recorded minutes) and, past the last minute, what rests now with the
 *    largest clusters named at the right edge.
 *  - Liquidations: open positions' liquidation prices (MarketLens: every BTC position; the recorder: followed wallets' clearinghouseState),
 *    the original LiquidityMapper stripe for BTC (HyperTracker's levels of every position) and the model estimate before any recording.
 * Executed liquidations (forced orders that happened) are the separate Liquidations indicator, marked with a flame.
 */

export interface LqLevel { px: number; usd: number; n: number; long: number; short: number }
export interface MlDoc {
  coin: string; source: string; updated: number; mid: number; step: number;
  counts: { orders: number; stops: number; takes: number; positions: number };
  fresh: Record<string, number>;
  sl: number[][]; tp: number[][]; liq: number[][];
  /** [bucket, bids usd, asks usd, orders, wallets, largest wallet's share, that wallet] */
  walls: (number | string)[][];
}
/** A time column of the history (`d` ms from `t`, the chart's timeframe): per price bucket the most that rested in it during the column. */
export interface LqHistRow { t: number; d?: number; mid: number; step: number; sl: number[][]; tp: number[][]; liq: number[][] }
export interface LqHist { coin: string; source: string; dt?: number; rows: LqHistRow[] }
type Kind = 'sl' | 'tp' | 'liq';

/** The MarketLens aggregate (BTC) and the layers' recorded history, polled while the Liquidity map is on. */
export class LqFeed {
  ml: MlDoc | null = null;
  hist: LqHist | null = null;
  #coin = ''; #timers: number[] = []; #wallets = ''; #tf = 0;
  constructor(private readonly changed: () => void) {}
  /** `tfMs`: the chart's timeframe, the history's column (asked for again when it changes). */
  sync(on: boolean, tfMs = 60_000): void {
    const coin = currentCoin().coin, wallets = prefs().lq.wallets;
    if (!on) { this.#stop(); this.#coin = ''; return; }
    if (this.#timers.length && coin === this.#coin && wallets === this.#wallets && tfMs === this.#tf) return;
    const keep = coin === this.#coin;
    this.#stop(); this.#coin = coin; this.#wallets = wallets; this.#tf = tfMs; if (!keep) { this.ml = null; this.hist = null; }
    if (!HL_MARKETS[coin]) { this.changed(); return; }
    const ml = async (): Promise<void> => {
      try { const r = await fetch(`./ali-hl/ml/${coin}.json`, { cache: 'no-store' }); const d = r.ok ? await r.json() as MlDoc : null; this.ml = d && Array.isArray(d.sl) && Date.now() - d.updated < 300_000 ? d : null; } catch { this.ml = null; }
      this.changed();
    };
    const hist = async (): Promise<void> => {
      const hours = tfMs <= 60_000 ? 24 : tfMs <= 300_000 ? 72 : tfMs <= 900_000 ? 168 : 720;
      try { const r = await fetch(`./ali-hl/hist/${coin}.json?hours=${hours}&wallets=${wallets}&dt=${tfMs}`, { cache: 'no-store' }); const d = r.ok ? await r.json() as LqHist : null; this.hist = d && Array.isArray(d.rows) && d.rows.length ? d : null; } catch { this.hist = null; }
      this.changed();
    };
    // MarketLens's free L4 feed is BTC's and HYPE's (tools/ali/ml-l4.mjs records BTC): no other coin is asked for it.
    const viaMl = coin === 'BTC' || coin === 'HYPE';
    if (viaMl) void ml(); void hist();
    this.#timers.push(window.setInterval(() => void hist(), 60_000));
    if (viaMl) this.#timers.push(window.setInterval(() => void ml(), 15_000));
  }
  #stop(): void { for (const t of this.#timers) window.clearInterval(t); this.#timers = []; }
}

// ---- what rests now -----------------------------------------------------------------------------------------------------------------

const niceStep = (x: number): number => { const e = Math.pow(10, Math.floor(Math.log10(x))); for (const m of [1, 2, 2.5, 5, 10]) if (m * e >= x) return m * e; return 10 * e; };
/** The Hyperliquid market's price minus the chart's (gold's xyz:GOLD sits a few dollars off): levels are moved by it, when it is small. */
export function basisShift(mid: number, chartPrice: number): number { return mid > 0 && chartPrice > 0 && Math.abs(chartPrice / mid - 1) < 0.02 ? chartPrice - mid : 0; }

export interface LqNow { step: number; levels: LqLevel[]; source: string; detail: string; updated: number; shift: number }
/** A kind's levels now by price bucket: MarketLens where it has the market (every wallet), else the recorder's followed wallets. */
export function lqNow(kind: Kind, feed: LqFeed, hlw: HlwFeed, chartPrice: number): LqNow | null {
  const ml = feed.ml;
  if (ml) {
    const shift = basisShift(ml.mid, chartPrice);
    const levels = ml[kind].map(e => ({ px: e[0]! * ml.step + shift, usd: e[1]!, n: e[2]!, long: e[3]!, short: e[4]! }));
    const n = kind === 'sl' ? ml.counts.stops : kind === 'tp' ? ml.counts.takes : ml.counts.positions;
    return { step: ml.step, levels, source: 'MarketLens L4 · every Hyperliquid wallet', detail: `${n.toLocaleString('en-US')} ${kind === 'liq' ? 'positions' : 'orders'}`, updated: ml.updated, shift };
  }
  const d: HlwData | null = hlw.data;
  if (!d || !d.levels.length) return null;
  const ref = d.mid > 0 ? d.mid : d.levels[0]!.px, step = niceStep(ref * 0.0005), shift = basisShift(d.mid, chartPrice), m = new Map<number, LqLevel>();
  const prof = prefs().lq.wallets === 'profitable';
  for (const l of d.levels) {
    if (l.k !== kind || !(l.px > 0) || (prof && !l.p)) continue;
    if (l.px < ref * 0.5 || l.px > ref * 2) continue;
    const i = Math.round(l.px / step), e = m.get(i) ?? { px: i * step + shift, usd: 0, n: 0, long: 0, short: 0 };
    e.usd += l.ntl; e.n++; if (l.side === 'L') e.long += l.ntl; else e.short += l.ntl; m.set(i, e);
  }
  const holders = prof ? d.wallets.profHolders : d.wallets.holders;
  return { step, levels: [...m.values()], source: `Hyperliquid recorder · ${prof ? 'profitable' : 'followed'} wallets`, detail: `${holders} wallets holding ${d.hl.replace('xyz:', '')}`, updated: d.updated, shift };
}

// ---- colours ------------------------------------------------------------------------------------------------------------------------

type Stops = readonly (readonly [number, readonly number[]])[];
// Each kind its own ramp, so the three read apart when shown together (Ali, 2026-11-22): stop losses red to orange, take profits violet to
// pink, liquidations viridis (blue, teal, green, yellow) as MarketLens draws them. Small is the dark end, the largest the bright one.
const RAMPS: Record<Kind, Stops> = {
  sl: [[0, [120, 28, 40]], [0.5, [222, 62, 48]], [1, [255, 170, 60]]],
  tp: [[0, [96, 40, 150]], [0.5, [186, 70, 210]], [1, [255, 140, 225]]],
  liq: [[0, [68, 1, 84]], [0.25, [59, 82, 139]], [0.5, [33, 145, 140]], [0.75, [94, 201, 98]], [1, [253, 231, 37]]],
};
/** A kind's ramp as a CSS gradient (the legend in the Liquidity pill and panel). */
export const lqRampCss = (k: Kind): string => `linear-gradient(90deg, ${RAMPS[k].map(([at, c]) => `rgb(${c[0]},${c[1]},${c[2]}) ${Math.round(at * 100)}%`).join(', ')})`;
export const LQ_COLOURS: Record<LqLayer, string> = { book: '#a78bfa', sl: '#e8553a', tp: '#c85ad8', liq: '#5ec962' };
export const LQ_NAMES: Record<LqLayer, string> = { book: 'Order Book', sl: 'Stop Losses', tp: 'Take Profits', liq: 'Liquidations' };
function ramp(stops: Stops, k: number): readonly number[] {
  let i = 1; while (i < stops.length - 1 && stops[i]![0] < k) i++;
  const [a, ca] = stops[i - 1]!, [b, cb] = stops[i]!, f = Math.max(0, Math.min(1, (k - a) / (b - a)));
  return [0, 1, 2].map(j => Math.round(ca[j]! + (cb[j]! - ca[j]!) * f));
}
const rgba = (c: readonly number[], a: number): string => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
/** The range as a filter and a colour position: null when the level is under the low handle. */
export function rangeK(usd: number, ref: number, r: { lo: number; hi: number }): number | null {
  if (!(ref > 0) || !(usd > 0)) return null;
  if (usd < ref * r.lo / 100) return null;
  return Math.min(1, usd / (ref * r.hi / 100));
}
const pct = (xs: number[], q: number): number => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))]!; };

// ---- the history as smooth lines ----------------------------------------------------------------------------------------------------

/**
 * A level through time: the cells of one price bucket followed from column to column (MarketLens's grid), drawn as one straight line at its
 * usual price whose colour follows its size. A cell a bucket or two off continues the line (a liquidation price drifts with funding and
 * margin), and a level missing for up to `gap` is bridged, so a level reads as one line, not dashes (Ali, 2026-11-22).
 */
interface Seg { px: number; ts: number[]; us: number[]; end: number; open: boolean; most: number; mid: number }
interface SegSet { key: string; segs: Seg[]; last: number; step: number }
const segCache = new Map<Kind, SegSet>();
function buildSegs(kind: Kind, hist: LqHist, step: number): SegSet {
  const rows = hist.rows, last = rows[rows.length - 1]!, key = `${hist.coin}|${hist.dt}|${rows.length}|${last.t}|${rows[0]!.t}|${step}`;
  const held = segCache.get(kind); if (held?.key === key) return held;
  const slot = hist.dt ?? last.d ?? 60_000, gap = Math.max(2 * slot, 30 * 60_000);
  type Live = { s: Seg; b: number; at: number; hits: Map<number, number> };
  const done: Live[] = []; let live: Live[] = [];
  const cells = new Map<number, number>();
  for (const row of rows) {
    cells.clear();
    for (const e of row[kind]) { const b = Math.round(e[0]! * row.step / step); cells.set(b, (cells.get(b) ?? 0) + e[1]!); }
    const d = row.d ?? slot, taken = new Set<number>(), next: Live[] = [];
    live.sort((a, b) => b.s.us[b.s.us.length - 1]! - a.s.us[a.s.us.length - 1]!);
    for (const l of live) {
      let hit: number | null = null;
      for (const db of [0, 1, -1, 2, -2]) { const b = l.b + db; if (cells.has(b) && !taken.has(b)) { hit = b; break; } }
      if (hit !== null) {
        const u = cells.get(hit)!; taken.add(hit); l.s.ts.push(row.t); l.s.us.push(u); l.s.end = row.t + d; l.at = row.t + d;
        l.hits.set(hit, (l.hits.get(hit) ?? 0) + u); l.b = hit; next.push(l);
      } else if (row.t - l.at > gap) done.push(l); else next.push(l);
    }
    for (const [b, u] of cells) if (!taken.has(b)) next.push({ s: { px: 0, ts: [row.t], us: [u], end: row.t + d, open: false, most: 0, mid: row.mid }, b, at: row.t + d, hits: new Map([[b, u]]) });
    live = next;
  }
  const lastEnd = last.t + (last.d ?? slot);
  for (const l of live) { if (l.at >= lastEnd) l.s.open = true; done.push(l); }
  const segs: Seg[] = [];
  for (const l of done) {
    // Its price: the bucket that held the most money over its life, so the line is straight.
    let bb = l.b, bu = -1; for (const [b, u] of l.hits) if (u > bu) { bu = u; bb = b; }
    l.s.px = bb * step; l.s.most = Math.max(...l.s.us);
    // A light smoothing of the size (three columns), so the colour changes gradually along the line.
    const u = l.s.us; if (u.length > 2) l.s.us = u.map((x, i) => (u[Math.max(0, i - 1)]! + 2 * x + u[Math.min(u.length - 1, i + 1)]!) / 4);
    segs.push(l.s);
  }
  const out = { key, segs, last: lastEnd, step };
  segCache.set(kind, out);
  return out;
}

/** Whether a candle between `from` and `to` traded through `px` (a level that ended there was swept, not closed). */
function reached(candles: readonly (readonly (number | undefined)[])[], tfMs: number, from: number, to: number, px: number): boolean {
  let lo = 0, hi = candles.length; while (lo < hi) { const m = (lo + hi) >> 1; if (candles[m]![0]! + tfMs <= from) lo = m + 1; else hi = m; }
  for (let i = lo; i < candles.length && candles[i]![0]! < to; i++) if (candles[i]![3]! <= px && candles[i]![2]! >= px) return true;
  return false;
}

/**
 * The colour position of a size, on a log scale as MarketLens's Classic view has it: `floor` (the low handle's share of the reference) is 0,
 * `top` (the high handle's) is 1; null under the floor. The same for the history and the levels now, so a level keeps its colour.
 */
export function logK(usd: number, floor: number, top: number): number | null {
  if (!(usd > 0) || !(top > 0) || usd < floor) return null;
  const lo = Math.max(floor, top / 1000);
  return usd <= lo ? 0 : Math.pow(Math.min(1, Math.log(usd / lo) / Math.log(top / lo)), 0.75);
}
const cellAlpha = (k: number): number => 0.3 + 0.7 * Math.pow(k, 0.8);

/** The reference a layer's handles are shares of: the 99th percentile of what is in view (history and now), so colour follows the zoom. */
function viewRef(kind: Kind, hist: LqHist | null, now: LqNow | null, v: { t0: number; t1: number; p0: number; p1: number }, shift: number): number {
  const xs: number[] = [], span = v.p1 - v.p0, lo = v.p0 - span * 0.25, hi = v.p1 + span * 0.25;
  for (const row of hist?.rows ?? []) {
    if (row.t + (row.d ?? 60_000) < v.t0 || row.t > v.t1) continue;
    for (const e of row[kind]) { const px = e[0]! * row.step + shift; if (px >= lo && px <= hi) xs.push(e[1]!); }
  }
  for (const l of now?.levels ?? []) if (l.px >= lo && l.px <= hi) xs.push(l.usd);
  if (xs.length < 4) for (const row of hist?.rows ?? []) for (const e of row[kind]) xs.push(e[1]!);
  const r = pct(xs, 0.99);
  // Rounded to steps of 1.25x so the image is not rebuilt on every small pan.
  return r > 0 ? Math.pow(1.25, Math.round(Math.log(r) / Math.log(1.25))) : 0;
}

/** The time the recorded history starts (the estimate is drawn only before it), or Infinity. */
export function historyStart(feed: LqFeed): number { return feed.hist?.rows[0]?.t ?? Infinity; }

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/**
 * A kind on the chart: its history as MarketLens's grid (each level from where it appeared to the candle that swept it), what rests now
 * carried from the last column to the right edge in the same colours, the profile of what rests now at the right edge, and the largest
 * clusters named. `profile` false leaves the right edge to another layer (the BTC stripe).
 */
export function paintKind(f: LayerFrame, kind: Kind, feed: LqFeed, hlw: HlwFeed, chartPrice: number, opts: { phase: 'under' | 'over'; carry: boolean; profile: boolean; slot: number; labels: boolean; carryTo?: number; candles?: readonly (readonly (number | undefined)[])[] }): LqNow | null {
  const { ctx, view: v, pw, ph } = f, lq = prefs().lq, r = lq.ranges[kind], now = lqNow(kind, feed, hlw, chartPrice);
  const shift = now?.shift ?? 0, tL = v.tOf(0, pw), tR = v.tOf(pw, pw);
  const ref = viewRef(kind, feed.hist, now, { t0: tL, t1: tR, p0: v.p0, p1: v.p1 }, shift);
  if (!(ref > 0)) return now;
  const floor = ref * r.lo / 100, top = ref * r.hi / 100, stops = RAMPS[kind];
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();
  const rows = feed.hist?.rows ?? [], baseStep = rows.length ? Math.min(...rows.map(x => x.step)) : 0;
  const pxPerPrice = ph / Math.max(1e-9, v.p1 - v.p0);
  // Zoomed out, buckets are merged (powers of two) until one is at least 2 px tall, so neighbouring levels do not stack into a block.
  let group = 1; while (baseStep * group * pxPerPrice < 2 && group < 512) group *= 2;
  const set = feed.hist && rows.length ? buildSegs(kind, feed.hist, baseStep * group) : null;
  const xLive = Math.max(0, v.xOf(Date.now(), pw)), right = opts.carryTo ?? pw;
  const lineW = Math.max(1, Math.min(2, Math.round(set ? set.step * pxPerPrice * 0.6 : 1)));
  const alphaOf = (k: number): number => 0.4 + 0.6 * k;
  const openPx: number[] = [];
  if (set && opts.phase === 'under') {
    const keep = lq.swept === 'keep', fade = lq.swept === 'fade';
    for (const s of set.segs) {
      // A level is drawn when its typical size (the mean over its life) clears the low handle: a level briefly that large is not one.
      const mean = s.us.reduce((a, b) => a + b, 0) / s.us.length, kMost = logK(Math.max(mean, s.most * 0.5), floor, top); if (kMost === null || logK(mean, floor, top) === null) continue;
      // A speckle (one column, not large) is left out: it is noise of the record, not a level.
      if (s.ts.length < 2 && !s.open && kMost < 0.6) continue;
      const px = s.px + shift, y = v.yOf(px, ph); if (y < -2 || y > ph + 2) continue;
      if (s.open) openPx.push(px);
      const t0 = s.ts[0]!, t1 = s.open ? Infinity : s.end;
      const xa = Math.max(-2, v.xOf(t0, pw)), xb = s.open && opts.carry ? right : Math.min(pw + 2, Number.isFinite(t1) ? v.xOf(t1, pw) : xLive);
      if (xb < 0 || xa > pw || xb - xa < 0.5) continue;
      const yy = Math.round(y - lineW / 2);
      // The colour along the line: at most 24 stops, from the smoothed sizes.
      const n = s.ts.length;
      if (n < 3) { const k = logK(s.us[n - 1]!, floor, top) ?? 0; ctx.fillStyle = rgba(ramp(stops, k), alphaOf(k)); }
      else {
        const g = ctx.createLinearGradient(xa, 0, Math.max(xa + 1, xb), 0), every = Math.max(1, Math.ceil(n / 24));
        for (let i = 0; i < n; i += every) {
          const x = v.xOf(s.ts[i]!, pw), f0 = Math.max(0, Math.min(1, (x - xa) / Math.max(1, xb - xa))), k = logK(s.us[i]!, floor, top) ?? 0;
          g.addColorStop(f0, rgba(ramp(stops, k), alphaOf(k)));
        }
        const k = logK(s.us[n - 1]!, floor, top) ?? 0; g.addColorStop(1, rgba(ramp(stops, k), alphaOf(k))); ctx.fillStyle = g;
      }
      ctx.fillRect(xa, yy, xb - xa, lineW);
      // Ended: swept when a candle traded through it as it went, else closed (it just stops).
      if (!s.open && lq.swept !== 'hide' && opts.candles && reached(opts.candles, f.tfMs, s.ts[n - 1]!, s.end + (feed.hist?.dt ?? f.tfMs), px - shift)) {
        const k = logK(s.us[n - 1]!, floor, top) ?? 0, c = ramp(stops, k), a = Math.min(0.5, alphaOf(k) * 0.4);
        const xe = v.xOf(s.end, pw), xf = keep ? xLive : Math.min(xLive, v.xOf(s.end + LQ_SWEPT_FADE_MS, pw));
        if (xf - xe > 1 && (keep || fade)) {
          if (keep) ctx.fillStyle = rgba(c, a * 0.6);
          else { const g = ctx.createLinearGradient(xe, 0, Math.max(xe + 1, v.xOf(s.end + LQ_SWEPT_FADE_MS, pw)), 0); g.addColorStop(0, rgba(c, a)); g.addColorStop(1, rgba(c, 0)); ctx.fillStyle = g; }
          ctx.fillRect(xe, Math.round(y - 0.5), xf - xe, 1);
        }
        ctx.fillStyle = rgba(c, Math.min(0.95, alphaOf(k))); ctx.fillRect(Math.round(xe) - 1, Math.round(y) - 2, 2, 4);
      }
    }
  }
  const xNow = set ? Math.min(xLive, Math.max(0, v.xOf(set.last, pw))) : xLive;
  ctx.globalAlpha = 1;
  if (now) {
    const shown = now.levels.map(l => ({ l, k: logK(l.usd, floor, top) })).filter((x): x is { l: LqLevel; k: number } => x.k !== null);
    // What rests now and is not already a line carried on from the history: from the live edge to the right edge, the same look.
    if (opts.phase === 'under' && opts.carry) {
      const near = Math.max(now.step, set ? set.step : 0) * 2.5;
      for (const { l, k } of shown) {
        const px = l.px + now.step / 2; if (openPx.some(p => Math.abs(p - px) <= near)) continue;
        const y = v.yOf(px, ph); if (y < -2 || y > ph + 2) continue;
        ctx.fillStyle = rgba(ramp(stops, k), alphaOf(k)); ctx.fillRect(xNow, Math.round(y - lineW / 2), Math.max(0, right - xNow), lineW);
      }
    }
    const cellPx = Math.max(1, now.step * pxPerPrice), rowPx = Math.min(cellPx, 3), rowDy = (cellPx - rowPx) / 2;
    if (opts.phase === 'over' && opts.profile) {
      // The right-edge profile: one lane per kind shown, side by side, longer for more money.
      const laneW = Math.min(f.phone ? 46 : 70, pw * 0.08), right = pw - opts.slot * (laneW + 4), most = Math.max(1, ...shown.map(x => x.l.usd));
      for (const { l, k } of shown) {
        const y = v.yOf(l.px + now.step / 2, ph) + rowDy; if (y > ph || y + rowPx < 0) continue;
        const w = Math.max(1.5, laneW * Math.sqrt(l.usd / most));
        ctx.fillStyle = rgba(ramp(stops, k), Math.max(0.55, cellAlpha(k))); ctx.fillRect(right - w, y, w, Math.max(1, rowPx - (rowPx > 3 ? 1 : 0)));
      }
      if (opts.labels) {
        ctx.font = `600 ${f.phone ? 9.5 : 10.5}px ${MONO}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
        const named = shown.filter(x => { const y = v.yOf(x.l.px, ph); return y > f.top + 22 && y < ph - 50; }).sort((a, b) => b.l.usd - a.l.usd).slice(0, f.phone ? 1 : 2), name = kind === 'sl' ? 'SL' : kind === 'tp' ? 'TP' : 'Liq';
        for (const { l } of named) {
          const cy = v.yOf(l.px, ph); if (cy < f.top + 22 || cy > ph - 50 || labelsTaken.length >= (f.phone ? 2 : 4) || labelsTaken.some(y => Math.abs(y - cy) < 20)) continue;
          labelsTaken.push(cy);
          const side = kind === 'liq' ? (l.long >= l.short ? ' longs' : ' shorts') : '';
          const text = `${name}${side} ${fmtPrice(l.px)} · $${amount(l.usd)}`, tw = ctx.measureText(text).width + 10, x = right - laneW - 6;
          ctx.fillStyle = plateFill(); fillRound(ctx, x - tw, cy - 8, tw, 16, R.label);
          ctx.strokeStyle = rgba(ramp(stops, 0.8), 0.55); ctx.lineWidth = 1; strokeRound(ctx, x - tw + 0.5, cy - 7.5, tw - 1, 15, R.label);
          ctx.fillStyle = plateInk(ramp(stops, 0.9)); ctx.fillText(text, x - 5, cy);
        }
      }
    }
  }
  ctx.restore();
  return now;
}
/** Labels placed this frame (kinds share them so none is printed over another). */
let labelsTaken: number[] = [];
export function beginFrame(): void { labelsTaken = []; }

/** The status chip under the chart: which layers stand on what data and how fresh. */
export function paintStatus(f: LayerFrame, parts: string[], warn: boolean): void {
  if (!parts.length) return;
  const { ctx, pw, ph } = f, text = parts.join('  ·  ');
  ctx.save(); ctx.font = `600 ${f.phone ? 9.5 : 10.5}px ${MONO}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const tw = Math.min(pw - 16, ctx.measureText(text).width + 14), x = pw - 8, y = ph - 46;
  ctx.fillStyle = plateFill(); fillRound(ctx, x - tw, y - 10, tw, 20, 10);
  ctx.strokeStyle = warn ? 'rgba(240,182,74,0.6)' : plateEdge(); ctx.lineWidth = 1; strokeRound(ctx, x - tw + 0.5, y - 9.5, tw - 1, 19, 9.5);
  ctx.fillStyle = warn ? plateInk([240, 182, 74]) : plateText(); ctx.fillText(text, x - 7, y, tw - 14);
  ctx.restore();
}

// ---- the walls' make-up (BTC, MarketLens L4) ----------------------------------------------------------------------------------------

export interface WallInfo { px: number; bids: number; asks: number; orders: number; wallets: number; topShare: number; top: string }
/** The recorded wall at a price (within a bucket), from the 40 largest book buckets near the price. */
export function wallAt(feed: LqFeed, price: number, chartPrice: number): WallInfo | null {
  const ml = feed.ml; if (!ml || !ml.walls.length) return null;
  const shift = basisShift(ml.mid, chartPrice);
  let best: WallInfo | null = null, bestD = Infinity;
  for (const w of ml.walls) {
    const px = (w[0] as number) * ml.step + shift, d = Math.abs(px - price);
    if (d <= ml.step * 0.75 && d < bestD) { bestD = d; best = { px, bids: w[1] as number, asks: w[2] as number, orders: w[3] as number, wallets: w[4] as number, topShare: w[5] as number, top: String(w[6]) }; }
  }
  return best;
}
export function paintWallCard(f: LayerFrame, w: WallInfo, x: number): void {
  const { ctx, view: v, ph, pw } = f, y = v.yOf(w.px, ph); if (y < 0 || y > ph) return;
  const usd = w.bids + w.asks, side = w.bids >= w.asks ? 'bids' : 'asks';
  const lines = [`Wall ${fmtPrice(w.px)} · $${amount(usd)} ${side}`, `${w.orders} orders · ${w.wallets} wallets`, `Largest wallet ${Math.round(w.topShare * 100)} % (${w.top})`];
  ctx.save(); ctx.font = `600 11px ${MONO}`; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
  const tw = Math.max(...lines.map(l => ctx.measureText(l).width)) + 18, th = lines.length * 15 + 14;
  // Left of the pointer and above the wall's line: the map's own hover box stands right of and below the pointer.
  let bx = x - tw - 14, by = y - th - 8; if (bx < 4) bx = Math.min(pw - tw - 4, x + 14); if (by < f.top + 4) by = y + 10;
  ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 12; ctx.fillStyle = 'rgba(18,18,22,0.95)'; fillRound(ctx, bx, by, tw, th, R.card); ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(167,139,250,0.55)'; ctx.lineWidth = 1; strokeRound(ctx, bx + 0.5, by + 0.5, tw - 1, th - 1, R.card);
  lines.forEach((l, i) => { ctx.fillStyle = i === 0 ? '#ececee' : 'rgba(200,200,210,0.85)'; ctx.fillText(l, bx + 9, by + 7 + i * 15); });
  ctx.strokeStyle = 'rgba(167,139,250,0.7)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(pw, Math.round(y) + 0.5); ctx.stroke();
  ctx.restore();
}

// ---- the range control --------------------------------------------------------------------------------------------------------------

export const LQ_PRESET_TEXT: Record<Exclude<LqPreset, 'custom'>, { name: string; text: string }> = {
  major: { name: 'Major only', text: 'Only the biggest clusters. The least noise.' },
  balanced: { name: 'Balanced', text: 'Notable clusters; the largest stand out.' },
  detail: { name: 'Every level', text: 'Small levels too, drawn brighter.' },
};

/**
 * Two handles on one track (MarketLens's): low hides levels under that share of the layer's reference size, high is where the colour tops
 * out. Number boxes beside it for exact values; dragging or typing makes the preset Custom.
 */
export function rangeSlider(value: LqRange, colour: string, set: (lo: number, hi: number) => void): HTMLElement {
  let lo = value.lo, hi = value.hi;
  const track = h('div', 'ai-lq-track'), fill = h('div', 'ai-lq-fill'), a = h('button', 'ai-lq-thumb lo'), b = h('button', 'ai-lq-thumb hi');
  a.type = b.type = 'button'; a.setAttribute('aria-label', 'Hide levels under'); b.setAttribute('aria-label', 'Colour tops out at');
  fill.style.background = `linear-gradient(90deg, color-mix(in srgb, ${colour} 25%, transparent), ${colour})`;
  track.append(fill, a, b);
  const num = (v: number, cls: string, on: (v: number) => void): HTMLInputElement => {
    const i = h('input', `ai-num ai-lq-num ${cls}`); i.type = 'number'; i.min = '0'; i.max = '100'; i.step = '1'; i.value = String(Math.round(v)); i.inputMode = 'numeric';
    i.onchange = () => { const x = Number(i.value); if (Number.isFinite(x)) on(x); };
    return i;
  };
  const loBox = num(lo, 'lo', x => apply(Math.max(0, Math.min(x, hi - 1)), hi)), hiBox = num(hi, 'hi', x => apply(lo, Math.min(100, Math.max(x, lo + 1))));
  const draw = (): void => { a.style.left = `${lo}%`; b.style.left = `${hi}%`; fill.style.left = `${lo}%`; fill.style.width = `${hi - lo}%`; loBox.value = String(Math.round(lo)); hiBox.value = String(Math.round(hi)); };
  const apply = (l: number, u: number): void => { lo = Math.round(l); hi = Math.round(u); draw(); set(lo, hi); };
  const drag = (thumb: HTMLElement, which: 'lo' | 'hi'): void => {
    thumb.addEventListener('pointerdown', e => {
      e.preventDefault(); thumb.setPointerCapture(e.pointerId); thumb.classList.add('drag');
      const move = (ev: PointerEvent): void => {
        const r = track.getBoundingClientRect(), x = Math.max(0, Math.min(100, (ev.clientX - r.left) / r.width * 100));
        if (which === 'lo') apply(Math.min(x, hi - 1), hi); else apply(lo, Math.max(x, lo + 1));
      };
      const up = (): void => { thumb.removeEventListener('pointermove', move); thumb.removeEventListener('pointerup', up); thumb.removeEventListener('pointercancel', up); thumb.classList.remove('drag'); };
      thumb.addEventListener('pointermove', move); thumb.addEventListener('pointerup', up); thumb.addEventListener('pointercancel', up);
    });
    thumb.addEventListener('keydown', e => {
      const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0; if (!d) return;
      e.preventDefault(); const k = e.shiftKey ? 10 : 1;
      if (which === 'lo') apply(Math.max(0, Math.min(lo + d * k, hi - 1)), hi); else apply(lo, Math.min(100, Math.max(hi + d * k, lo + 1)));
    });
  };
  drag(a, 'lo'); drag(b, 'hi');
  draw();
  return h('div', 'ai-lq-range', h('label', 'ai-lq-numw', h('small', '', 'Hide <'), loBox, h('small', '', '%')), track, h('label', 'ai-lq-numw', h('small', '', 'Top'), hiBox, h('small', '', '%')));
}

// ---- the selector -------------------------------------------------------------------------------------------------------------------

export interface LqDeps {
  /** The Order Book layer is the store's heatmap: its switch and its range (threshold, contrast). */
  book: { on: () => boolean; set: (on: boolean) => void; range: () => { lo: number; hi: number }; setRange: (lo: number, hi: number) => void };
  invalidate: () => void;
  coverage: (layer: LqLayer) => string;
}
export const layerOn = (l: LqLayer, d: LqDeps, p: LqPrefs = prefs().lq): boolean => l === 'book' ? d.book.on() : p[l];

/** The chart's "Liquidity" pill (top right of the plot): the layers that are on as dots, and the panel it opens. */
export class LqPill {
  readonly el = h('button', 'ai-lq-pill');
  constructor(private readonly d: LqDeps) {
    this.el.type = 'button';
    this.el.addEventListener('click', () => this.open());
    this.render();
  }
  render(): void {
    const p = prefs().lq;
    this.el.replaceChildren(h('span', 'ai-lq-pill-name', 'Liquidity'), ...(['book', 'sl', 'tp', 'liq'] as const).map(l => {
      const dot = h('i', `ai-lq-dot${layerOn(l, this.d, p) ? ' on' : ''}`); dot.style.setProperty('--c', LQ_COLOURS[l]); if (l !== 'book') dot.style.setProperty('--g', lqRampCss(l)); dot.title = LQ_NAMES[l]; return dot;
    }), h('span', 'ai-lq-caret', '▾'));
    this.el.setAttribute('aria-label', `Liquidity layers: ${(['book', 'sl', 'tp', 'liq'] as const).filter(l => layerOn(l, this.d, p)).map(l => LQ_NAMES[l]).join(', ') || 'none'}`);
  }
  open(): void {
    const build = (body: HTMLElement): void => { body.classList.add('ai-lq-panel'); this.#panel(body); };
    if (isPhone()) sheet('Liquidity', body => build(body), { cls: 'ai-lq-sheet' });
    else popover(this.el, card => build(card), 'below', 'ai-lq-pop');
  }
  #panel(body: HTMLElement): void {
    const d = this.d;
    const render = (): void => {
      const p = prefs().lq;
      body.replaceChildren(h('div', 'ai-lq-head', h('strong', '', 'Liquidity'), h('small', '', 'Each layer on its own or together')));
      for (const l of ['book', 'sl', 'tp', 'liq'] as const) {
        const on = layerOn(l, d, p), card = h('div', `ai-lq-layer${on ? ' on' : ''}`);
        const sw = toggle(on, v => { if (l === 'book') d.book.set(v); else setPrefs({ lq: { ...prefs().lq, [l]: v } }); d.invalidate(); this.render(); render(); }, LQ_NAMES[l]);
        const dot = h('i', `ai-lq-dot on${l !== 'book' ? ' ramp' : ''}`); dot.style.setProperty('--c', LQ_COLOURS[l]); if (l !== 'book') { dot.style.setProperty('--g', lqRampCss(l)); dot.title = `${LQ_NAMES[l]}: dark small, bright large`; }
        const solo = btn('ai-lq-solo', `Show ${LQ_NAMES[l]} alone`, () => {
          d.book.set(l === 'book'); setPrefs({ lq: { ...prefs().lq, sl: l === 'sl', tp: l === 'tp', liq: l === 'liq' } }); d.invalidate(); this.render(); render();
        }, 'Only');
        card.append(h('div', 'ai-lq-layer-head', dot, h('span', 'ai-lq-layer-name', LQ_NAMES[l]), h('small', 'ai-lq-cov', d.coverage(l)), solo, sw));
        if (on) {
          const r: LqRange = l === 'book' ? { ...d.book.range(), preset: presetOf(d.book.range()) } : p.ranges[l];
          const setRange = (lo: number, hi: number, preset: LqPreset): void => {
            if (l === 'book') d.book.setRange(lo, hi);
            else setPrefs({ lq: { ...prefs().lq, ranges: { ...prefs().lq.ranges, [l]: { preset, lo, hi } } } });
            d.invalidate();
          };
          const chips = h('div', 'ai-lq-presets'), say = h('p', 'ai-lq-say');
          const showChips = (cur: LqPreset): void => {
            chips.replaceChildren(...(['major', 'balanced', 'detail', 'custom'] as const).map(id => {
              const c = btn(`ai-lq-chip${id === cur ? ' on' : ''}`, id === 'custom' ? 'Custom' : LQ_PRESET_TEXT[id].name, () => {
                if (id !== 'custom') { setRange(LQ_PRESETS[id].lo, LQ_PRESETS[id].hi, id); render(); } else { setRange(r.lo, r.hi, 'custom'); showChips('custom'); }
              }, id === 'custom' ? 'Custom' : LQ_PRESET_TEXT[id].name);
              delete c.dataset.tip; return c;
            }));
            say.textContent = cur === 'custom' ? 'Custom: drag the handles or type the numbers.' : LQ_PRESET_TEXT[cur].text;
          };
          showChips(r.preset);
          card.append(chips, rangeSlider(r, LQ_COLOURS[l], (lo, hi) => { setRange(lo, hi, 'custom'); showChips('custom'); }), say);
        }
        body.append(card);
      }
      const opts = h('div', 'ai-lq-opts');
      opts.append(
        checkbox('Name the largest clusters', p.labels, v => { setPrefs({ lq: { ...prefs().lq, labels: v } }); d.invalidate(); }),
        h('div', 'ai-lq-wallets', h('small', '', 'Swept levels'), segmented([['hide', 'End'], ['fade', 'Fade'], ['keep', 'Keep']] as const, p.swept, v => { setPrefs({ lq: { ...prefs().lq, swept: v } }); d.invalidate(); render(); })),
        note(p.swept === 'hide' ? 'End: a level stops at the candle that swept it, as on MarketLens.' : p.swept === 'fade' ? 'Fade: a level stops at the candle that swept it and leaves a faint trail for 90 minutes, so you see where liquidity was taken.' : 'Keep: a swept level leaves a faint line to the live edge.'),
        checkbox('BTC: LiquidityMapper\'s Hyperliquid stripe for liquidations', p.stripe, v => { setPrefs({ lq: { ...prefs().lq, stripe: v } }); d.invalidate(); }),
        checkbox('Estimate liquidations where nothing was recorded (a model, not data)', p.estimate, v => { setPrefs({ lq: { ...prefs().lq, estimate: v } }); d.invalidate(); }),
        ...(currentCoin().coin === 'XAU' ? [checkbox('Gold: the 11-venue estimate, muted, under the recorded Hyperliquid levels (a model, not data)', p.estGold, v => { setPrefs({ lq: { ...prefs().lq, estGold: v } }); d.invalidate(); })] : []),
        h('div', 'ai-lq-wallets', h('small', '', 'Followed wallets (not BTC)'), segmented([['all', 'All'], ['profitable', 'Profitable']] as const, p.wallets, v => { setPrefs({ lq: { ...prefs().lq, wallets: v } }); d.invalidate(); })),
        note('Low handle: levels under that share of the layer\'s largest level are hidden. High handle: where the colour tops out; lower makes small levels brighter.'),
        btn('ai-lq-reset', 'Reset to defaults', () => { setPrefs({ lq: { ...LQ_DEFAULTS } }); d.book.setRange(LQ_PRESETS.balanced.lo, LQ_PRESETS.balanced.hi); d.invalidate(); this.render(); render(); }, 'Reset to defaults'));
      body.append(opts, alertsCard(() => { this.render(); }));
    };
    render();
  }
}
const presetOf = (r: { lo: number; hi: number }): LqPreset => (Object.keys(LQ_PRESETS) as Exclude<LqPreset, 'custom'>[]).find(k => LQ_PRESETS[k].lo === r.lo && LQ_PRESETS[k].hi === r.hi) ?? 'custom';

export const LQ_ALERT_TEXT: Record<Exclude<LqAlertPreset, 'custom'>, { name: string; text: string }> = {
  big: { name: 'Big only', text: 'Clusters of $25M+ within 0.3%, walls of $10M+ pulled. Rare.' },
  normal: { name: 'Normal', text: 'Clusters of $10M+ within 0.5%, walls of $5M+ pulled.' },
  sensitive: { name: 'Sensitive', text: 'Clusters of $3M+ within 0.75%, walls of $2M+ pulled. Frequent.' },
};

/**
 * The panel's Alerts card (lq-alerts.ts): on/off, presets with what each means, and Custom's number boxes (cluster size and distance, wall
 * size, wall pulls on/off). Amounts are BTC-sized, scaled for other coins as every size threshold is.
 */
function alertsCard(changed: () => void): HTMLElement {
  const card = h('div', 'ai-lq-layer ai-lq-alerts');
  const set = (patch: Partial<LqAlerts>): void => { setPrefs({ lq: { ...prefs().lq, alerts: { ...prefs().lq.alerts, ...patch } } }); changed(); draw(); };
  const draw = (): void => {
    const a = prefs().lq.alerts;
    card.classList.toggle('on', a.on);
    const sw = toggle(a.on, v => set({ on: v }), 'Liquidity alerts');
    const kids: (HTMLElement | null)[] = [h('div', 'ai-lq-layer-head', h('span', 'ai-lq-layer-name', 'Alerts'), h('small', 'ai-lq-cov', 'Near big SL / TP / liquidation clusters, big walls pulled (BTC)'), sw)];
    if (a.on) {
      const chips = h('div', 'ai-lq-presets', ...(['big', 'normal', 'sensitive', 'custom'] as const).map(id => {
        const c = btn(`ai-lq-chip${id === a.preset ? ' on' : ''}`, id === 'custom' ? 'Custom' : LQ_ALERT_TEXT[id].name, () => set(id === 'custom' ? { preset: 'custom' } : { preset: id, ...LQ_ALERT_PRESETS[id] }), id === 'custom' ? 'Custom' : LQ_ALERT_TEXT[id].name);
        delete c.dataset.tip; return c;
      }));
      const box = (label: string, value: number, unit: string, step: string, on: (v: number) => void): HTMLElement => {
        const i = h('input', 'ai-num ai-lq-num'); i.type = 'number'; i.step = step; i.min = '0'; i.value = String(value); i.inputMode = 'decimal';
        i.onchange = () => { const x = Number(i.value); if (Number.isFinite(x) && x > 0) on(x); };
        return h('label', 'ai-lq-numw', h('small', '', label), i, h('small', '', unit));
      };
      const nums = h('div', 'ai-lq-alert-nums',
        box('Cluster ≥ $', a.minUsd / 1e6, 'M', '0.5', v => set({ preset: 'custom', minUsd: v * 1e6 })),
        box('within', a.nearPct, '%', '0.05', v => set({ preset: 'custom', nearPct: v })),
        box('Wall ≥ $', a.pullUsd / 1e6, 'M', '0.5', v => set({ preset: 'custom', pullUsd: v * 1e6 })));
      kids.push(chips, nums,
        checkbox('Alert when a big wall is pulled before the price reaches it (BTC, MarketLens)', a.pulls, v => set({ pulls: v })),
        h('p', 'ai-lq-say', a.preset === 'custom' ? 'Custom: type the numbers. Amounts are for BTC; smaller coins scale them down.' : LQ_ALERT_TEXT[a.preset].text));
    }
    card.replaceChildren(...kids.filter((x): x is HTMLElement => !!x));
  };
  draw();
  return card;
}
