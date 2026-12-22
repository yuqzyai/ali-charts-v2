import type { AppState, CandleRow } from '../store.ts';
import { levelEdge, edgePts, pctText, seasOf, LV_MIN_P4, LV_SWAP, NEXT_SWAP, NEXT_MIN_SHARE, type LevelEdge } from './level-edge.ts';
import { originOf } from './of-origin.ts';
import { instOf, biasTag, cvdTag, bookTag, tagText, tagDetail, PASSED, type HitTag } from './backtest-tags.ts';
import type { Grouped } from '../panes/levels-data.ts';
import type { LayerFrame, LiqEstimate } from './layers.ts';
import { amount } from './layers.ts';
import { price as fmtPrice } from '../format.ts';
import { plateFill, plateText, plateInk } from '../round.ts';
import { TIMEFRAMES } from '../hub.ts';
import { prefs, setPrefs, OF_PRESETS, OF_DEFAULTS, OF_COUNTS, type OfPrefs, type OfCount } from './prefs.ts';
import type { HlwFeed } from './hl-wallets.ts';
import { dialog, h, row, section, note, checkRow, numberBox, presetPicker, segmented, type PresetChoice } from './ui.ts';

/**
 * Order Flow Analysis (Ali's request after phase 4): from the live merged book and every venue's taker trades, an estimate of the order-flow
 * bias with the reasons behind it, the buy- and sell-side liquidity levels near the price, a transparent score for each level being taken
 * out, and plain insights. Every number is a heuristic with its inputs shown: an estimate to weigh, not a signal to follow.
 */

/** What the engine reads: the heat pane's book and flow (HeatPane.aliBook / aliFlow / aliFlowIds). */
export interface OfSource {
  state: () => AppState;
  book: (step: number, p0: number, p1: number) => Grouped | null;
  flow: { get(id: string): { delta(a: number, b: number): number; gross(a: number, b: number): number; ownPrice(sec: number): number; span: { first: number; last: number } | null } | undefined };
  flowIds: () => string[];
  hl: HlwFeed;
  /** The liquidation map's estimate (HeatPane.aliLiqEstimate). */
  liq: () => LiqEstimate | null;
  /** MarketLens L4 (every Hyperliquid wallet; BTC, HYPE): liquidations and stops by bucket, [bucket, usd, n, of longs, of shorts]. */
  ml?: () => { mid: number; step: number; updated: number; sl: number[][]; liq: number[][] } | null;
  /** The chart coin's Binance USD-M symbol, for its klines (null: none listed). */
  symbol: () => string | null;
  /** Bar replay: the moment shown (pageNow) and whether a replay runs. In a replay nothing after the moment is read, and the live-only inputs
   * (the book, pulled walls, Hyperliquid wallets) are left out. */
  now?: () => number;
  replay?: () => boolean;
}

/** One input of a timeframe's bias: its reading (−1…1), its weight among the bar-made inputs (0 for the live book's, which are capped in points),
 * and `pts`: what it adds to the timeframe's edge, in percentage points (the row's breakdown shows these; they add up to the raw edge). */
export interface OfReason { name: string; value: string; score: number; weight: number; pts: number; text: string }
export interface OfLevel { px: number; lo: number; hi: number; side: 'above' | 'below'; total: number; src: { liq: number; book: number; hl: number }; chance: number; inputs: string;
  /**
   * The level's $ as shown (Ali, 2026-11-22: "BSL $759M vs SSL $56M, are these right?"): only recorded money resting in its band, on its side.
   * Above: shorts' liquidations and buy stops (Hyperliquid: every wallet from MarketLens L4 for BTC/HYPE, else the followed wallets) plus
   * the merged book's asks; below: longs' liquidations, sell stops and bids. The model estimate finds and ranks levels (`total`, `src.liq`)
   * but is not money anyone placed: it is never added to this.
   */
  real: number; realSrc: { liq: number; stops: number; book: number; every: boolean };
  /** How the level sits in the market structure: the higher timeframes' flow leaning toward it or away. */
  tag: string;
  /** When the level became active (ms): the start of the last candle that reached it (its origin swing), or the first candle loaded when none
   * did; and whether the live candle has already traded through it (taken: off the chart). */
  from: number; mitigated: boolean;
  /** The take-out chance per horizon (%), and the time for it to be reached half the time (ms). */
  p: Partial<Record<OfHorizon, number>>; eta: Partial<Record<OfHorizon, number>>;
  /** The take-out chance (level-edge.ts): `p4`, the fair 4h chance in % (distance, session volatility, momentum), is what the chart writes;
   * `share` the level's share of its side's estimated liquidations. */
  edge?: LevelEdge; p4: number; share: number; atPrice: boolean }
/** Heavy one-sided taker flow that did not move the price: sellers absorbed (bids held) or buyers absorbed (offers held). */
export interface OfAbsorption { who: 'Sellers' | 'Buyers'; px: number; usd: number; t: number; secs: number;
  /** The bar's volume against the window's median bar, and how one-sided its takers were (|buy − sell| / volume). */
  volX: number; share: number; tf: string }
/** One timeframe's bias: its window, score, confidence, how much of the window the recorded trades cover, and its reasons. */
/** A lean as Ali reads it (2026-11-21): under 5 % Neutral, 5 % to under 10 % slightly, 10 % and over the side. */
export type OfBias = 'Bullish' | 'Slightly bullish' | 'Neutral' | 'Slightly bearish' | 'Bearish';
export const OF_SLIGHT = 5, OF_CLEAR = 10;
/** The bias an edge (signed, −1…1) reads as; on its whole percent, so the figure shown and the word never disagree (4.6 % shows +5 % and reads slightly). */
export function biasOf(edge: number): OfBias {
  const pc = Math.round(Math.abs(edge) * 100);
  return pc < OF_SLIGHT ? 'Neutral' : edge > 0 ? (pc < OF_CLEAR ? 'Slightly bullish' : 'Bullish') : (pc < OF_CLEAR ? 'Slightly bearish' : 'Bearish');
}
/** An edge as a signed whole percent: +6 %, −12 %, 0 %. */
export const edgeText = (edge: number): string => { const pc = Math.round(Math.abs(edge) * 100); return `${pc === 0 ? '' : edge > 0 ? '+' : '−'}${pc} %`; };
/**
 * One timeframe's bias: its window, raw score (the weighted inputs, −1…1), its edge (the score against what is usual for this timeframe,
 * see `typicalOf`), the bias the edge reads as, how much of the window the recorded trades cover, and its reasons.
 */
export interface OfTf { id: string; label: string; winSec: number; score: number; edge: number; typical: number; typicalFrom: number; bias: OfBias; confidence: number; covered: number; reasons: OfReason[]; absorption: OfAbsorption[];
  /** The edge before smoothing (this read alone), and the smoothing's time constant (ms). */
  raw: number; tau: number;
  /** The backtested direction hit-rate when this timeframe's lean fired on this instrument (backtest-tags.ts), else null. */
  tag: HitTag | null }
export interface OfImbalance { bid: number; ask: number; ratio: number; side: 'bid' | 'ask' | 'even'; band: number; summary: string; detail: string[] }
export interface OfResult {
  at: number; bias: OfBias; score: number; confidence: number;
  /** Read in a bar replay, at its moment (live-only inputs left out). */
  replay?: boolean;
  /** The overall edge (the timeframes' edges, higher ones weighing more) and how many timeframes with data lean its way. */
  edge: number; agree: number; leaning: number;
  /** The primary timeframe's reasons (the chart's own timeframe), the six timeframes, and which one is primary. */
  reasons: OfReason[]; tfs: OfTf[]; primary: string;
  /** Drawn on the chart (the likeliest of each side, as many as the settings ask, the minor ones left out); `all`: every cluster scored,
   * likeliest first; `next`: the likely next target. */
  levels: OfLevel[]; all: OfLevel[]; next: OfLevel | null; insights: string[];
  absorption: OfAbsorption[]; imbalance: OfImbalance; calib: OfCalibration[];
  price: number; atr: number; reach: number; covered: number; pulls: { bid: number; ask: number };
  /** Backtested readings firing now (BTC's 15m taker flow and ±1 % book), and the instrument the hit-rates are for. */
  signals: HitTag[]; inst: 'BTC' | 'XAU' | null;
}

/** The timeframes the bias is read on, each over a window that suits it, and its weight in the overall summary (higher ones weigh more). */
export const OF_TFS: readonly { id: string; label: string; tfMs: number; winSec: number; weight: number }[] = [
  { id: '5m', label: '5m', tfMs: 300_000, winSec: 3_600, weight: 1 },
  { id: '15m', label: '15m', tfMs: 900_000, winSec: 3 * 3_600, weight: 1.5 },
  { id: '1h', label: '1h', tfMs: 3_600_000, winSec: 12 * 3_600, weight: 2 },
  { id: '4h', label: '4h', tfMs: 4 * 3_600_000, winSec: 2 * 86_400, weight: 3 },
  { id: '1d', label: '1D', tfMs: 86_400_000, winSec: 7 * 86_400, weight: 4 },
  { id: '1w', label: '1W', tfMs: 7 * 86_400_000, winSec: 28 * 86_400, weight: 5 },
];
/** The chart's timeframe as one of the six (a 1m chart reads as 5m, anything above a week as 1W). */
export function primaryTf(tfMs: number): (typeof OF_TFS)[number] {
  let best = OF_TFS[0]!;
  for (const t of OF_TFS) if (t.tfMs <= Math.max(tfMs, OF_TFS[0]!.tfMs)) best = t;
  return best;
}
const ago = (secs: number): string => secs < 90 ? `${Math.round(secs)} s ago` : secs < 5400 ? `${Math.round(secs / 60)} min ago` : secs < 172_800 ? `${(secs / 3600).toFixed(1)} h ago` : `${(secs / 86_400).toFixed(1)} d ago`;
const span = (secs: number): string => secs < 5400 ? `${Math.round(secs / 60)} min` : secs < 172_800 ? `${Math.round(secs / 3600)} h` : `${Math.round(secs / 86_400)} d`;

const clamp = (x: number, a = -1, b = 1): number => Math.max(a, Math.min(b, x));
const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));
const money = (x: number): string => `${x < 0 ? '−' : x > 0 ? '+' : ''}$${amount(Math.abs(x))}`;

/** A liquidity level held between reads (`OrderFlowEngine.#stick`): its steady price and span, smoothed size and chance, and whether it is shown. */
interface OfLvHeld { id: number; side: 'above' | 'below'; px: number; lo: number; hi: number; total: number; chance: number; p4: number; seen: number; at: number; weakSince: number | null; shown: boolean; lv: OfLevel }
/** A big resting level remembered between book reads, to see it pulled before the price got there (spoofing or simply cancelled). */
interface Wall { px: number; side: 'bid' | 'ask'; usd: number; seen: number; misses: number }

/** One kline as the multi-timeframe reading uses it: start, open, high, low, close, volume and taker-bought volume (coins). */
type Kl = [t: number, o: number, h: number, l: number, c: number, v: number, buy: number];
/** Binance USD-M klines of the chart's coin, per interval, read again when they are older than a bar or five minutes (through the Mac relay). */
const KL_INTERVALS: Record<string, { name: string; ms: number; limit: number }> = {
  '5m': { name: '5m', ms: 300_000, limit: 600 }, '15m': { name: '15m', ms: 900_000, limit: 700 }, '1h': { name: '1h', ms: 3_600_000, limit: 1000 },
  '4h': { name: '4h', ms: 14_400_000, limit: 1000 }, '1d': { name: '1d', ms: 86_400_000, limit: 600 }, '1w': { name: '1w', ms: 604_800_000, limit: 260 },
};
export class KlineCache {
  #rows = new Map<string, { at: number; rows: Kl[] }>(); #asked = new Map<string, number>();
  constructor(private readonly symbol: () => string | null) {}
  get(id: string): Kl[] | null {
    const sym = this.symbol(), iv = KL_INTERVALS[id]; if (!sym || !iv) return null;
    const key = `${sym}|${id}`, held = this.#rows.get(key), now = Date.now();
    const stale = !held || now - held.at > Math.min(iv.ms, 300_000);
    if (stale && now - (this.#asked.get(key) ?? 0) > 30_000) {
      this.#asked.set(key, now);
      void fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${iv.name}&limit=${iv.limit}`, { signal: AbortSignal.timeout(10_000) })
        .then(r => r.ok ? r.json() : null).then((j: unknown) => {
          if (!Array.isArray(j)) return;
          const rows: Kl[] = [];
          for (const x of j) if (Array.isArray(x)) { const k: Kl = [Number(x[0]), Number(x[1]), Number(x[2]), Number(x[3]), Number(x[4]), Number(x[5]), Number(x[9])]; if (k.every(Number.isFinite) && k[4] > 0) rows.push(k); }
          if (rows.length) this.#rows.set(key, { at: Date.now(), rows });
        }).catch(() => {});
    }
    return held?.rows ?? null;
  }
  #past = new Map<string, Kl[] | 'asking'>();
  /** In a replay: the klines closed by `at` (the held ones when they reach that far back, else one question ending at `at`, kept per stretch). */
  at(id: string, at: number): Kl[] | null {
    const sym = this.symbol(), iv = KL_INTERVALS[id]; if (!sym || !iv) return null;
    const live = this.get(id), closed = (rows: readonly Kl[]): Kl[] => rows.filter(k => k[0] + iv.ms <= at);
    if (live && live.length && live[0]![0] + iv.ms * 50 <= at) { const c = closed(live); if (c.length >= 20) return c; }
    // A stretch is a fifth of what one question holds, so stepping on asks again only every few hundred bars (the Mac's Binance weight).
    const stretch = iv.ms * Math.max(20, Math.floor(iv.limit / 5)), end = Math.ceil(at / stretch) * stretch, key = `${sym}|${id}|${end}`, held = this.#past.get(key);
    if (held === undefined) {
      if (this.#past.size > 60) this.#past.clear();
      this.#past.set(key, 'asking');
      void fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${iv.name}&limit=${iv.limit}&endTime=${end - 1}`, { signal: AbortSignal.timeout(10_000) })
        .then(r => r.ok ? r.json() : null).then((j: unknown) => {
          const rows: Kl[] = [];
          if (Array.isArray(j)) for (const x of j) if (Array.isArray(x)) { const k: Kl = [Number(x[0]), Number(x[1]), Number(x[2]), Number(x[3]), Number(x[4]), Number(x[5]), Number(x[9])]; if (k.every(Number.isFinite) && k[4] > 0) rows.push(k); }
          this.#past.set(key, rows);
        }).catch(() => this.#past.set(key, []));
      return null;
    }
    if (held === 'asking') return null;
    const c = closed(held); return c.length ? c : null;
  }
}

/** Binance's 5-minute open interest of the chart's coin, read every 5 min (one light call), for the levels' 4-h OI change. */
export class OiCache {
  #rows = new Map<string, { at: number; rows: [number, number][] }>(); #asked = new Map<string, number>();
  constructor(private readonly symbol: () => string | null) {}
  /** OI change over the 4 h before `at` (%), or null. In a replay `at` is the replay's moment (Binance keeps 30 days of it). */
  change4h(at: number, replay: boolean): number | null {
    const sym = this.symbol(); if (!sym) return null;
    const end = replay ? Math.ceil(at / 3_600_000) * 3_600_000 : 0, key = `${sym}|${end}`, held = this.#rows.get(key), now = Date.now();
    if ((!held || (!replay && now - held.at > 300_000)) && now - (this.#asked.get(key) ?? 0) > 60_000 && (!replay || now - at < 29 * 86_400_000)) {
      this.#asked.set(key, now); if (this.#rows.size > 30) this.#rows.clear();
      void fetch(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${sym}&period=5m&limit=80${replay ? `&endTime=${end}` : ''}`, { signal: AbortSignal.timeout(10_000) })
        .then(r => r.ok ? r.json() : null).then((j: unknown) => {
          if (!Array.isArray(j)) return;
          const rows: [number, number][] = [];
          for (const x of j as { timestamp?: unknown; sumOpenInterest?: unknown }[]) { const t = Number(x.timestamp), v = Number(x.sumOpenInterest); if (t > 0 && v > 0) rows.push([t, v]); }
          rows.sort((a, b) => a[0] - b[0]); if (rows.length) this.#rows.set(key, { at: Date.now(), rows });
        }).catch(() => {});
    }
    const rows = held?.rows.filter(r => r[0] <= at) ?? []; if (rows.length < 2) return null;
    const last = rows[rows.length - 1]!, then = [...rows].reverse().find(r => r[0] <= last[0] - 4 * 3_600_000 + 300_000);
    return then && at - last[0] < 1_800_000 ? (last[1] / then[1] - 1) * 100 : null;
  }
}

const SQRT2 = Math.SQRT2;
/** The standard normal distribution function (Abramowitz–Stegun 7.1.26, error under 1.5e-7). */
function phi(z: number): number {
  const x = Math.abs(z) / SQRT2, t = 1 / (1 + 0.3275911 * x);
  const e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + e) : 0.5 * (1 - e);
}
/** The chance a driftless random walk touches a level `z` of its horizon's standard deviations away within the horizon (reflection principle). */
const touch = (z: number): number => Math.min(1, 2 * (1 - phi(Math.max(0, z))));

/** The horizons a level's take-out chance is given for, each read from the bars and the timeframe bias below it. */
export const OF_HORIZONS: readonly { id: OfHorizon; label: string; ms: number; bar: string; flowTf: string; weight: number }[] = [
  { id: '1h', label: '1h', ms: 3_600_000, bar: '5m', flowTf: '15m', weight: 1 },
  { id: '4h', label: '4h', ms: 14_400_000, bar: '15m', flowTf: '1h', weight: 2 },
  { id: '1d', label: '1D', ms: 86_400_000, bar: '1h', flowTf: '4h', weight: 3 },
  { id: '1w', label: '1W', ms: 604_800_000, bar: '4h', flowTf: '1d', weight: 4 },
];
/** The higher timeframes whose flow sets a level's structure tag, and their weights. */
const HTF_W: Record<string, number> = { '4h': 1, '1d': 1.5, '1w': 2 };
export type OfHorizon = '1h' | '4h' | '1d' | '1w';

/**
 * A horizon's calibration from the coin's own bars: over every start in the history, how often the price touched a level `z` standard
 * deviations away within the horizon, against the random-walk model, with and without the prior window's taker flow leaning toward it.
 * The fit gives a scale on z (fat tails, mean reversion) and the flow's pull (k: how many standard deviations a full bias moves the level).
 */
export interface OfCalibration { horizon: OfHorizon; samples: number; scale: number; k: number; rows: { z: number; model: number; seen: number }[] }
function calibrate(kl: Kl[], barMs: number, horizonMs: number, flowBars: number): OfCalibration | null {
  const hb = Math.max(1, Math.round(horizonMs / barMs)); if (kl.length < hb + flowBars + 60) return null;
  const rets: number[] = []; for (let i = 1; i < kl.length; i++) rets.push(Math.log(kl[i]![4] / kl[i - 1]![4]));
  const sdBar = Math.sqrt(rets.reduce((a, r) => a + r * r, 0) / rets.length) || 1e-9, sdH = sdBar * Math.sqrt(hb);
  const zs = [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3];
  // For each start: the highest and lowest of the next `hb` bars in z, and the prior window's flow (taker delta / volume).
  const obs: { up: number; dn: number; f: number }[] = [];
  for (let i = flowBars; i + hb < kl.length; i += Math.max(1, Math.floor(hb / 4))) {
    const c0 = kl[i]![4]; let hi = -Infinity, lo = Infinity, d = 0, v = 0;
    for (let j = i + 1; j <= i + hb; j++) { hi = Math.max(hi, kl[j]![2]); lo = Math.min(lo, kl[j]![3]); }
    for (let j = i - flowBars + 1; j <= i; j++) { d += 2 * kl[j]![6] - kl[j]![5]; v += kl[j]![5]; }
    obs.push({ up: Math.log(hi / c0) / sdH, dn: Math.log(c0 / lo) / sdH, f: v > 0 ? clamp(d / v * 4) : 0 });
  }
  if (obs.length < 30) return null;
  let best = { e: Infinity, scale: 1, k: 0 };
  for (let scale = 0.6; scale <= 1.61; scale += 0.05) for (let k = 0; k <= 0.81; k += 0.1) {
    let e = 0;
    for (const z of zs) {
      let seen = 0, model = 0;
      for (const o of obs) { seen += (o.up >= z ? 1 : 0) + (o.dn >= z ? 1 : 0); model += touch(z * scale - k * o.f) + touch(z * scale + k * o.f); }
      e += (seen - model) ** 2 / (obs.length * 2) ** 2;
    }
    if (e < best.e) best = { e, scale, k };
  }
  const rows = zs.map(z => {
    let seen = 0, model = 0;
    for (const o of obs) { seen += (o.up >= z ? 1 : 0) + (o.dn >= z ? 1 : 0); model += touch(z * best.scale - best.k * o.f) + touch(z * best.scale + best.k * o.f); }
    return { z, model: model / (obs.length * 2), seen: seen / (obs.length * 2) };
  });
  return { horizon: '1h', samples: obs.length, scale: best.scale, k: best.k, rows };
}

/**
 * The bar-made inputs' weights: price trend, CVD trend, absorption, delta divergence (they add up to 1). Audit 2026-11-21 on Binance 5m klines
 * (May–Nov 2026, BTC and gold, 5m to 1D): none of the four predicts the next four bars' return out of sample (|correlation| under 0.05 on
 * 5m–1h, signs changing between halves), so they are not fitted to returns; the bias says who is in control now. Price and taker flow carry
 * it equally, the two contrarian reads (absorption, divergence) less. Before, price itself was not an input at all and the live book's two
 * inputs, scaled by a usual lean measured without them, could alone move a row by up to 11 points: Bearish while price rose.
 */
const BAR_W = { trend: 0.35, cvd: 0.35, abs: 0.15, div: 0.15 } as const;
/**
 * Each input's usual size on a timeframe (mean |reading| over its history): the inputs live on very different scales (on BTC 4h the price
 * trend's mean is 0.67, the CVD trend's 0.08), so each is read against its own usual size (capped at 3×) before the weights apply, which
 * makes "35 % each" mean equal say. The floors keep a rare input (divergence, absorption on 1D) from being blown up.
 */
export interface OfScales { ps: number; cvd: number; abs: number; div: number }
const SCALE_FLOOR: OfScales = { ps: 0.2, cvd: 0.03, abs: 0.1, div: 0.1 };
/** Where history cannot be read: the usual sizes measured on BTC and gold (May–Nov 2026, the two averaged). */
const SCALE_FALLBACK: Record<string, OfScales> = {
  '5m': { ps: 0.7, cvd: 0.36, abs: 0.13, div: 0.06 }, '15m': { ps: 0.66, cvd: 0.25, abs: 0.09, div: 0.04 }, '1h': { ps: 0.64, cvd: 0.14, abs: 0.04, div: 0.02 },
  '4h': { ps: 0.69, cvd: 0.08, abs: 0.01, div: 0 }, '1d': { ps: 0.65, cvd: 0.05, abs: 0, div: 0 }, '1w': { ps: 0.65, cvd: 0.03, abs: 0, div: 0 } };
const norm = (x: number, k: keyof OfScales, sc: OfScales): number => clamp(x / Math.max(SCALE_FLOOR[k], sc[k]), -3, 3);
const barScore = (x: OfScales, sc: OfScales): number => BAR_W.trend * norm(x.ps, 'ps', sc) + BAR_W.cvd * norm(x.cvd, 'cvd', sc) + BAR_W.abs * norm(x.abs, 'abs', sc) + BAR_W.div * norm(x.div, 'div', sc);
/** The live book's inputs in edge points at most (not in any history, and orders can be pulled): a nudge on the short timeframes, nothing above 1h. */
function liveCaps(winSec: number): { book: number; pulls: number } { return winSec <= 3 * 3600 ? { book: 1.5, pulls: 1 } : winSec <= 12 * 3600 ? { book: 0.75, pulls: 0.5 } : { book: 0, pulls: 0 }; }
/** Each timeframe's smoothing (an exponential average of its edge over about a quarter of its bar, at most a day): a 4h row does not jump with one minute. */
const TAU_MS: Record<string, number> = { '5m': 75_000, '15m': 225_000, '1h': 900_000, '4h': 3_600_000, '1d': 21_600_000, '1w': 86_400_000 };
/** A label changes only once the edge is this far past the threshold it crosses (hysteresis: no flicker at 4.9 / 5.1 %). */
export const OF_HYST = 0.015;
/** The bias with hysteresis: `prev` kept while the edge stays within its band widened by OF_HYST. */
export function heldBias(prev: OfBias | null | undefined, edge: number): OfBias {
  const now = biasOf(edge); if (!prev || prev === now) return now;
  const S = OF_SLIGHT / 100, C = OF_CLEAR / 100, m = OF_HYST;
  const band: Record<OfBias, [number, number]> = { 'Bearish': [-Infinity, -C], 'Slightly bearish': [-C, -S], 'Neutral': [-S, S], 'Slightly bullish': [S, C], 'Bullish': [C, Infinity] };
  const [lo, hi] = band[prev];
  return edge >= lo - m && edge <= hi + m ? prev : now;
}
/** A timeframe's bar-made inputs over `bars` (its window) with `sub` (the last 60 bars) for the typical bar's range. */
function klParts(bars: readonly Kl[], sub: readonly Kl[], price: number, nBars: number): { delta: number; gross: number; dp: number; ps: number; cvd: number; div: number; abs: number; absorption: OfAbsorption[] } {
  let delta = 0, gross = 0;
  for (const k of bars) { delta += (2 * k[6] - k[5]) * k[4]; gross += k[5] * k[4]; }
  const p0 = bars[0]?.[1] ?? 0, dp = p0 ? price - p0 : 0;
  const barMove = sub.length ? sub.reduce((a, k) => a + (k[2] - k[3]), 0) / sub.length : 0;
  const reachT = barMove * Math.sqrt(Math.max(1, nBars) / 4);
  const cvd = gross > 0 ? clamp(delta / gross * 4) : 0, ps = reachT > 0 ? clamp(dp / reachT) : 0;
  const div = Math.abs(ps) > 0.25 && Math.abs(cvd) > 0.2 && Math.sign(ps) !== Math.sign(cvd) ? -Math.sign(ps) * Math.min(1, (Math.abs(ps) + Math.abs(cvd)) / 2) : 0;
  // Absorption: a bar of heavy one-sided taker flow whose price did not go its way (sellers absorbed: bids held; buyers absorbed: offers held).
  const vols = bars.map(k => k[5]).sort((x, y) => x - y), heavy = vols[Math.floor(vols.length * 0.75)] ?? Infinity, medV = vols[Math.floor(vols.length / 2)] ?? 0;
  let abs = 0; const absorption: OfAbsorption[] = [];
  for (const k of bars) {
    const d = 2 * k[6] - k[5]; if (k[5] < heavy || !(k[5] > 0) || Math.abs(d) / k[5] < 0.12) continue;
    const mv = k[4] - k[1], range = Math.max(1e-9, k[2] - k[3]);
    if (Math.sign(mv) !== Math.sign(d) || Math.abs(mv) < range * 0.2) {
      abs += d < 0 ? 0.3 : -0.3;
      absorption.push({ who: d < 0 ? 'Sellers' : 'Buyers', px: d < 0 ? k[3] + range * 0.25 : k[2] - range * 0.25, usd: Math.abs(d) * k[4], t: k[0], secs: 0, volX: medV > 0 ? k[5] / medV : 1, share: Math.abs(d) / k[5], tf: '' });
    }
  }
  return { delta, gross, dp, ps, cvd, div, abs: clamp(abs), absorption };
}
/**
 * How strongly a timeframe usually leans: the median size of its bar-made score over every window in its history (the live book and pulled
 * walls are not in the history, so they count as flat there). A longer window averages more trades, so its taker imbalance is naturally
 * smaller (BTC, 2026-11: a 1W window's median lean 1.4 %, a 5m one's 7 %); read against one fixed scale every higher timeframe would always
 * say Neutral. The edge is the score against this: the usual lean reads 5 % (where "slightly" starts), twice it 10 %.
 */
function typicalOf(kl: readonly Kl[], tfMs: number, winSec: number): { typical: number; samples: number; scales: OfScales } | null {
  const nb = Math.max(1, Math.round(winSec * 1000 / tfMs));
  const prs: OfScales[] = [];
  for (let e = Math.max(nb, 60); e <= kl.length; e += Math.max(1, Math.floor(nb / 3))) {
    const bars = kl.slice(e - nb, e), sub = kl.slice(Math.max(0, e - 60), e);
    prs.push(klParts(bars, sub, bars[bars.length - 1]![4], nb));
  }
  if (prs.length < 20) return null;
  const mean = (k: keyof OfScales): number => prs.reduce((a, x) => a + Math.abs(x[k]), 0) / prs.length;
  const scales: OfScales = { ps: mean('ps'), cvd: mean('cvd'), abs: mean('abs'), div: mean('div') };
  const xs = prs.map(x => Math.abs(barScore(x, scales))).sort((a, b) => a - b);
  return { typical: Math.max(0.005, xs[Math.floor(xs.length / 2)]!), samples: xs.length, scales };
}
/** Where a timeframe's history cannot be read (no Binance listing): the usual lean of the bar-made score, measured on BTC and gold (2026-11-21). */
const TYPICAL_FALLBACK: Record<string, number> = { '5m': 0.57, '15m': 0.56, '1h': 0.54, '4h': 0.56, '1d': 0.56, '1w': 0.56 };

export class OrderFlowEngine {
  result: OfResult | null = null;
  #walls = new Map<string, Wall>();
  #pulls: { t: number; side: 'bid' | 'ask'; px: number; usd: number }[] = [];
  #bookHist: { t: number; step: number; rows: Map<number, number> }[] = [];
  #calib = new Map<string, { at: number; c: OfCalibration | null }>();
  #typical = new Map<string, { at: number; v: { typical: number; samples: number; scales: OfScales } | null }>();
  /** Each timeframe's smoothed edge and held label, by symbol and timeframe (the overall one under `|all`). */
  #held = new Map<string, { at: number; edge: number; bias: OfBias; src: string }>();
  #lv: OfLvHeld[] = []; #lvSym = ''; #lvId = 1; #nextLv: number | null = null;
  #smooth(key: string, raw: number, tau: number, now: number, src = ''): { edge: number; bias: OfBias } {
    // Started again from this read when what it is read from changed (the klines arrived): the average does not crawl up from the first empty reads.
    const h0 = this.#held.get(key), h = h0 && h0.src === src ? h0 : undefined;
    const edge = h && now - h.at < tau * 20 ? h.edge + (1 - Math.exp(-Math.max(0, now - h.at) / tau)) * (raw - h.edge) : raw;
    const bias = heldBias(h?.bias, edge);
    this.#held.set(key, { at: now, edge, bias, src });
    return { edge, bias };
  }
  readonly klines: KlineCache; readonly oi: OiCache;
  constructor(private readonly src: OfSource) { this.klines = new KlineCache(src.symbol); this.oi = new OiCache(src.symbol); }

  /** Forget what was carried between reads (a replay started, stepped back or ended: what was held belongs to another moment). */
  reset(): void { this.#walls.clear(); this.#pulls = []; this.#bookHist = []; this.#held.clear(); this.#lv = []; this.#nextLv = null; this.#calib.clear(); this.#typical.clear(); this.#lastAt = 0; }
  #lastAt = 0;
  run(p: OfPrefs = prefs().of): OfResult | null {
    const s = this.src.state(), replay = this.src.replay?.() ?? false;
    const now = replay ? this.src.now?.() ?? Date.now() : Date.now(), nowSec = Math.floor(now / 1000);
    // A step back (or a replay that ended) reads from scratch: smoothing and sticky levels only carry forward in time.
    if (now < this.#lastAt || (this.result && !!this.result.replay !== replay)) this.reset();
    this.#lastAt = now;
    const price = s.mark.price || s.candles[s.candles.length - 1]?.[4] || 0;
    if (!(price > 0) || s.candles.length < 20) return this.result = null;
    const klinesOf = (id: string): Kl[] | null => replay ? this.klines.at(id, now) : this.klines.get(id);
    const book = (st: number, a: number, b: number): Grouped | null => replay ? null : this.src.book(st, a, b);
    const tfMs = TIMEFRAMES[s.timeframe] ?? 60_000, prim = primaryTf(tfMs);
    const atr = atrOf(s.candles, 14) || price * 0.002;
    // ---- the live taker flow (every venue added): the short timeframes' freshest seconds and the levels' aggression ----
    const ids = this.src.flowIds(), series = ids.map(id => this.src.flow.get(id)).filter(x => !!x);
    let first = Infinity; for (const f of series) if (f.span) first = Math.min(first, f.span.first);
    const sum = (a: number, b: number, k: 'delta' | 'gross'): number => series.reduce((acc, f) => acc + f[k](a, b), 0);
    const priceAt = (sec: number): number => { for (const f of series) { for (let k = 0; k < 120; k++) { const px = f.ownPrice(sec + k); if (px > 0) return px; } } return 0; };
    // ---- the book near the price (shared by every timeframe) ----
    const band = price * p.band / 100, step = niceStep(band / 30);
    const g = book(step, price - band, price + band);
    let bid = 0, ask = 0; const bins: { px: number; bid: number; ask: number }[] = [];
    if (g) for (let i = 0; i < g.nBins; i++) {
      const px = (g.bin0 + i) * step; let b = 0, a = 0;
      for (const arr of g.bid) b += arr[i] ?? 0; for (const arr of g.ask) a += arr[i] ?? 0;
      if (px >= price - band && px <= price + band) { bid += b; ask += a; bins.push({ px, bid: b, ask: a }); }
    }
    const bookScore = bid + ask > 0 ? clamp((bid - ask) / (bid + ask) * 1.5) : 0;
    const sizes = bins.flatMap(b => [b.bid, b.ask]).filter(x => x > 0).sort((x, y) => x - y), med = sizes[Math.floor(sizes.length / 2)] ?? 0;
    if (p.spoof && med > 0) this.#trackWalls(bins, med, price, step, band, now);
    this.#pulls = this.#pulls.filter(x => now - x.t < 600_000);
    const pb = this.#pulls.filter(x => x.side === 'bid').length, pa = this.#pulls.filter(x => x.side === 'ask').length;
    const pullScore = p.spoof ? clamp((pa - pb) / 3) : 0;
    const imbalance = imbalanceOf(bid, ask, bins, p.band, price);
    // ---- backtested readings (backtest-tags.ts): BTC's 15m taker flow from the last three closed 5m klines, and its book within ±1 % ----
    const inst = instOf(this.src.symbol()), signals: HitTag[] = [];
    if (inst === 'BTC') {
      const k5c = (klinesOf('5m') ?? []).filter(k => k[0] + 300_000 <= now).slice(-3);
      const v = k5c.reduce((a, k) => a + k[5], 0), cvd15 = k5c.length === 3 && v > 0 ? k5c.reduce((a, k) => a + 2 * k[6] - k[5], 0) / v : null;
      const ct = cvdTag(inst, cvd15); if (ct) signals.push(ct);
      const st1 = niceStep(price * 0.01 / 40), g1 = book(st1, price * 0.99, price * 1.01);
      if (g1) { let b1 = 0, a1 = 0, farB = false, farA = false;
        for (let i = 0; i < g1.nBins; i++) { const px = (g1.bin0 + i) * st1; let b = 0, a = 0; for (const arr of g1.bid) b += arr[i] ?? 0; for (const arr of g1.ask) a += arr[i] ?? 0;
          if (px < price * 0.99 || px > price * 1.01) continue; b1 += b; a1 += a; if (b > 0 && px <= price * 0.992) farB = true; if (a > 0 && px >= price * 1.008) farA = true; }
        // only when the book reaches out to ±1 % on both sides (a shallow book would read a different ratio from the one measured)
        const bt = farB && farA && b1 > 0 && a1 > 0 ? bookTag(inst, Math.log(b1 / a1)) : null; if (bt) signals.push(bt); }
    }
    // ---- one timeframe's bias: from its own klines (taker buys against volume), the live flow standing in where there are none ----
    const tfBias = (t: (typeof OF_TFS)[number]): OfTf => {
      const kl = klinesOf(t.id);
      const winMs = t.winSec * 1000, from = now - winMs;
      let delta = 0, gross = 0, dp = 0, covered = 0, cvdScore = 0, div = 0, absScore = 0, ps = 0;
      let absorption: OfAbsorption[] = [];
      if (kl && kl.length) {
        const bars = kl.filter(k => k[0] + t.tfMs / 12 > from), pr = klParts(bars, kl.slice(-60), price, Math.max(1, Math.round(winMs / t.tfMs)));
        ({ delta, gross, dp } = pr); cvdScore = pr.cvd; div = pr.div; absScore = pr.abs; ps = pr.ps;
        absorption = pr.absorption.map(a => ({ ...a, secs: t.tfMs / 1000, tf: t.label }));
        covered = bars.length ? Math.min(t.winSec, (now - bars[0]![0]) / 1000) : 0;
      } else {
        const a = Math.max(nowSec - t.winSec, Number.isFinite(first) ? first : nowSec);
        delta = sum(a, nowSec, 'delta'); gross = sum(a, nowSec, 'gross'); const p0 = priceAt(a) || closeAt(s.candles, a * 1000); covered = nowSec - a;
        dp = p0 ? price - p0 : 0;
        const reachT = atr * Math.sqrt(Math.max(1, winMs / t.tfMs) / 4);
        cvdScore = gross > 0 ? clamp(delta / gross * 4) : 0;
        const priceScore = clamp(dp / Math.max(1e-9, reachT)); ps = priceScore;
        div = Math.abs(priceScore) > 0.25 && Math.abs(cvdScore) > 0.2 && Math.sign(priceScore) !== Math.sign(cvdScore) ? -Math.sign(priceScore) * Math.min(1, (Math.abs(priceScore) + Math.abs(cvdScore)) / 2) : 0;
      }
      // The edge: the bar-made score against this timeframe's usual lean (read again every 30 min; the usual lean reads 5 %), shrunk where the
      // trades cover less than half the window; plus the live book's capped points; then smoothed and labelled with hysteresis.
      const cov = Math.min(1, covered / (t.winSec * 0.5));
      const tk = `${this.src.symbol()}|${t.id}`, th = this.#typical.get(tk);
      if (kl && kl.length && (!th || now - th.at > (replay ? 6 * 3_600_000 : 30 * 60_000))) this.#typical.set(tk, { at: now, v: typicalOf(kl, t.tfMs, t.winSec) });
      const typ = this.#typical.get(tk)?.v ?? null, typical = typ?.typical ?? TYPICAL_FALLBACK[t.id] ?? 0.56;
      const unit = OF_SLIGHT / typical * cov, caps = liveCaps(t.winSec), sc = typ?.scales ?? SCALE_FALLBACK[t.id] ?? SCALE_FALLBACK['1h']!;
      const reasons: OfReason[] = [
        { name: 'Price trend', value: dp ? `${dp >= 0 ? '+' : '−'}${fmtPrice(Math.abs(dp))}` : 'flat', score: ps, weight: BAR_W.trend, pts: BAR_W.trend * norm(ps, 'ps', sc) * unit, text: dp ? `Price ${dp >= 0 ? 'rose' : 'fell'} ${fmtPrice(Math.abs(dp))} over the last ${span(covered || t.winSec)}, ${Math.abs(ps) >= 1 ? 'a full' : `${Math.round(Math.abs(ps) * 100)} % of a`} typical move for the window.` : 'Price has not moved over the window.' },
        { name: 'CVD trend', value: gross > 0 ? `${money(delta)} of $${amount(gross)}` : 'no trades', score: cvdScore, weight: BAR_W.cvd, pts: BAR_W.cvd * norm(cvdScore, 'cvd', sc) * unit, text: gross > 0 ? `Taker ${delta >= 0 ? 'buyers' : 'sellers'} led by ${(Math.abs(delta) / gross * 100).toFixed(1)} % of the volume over the last ${span(covered)}.` : 'No trades recorded for this window yet.' },
        { name: 'Absorption', value: absorption.length ? `${absorption.filter(a => a.who === 'Sellers').length} sell · ${absorption.filter(a => a.who === 'Buyers').length} buy` : 'none', score: absScore, weight: BAR_W.abs, pts: BAR_W.abs * norm(absScore, 'abs', sc) * unit, text: absorption.length ? absText(absorption[absorption.length - 1]!, now) : 'No heavy one-sided flow was absorbed.' },
        { name: 'Delta divergence', value: div ? (div > 0 ? 'bullish' : 'bearish') : 'none', score: div, weight: BAR_W.div, pts: BAR_W.div * norm(div, 'div', sc) * unit, text: div ? `Price ${dp >= 0 ? 'rose' : 'fell'} ${fmtPrice(Math.abs(dp))} while takers ${delta >= 0 ? 'bought' : 'sold'}: the move lacks ${dp >= 0 ? 'buyers' : 'sellers'}.` : 'Price and CVD agree (or both are flat).' },
        { name: 'Book imbalance', value: replay ? 'live only' : bid + ask > 0 ? `bids ${(bid / Math.max(1, ask)).toFixed(2)}× asks` : 'no book', score: bookScore, weight: 0, pts: bookScore * caps.book, text: `${imbalance.summary}${caps.book ? ` Live book: at most ±${caps.book} points here.` : ' Not counted on this timeframe (the book is a snapshot; it says little about hours or days).'}` },
        { name: 'Pulled walls', value: replay ? 'live only' : p.spoof ? `${pb} bid · ${pa} ask (10 min)` : 'off', score: pullScore, weight: 0, pts: pullScore * caps.pulls, text: !p.spoof ? 'Switched off.' : `${pb + pa ? `Large ${pb >= pa ? 'bids' : 'asks'} vanished while still inside the watched band, before price reached them: that side may be weaker than the book shows.` : 'No large order was pulled before price reached it.'}${caps.pulls ? ` At most ±${caps.pulls} point here.` : ' Not counted on this timeframe.'}` },
      ];
      // The inputs' lean on the old −1…1 scale (a third of the normalised score), for the confidence and the levels' flow terms.
      const bs = barScore({ ps, cvd: cvdScore, abs: absScore, div }, sc), score = clamp(bs / 3);
      const tag = cov >= 1 ? biasTag(inst, t.id, bs / typical) : null;
      const active = reasons.filter(r => r.weight > 0 && Math.abs(r.score) > 0.1), agree = active.length ? active.filter(r => Math.sign(r.score) === Math.sign(score)).length / active.length : 0;
      const confidence = Math.round(clamp(Math.abs(score) * 1.8, 0, 1) * (0.4 + 0.6 * agree) * cov * 100);
      const raw = clamp(reasons.reduce((a, r) => a + r.pts, 0) / 100), tau = TAU_MS[t.id] ?? 600_000;
      const { edge, bias } = this.#smooth(tk, raw, tau, now, `${kl && kl.length ? 'kl' : 'flow'}|${typ ? 'typ' : 'fallback'}`);
      return { id: t.id, label: t.label, winSec: t.winSec, score, edge, raw, tau, typical, typicalFrom: typ?.samples ?? 0, bias, confidence, covered, reasons, absorption: absorption.slice(-6).reverse(), tag };
    };
    const tfs = OF_TFS.map(tfBias);
    const W = OF_TFS.reduce((a, t, i) => a + t.weight * Math.min(1, tfs[i]!.covered / (t.winSec * 0.5)), 0) || 1;
    const score = OF_TFS.reduce((a, t, i) => a + t.weight * Math.min(1, tfs[i]!.covered / (t.winSec * 0.5)) * tfs[i]!.score, 0) / W;
    // The overall edge: every timeframe's edge (each already shrunk by its coverage), the higher ones weighing more.
    const WE = OF_TFS.reduce((a, t) => a + t.weight, 0), edge = OF_TFS.reduce((a, t, i) => a + t.weight * tfs[i]!.edge, 0) / WE;
    const overall = this.#smooth(`${this.src.symbol()}|all`, edge, 1, now);
    const withData = tfs.filter(t => t.covered > 0), leaning = withData.filter(t => t.bias !== 'Neutral').length;
    const agree = withData.filter(t => t.bias !== 'Neutral' && Math.sign(t.edge) === Math.sign(edge)).length;
    const agreeAll = tfs.filter(t => Math.abs(t.score) > 0.1 && Math.sign(t.score) === Math.sign(score)).length / Math.max(1, tfs.filter(t => Math.abs(t.score) > 0.1).length);
    // The overall confidence also counts how much of the timeframes' weight has data: one short timeframe leaning alone is not a 93 % call
    // (it read "Bearish · 93 %" over five Neutral rows).
    const covShare = W / OF_TFS.reduce((a, t) => a + t.weight, 0);
    const confidence = Math.round(clamp(Math.abs(score) * 1.8, 0, 1) * (0.4 + 0.6 * agreeAll) * Math.min(1, covShare) * 100);
    const bias = overall.bias;
    const primary = tfs.find(t => t.id === prim.id)!;
    // ---- liquidity levels: from the liquidity map, never from chart patterns ----
    // Three map sources on one price grid (the liquidation map's own rows, so a level sits on its bands): the estimated liquidation
    // clusters, the merged book's resting orders, and Hyperliquid wallets' liquidations, stops and targets. Above the price is buy-side
    // liquidity (short liquidations, buy stops, resting asks), below it sell-side (long liquidations, sell stops, resting bids).
    const est = this.src.liq();
    const gStep = est ? est.step : price * 0.00035, g0 = est ? est.p0 : price * 0.8;
    const reach = atr * Math.sqrt(Math.max(1, p.lookback * 60_000 / tfMs));
    const reachBand = Math.max(price * 0.05, reach * 3), lo = price - reachBand, hi = price + reachBand;
    const iLo = Math.floor((lo - g0) / gStep), n = Math.max(1, Math.ceil((hi - lo) / gStep) + 1);
    const srcL = new Float64Array(n), srcB = new Float64Array(n), srcH = new Float64Array(n);
    const put = (arr: Float64Array, px: number, usd: number): void => { const k = Math.floor((px - g0) / gStep) - iLo; if (k >= 0 && k < n && usd > 0) arr[k]! += usd; };
    if (est) for (let r = 0; r < est.rows; r++) {
      const px = est.p0 + (r + 0.5) * est.step; if (px < lo || px > hi) continue;
      put(srcL, px, px > price ? est.lastShort[r]! : est.lastLong[r]!);
    }
    const wide = book(niceStep(reachBand / 150), lo, hi);
    if (wide) for (let i = 0; i < wide.nBins; i++) {
      const px = (wide.bin0 + i + 0.5) * wide.step; let bb = 0, aa = 0;
      for (const arr of wide.bid) bb += arr[i] ?? 0; for (const arr of wide.ask) aa += arr[i] ?? 0;
      put(srcB, px, px > price ? aa : bb);
    }
    const hd = this.src.hl.data;
    if (hd && !replay && Date.now() - hd.updated < 600_000) {
      const shift = hd.mid > 0 && Math.abs(price / hd.mid - 1) < 0.02 ? price - hd.mid : 0;
      for (const l of hd.levels) put(srcH, l.px + shift, l.ntl);
    }
    // Recorded liquidations and stops on the level's side (what the shown $ counts, with the book): every Hyperliquid wallet where
    // MarketLens L4 is live, else the followed wallets' (their take-profits are not buy- or sell-side liquidity and are left out).
    const rLiq = new Float64Array(n), rStop = new Float64Array(n), mlDoc = replay ? null : this.src.ml?.() ?? null;
    const every = !!mlDoc && Date.now() - mlDoc.updated < 300_000;
    if (every && mlDoc) {
      const shift = mlDoc.mid > 0 && Math.abs(price / mlDoc.mid - 1) < 0.02 ? price - mlDoc.mid : 0;
      for (const [arr, rows] of [[rLiq, mlDoc.liq], [rStop, mlDoc.sl]] as const) for (const e of rows) {
        const px = e[0]! * mlDoc.step + shift; put(arr, px, px > price ? e[4]! : e[3]!);
      }
    } else if (hd && !replay && Date.now() - hd.updated < 600_000) {
      const shift = hd.mid > 0 && Math.abs(price / hd.mid - 1) < 0.02 ? price - hd.mid : 0;
      for (const l of hd.levels) { const px = l.px + shift; if (l.k === 'tp' || (px > price) !== (l.side === 'S')) continue; put(l.k === 'liq' ? rLiq : rStop, px, l.ntl); }
    }
    const tot = (k: number): number => (srcL[k] ?? 0) + (srcB[k] ?? 0) + (srcH[k] ?? 0);
    const dens = Array.from({ length: n }, (_, k) => tot(k - 1) + tot(k) + tot(k + 1));
    const taken = new Uint8Array(n), levels: OfLevel[] = [];
    const order = dens.map((d, k) => [d, k] as const).filter(x => x[0] > 0).sort((x, y) => y[0] - x[0]);
    for (const [, k] of order) {
      if (taken[k]) continue;
      const peak = tot(k); if (!(peak > 0)) continue;
      let a0 = k, a1 = k;
      while (a0 > 0 && !taken[a0 - 1] && tot(a0 - 1) >= peak / 3 && k - a0 < 4) a0--;
      while (a1 < n - 1 && !taken[a1 + 1] && tot(a1 + 1) >= peak / 3 && a1 - k < 4) a1++;
      let L2 = 0, B2 = 0, H2 = 0, RL = 0, RS = 0, w = 0, wp = 0;
      for (let j = a0; j <= a1; j++) { taken[j] = 1; L2 += srcL[j]!; B2 += srcB[j]!; H2 += srcH[j]!; RL += rLiq[j]!; RS += rStop[j]!; const t = tot(j); w += t; wp += t * (g0 + (iLo + j + 0.5) * gStep); }
      const px = wp / w, side: 'above' | 'below' = px > price ? 'above' : 'below';
      if (Math.abs(px - price) < gStep) continue;
      levels.push({ px, lo: g0 + (iLo + a0) * gStep, hi: g0 + (iLo + a1 + 1) * gStep, side, total: L2 + B2 + H2, src: { liq: L2, book: B2, hl: H2 }, real: RL + RS + B2, realSrc: { liq: RL, stops: RS, book: B2, every }, chance: 0, inputs: '', tag: '', p: {}, eta: {}, p4: 0, share: 0, atPrice: false, ...originOf(s.candles, px, side) });
    }
    const maxTotal = Math.max(1, ...levels.map(l => l.total));
    const all = levels.filter(l => l.total >= maxTotal * 0.05).sort((x, y) => y.total - x.total).slice(0, 40);
    const bookMed = (() => { const xs = Array.from(srcB).filter(x => x > 0).sort((x, y) => x - y); return xs[Math.floor(xs.length / 2)] ?? 0; })();
    const snap = new Map<number, number>(); for (let k = 0; k < n; k++) if (srcB[k]! > 0) snap.set(iLo + k, srcB[k]!);
    this.#bookHist.push({ t: now, step: gStep, rows: snap }); this.#bookHist = this.#bookHist.filter(x => now - x.t < 180_000 && x.step === gStep);
    const before = this.#bookHist.find(x => now - x.t >= 60_000) ?? null;
    const g5 = sum(nowSec - 300, nowSec, 'gross'), aggr = g5 > 0 ? clamp(sum(nowSec - 300, nowSec, 'delta') / g5 * 3) : 0;
    // ---- each horizon: its volatility from its bars, its calibration, its flow (the timeframe row below it) and its typical volume ----
    const hz = OF_HORIZONS.map(H => {
      const kl = klinesOf(H.bar), barMs = KL_INTERVALS[H.bar]!.ms;
      const key = `${this.src.symbol()}|${H.id}`, held = this.#calib.get(key);
      if (kl && (!held || now - held.at > (replay ? 6 * 3_600_000 : 30 * 60_000))) {
        const c = calibrate(kl, barMs, H.ms, Math.max(3, Math.round(OF_TFS.find(t => t.id === H.flowTf)!.winSec * 1000 / barMs / 4)));
        this.#calib.set(key, { at: now, c: c ? { ...c, horizon: H.id } : null });
      }
      const cal = this.#calib.get(key)?.c ?? null;
      let sdH = 0, volH = 0;
      if (kl && kl.length > 20) {
        const xs = kl.slice(-500); let ss = 0, m = 0, vv = 0;
        for (let i = 1; i < xs.length; i++) { const r = Math.log(xs[i]![4] / xs[i - 1]![4]); ss += r * r; m++; vv += xs[i]![5] * xs[i]![4]; }
        sdH = Math.sqrt(ss / Math.max(1, m)) * Math.sqrt(H.ms / barMs); volH = vv / Math.max(1, m) * (H.ms / barMs);
      } else { sdH = atr / price * Math.sqrt(H.ms / tfMs) * 0.8; volH = Math.max(1, g5) * H.ms / 300_000; }
      return { H, cal, sdH, volH, flow: tfs.find(t => t.id === H.flowTf)!.score };
    });
    for (const l of all) {
      const dir = l.side === 'above' ? 1 : -1;
      let between = 0, was = 0, rowsBetween = 0;
      for (let k = 0; k < n; k++) {
        const px = g0 + (iLo + k + 0.5) * gStep;
        if (l.side === 'above' ? px > price && px < l.lo : px < price && px > l.hi) { between += srcB[k]!; was += before?.rows.get(iLo + k) ?? 0; rowsBetween++; }
      }
      const thin = bookMed > 0 && rowsBetween > 0 ? clamp(1 - between / rowsBetween / (bookMed * 1.5), -1, 1) : 0;
      const trend = before && was > 0 ? clamp((was - between) / was * 2) : 0;
      const pulledHere = this.#pulls.filter(x => x.px >= l.lo - gStep && x.px <= l.hi + gStep).length;
      let restMin = 0; for (const w of this.#walls.values()) if (w.px >= l.lo - gStep && w.px <= l.hi + gStep) restMin = Math.max(restMin, (now - w.seen) / 60_000);
      const sturdy = clamp(restMin / 10, 0, 1) - clamp(pulledHere * 0.5, 0, 1);
      const dist = Math.abs(Math.log((dir > 0 ? l.lo : l.hi) / price));
      const parts: string[] = [];
      for (const { H, cal, sdH, volH, flow } of hz) {
        const z = dist / Math.max(1e-9, sdH), scale = cal?.scale ?? 1, k = cal?.k ?? 0.3;
        // The calibrated walk, the horizon's flow leaning toward the level, then the map: liquidations and stops pull price in (fuel),
        // resting orders hold it (a wall, sturdier when it has rested and was not pulled), a thin or thinning book on the way eases it. The
        // map terms are small, untested on history (only the distance and the flow are), and bounded.
        const fuel = clamp(Math.log10(1 + (l.src.liq + l.src.hl) / Math.max(1, volH) * 20), 0, 1), wall = clamp(Math.log10(1 + l.src.book / Math.max(1, volH) * 20), 0, 1);
        const shortH = H.ms <= 14_400_000 ? 1 : 0.4;
        const zEff = Math.max(0, z * scale - k * dir * flow - (H.id === '1h' ? 0.25 * dir * aggr : 0) - 0.15 * fuel + 0.2 * wall * (0.5 + 0.5 * Math.max(0, sturdy)) * shortH - 0.1 * thin * shortH - 0.1 * trend * shortH);
        const pr = Math.round(clamp(touch(zEff), 0.01, 0.99) * 100);
        l.p[H.id] = pr;
        // The time for the walk to reach it half the time: z_eff at 0.674 of the time's standard deviation.
        const barSd = sdH / Math.sqrt(H.ms / 60_000);
        l.eta[H.id] = zEff <= 0 ? 0 : Math.pow((dist + Math.max(0, zEff - z * scale) * sdH) / (0.674 * Math.max(1e-9, barSd)), 2) * 60_000;
        parts.push(`${H.label}: z ${z.toFixed(2)} (σ ${(sdH * 100).toFixed(2)} %) · flow ${(dir * flow >= 0 ? '+' : '')}${(dir * flow).toFixed(2)} · fuel ${fuel.toFixed(2)} · wall ${wall.toFixed(2)} → ${pr} %`);
      }
      l.inputs = `${parts.join('\n')}\nbook on the way ${thin >= 0 ? 'thin' : 'thick'} ${thin.toFixed(2)}, ${trend > 0.1 ? 'thinning' : trend < -0.1 ? 'refilling' : 'steady'}${restMin >= 1 ? ` · wall resting ${Math.round(restMin)} min` : ''}${pulledHere ? ` · ${pulledHere} pulled` : ''} · 5-min aggression ${(dir * aggr >= 0 ? '+' : '')}${(dir * aggr).toFixed(2)}`;
    }
    // One overall chance per level, for the market's structure rather than one trading style: the four horizons blended, the longer ones
    // weighing more, and a tag for whether the higher timeframes' flow (4h, 1D, 1W) leans toward the level or away from it.
    const htf = (() => { let a = 0, w = 0; for (const t of tfs) if (HTF_W[t.id]) { a += t.score * HTF_W[t.id]! * Math.max(0.2, Math.min(1, t.covered / t.winSec)); w += HTF_W[t.id]! * Math.max(0.2, Math.min(1, t.covered / t.winSec)); } return w > 0 ? a / w : 0; })();
    // A level touched within a day has been touched within the week: each horizon's chance is at least the shorter one's (their volatilities
    // and calibrations are fitted apart, so without this a longer horizon could come out lower).
    for (const l of all) for (let i = 1; i < OF_HORIZONS.length; i++) { const a = OF_HORIZONS[i - 1]!.id, b = OF_HORIZONS[i]!.id; if ((l.p[b] ?? 0) < (l.p[a] ?? 0)) l.p[b] = l.p[a]; }
    for (const l of all) {
      let a = 0, w = 0; for (const H of OF_HORIZONS) if (l.p[H.id] !== undefined) { a += l.p[H.id]! * H.weight; w += H.weight; }
      l.chance = w > 0 ? Math.round(a / w) : 0;
      const lean = (l.side === 'above' ? 1 : -1) * htf;
      l.tag = lean > 0.15 ? 'with HTF flow' : lean < -0.15 ? 'against HTF flow' : 'HTF flow flat';
      l.inputs += `\noverall ${l.chance} % = ${OF_HORIZONS.map(H => `${H.label} ${l.p[H.id] ?? '–'} %×${H.weight}`).join(' + ')} ÷ ${w} · higher-timeframe flow ${(lean >= 0 ? '+' : '')}${lean.toFixed(2)} toward it`;
    }
    // ---- the edge over distance alone (level-edge.ts, backtested): what the chart shows and ranks by ----
    {
      const k5 = klinesOf('5m'), k1 = klinesOf('1h');
      const sdOf = (kl: Kl[] | null, nBars: number): number => { if (!kl || kl.length < 30) return 0; const xs = kl.slice(-(nBars + 1)); let ss = 0; for (let i = 1; i < xs.length; i++) ss += Math.log(xs[i]![4] / xs[i - 1]![4]) ** 2; return Math.sqrt(ss / (xs.length - 1)); };
      const s5 = sdOf(k5, 288) || atr / price / Math.sqrt(Math.max(1, tfMs / 300_000)), s1d = sdOf(k1, 168) * Math.sqrt(24) || s5 * Math.sqrt(288);
      const oi4h = this.oi.change4h(now, replay), gold = /^XAU/.test(this.src.symbol() ?? '');
      // Sessions: this hour-of-week's usual 1h volatility (5 weeks of 1h klines); momentum: the last 1h / 4h move in 5m-σ units.
      const seas = k1 ? seasOf(k1, Math.floor(now / 3_600_000) * 3_600_000) : null;
      const closeAgo = (bars: number): number => { const k = k5 && k5.length > bars ? k5[k5.length - 1 - bars] : null; return k ? k[4] : 0; };
      const mv = (bars: number): number => { const c0 = closeAgo(bars); return c0 > 0 && s5 > 0 ? Math.log(price / c0) / (s5 * Math.sqrt(bars)) : 0; };
      const m1h = mv(12), m4h = mv(48);
      const band = 4 * s5 * Math.sqrt(288), sideSum = { above: 0, below: 0 };
      for (const l of all) if (Math.abs(Math.log(l.px / price)) <= band) sideSum[l.side] += l.src.liq;
      for (const l of all) {
        const near = l.side === 'above' ? l.lo : l.hi, dist = Math.abs(Math.log(near / price)), dirL = l.side === 'above' ? 1 : -1;
        let path = 0; for (let k = 0; k < n; k++) { const px = g0 + (iLo + k + 0.5) * gStep; if (l.side === 'above' ? px > price && px < l.lo : px < price && px > l.hi) path += srcL[k]!; }
        const share = sideSum[l.side] > 0 && l.src.liq > 0 ? l.src.liq / sideSum[l.side] : 0;
        const e = levelEdge({ z: { '1h': dist / Math.max(1e-9, s5 * Math.sqrt(12)), '4h': dist / Math.max(1e-9, s5 * Math.sqrt(48)) }, zw: dist / Math.max(1e-9, s1d), gold,
          path: l.src.liq > 0 ? Math.log1p(path / l.src.liq) : null, liqShare: share > 0 ? share : null, oi4h, seas, mom1h: dirL * m1h, mom4h: dirL * m4h });
        // At price: inside the noise band (a 1h touch all but certain) or within one of the chart's own bars' range.
        l.edge = e; l.p4 = Math.round(e.fair['4h'] * 100); l.share = share; l.atPrice = e.atPrice || Math.abs(near - price) < atr;
        l.inputs += `\nfair chance 4h ${pctText(e.fair['4h'])} · 1h ${pctText(e.fair['1h'])} (distance, session volatility ${seas === null ? '–' : `${seas.toFixed(2)}×`}, momentum toward it 1h ${(dirL * m1h).toFixed(2)} σ / 4h ${(dirL * m4h).toFixed(2)} σ) · with the liquidation inputs 4h ${pctText(e.model['4h'])} (${edgePts(e.edge['4h'])}, no edge out of sample) · share of side ${(share * 100).toFixed(0)} % · path ${path > 0 && l.src.liq > 0 ? Math.log1p(path / l.src.liq).toFixed(2) : '–'} · OI 4h ${oi4h === null ? '–' : `${oi4h.toFixed(2)} %`}${l.atPrice ? ' · at price (noise band)' : ''}`;
      }
    }
    // Sticky levels: each read is matched to the levels held from before, which keep their price, smooth their size and chance, stay shown
    // until traded through or weak for a while, and give way only to a clearly likelier one (`#stick`).
    const { list: allHeld, shown, next } = this.#stick(all, price, gStep, p, now);
    all.length = 0; all.push(...allHeld);
    const insights: string[] = [];
    insights.push(`${bias === 'Neutral' ? 'No clear lean' : bias} overall (${edgeText(edge)}): ${tfs.map(t => `${t.label} ${arrow(t.bias)}`).join('  ')}.`);
    const abs = primary.absorption[0]; if (abs) insights.push(absText(abs, now));
    if (Math.abs(bookScore) > 0.3) insights.push(imbalance.summary);
    if (next) insights.push(`Likely next target: ${next.side === 'above' ? 'buy-side' : 'sell-side'} liquidity at ${fmtPrice(next.px)} ($${amount(next.real)} recorded), ${next.chance} % overall, ${next.tag}.`);
    const big = [...all].sort((a, b) => b.total - a.total)[0];
    if (big && big !== next) insights.push(`Largest cluster: ${big.side} price at ${fmtPrice(big.px)} (${srcText(big)}).`);
    for (const t of [...tfs.filter(t => t.tag).map(t => t.tag!), ...signals]) insights.push(`${t.name}: ${tagText(t)} over the next ${t.horizon} (hold-out ${(t.lo * 100).toFixed(0)}–${(t.hi * 100).toFixed(0)} %).`);
    const calib = hz.map(x => x.cal).filter((c): c is OfCalibration => !!c);
    return this.result = { at: now, replay, bias, score, confidence, edge, agree, leaning, reasons: primary.reasons, tfs, primary: primary.id, levels: shown, all, next, insights,
      absorption: primary.absorption, imbalance, calib, price, atr, reach, covered: primary.covered, pulls: { bid: pb, ask: pa }, signals, inst };
  }

  /**
   * Big resting orders remembered between book reads, and those pulled: gone (under 30 % of what rested) while still well inside the watched
   * band and before price reached them, after resting at least 30 s. A wall that only left the band because the price moved away is not
   * "pulled" (it was: in a rally every bid wall falling off the band's bottom counted as pulled bids, a bearish input on the way up).
   */
  /**
   * The levels as held between reads (Ali: they reordered, moved and vanished every second). A read's cluster is the same level as a held one
   * on its side within its half-width plus a row (or three rows); the held level keeps its price unless the cluster's centre sits more than
   * 1.5 rows away (then it follows over ~2 min), and its size and chance are averaged over ~30 s. A level not read again fades and goes after
   * 2 min; one the price reached goes at once. On the chart a side's shown levels stay until they go or have been minor (under an eighth of
   * the side's largest) for 90 s; an empty place takes the likeliest other, and a shown one is replaced only by one likelier by 8 points or
   * more (one swap a side per read). The likely next target changes only for one 5 points likelier.
   */
  #stick(read: OfLevel[], price: number, gStep: number, p: OfPrefs, now: number): { list: OfLevel[]; shown: OfLevel[]; next: OfLevel | null } {
    const sym = this.src.symbol() ?? '';
    if (sym !== this.#lvSym) { this.#lv = []; this.#lvSym = sym; this.#nextLv = null; }
    const TAU_V = 30_000, TAU_PX = 120_000, used = new Set<OfLvHeld>();
    for (const l of [...read].sort((a, b) => b.total - a.total)) {
      if (l.mitigated) continue;
      let best: OfLvHeld | null = null, bd = Infinity;
      for (const h of this.#lv) {
        if (used.has(h) || h.side !== l.side) continue;
        const d = Math.abs(h.px - l.px); if (d <= Math.max(3 * gStep, (h.hi - h.lo) / 2 + gStep) && d < bd) { best = h; bd = d; }
      }
      if (!best) { const h: OfLvHeld = { id: this.#lvId++, side: l.side, px: l.px, lo: l.lo, hi: l.hi, total: l.total, chance: l.chance, p4: l.p4, seen: now, at: now, weakSince: null, shown: false, lv: l }; this.#lv.push(h); used.add(h); continue; }
      const dt = Math.max(0, now - best.at), a = 1 - Math.exp(-dt / TAU_V);
      best.total += a * (l.total - best.total); best.chance += a * (l.chance - best.chance); best.p4 += a * (l.p4 - best.p4);
      if (Math.abs(l.px - best.px) > 1.5 * gStep) best.px += (1 - Math.exp(-dt / TAU_PX)) * (l.px - best.px);
      const half = Math.max(gStep / 2, (l.hi - l.lo) / 2);
      best.lo = best.px - half; best.hi = best.px + half; best.seen = now; best.at = now;
      best.lv = { ...l, px: best.px, lo: best.lo, hi: best.hi, total: best.total, chance: Math.round(best.chance), p4: Math.round(best.p4) };
      used.add(best);
    }
    // Not read again: fades; gone after 2 min, or at once when the price has reached it.
    this.#lv = this.#lv.filter(h => {
      if (h.side === 'above' ? price >= h.lo : price <= h.hi) return false;
      if (!used.has(h)) { const dt = Math.max(0, now - h.at); h.total *= Math.exp(-dt / 60_000); h.at = now; h.lv = { ...h.lv, total: h.total }; if (now - h.seen > 120_000) return false; }
      return true;
    });
    // On the chart (edge research 2026-11-21: no input beat the fair chance out of sample, so nothing is ranked by an "edge"): per side the
    // largest clusters whose fair 4h chance is at least LV_MIN_P4, never inside the noise band; a waiting one replaces the smallest shown
    // only when LV_SWAP× its size, so the chart does not reshuffle with every read.
    const minP = LV_MIN_P4 * 100;
    const pick = (sd: 'above' | 'below', nWant: number): OfLvHeld[] => {
      const ls = this.#lv.filter(h => h.side === sd), ok = (h: OfLvHeld, min: number): boolean => !h.lv.atPrice && h.p4 >= min;
      for (const h of ls) if (h.shown && !ok(h, minP - 2)) h.shown = false;
      const on = ls.filter(h => h.shown).sort((a, b) => b.total - a.total);
      while (on.length > nWant) on.pop()!.shown = false;
      const cands = ls.filter(h => !h.shown && ok(h, minP)).sort((a, b) => b.total - a.total);
      while (on.length < nWant && cands.length) { const c = cands.shift()!; c.shown = true; on.push(c); }
      on.sort((a, b) => b.total - a.total);
      const weakest = on[on.length - 1], c0 = cands[0];
      if (weakest && c0 && c0.total >= weakest.total * LV_SWAP) { weakest.shown = false; c0.shown = true; on[on.length - 1] = c0; on.sort((a, b) => b.total - a.total); }
      for (const h of ls) if (!on.includes(h)) h.shown = false;
      return on;
    };
    const shownHeld = [...pick('above', p.bsl), ...pick('below', p.ssl)];
    // The list: the at-price ones last; then by size.
    const list = [...this.#lv].sort((x, y) => (Number(x.lv.atPrice) - Number(y.lv.atPrice)) || (y.total - x.total) || (Math.abs(x.px - price) - Math.abs(y.px - price)));
    // The next target: the shown level with the highest fair 4h chance among the sizeable ones; the held one stays unless another beats it by NEXT_SWAP.
    const eligible = shownHeld.filter(h => h.lv.share >= NEXT_MIN_SHARE).sort((a, b) => b.p4 - a.p4);
    const top = eligible[0] ?? null, prevNext = this.#nextLv !== null ? eligible.find(h => h.id === this.#nextLv) ?? null : null;
    const nx = prevNext && top && prevNext.p4 >= top.p4 - NEXT_SWAP ? prevNext : top;
    this.#nextLv = nx?.id ?? null;
    return { list: list.map(h => h.lv), shown: shownHeld.map(h => h.lv), next: nx?.lv ?? null };
  }

  #trackWalls(bins: { px: number; bid: number; ask: number }[], med: number, price: number, step: number, band: number, now: number): void {
    const seen = new Set<string>(), size = new Map<string, number>();
    for (const b of bins) for (const side of ['bid', 'ask'] as const) {
      const usd = b[side], key = `${side}:${Math.round(b.px / step)}`; size.set(key, usd);
      if (usd < med * 6) continue;
      seen.add(key);
      const w = this.#walls.get(key); if (w) { w.usd = Math.max(w.usd * 0.7, usd); w.misses = 0; } else this.#walls.set(key, { px: b.px, side, usd, seen: now, misses: 0 });
    }
    for (const [key, w] of this.#walls) {
      if (seen.has(key)) continue;
      // Out of sight (near or past the band's edge): forgotten, not judged.
      if (Math.abs(w.px - price) > band - step * 3) { this.#walls.delete(key); continue; }
      // Only thinner (still 30 % or more of it): not gone.
      if ((size.get(key) ?? 0) >= w.usd * 0.3) { w.misses = 0; continue; }
      const away = w.side === 'bid' ? price - w.px > step * 2 : w.px - price > step * 2;
      if (++w.misses >= 2) { if (away && now - w.seen > 30_000) this.#pulls.push({ t: now, side: w.side, px: w.px, usd: w.usd }); this.#walls.delete(key); }
    }
  }
}

/** An absorption in plain words: who was absorbed, where, how much and when. */
function absText(a: OfAbsorption, now: number): string {
  return `${a.who} being absorbed near ${fmtPrice(a.px)}: $${amount(a.usd)} of ${a.who === 'Sellers' ? 'selling met resting bids' : 'buying met resting offers'} without moving price (${ago((now - a.t) / 1000)}).`;
}
/** The book's imbalance in plain words: who dominates, where, how strongly, and what it means. */
function imbalanceOf(bid: number, ask: number, bins: { px: number; bid: number; ask: number }[], bandPct: number, price: number): OfImbalance {
  if (!(bid + ask > 0)) return { bid, ask, ratio: 1, side: 'even', band: bandPct, summary: 'The order book has not arrived yet.', detail: [] };
  const ratio = Math.max(bid, ask) / Math.max(1, Math.min(bid, ask)), side = ratio < 1.15 ? 'even' : bid > ask ? 'bid' : 'ask';
  const strength = ratio < 1.15 ? 'balanced' : ratio < 1.5 ? 'slightly' : ratio < 2.5 ? 'clearly' : 'strongly';
  const topBid = [...bins].filter(b => b.px < price).sort((a, b) => b.bid - a.bid)[0], topAsk = [...bins].filter(b => b.px > price).sort((a, b) => b.ask - a.ask)[0];
  const summary = side === 'even' ? `Balanced book within ±${bandPct} %: $${amount(bid)} bid vs $${amount(ask)} ask.`
    : `${side === 'bid' ? 'Buyers' : 'Sellers'} ${strength} dominate the book: ${ratio.toFixed(1)}× more ${side === 'bid' ? 'bids' : 'offers'} within ±${bandPct} %.`;
  const detail = [
    `Resting within ±${bandPct} % of ${fmtPrice(price)}: $${amount(bid)} of bids below, $${amount(ask)} of offers above.`,
    ...(topBid ? [`Heaviest bid: $${amount(topBid.bid)} at ${fmtPrice(topBid.px)} (${((price - topBid.px) / price * 100).toFixed(2)} % below).`] : []),
    ...(topAsk ? [`Heaviest offer: $${amount(topAsk.ask)} at ${fmtPrice(topAsk.px)} (${((topAsk.px - price) / price * 100).toFixed(2)} % above).`] : []),
    side === 'even' ? 'Neither side leans: the book alone says little about direction.'
      : side === 'bid' ? 'More resting buyers than sellers: dips are likely to be cushioned and offers may be lifted first; resting orders can be pulled, so it counts less than trades.'
        : 'More resting sellers than buyers: rallies are likely to meet supply and bids may be hit first; resting orders can be pulled, so it counts less than trades.',
  ];
  return { bid, ask, ratio, side, band: bandPct, summary, detail };
}

function atrOf(c: readonly CandleRow[], n: number): number {
  const xs = c.slice(-n - 1); let s = 0, k = 0;
  for (let i = 1; i < xs.length; i++) { const a = xs[i]!, prev = xs[i - 1]!; s += Math.max(a[2] - a[3], Math.abs(a[2] - prev[4]), Math.abs(a[3] - prev[4])); k++; }
  return k ? s / k : 0;
}
function closeAt(c: readonly CandleRow[], t: number): number { for (let i = c.length - 1; i >= 0; i--) if (c[i]![0] <= t) return c[i]![4]; return 0; }
function niceStep(x: number): number { const e = Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, x)))), m = x / e; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e; }

/** A bias as an arrow: ▲ ▼ for a lean, △ ▽ for a slight one, · for none. */
const arrow = (b: OfBias): string => b === 'Bullish' ? '▲' : b === 'Bearish' ? '▼' : b === 'Slightly bullish' ? '△' : b === 'Slightly bearish' ? '▽' : '·';
/** Which map sources a level is made of, largest first. */
export function srcText(l: OfLevel): string {
  const r = l.realSrc, above = l.side === 'above', who = r.every ? 'every HL wallet' : 'followed HL wallets';
  const parts: [string, number][] = [[above ? 'buy stops' : 'sell stops', r.stops], [above ? 'short liqs' : 'long liqs', r.liq], [above ? 'asks' : 'bids', r.book]];
  const got = parts.filter(x => x[1] > 0).map(([k, v]) => `${k} $${amount(v)}`).join(' + ');
  return `$${amount(l.real)} recorded in ${fmtPrice(l.lo)}–${fmtPrice(l.hi)}${got ? ` = ${got}` : ''} (${who}, merged book)${l.src.liq > 0 ? ` · model estimate $${amount(l.src.liq)}, not counted` : ''}`;
}

// ---- drawing and the panel ----------------------------------------------------------------------------------------------------------
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
export function paintOrderFlowLevels(f: LayerFrame, r: OfResult | null): void {
  if (!r || !prefs().of.levels) return;
  const { ctx, view: v, pw, ph } = f;
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();
  const max = Math.max(1, ...r.levels.map(l => l.total)), labels: { y: number; l: OfLevel; c: string }[] = [];
  for (const l of r.levels) {
    // A ray from where the level became active (its origin candle) to the right edge: never across candles that already traded through it.
    if (l.mitigated) continue;
    const yTop = v.yOf(l.hi, ph), yBot = v.yOf(l.lo, ph), y = Math.round(v.yOf(l.px, ph)) + 0.5;
    if (y < -4 || y > ph + 4) continue;
    const x0 = Math.max(0, Math.round(v.xOf(l.from + f.tfMs / 2, pw)));
    if (x0 >= pw - 4) continue;
    const c = l.side === 'above' ? '255,122,140' : '64,214,186', share = Math.max(Math.sqrt(l.total / max) * 0.5, Math.min(1, l.p4 / 40)), next = l === r.next;
    // The cluster's nearby orders and liquidations as a thin glow on the line (Ali: keep it, but tight): its own price span, at most 4 px a
    // side, fading out from the line.
    const half = Math.max(1.5, Math.min(4, Math.abs(yBot - yTop) / 2));
    const g = ctx.createLinearGradient(0, y - half, 0, y + half), a = (0.1 + 0.14 * share).toFixed(3);
    g.addColorStop(0, `rgba(${c},0)`); g.addColorStop(0.5, `rgba(${c},${a})`); g.addColorStop(1, `rgba(${c},0)`);
    ctx.fillStyle = g; ctx.fillRect(x0, y - half, pw - x0, half * 2);
    ctx.strokeStyle = `rgba(${c},${(next ? 0.95 : 0.5 + 0.35 * share).toFixed(3)})`; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(pw, y); ctx.stroke();
    if (x0 > 0) { ctx.fillStyle = `rgba(${c},0.95)`; ctx.beginPath(); ctx.arc(x0, y, 2, 0, Math.PI * 2); ctx.fill(); }
    labels.push({ y, l, c });
  }
  // Absorption is not drawn here (Ali, 2026-11-21: the ABS marks could not be removed): it stays in the panel and the bias inputs, and the
  // chart shows it through the Absorption indicator, which has its own eye, settings and remove.
  // Labels: small tags at the right edge, as TradingView's line labels; the likelier of two that would touch keeps its place, the other moves clear.
  const fs = f.phone ? 9 : 10, hgt = fs + 5, placed: number[] = [];
  labels.sort((a, b) => b.l.total - a.l.total);
  for (const { y, l, c } of labels) {
    let ly = y;
    for (let k = 0; k < 6 && placed.some(u => Math.abs(u - ly) < hgt + 1); k++) { const hit = placed.find(u => Math.abs(u - ly) < hgt + 1)!; ly = l.side === 'above' ? hit - hgt - 1 : hit + hgt + 1; }
    if (placed.some(u => Math.abs(u - ly) < hgt + 1) || ly < hgt / 2 || ly > ph - hgt / 2) continue;
    placed.push(ly);
    const head = `${l.side === 'above' ? 'BSL' : 'SSL'} ${l.p4} %`, tail = ` · $${amount(l.real)}`;
    ctx.font = `600 ${fs}px ${MONO}`; const w1 = ctx.measureText(head).width;
    ctx.font = `500 ${fs}px ${MONO}`; const w2 = ctx.measureText(tail).width;
    const tw = Math.round(w1 + w2 + 10), x = pw - tw - 6, top = Math.round(ly - hgt / 2);
    // A tag moved off its line keeps a thin lead back to it.
    if (Math.abs(ly - y) > 1) { ctx.strokeStyle = `rgba(${c},0.6)`; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 4.5, y); ctx.lineTo(x - 0.5, y); ctx.moveTo(x - 4.5, y); ctx.lineTo(x - 4.5, ly); ctx.lineTo(x - 0.5, ly); ctx.stroke(); }
    ctx.fillStyle = plateFill(0.86); ctx.beginPath(); ctx.roundRect(x, top, tw, hgt, 3); ctx.fill();
    ctx.strokeStyle = `rgba(${c},${l === r.next ? 0.9 : 0.45})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(x + 0.5, top + 0.5, tw - 1, hgt - 1, 3); ctx.stroke();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = `600 ${fs}px ${MONO}`; ctx.fillStyle = plateInk(c.split(',').map(Number), 1); ctx.fillText(head, x + 5, top + hgt / 2 + 0.5);
    ctx.font = `500 ${fs}px ${MONO}`; ctx.fillStyle = plateText(); ctx.fillText(tail, x + 5 + w1, top + hgt / 2 + 0.5);
  }
  ctx.restore();
}

/** Which collapsible parts of the panel are open (kept across its redraws every 2 s and between the desktop card and the phone sheet). */
const OPEN = new Set<string>(['tfs', 'bsl', 'ssl']);
function fold(key: string, title: string, summary: string | HTMLElement, body: () => (HTMLElement | null)[], cls = ''): HTMLElement {
  const open = OPEN.has(key);
  const head = h('button', 'ai-of-fold-head', h('span', 'chev', '›'), h('span', 't', title), typeof summary === 'string' ? h('span', 's', summary) : summary);
  (head as HTMLButtonElement).type = 'button';
  const box = h('div', `ai-of-fold${open ? ' open' : ''}${cls ? ' ' + cls : ''}`, head);
  let built: HTMLElement | null = null;
  const show = (): void => { if (!built) { built = h('div', 'ai-of-fold-body', ...body()); box.append(built); } };
  if (open) show();
  head.addEventListener('click', e => { e.stopPropagation(); const now = !box.classList.contains('open'); box.classList.toggle('open', now); box.classList.toggle('anim', now); if (now) { OPEN.add(key); show(); } else OPEN.delete(key); });
  return box;
}
/** A bias's colour class: the side's colour, muted for a slight lean. */
export const biasCls = (b: string): string => b === 'Bullish' ? 'up' : b === 'Bearish' ? 'down' : b === 'Slightly bullish' ? 'sup' : b === 'Slightly bearish' ? 'sdown' : '';
/** The meter: the edge from the middle, full at ±20 %. */
const meterOf = (edge: number, bias: string): HTMLElement => { const m = h('div', 'ai-of-meter'); const f = h('i', biasCls(bias)); f.style.width = `${Math.round(Math.min(1, Math.abs(edge) / 0.2) * 50)}%`; f.style[edge >= 0 ? 'left' : 'right'] = '50%'; m.append(f); return m; };
/** A level's time to be reached half the time, from the shortest horizon it falls within (its bars' volatility suits that span). */
export function etaOf(l: OfLevel): number | undefined { for (const H of OF_HORIZONS) { const e = l.eta[H.id]; if (e !== undefined && e <= H.ms) return e; } return l.eta['1w']; }
const etaText = (ms: number | undefined): string => ms === undefined ? '' : ms <= 0 ? 'now' : ms < 3_600_000 ? `~${Math.max(1, Math.round(ms / 60_000))} min` : ms < 172_800_000 ? `~${(ms / 3_600_000).toFixed(ms < 36_000_000 ? 1 : 0)} h` : `~${Math.round(ms / 86_400_000)} d`;

/** A signed number of points, one decimal: "+3.2", "−1.0", "0.0". */
const ptsText = (x: number): string => `${x > 0.05 ? '+' : x < -0.05 ? '−' : ''}${Math.abs(x).toFixed(1)}`;
/** A timeframe's breakdown: each input's points with a bar from the middle (full at ±6 points), its reading and plain words, then the sum. */
function breakdown(t: OfTf): HTMLElement[] {
  const rows = [...t.reasons].sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts)).map(x => {
    const bar = h('i', 'ai-of-pbar'), fill = h('b', x.pts > 0.05 ? 'up' : x.pts < -0.05 ? 'down' : '');
    fill.style.width = `${Math.round(Math.min(1, Math.abs(x.pts) / 6) * 50)}%`; fill.style[x.pts >= 0 ? 'left' : 'right'] = '50%'; bar.append(fill);
    return h('div', 'ai-of-part', h('span', 'n', x.name), bar, h('span', `p ${x.pts > 0.05 ? 'up' : x.pts < -0.05 ? 'down' : ''}`, ptsText(x.pts)), h('span', 'v', x.value), h('small', '', x.text));
  });
  const tau = t.tau < 3_600_000 ? `${Math.round(t.tau / 60_000) || 1} min` : `${Math.round(t.tau / 3_600_000)} h`;
  return [...rows, h('div', 'ai-of-part sum', h('span', 'n', 'Edge'), h('span', 'p', `${ptsText(t.raw * 100)} now · ${ptsText(t.edge * 100)} smoothed`), h('small', '', `Points add up to this read's edge; the label follows its average over ~${tau} and changes only ${OF_HYST * 100} points past a threshold (5 / 10).`))];
}

/** The panel's contents (desktop card and phone sheet share it). */
export function renderOfPanel(box: HTMLElement, r: OfResult | null, compact: boolean): void {
  if (!r) { box.replaceChildren(h('div', 'ai-of-head', h('strong', '', 'Order flow')), h('p', 'ai-note', 'Waiting for the book and enough candles…')); return; }
  const scroll = (box.querySelector(':scope > .ai-of-body') as HTMLElement | null)?.scrollTop ?? box.scrollTop, cls = biasCls(r.bias), prim = r.tfs.find(t => t.id === r.primary)!;
  const head = h('div', 'ai-of-head', h('strong', '', 'Order flow'), h('span', `ai-of-bias ${cls}`, h('span', 'w', r.bias), h('b', '', edgeText(r.edge))));
  if (compact) { box.replaceChildren(head, meterOf(r.edge, r.bias), h('div', 'ai-of-mini', h('span', biasCls(prim.bias), `${prim.label} ${arrow(prim.bias)} ${edgeText(prim.edge)}`), r.next ? h('span', r.next.side === 'above' ? 'bsl' : 'ssl', ` · next ${r.next.side === 'above' ? 'BSL' : 'SSL'} ${fmtPrice(r.next.px)} ${r.next.p4} %`) : '')); return; }
  const sub = h('div', 'ai-of-sub', r.replay ? h('span', 'ai-of-replay', `Replay · ${new Date(r.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · klines, candles and recorded trades up to this moment; the book, pulled walls and Hyperliquid wallets are live-only and left out`) : '', `Overall, higher timeframes weigh more · ${r.agree} of ${r.leaning} leaning timeframes agree · chart ${prim.label}: ${prim.bias.toLowerCase()} ${edgeText(prim.edge)}`);
  // ---- timeframes ----
  const tfRows = r.tfs.map(t => fold(`tf:${t.id}`, t.label, (() => { const x = h('span', 's tf'); x.append(h('b', biasCls(t.bias), t.bias), meterOf(t.edge, t.bias), h('em', biasCls(t.bias), edgeText(t.edge))); if (t.tag) { const g = h('small', `ai-of-bt ${t.tag.dir > 0 ? 'up' : 'down'}`, tagText(t.tag)); g.title = tagDetail(t.tag); x.append(g); } return x; })(),
    () => [h('small', 'ai-of-dim', `Window ${span(t.winSec)}${t.covered < t.winSec * 0.9 ? ` (trades cover ${span(t.covered)})` : ''} · inputs lean ${(t.score * 100).toFixed(1)} %, ${t.label} usually leans ${(t.typical * 100).toFixed(1)} %${t.typicalFrom ? ` (median of ${t.typicalFrom} past windows)` : ' (typical of BTC and gold)'}: that usual lean reads ±5 %, twice it ±10 %. It says who is in control, not where price goes next: in a Jan–Nov 2026 backtest no lean on BTC, and none on gold at 1h and above, called the next bars better than a coin flip; on gold, strong 5m/15m leans were followed by a small pullback (the tag shows the measured rate when one fires).`),
      ...(t.tag ? [h('small', `ai-of-line ai-of-bt ${t.tag.dir > 0 ? 'up' : 'down'}`, `${tagText(t.tag)} · ${tagDetail(t.tag)}`)] : []), ...breakdown(t)], `ai-of-tf${t.id === r.primary ? ' primary' : ''}`));
  const tfSum = r.tfs.map(t => `${t.label}${arrow(t.bias)}`).join(' ');
  const tfsBox = fold('tfs', 'Timeframes', tfSum, () => tfRows);
  // ---- why (the chart timeframe's reasons) ----
  const top = [...prim.reasons].filter(x => Math.abs(x.pts) >= 0.5).sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts)).slice(0, 2);
  const why = fold('why', `Why (${prim.label})`, top.length ? top.map(x => `${x.name.toLowerCase()} ${ptsText(x.pts)}`).join(' · ') : 'inputs are flat', () => breakdown(prim));
  // ---- absorption: one row per timeframe, each event in plain words ----
  const absAll = r.tfs.flatMap(t => t.absorption);
  const latest = [...absAll].sort((a, b) => b.t - a.t)[0];
  const strength = (a: OfAbsorption): string => a.volX >= 2.5 ? 'strong' : a.volX >= 1.6 ? 'firm' : 'mild';
  const absEvent = (a: OfAbsorption): HTMLElement => h('div', 'ai-of-abs', h('span', `who ${a.who === 'Sellers' ? 'up' : 'down'}`, `${a.who} absorbed`), h('span', 'px', fmtPrice(a.px)), h('span', 'st', `${strength(a)} · ${ago((r.at - a.t) / 1000)}`),
    h('small', '', `$${amount(a.usd)} of market ${a.who === 'Sellers' ? 'selling met resting bids' : 'buying met resting offers'} in one ${a.tf} bar (${a.volX.toFixed(1)}× a usual bar's volume, takers ${Math.round(a.share * 100)} % one-sided) and price did not follow: ${a.who === 'Sellers' ? 'a floor is defending near here, bullish while it holds' : 'a ceiling is defending near here, bearish while it holds'}.`));
  const absRows = r.tfs.map(t => {
    const s0 = t.absorption.filter(a => a.who === 'Sellers').length, b0 = t.absorption.length - s0, a0 = t.absorption[0];
    const sum = h('span', 's abs'); sum.append(a0 ? h('b', a0.who === 'Sellers' ? 'up' : 'down', `${a0.who} absorbed`) : h('b', '', 'none'), h('em', '', a0 ? `${fmtPrice(a0.px)} · ${s0 ? `${s0}S` : ''}${s0 && b0 ? ' ' : ''}${b0 ? `${b0}B` : ''}` : ''));
    return fold(`abs:${t.id}`, t.label, sum, () => t.absorption.length ? t.absorption.map(absEvent) : [h('small', 'ai-of-dim', `No heavy one-sided ${t.label} bar was absorbed in the last ${span(t.winSec)}.`)], `ai-of-tf${t.id === r.primary ? ' primary' : ''}`);
  });
  const absBox = fold('abs', 'Absorption', latest ? `${latest.who} absorbed · ${fmtPrice(latest.px)} · ${latest.tf} · ${ago((r.at - latest.t) / 1000)}` : 'none lately', () => [
    h('small', 'ai-of-dim', 'A heavy, one-sided bar of market orders whose price did not go its way: resting orders took it all. Sellers absorbed = bids holding (bullish while it holds); buyers absorbed = offers holding (bearish). It is one input of each row\'s bias (Why shows its points).'), ...absRows]);
  // ---- imbalance ----
  const imb = fold('imb', 'Imbalance', r.imbalance.side === 'even' ? 'balanced' : `${r.imbalance.side === 'bid' ? 'buyers' : 'sellers'} ${r.imbalance.ratio.toFixed(1)}×`, () => [h('small', 'ai-of-line', r.imbalance.summary), ...r.imbalance.detail.map(t => h('small', 'ai-of-dim', t))]);
  // ---- liquidity ----
  const next = r.next ? h('div', `ai-of-next ${r.next.side}`, h('span', '', `Likely next target · likeliest sizeable level · ${r.next.tag}`), h('strong', '', `${r.next.side === 'above' ? 'BSL' : 'SSL'} ${fmtPrice(r.next.px)} · ${r.next.p4} % in 4h`), h('small', '', `${r.next.edge ? `1h ${pctText(r.next.edge.fair['1h'])} · ` : ''}${srcText(r.next)}`)) : h('div', 'ai-of-next none', h('span', '', 'Likely next target'), h('strong', '', 'none'), h('small', '', 'No sizeable level outside the noise band has a 4h chance of 5 % or more: nothing is drawn.'));
  const levelRow = (l: OfLevel): HTMLElement => fold(`lv:${l.side}:${l.px.toPrecision(5)}`, fmtPrice(l.px), h('span', 's lv', h('b', '', `$${amount(l.real)}`), h('small', `tag ${l.tag.startsWith('with') ? 'up' : l.tag.startsWith('against') ? 'down' : ''}`, l.tag.replace(' flow', '')), h('em', l.atPrice ? 'at' : l.p4 >= 25 ? 'pos' : '', l.atPrice ? 'at price' : `${l.p4} %`)), () => [
    h('div', 'ai-of-hzs', ...OF_HORIZONS.map(H => h('span', '', h('b', '', H.label), `${l.p[H.id] ?? '–'} %`))),
    h('small', 'ai-of-dim', l.atPrice ? `At price: inside the normal noise band (within a bar's range or ~0.35 σ of an hour), so a touch says nothing. Probability ${l.chance} % overall.` : `Taken within 4h ${l.p4} % of the time, within 1h ${l.edge ? pctText(l.edge.fair['1h']) : '–'}: from its distance, this hour's usual volatility and the price's momentum toward it (backtested Jan–Nov 2026, BTC and gold). The liquidation map's size, fuel on the way and OI change added no take-out edge out of sample, so they do not move this number. Probability ${l.chance} % overall (longer horizons weigh more), ${l.tag}. Reached half the time within ${etaText(etaOf(l))}.`), h('small', 'src', srcText(l)), h('small', 'ai-of-pre', l.inputs)], `ai-of-level ${l.side}${l === r.next ? ' next' : ''}${l.mitigated ? ' taken' : ''}`);
  const side = (sd: 'above' | 'below'): HTMLElement => {
    const ls = r.all.filter(l => l.side === sd), best = ls[0];
    return fold(sd === 'above' ? 'bsl' : 'ssl', sd === 'above' ? 'BSL · buy-side above' : 'SSL · sell-side below', best ? `${ls.length} · best ${fmtPrice(best.px)} ${best.atPrice ? 'at price' : `$${amount(best.real)}`}` : 'none', () => ls.map(levelRow), sd === 'above' ? 'ai-of-bsl' : 'ai-of-ssl');
  };
  const cal = r.calib.length ? fold('cal', 'Calibration', `${r.calib.reduce((a, c) => a + c.samples, 0)} historical windows`, () => [
    h('small', 'ai-of-dim', 'Each horizon\'s chance starts from a random walk with that horizon\'s own volatility (from its bars), touching a level z standard deviations away. It is then fitted on the coin\'s own history: over every past start, how often price really touched a level that far within the horizon, with the prior flow leaning toward it or not. The liquidity-map terms (fuel, walls, thin book) are small bounded nudges that are not backtested.'),
    ...r.calib.map(c => h('small', 'ai-of-pre', `${OF_HORIZONS.find(x => x.id === c.horizon)!.label}: ${c.samples} windows · z×${c.scale.toFixed(2)} · flow pull ${c.k.toFixed(1)}σ\n${c.rows.map(x => `z ${x.z}: model ${(x.model * 100).toFixed(0)} % · seen ${(x.seen * 100).toFixed(0)} %`).join('\n')}`))]) : null;
  const btNow = [...r.tfs.filter(t => t.tag).map(t => t.tag!), ...r.signals];
  const inst = r.inst, bt = inst ? fold('bt', 'Backtested', btNow.length ? btNow.map(t => `${t.name} ${tagText(t)}`).join(' · ') : 'none firing', () => [
    ...btNow.map(t => h('small', `ai-of-line ai-of-bt ${t.dir > 0 ? 'up' : 'down'}`, `${t.name}: ${tagText(t)} · ${tagDetail(t)}`)),
    h('small', 'ai-of-dim', `What held up on ${inst === 'BTC' ? 'BTC' : 'gold'}'s own data (Jan–Nov 2026, untouched Oct 1 – Nov 20 hold-out, 95 % CI excludes a 50 % coin flip): ${PASSED[inst].join('; ')}. Everything else tested (CVD and absorption on gold, footprint stacks, big trades, OI and funding, sessions, the bias on BTC and on 1h and above) stayed within a coin flip. Small tilts for context, not trade signals: a round trip costs about 10 bps, more than most of them earn.`)]) : null;
  const ins = fold('ins', 'Insights', r.insights[0] ?? '', () => [h('ul', 'ai-of-insights', ...r.insights.map(t => h('li', '', t)))]);
  // The head stays put and only the body scrolls (2026-11-22: a sticky head covered the first line on Safari and text ran past the edge).
  const body = h('div', 'ai-of-body', meterOf(r.edge, r.bias), sub, tfsBox, why, absBox, imb, ...(bt ? [bt] : []), h('div', 'ai-of-sec', `Liquidity map · ${r.all.length} clusters · fair chance of a touch in 4h`), ...(next ? [next] : []), side('above'), side('below'), ...(cal ? [cal] : []), ins,
    h('p', 'ai-of-warn', 'Estimates from trades, the book and the liquidity map: calibrated heuristics with their inputs shown, not signals or guarantees.'));
  box.replaceChildren(head, body);
  body.scrollTop = scroll;
}

const COUNTS: readonly PresetChoice<Exclude<OfCount, 'custom'>>[] = [
  { id: 'minimal', name: 'Minimal · 1 + 1', text: 'Only the likeliest BSL and SSL.' },
  { id: 'focused', name: 'Focused · 2 + 2', text: 'The two likeliest of each side.' },
  { id: 'standard', name: 'Standard · 3 + 3', text: 'Three a side: the default balance.' },
  { id: 'full', name: 'Full · 5 + 5', text: 'Five a side, for a wider picture.' },
];
const CHOICES: readonly PresetChoice<'scalp' | 'intraday' | 'swing'>[] = [
  { id: 'scalp', name: 'Scalp', text: 'The last 30 minutes, the book within ±0.4 %: quick, noisy.' },
  { id: 'intraday', name: 'Intraday', text: 'The last 90 minutes, the book within ±1 %: the default balance.' },
  { id: 'swing', name: 'Swing', text: 'The last 4 hours, the book within ±2.5 %: slower, fewer flips.' },
];
export function ofSettings(invalidate: () => void): void {
  const before = prefs().of;
  const set = (patch: Partial<OfPrefs>): void => { setPrefs({ of: { ...prefs().of, ...patch } }); invalidate(); };
  dialog({
    title: 'Order Flow Analysis', onCancel: () => set(before),
    defaults: [{ label: 'Reset to defaults', run: () => set({ ...OF_DEFAULTS, on: prefs().of.on }) }],
    tabs: [{ id: 'look', label: 'Inputs', build: body => {
      body.append(presetPicker(CHOICES, prefs().of.preset, v => set(v === 'custom' ? { preset: v } : { preset: v, ...OF_PRESETS[v] }), box => {
        const l = prefs().of;
        box.append(
          row('Look back', numberBox(l.lookback, { min: 10, max: 600, step: 5, width: 74, suffix: 'min' }, v => set({ lookback: v }))),
          row('Book band', numberBox(l.band, { min: 0.1, max: 10, step: 0.1, width: 74, suffix: '%' }, v => set({ band: v }))),
        );
      }, 'Set the window, band and level count yourself.'));
      body.append(section('Levels on the chart'),
        presetPicker(COUNTS, prefs().of.count, v => set(v === 'custom' ? { count: v } : { count: v, ...OF_COUNTS[v] }), box => {
          const l = prefs().of;
          box.append(
            row('BSL (above)', numberBox(l.bsl, { min: 0, max: 10, step: 1, width: 64 }, v => set({ bsl: Math.round(v) }))),
            row('SSL (below)', numberBox(l.ssl, { min: 0, max: 10, step: 1, width: 64 }, v => set({ ssl: Math.round(v) }))),
          );
        }, 'Choose how many of each side, 0 to 10.'),
        note('The chart shows only levels with a real edge: likelier to be taken within 4 h than their distance alone says, by +4 points or more (they stay until under +2). Levels hugging the price (inside the normal noise band) are never drawn; the panel lists them as "at price". If nothing has an edge, nothing is drawn.'));
      body.append(section('Show'),
        checkRow('Levels on the chart', prefs().of.levels, on => set({ levels: on })),
        checkRow('Panel', prefs().of.panel, on => set({ panel: on })),
        row('Panel position', segmented([['float', 'Floating'], ['dock', 'Docked']] as const, prefs().of.place, v => set({ place: v }))),
        checkRow('Pulled-wall (spoof) detection', prefs().of.spoof, on => set({ spoof: on })),
        note('Bias per timeframe (5m, 15m, 1h, 4h, 1D, 1W), each from its own bars over a window that suits it: price trend and CVD trend (35 % each), absorption and delta divergence (15 % each), plus the live book\'s imbalance and pulled walls as a small capped nudge on 5m–1h only. Each row\'s Why shows every input\'s points. Rows are smoothed over about a quarter of their bar and change label only 1.5 points past a threshold, so they do not flicker. The overall summary weighs higher timeframes more; the chart\'s timeframe is highlighted.'),
        note('Each timeframe\'s edge is its lean against how much that timeframe usually leans (the median over its own history: a week of trades averages out far more than an hour). Under 5 % Neutral, 5 to 10 % Slightly bullish or bearish, 10 % and over Bullish or Bearish.'),
        note('Levels come from the liquidity map only: the liquidation map\'s estimated clusters, the merged book\'s resting orders and Hyperliquid wallets\' liquidations, stops and targets, on the liquidation map\'s rows. BSL above the price (short liquidations, buy stops, asks), SSL below (long liquidations, sell stops, bids); ranked by size.'),
        note('Take-out chance for the next 1h, 4h, 1D and 1W: a random walk with each horizon\'s own volatility touching the level, calibrated on the coin\'s own history (how often levels that far were really touched, with the prior flow leaning toward them or not), nudged by the map (liquidations and stops pull, resting walls hold, a thin book eases). Each level\'s overall chance blends the four, longer horizons weighing more, tagged with whether the higher timeframes\' flow leans toward it; the list is sorted by it and the chart shows the likeliest of each side, as many as set above.'),
        note('Edge (BSL +8): the model\'s 4-h touch chance minus a distance-and-volatility-only chance, in points. Backtested on BTC and gold, Jun–Nov 2026, out of sample: only three inputs kept their lift (liquidations on the way to the level, the level\'s share of its side\'s liquidations, open interest\'s 4-h change); CVD, funding, long/short ratios and book depth did not and are not used. The lift is modest (Brier skill about +1 % at 4 h; levels at +3 to +10 were taken ~31 % of the time vs ~24 % by distance), none at 1 day.'));
    } }],
  });
}
