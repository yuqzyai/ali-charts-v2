import { FOOTPRINT_LOOKS, FP_CELL_IDS, type FootprintLook, type FpCells } from './footprint-ali.ts';

/**
 * Ali Charts' own settings (phase 4), kept in this browser apart from the original page's state: the layers' presets and custom values,
 * and the Chart settings dialog's choices. Every field is checked when read, so a saved file from an older build reads with defaults.
 */
export type FootprintPreset = 'simple' | 'balanced' | 'detailed' | 'custom';

export type LookPreset = 'simple' | 'balanced' | 'detailed' | 'custom';

/** The volume profile's look: value area share, width (share of the plot), row size, two tones, the value area shaded, POC line, labels. */
export interface VpLook { va: number; width: number; rows: 'coarse' | 'normal' | 'fine'; split: boolean; vaShade: boolean; pocLine: boolean; labels: boolean }
export const VP_LOOKS: Record<'simple' | 'balanced' | 'detailed', VpLook> = {
  simple: { va: 70, width: 0.14, rows: 'coarse', split: false, vaShade: false, pocLine: true, labels: false },
  balanced: { va: 70, width: 0.2, rows: 'normal', split: true, vaShade: true, pocLine: true, labels: true },
  detailed: { va: 70, width: 0.27, rows: 'fine', split: true, vaShade: true, pocLine: true, labels: true },
};

/** The liquidation map's model: the share of new positions at 5x, 10x, 25x, 50x and 100x, the map's opacity, the right-edge profile. */
export const LEVERAGES = [5, 10, 25, 50, 100] as const;
export interface LiqLook { tiers: number[]; opacity: number; profile: boolean }
export type LiqPreset = 'low' | 'balanced' | 'high' | 'custom';
export const LIQ_LOOKS: Record<'low' | 'balanced' | 'high', LiqLook> = {
  low: { tiers: [30, 35, 20, 10, 5], opacity: 0.85, profile: true },
  balanced: { tiers: [10, 25, 30, 22, 13], opacity: 0.85, profile: true },
  high: { tiers: [3, 10, 25, 32, 30], opacity: 0.85, profile: true },
};

export interface AliPrefs {
  /** cells: what each footprint cell says (Bid × Ask, Delta, Total volume, Imbalance). */
  footprint: { preset: FootprintPreset; custom: FootprintLook; cells?: FpCells };
  vp: { preset: LookPreset; custom: VpLook };
  liq: { preset: LiqPreset; custom: LiqLook };
  /** Layers hidden with the legend's eye: off, but still listed in the legend to show again. */
  hiddenLayers: string[];
  /** The Absorption indicator's look in Ali's frame (its detection settings are the store's `absorption`). */
  abs: AbsLook;
  /** Chart Settings (item 8): canvas, scales and status line, TradingView's. */
  chart: ChartLook;
  /** The watchlist's width (px) on a desktop (item 3). */
  watchW: number;
  /** The docked Order flow panel's width on a desktop (px). */
  ofW: number;
  /** The book strip's width (px) beside the price axis on a desktop (item 6). */
  bookW: number;
  /** Alerts also as system notifications (item 12), once the browser allowed them. */
  notify: boolean;
  /** The Hyperliquid Wallets layer: liquidations, stops and targets of followed wallets (recorded on this machine). */
  hlw: HlwPrefs;
  /** The Order Flow Analysis panel and its levels. */
  of: OfPrefs;
  /** The original's Hyperliquid liquidation-levels column right of the price axis (BTC only, its "Liquidations" button): off unless asked for. */
  liqColumn: boolean;
  /** The Liquidity map's four layers (Order Book is the store's heatmap switch), each layer's range and the wallets it counts. */
  lq: LqPrefs;
}

/** The Liquidity map's layers (MarketLens-like): the resting book, stop-losses, take-profits and liquidation levels. */
export type LqLayer = 'book' | 'sl' | 'tp' | 'liq';
export const LQ_LAYERS: readonly LqLayer[] = ['book', 'sl', 'tp', 'liq'];
export type LqPreset = 'major' | 'balanced' | 'detail' | 'custom';
/**
 * A layer's two-handle range, 0-100 % of the layer's reference size (its largest level, the 99th percentile over the history shown): levels
 * under `lo` are hidden, `hi` is where the colour tops out (lower: smaller levels look brighter).
 */
export interface LqRange { preset: LqPreset; lo: number; hi: number }
export const LQ_PRESETS: Record<Exclude<LqPreset, 'custom'>, { lo: number; hi: number }> = {
  major: { lo: 35, hi: 100 }, balanced: { lo: 10, hi: 70 }, detail: { lo: 1, hi: 35 },
};
export interface LqPrefs {
  sl: boolean; tp: boolean; liq: boolean;
  ranges: Record<LqLayer, LqRange>;
  /** Hyperliquid wallets counted where the recorder's followed wallets are the source (BTC from MarketLens counts every wallet). */
  wallets: 'all' | 'profitable';
  labels: boolean;
  /** The original LiquidityMapper's Hyperliquid stripe right of the live edge (BTC: HyperTracker's levels of every position). */
  stripe: boolean;
  /** The model estimate (from open interest) on the candles before the recorded history: off by default (MarketLens draws none).
   */
  estimate: boolean;
  /** Gold (XAU): the 11-venue estimate drawn muted under the recorded Hyperliquid levels, over the whole chart (Ali, 2026-11-22: on by
   *  default for gold only, where the recorder follows a few dozen holders; BTC stays recorded data only). */
  estGold: boolean;
  /** Levels the price swept (mitigated): hidden, a faint trail that fades out after the sweep (default), or kept to the live edge. */
  swept: LqSwept;
  alerts: LqAlerts;
  /** The prefs' version: 2 (2026-11-22) turned the grey stripe off and Liquidations alone on once, for prefs saved before (MarketLens's
   *  look: one kind at a time; Stop Losses and Take Profits stay a tap away). */
  v: number;
}
export type LqSwept = 'hide' | 'fade' | 'keep';
/** How long a swept level's trail takes to fade ('fade'). */
export const LQ_SWEPT_FADE_MS = 90 * 60_000;
/**
 * Liquidity alerts (approved 2026-11-21): the price coming within `nearPct` % of a stop-loss, take-profit or liquidation cluster of at
 * least `minUsd`, and (BTC, MarketLens) a book wall of at least `pullUsd` pulled before the price reached it. BTC-sized amounts, scaled
 * for the coin on screen as every size threshold is (`scaledUsd`). Through the page's alarms (toast, sound, notification, log).
 */
export type LqAlertPreset = 'big' | 'normal' | 'sensitive' | 'custom';
export interface LqAlerts { on: boolean; preset: LqAlertPreset; minUsd: number; nearPct: number; pulls: boolean; pullUsd: number }
export const LQ_ALERT_PRESETS: Record<Exclude<LqAlertPreset, 'custom'>, Pick<LqAlerts, 'minUsd' | 'nearPct' | 'pullUsd'>> = {
  big: { minUsd: 25_000_000, nearPct: 0.3, pullUsd: 10_000_000 },
  normal: { minUsd: 10_000_000, nearPct: 0.5, pullUsd: 5_000_000 },
  sensitive: { minUsd: 3_000_000, nearPct: 0.75, pullUsd: 2_000_000 },
};
const LQ_ALERTS_D: LqAlerts = { on: false, preset: 'normal', ...LQ_ALERT_PRESETS.normal, pulls: true };
const LQ_RANGE_D: LqRange = { preset: 'balanced', ...LQ_PRESETS.balanced };
export const LQ_DEFAULTS: LqPrefs = { sl: false, tp: false, liq: true, ranges: { book: { ...LQ_RANGE_D }, sl: { ...LQ_RANGE_D }, tp: { ...LQ_RANGE_D }, liq: { ...LQ_RANGE_D } }, wallets: 'all', labels: true, stripe: false, estimate: false, estGold: true, swept: 'fade', alerts: { ...LQ_ALERTS_D }, v: 2 };
function readLq(raw: unknown): LqPrefs {
  const s = obj(raw), r = obj(s.ranges), d = LQ_DEFAULTS, old = num(s.v, 1, 1, 99) < 2;
  const range = (v: unknown): LqRange => { const o = obj(v), lo = num(o.lo, LQ_RANGE_D.lo, 0, 99), hi = num(o.hi, LQ_RANGE_D.hi, 1, 100); return { preset: pick(o.preset, ['major', 'balanced', 'detail', 'custom'] as const, 'balanced'), lo: Math.min(lo, hi - 1), hi: Math.max(hi, lo + 1) }; };
  return { sl: old ? false : bool(s.sl, d.sl), tp: old ? false : bool(s.tp, d.tp), liq: old ? true : bool(s.liq, d.liq), ranges: { book: range(r.book), sl: range(r.sl), tp: range(r.tp), liq: range(r.liq) },
    wallets: pick(s.wallets, ['all', 'profitable'] as const, d.wallets), labels: bool(s.labels, d.labels), stripe: old ? false : bool(s.stripe, d.stripe), estimate: bool(s.estimate, d.estimate), estGold: bool(s.estGold, d.estGold), swept: pick(s.swept, ['hide', 'fade', 'keep'] as const, d.swept), alerts: readLqAlerts(s.alerts), v: 2 };
}
function readLqAlerts(raw: unknown): LqAlerts {
  const a = obj(raw), d = LQ_ALERTS_D;
  return { on: bool(a.on, d.on), preset: pick(a.preset, ['big', 'normal', 'sensitive', 'custom'] as const, d.preset), minUsd: num(a.minUsd, d.minUsd, 10_000, 1e10), nearPct: num(a.nearPct, d.nearPct, 0.05, 5), pulls: bool(a.pulls, d.pulls), pullUsd: num(a.pullUsd, d.pullUsd, 10_000, 1e10) };
}

export type HlwPreset = 'clean' | 'balanced' | 'everything' | 'custom';
export interface HlwPrefs { on: boolean; wallets: 'profitable' | 'all'; preset: HlwPreset; liq: boolean; sl: boolean; tp: boolean; minUsd: number; top: number; basis: boolean; labels: boolean }
export const HLW_PRESETS: Record<Exclude<HlwPreset, 'custom'>, Pick<HlwPrefs, 'liq' | 'sl' | 'tp' | 'minUsd' | 'top' | 'labels'>> = {
  clean: { liq: true, sl: false, tp: false, minUsd: 250_000, top: 12, labels: true },
  balanced: { liq: true, sl: true, tp: true, minUsd: 50_000, top: 30, labels: true },
  everything: { liq: true, sl: true, tp: true, minUsd: 0, top: 120, labels: false },
};
export const HLW_DEFAULTS: HlwPrefs = { on: false, wallets: 'profitable', preset: 'balanced', ...HLW_PRESETS.balanced, basis: true, labels: true };
function readHlw(raw: unknown): HlwPrefs {
  const s = obj(raw), d = HLW_DEFAULTS;
  return { on: bool(s.on, d.on), wallets: pick(s.wallets, ['profitable', 'all'] as const, d.wallets), preset: pick(s.preset, ['clean', 'balanced', 'everything', 'custom'] as const, d.preset),
    liq: bool(s.liq, d.liq), sl: bool(s.sl, d.sl), tp: bool(s.tp, d.tp), minUsd: num(s.minUsd, d.minUsd, 0, 1e9), top: num(s.top, d.top, 3, 300), basis: bool(s.basis, d.basis), labels: bool(s.labels, d.labels) };
}

export type OfPreset = 'scalp' | 'intraday' | 'swing' | 'custom';
/** How many BSL and SSL the chart draws: named counts, or Custom (each side 0–10). */
export type OfCount = 'minimal' | 'focused' | 'standard' | 'full' | 'custom';
export const OF_COUNTS: Record<Exclude<OfCount, 'custom'>, { bsl: number; ssl: number }> = {
  minimal: { bsl: 1, ssl: 1 }, focused: { bsl: 2, ssl: 2 }, standard: { bsl: 3, ssl: 3 }, full: { bsl: 5, ssl: 5 },
};
/** Where the panel stands on a desktop: a block floating over the chart (dragged anywhere, `pos`) or docked beside it. */
export type OfPlace = 'float' | 'dock';
/** A floating panel's place: its left and top in the chart's box (px), and whether it is folded to its head. */
export interface OfPos { x: number; y: number }
export interface OfPrefs { on: boolean; preset: OfPreset; lookback: number; band: number; levels: boolean; maxLevels: number; spoof: boolean; panel: boolean;
  count: OfCount; bsl: number; ssl: number; place: OfPlace; pos: OfPos | null; posPhone: OfPos | null; folded: boolean }
export const OF_PRESETS: Record<Exclude<OfPreset, 'custom'>, Pick<OfPrefs, 'lookback' | 'band' | 'maxLevels'>> = {
  scalp: { lookback: 30, band: 0.4, maxLevels: 6 },
  intraday: { lookback: 90, band: 1, maxLevels: 8 },
  swing: { lookback: 240, band: 2.5, maxLevels: 10 },
};
export const OF_DEFAULTS: OfPrefs = { on: false, preset: 'intraday', ...OF_PRESETS.intraday, levels: true, spoof: true, panel: true,
  count: 'standard', ...OF_COUNTS.standard, place: 'float', pos: null, posPhone: null, folded: false };
const readPos = (v: unknown): OfPos | null => { const o = obj(v); return typeof o.x === 'number' && typeof o.y === 'number' && Number.isFinite(o.x) && Number.isFinite(o.y) ? { x: Math.round(o.x), y: Math.round(o.y) } : null; };
function readOf(raw: unknown): OfPrefs {
  const s = obj(raw), d = OF_DEFAULTS;
  return { on: bool(s.on, d.on), preset: pick(s.preset, ['scalp', 'intraday', 'swing', 'custom'] as const, d.preset), lookback: num(s.lookback, d.lookback, 10, 600), band: num(s.band, d.band, 0.1, 10),
    levels: bool(s.levels, d.levels), maxLevels: num(s.maxLevels, d.maxLevels, 2, 20), spoof: bool(s.spoof, d.spoof), panel: bool(s.panel, d.panel),
    count: pick(s.count, ['minimal', 'focused', 'standard', 'full', 'custom'] as const, d.count), bsl: Math.round(num(s.bsl, d.bsl, 0, 10)), ssl: Math.round(num(s.ssl, d.ssl, 0, 10)),
    place: pick(s.place, ['float', 'dock'] as const, d.place), pos: readPos(s.pos), posPhone: readPos(s.posPhone), folded: bool(s.folded, d.folded) };
}

/** Chart Settings: colours empty mean the theme's. */
export interface ChartLook {
  bg: string;
  gridV: boolean; gridH: boolean; gridColor: string;
  crossColor: string; crossStyle: 'solid' | 'dashed' | 'dotted'; crossWidth: number;
  watermark: boolean; watermarkColor: string;
  lastLabel: boolean; priceLine: boolean; countdown: boolean;
  status: { title: boolean; venues: boolean; ohlc: { o: boolean; h: boolean; l: boolean; c: boolean }; change: boolean; volume: boolean; values: boolean; legend: boolean };
}
export const CHART_DEFAULTS: ChartLook = {
  bg: '', gridV: true, gridH: true, gridColor: '', crossColor: '', crossStyle: 'dashed', crossWidth: 1, watermark: false, watermarkColor: 'rgba(255,255,255,0.06)',
  lastLabel: true, priceLine: true, countdown: true,
  status: { title: true, venues: true, ohlc: { o: true, h: true, l: true, c: true }, change: true, volume: true, values: true, legend: true },
};
const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\([\d.,\s]+\))$/i;
const col = (v: unknown, d: string): string => typeof v === 'string' && (v === '' || COLOR_RE.test(v)) ? v : d;
function readChart(raw: unknown): ChartLook {
  const s = obj(raw), d = CHART_DEFAULTS, st = obj(s.status), o = obj(st.ohlc);
  return {
    bg: col(s.bg, d.bg), gridV: bool(s.gridV, d.gridV), gridH: bool(s.gridH, d.gridH), gridColor: col(s.gridColor, d.gridColor),
    crossColor: col(s.crossColor, d.crossColor), crossStyle: pick(s.crossStyle, ['solid', 'dashed', 'dotted'] as const, d.crossStyle), crossWidth: num(s.crossWidth, d.crossWidth, 1, 4),
    watermark: bool(s.watermark, d.watermark), watermarkColor: col(s.watermarkColor, d.watermarkColor),
    lastLabel: bool(s.lastLabel, d.lastLabel), priceLine: bool(s.priceLine, d.priceLine), countdown: bool(s.countdown, d.countdown),
    status: { title: bool(st.title, true), venues: bool(st.venues, true), ohlc: { o: bool(o.o, true), h: bool(o.h, true), l: bool(o.l, true), c: bool(o.c, true) }, change: bool(st.change, true), volume: bool(st.volume, true), values: bool(st.values, true), legend: bool(st.legend, true) },
  };
}

/** Absorption markers: the passive buyers' (a floor held) and sellers' (a ceiling held) colours, the size labels, and the detection preset. */
export interface AbsLook { preset: 'sensitive' | 'balanced' | 'strict' | 'whales' | 'custom'; buy: string; sell: string; labels: boolean; size: number }
export const ABS_DEFAULTS: AbsLook = { preset: 'balanced', buy: '#2fd5b0', sell: '#ff5c8a', labels: true, size: 1 };
function readAbs(raw: unknown): AbsLook {
  const s = obj(raw), d = ABS_DEFAULTS;
  return { preset: pick(s.preset, ['sensitive', 'balanced', 'strict', 'whales', 'custom'] as const, d.preset), buy: col(s.buy, d.buy) || d.buy, sell: col(s.sell, d.sell) || d.sell, labels: bool(s.labels, d.labels), size: num(s.size, d.size, 0.6, 1.8) };
}

const KEY = 'ali-prefs-v1';
export const PREFS_DEFAULTS: AliPrefs = {
  footprint: { preset: 'balanced', custom: { ...FOOTPRINT_LOOKS.balanced } },
  vp: { preset: 'balanced', custom: { ...VP_LOOKS.balanced } },
  liq: { preset: 'balanced', custom: { ...LIQ_LOOKS.balanced, tiers: [...LIQ_LOOKS.balanced.tiers] } },
  hiddenLayers: [],
  abs: ABS_DEFAULTS,
  chart: CHART_DEFAULTS,
  watchW: 286,
  ofW: 340,
  bookW: 112,
  notify: false,
  hlw: HLW_DEFAULTS,
  of: OF_DEFAULTS,
  liqColumn: false,
  lq: LQ_DEFAULTS,
};

const obj = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const bool = (v: unknown, d: boolean): boolean => typeof v === 'boolean' ? v : d;
const num = (v: unknown, d: number, lo: number, hi: number): number => typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => list.includes(v as T) ? v as T : d;

function readLook(raw: unknown, d: FootprintLook): FootprintLook {
  const s = obj(raw);
  return { numbers: bool(s.numbers, d.numbers), shade: pick(s.shade, ['delta', 'volume'] as const, d.shade), imbalance: bool(s.imbalance, d.imbalance), ratio: num(s.ratio, d.ratio, 1.5, 6), poc: bool(s.poc, d.poc), summary: bool(s.summary, d.summary), outline: bool(s.outline, d.outline) };
}

function readVp(raw: unknown, d: VpLook): VpLook {
  const s = obj(raw);
  return { va: num(s.va, d.va, 30, 95), width: num(s.width, d.width, 0.06, 0.45), rows: pick(s.rows, ['coarse', 'normal', 'fine'] as const, d.rows), split: bool(s.split, d.split), vaShade: bool(s.vaShade, d.vaShade), pocLine: bool(s.pocLine, d.pocLine), labels: bool(s.labels, d.labels) };
}
function readLiq(raw: unknown, d: LiqLook): LiqLook {
  const s = obj(raw), t = Array.isArray(s.tiers) && s.tiers.length === LEVERAGES.length ? s.tiers.map((x, i) => num(x, d.tiers[i]!, 0, 100)) : [...d.tiers];
  return { tiers: t.some(x => x > 0) ? t : [...d.tiers], opacity: num(s.opacity, d.opacity, 0.2, 1), profile: bool(s.profile, d.profile) };
}

export function readPrefs(raw: unknown): AliPrefs {
  const s = obj(raw), fp = obj(s.footprint), vp = obj(s.vp), lq = obj(s.liq), d = PREFS_DEFAULTS;
  return {
    footprint: { preset: pick(fp.preset, ['simple', 'balanced', 'detailed', 'custom'] as const, d.footprint.preset), custom: readLook(fp.custom, d.footprint.custom), cells: pick(fp.cells, FP_CELL_IDS, 'bidask') },
    vp: { preset: pick(vp.preset, ['simple', 'balanced', 'detailed', 'custom'] as const, d.vp.preset), custom: readVp(vp.custom, d.vp.custom) },
    liq: { preset: pick(lq.preset, ['low', 'balanced', 'high', 'custom'] as const, d.liq.preset), custom: readLiq(lq.custom, d.liq.custom) },
    hiddenLayers: Array.isArray(s.hiddenLayers) ? s.hiddenLayers.filter((x): x is string => typeof x === 'string').slice(0, 40) : [],
    abs: readAbs(s.abs),
    chart: readChart(s.chart),
    watchW: num(s.watchW, d.watchW, 200, 520),
    ofW: num(s.ofW, d.ofW, 280, 560),
    bookW: num(s.bookW, d.bookW, 60, 240),
    notify: bool(s.notify, false),
    hlw: readHlw(s.hlw),
    of: readOf(s.of),
    liqColumn: bool(s.liqColumn, false),
    lq: readLq(s.lq),
  };
}

let current: AliPrefs = (() => { try { return readPrefs(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { return readPrefs(null); } })();
const listeners = new Set<(p: AliPrefs) => void>();

export const prefs = (): AliPrefs => current;
export function setPrefs(patch: Partial<AliPrefs>): void {
  current = readPrefs({ ...current, ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* full: kept for this page */ }
  for (const l of listeners) l(current);
}
export function onPrefs(l: (p: AliPrefs) => void): () => void { listeners.add(l); return () => listeners.delete(l); }

/** What each footprint cell says. */
export const footprintCells = (p: AliPrefs = current): FpCells => p.footprint.cells ?? 'bidask';
/** The footprint's look as its preset (or Custom) says. */
export const footprintLook = (p: AliPrefs = current): FootprintLook => p.footprint.preset === 'custom' ? p.footprint.custom : FOOTPRINT_LOOKS[p.footprint.preset];
export const vpLook = (p: AliPrefs = current): VpLook => p.vp.preset === 'custom' ? p.vp.custom : VP_LOOKS[p.vp.preset];
/** The preset's (or Custom's) leverages; the opacity and the right-edge profile are the style tab's own, whatever the preset. */
export const liqLook = (p: AliPrefs = current): LiqLook => ({ ...p.liq.custom, tiers: p.liq.preset === 'custom' ? p.liq.custom.tiers : [...LIQ_LOOKS[p.liq.preset].tiers] });
/** The liquidation model's tiers as [leverage, share] with the shares summing to 1. */
export function liqTiers(look: LiqLook = liqLook()): [number, number][] {
  const sum = look.tiers.reduce((a, b) => a + b, 0) || 1;
  return LEVERAGES.map((lev, i) => [lev, (look.tiers[i] ?? 0) / sum] as [number, number]).filter(([, w]) => w > 0);
}
