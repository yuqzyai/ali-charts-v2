import type { View } from '../view.ts';
import type { Palette } from '../theme.ts';
import type { CandleRow, OiBar } from '../store.ts';
import type { ProfileAnswer } from '../../shared/footprint.ts';
import { valueArea } from '../../shared/profile.ts';
import { price as fmtPrice } from '../format.ts';
import { fillRound, R, plateFill, plateText, lightUi } from '../round.ts';

/**
 * Ali Charts' own chart layers (Ali's fork, phase 3), drawn by the map on its overlay canvas in place of the original's: a bid x ask
 * footprint with delta-coloured cells, diagonal imbalances, each candle's point of control and a delta / volume row; a visible-range volume
 * profile (TradingView-like: bars off the right edge, value area brighter, point of control in amber); and an estimated liquidation heatmap
 * from open-interest changes at common leverages (Coinglass-like: a model, labelled as an estimate).
 */
export interface LayerFrame { ctx: CanvasRenderingContext2D; view: View; pw: number; ph: number; palette: Palette; tfMs: number; phone: boolean; /** Where the chart's legend ends: labels are kept below it. */ top: number }

const BUY = [38, 196, 150] as const, SELL = [240, 96, 58] as const, AMBER = '#ffb02e';
const rgba = (c: readonly number[], a: number): string => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** A compact amount: 0.42, 7.3, 64, 812, 4.2k, 38k, 1.2M. */
export function amount(x: number): string {
  const a = Math.abs(x), s = x < 0 ? '−' : '';
  if (a >= 1e9) return `${s}${(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${s}${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${s}${(a / 1e3).toFixed(0)}k`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}k`;
  if (a >= 100) return `${s}${a.toFixed(0)}`;
  if (a >= 10) return `${s}${a.toFixed(1)}`;
  if (a > 0) return `${s}${a.toFixed(2)}`;
  return '0';
}

// ---- volume profile ----------------------------------------------------------------------------------------------------------------

export interface VolumeProfileOptions { share: number; width: number; label: string; split?: boolean; vaShade?: boolean; pocLine?: boolean; labels?: boolean }
export interface ProfileShape { poc: number; vah: number; val: number; step: number; rows: Map<number, [number, number]>; max: number }

/** The answer's rows added up on rows of `step` (by their middles), with the point of control and value area. */
export function profileShape(answer: ProfileAnswer, step: number, share: number): ProfileShape | null {
  const rows = new Map<number, [number, number]>();
  for (const inst of answer.instruments) for (const [low, buy, sell] of inst.rows) {
    const k = Math.floor((low + inst.step / 2) / step), r = rows.get(k) ?? [0, 0];
    r[0] += buy; r[1] += sell; rows.set(k, r);
  }
  if (!rows.size) return null;
  const keys = [...rows.keys()], lo = Math.min(...keys), hi = Math.max(...keys);
  if (hi - lo > 200_000) return null;
  const vols = new Float64Array(hi - lo + 1);
  let max = 0;
  for (const [k, [b, s]] of rows) { vols[k - lo] = b + s; max = Math.max(max, b + s); }
  const area = valueArea(vols, share);
  if (!area) return null;
  return { poc: (lo + area.poc + 0.5) * step, val: (lo + area.lo) * step, vah: (lo + area.hi + 1) * step, step, rows, max };
}

/**
 * The visible range's volume profile, off the right edge of the plot: a bar per row as long as its volume, bought and sold in two tones,
 * the value area brighter and shaded faintly across the plot, the point of control in amber with its price.
 */
export function paintVolumeProfileAli(f: LayerFrame, shape: ProfileShape, o: VolumeProfileOptions): void {
  const { ctx, view: v, pw, ph } = f, rowPx = Math.abs(v.yOf(0, ph) - v.yOf(shape.step, ph));
  const maxW = Math.max(40, pw * o.width), right = pw - 1;
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();
  // The value area, faintly across the plot.
  const yH = v.yOf(shape.vah, ph), yL = v.yOf(shape.val, ph);
  if (o.vaShade !== false) { ctx.fillStyle = 'rgba(255,176,46,0.035)'; ctx.fillRect(0, yH, pw, yL - yH); }
  const gap = rowPx >= 4 ? 1 : 0;
  for (const [k, [buy, sell]] of shape.rows) {
    const low = k * shape.step, yTop = v.yOf(low + shape.step, ph), h = Math.max(1, rowPx - gap);
    if (yTop > ph || yTop + h < 0) continue;
    const total = buy + sell, w = maxW * total / shape.max, inVa = low + shape.step / 2 >= shape.val && low + shape.step / 2 <= shape.vah;
    const isPoc = shape.poc >= low && shape.poc < low + shape.step;
    const a = inVa ? 0.5 : 0.2, wb = total > 0 ? w * buy / total : 0;
    if (isPoc) { ctx.fillStyle = 'rgba(255,176,46,0.92)'; ctx.fillRect(right - w, yTop, w, h); continue; }
    if (o.split === false) { ctx.fillStyle = `rgba(200,202,212,${inVa ? 0.42 : 0.18})`; ctx.fillRect(right - w, yTop, w, h); continue; }
    ctx.fillStyle = rgba(BUY, a * 0.8); ctx.fillRect(right - w, yTop, wb, h);
    ctx.fillStyle = rgba(SELL, a * 0.8); ctx.fillRect(right - w + wb, yTop, w - wb, h);
  }
  // Point of control: a thin amber line across the plot and its price beside the bar.
  const yP = v.yOf(shape.poc, ph);
  if (o.pocLine !== false && yP >= 0 && yP <= ph) {
    ctx.strokeStyle = 'rgba(255,176,46,0.55)'; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
    ctx.beginPath(); ctx.moveTo(0, Math.round(yP) + 0.5); ctx.lineTo(right - maxW * 0.02, Math.round(yP) + 0.5); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.font = `600 10px ${MONO}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
  const tag = (y: number, text: string, color: string): void => {
    if (y < 8 || y > ph - 8) return;
    const tw = ctx.measureText(text).width + 8, x = right - maxW - 6;
    ctx.fillStyle = plateFill(0.82); fillRound(ctx, x - tw, y - 8, tw, 16, R.label);
    ctx.fillStyle = lightUi() && color !== AMBER ? plateText() : lightUi() ? '#a8650a' : color; ctx.fillText(text, x - 4, y);
  };
  if (o.pocLine !== false) tag(yP, `POC ${fmtPrice(shape.poc)}`, AMBER);
  if (o.labels !== false) {
    tag(yH, `VAH ${fmtPrice(shape.vah)}`, 'rgba(230,230,235,0.8)');
    tag(yL, `VAL ${fmtPrice(shape.val)}`, 'rgba(230,230,235,0.8)');
  }
  if (!f.phone) { ctx.textAlign = 'right'; ctx.font = `10px ${MONO}`; ctx.fillStyle = 'rgba(170,172,180,0.7)'; ctx.fillText(o.label, right - 2, 12); }
  ctx.restore();
}

// ---- estimated liquidation heatmap --------------------------------------------------------------------------------------------------

/** The leverages positions are assumed to be opened at, and the share of new open interest at each (a common model; not measured). */
export const LEVERAGE_TIERS: readonly (readonly [number, number])[] = [[5, 0.1], [10, 0.25], [25, 0.3], [50, 0.22], [100, 0.13]];
const MAINT = 0.004;

export interface LiqEstimate {
  t0: number; tf: number; cols: number; p0: number; step: number; rows: number;
  /** Long and short liquidation USD still resting per column (after the column's candle) and row: cols x rows, row 0 the lowest price. */
  long: Float32Array; short: Float32Array;
  /** What rests after the last candle. */
  lastLong: Float32Array; lastShort: Float32Array;
  max: number; source: 'oi' | 'volume'; key: string;
  /** The leverages modelled, as text ("5–100x"). */
  levs: string;
  /** Levels the price reached (liquidated, "mitigated"): the column of the candle that took them, the row and what rested there. */
  sweeps: { col: number; row: number; usd: number; long: boolean }[];
}

/**
 * Where leveraged positions would be liquidated, estimated candle by candle: open interest added in a candle (or, without open interest, a
 * quarter of its volume) is taken as new positions at the candle's typical price, longs and shorts split by its taker buys (or its direction),
 * spread over `LEVERAGE_TIERS`; each lands at its liquidation price (entry x (1 -/+ 1/leverage + maintenance)). Open interest that leaves closes
 * every resting level in proportion; a level the price reaches is liquidated and gone.
 */
export function estimateLiquidations(candles: readonly CandleRow[], oi: readonly OiBar[], tfMs: number, tiers: readonly (readonly [number, number])[] = LEVERAGE_TIERS): LiqEstimate | null {
  const cs = candles.filter(c => c[2] > 0 && c[3] > 0);
  if (cs.length < 20) return null;
  let lo = Infinity, hi = -Infinity;
  for (const c of cs) { lo = Math.min(lo, c[3]); hi = Math.max(hi, c[2]); }
  const ref = cs[cs.length - 1]![4] || hi;
  // Rows of about 0.035 % of the price (a gold dollar and a bit), from 20 % under the lowest low to 20 % over the highest high (5x's reach).
  const p0 = lo * 0.8, p1 = hi * 1.2, rows = Math.max(200, Math.min(1600, Math.round((p1 - p0) / (ref * 0.00035)))), step = (p1 - p0) / rows;
  const t0 = cs[0]![0], cols = cs.length;
  const oiAt = new Map<number, number>();
  for (const b of oi) if (b[4] > 0) oiAt.set(Math.floor(b[0] / tfMs) * tfMs, b[4]);
  // Open interest is used once it covers enough of the candles (readings at least every few candles: a 5-minute history under 1-minute
  // candles counts); between readings it holds, so its change lands on the candle of the next reading.
  const covered = cs.filter(c => oiAt.has(Math.floor(c[0] / tfMs) * tfMs)).length;
  const useOi = covered >= Math.max(30, cs.length * 0.15);
  const long = new Float32Array(cols * rows), short = new Float32Array(cols * rows);
  const L = new Float64Array(rows), S = new Float64Array(rows);
  let prevOi = NaN, max = 0;
  const sweeps: LiqEstimate['sweeps'] = [];
  const rowOf = (p: number): number => Math.floor((p - p0) / step);
  for (let i = 0; i < cols; i++) {
    const c = cs[i]!, [, o, h, l, cl, vol] = c, typical = (h + l + cl) / 3;
    const now = useOi ? oiAt.get(Math.floor(c[0] / tfMs) * tfMs) : undefined;
    let added = 0;
    if (useOi) {
      if (now !== undefined && Number.isFinite(prevOi)) {
        const d = now - prevOi;
        if (d > 0) added = d;
        else if (d < 0 && prevOi > 0) { const keep = Math.max(0, 1 + d / prevOi); for (let r = 0; r < rows; r++) { L[r]! *= keep; S[r]! *= keep; } }
      }
      if (now !== undefined) prevOi = now;
    } else added = (vol > 0 ? vol : 0) * 0.25;
    if (added > 0) {
      const usd = added * typical, buys = c[7], buyShare = buys !== undefined && vol > 0 ? Math.max(0.2, Math.min(0.8, buys / vol)) : cl >= o ? 0.56 : 0.44;
      for (const [lev, w] of tiers) {
        const lp = typical * (1 - 1 / lev + MAINT), sp = typical * (1 + 1 / lev - MAINT);
        const rl = rowOf(lp), rs = rowOf(sp);
        if (rl >= 0 && rl < rows) L[rl]! += usd * buyShare * w;
        if (rs >= 0 && rs < rows) S[rs]! += usd * (1 - buyShare) * w;
      }
    }
    // Levels the candle reached are liquidated: longs at or above its low, shorts at or below its high (kept as sweeps for their trail).
    for (let r = Math.max(0, rowOf(l)); r < rows; r++) { if (L[r]! > 0) sweeps.push({ col: i, row: r, usd: L[r]!, long: true }); L[r] = 0; }
    for (let r = Math.min(rows - 1, rowOf(h)); r >= 0; r--) { if (S[r]! > 0) sweeps.push({ col: i, row: r, usd: S[r]!, long: false }); S[r] = 0; }
    for (let r = 0; r < rows; r++) { const a = L[r]!, b = S[r]!; long[i * rows + r] = a; short[i * rows + r] = b; if (a > max) max = a; if (b > max) max = b; }
  }
  const last = cs[cols - 1]!;
  const levs = tiers.map(t => t[0]);
  return { t0, tf: tfMs, cols, p0, step, rows, long, short, lastLong: Float32Array.from(L), lastShort: Float32Array.from(S), max, source: useOi ? 'oi' : 'volume', key: `${t0}|${last[0]}|${last[4]}|${cols}|${oi.length}|${tiers.map(t => t.join(':')).join(',')}`, levs: levs.length ? `${Math.min(...levs)}–${Math.max(...levs)}x` : '', sweeps };
}

/** Coinglass-like ramp: deep violet, teal, green, yellow. */
const LIQ_STOPS: readonly [number, readonly number[]][] = [[0, [40, 8, 70]], [0.35, [36, 92, 140]], [0.6, [32, 170, 150]], [0.8, [140, 220, 90]], [1, [255, 236, 60]]];
function liqColor(k: number): readonly number[] {
  let i = 1; while (i < LIQ_STOPS.length - 1 && LIQ_STOPS[i]![0] < k) i++;
  const [a, ca] = LIQ_STOPS[i - 1]!, [b, cb] = LIQ_STOPS[i]!, f = Math.max(0, Math.min(1, (k - a) / (b - a)));
  return [0, 1, 2].map(j => Math.round(ca[j]! + (cb[j]! - ca[j]!) * f));
}

/** The estimate under recorded levels (gold): a slate ramp, so the model never reads as the recorded lines drawn over it. */
const mutedColor = (k: number): readonly number[] => [Math.round(52 + 98 * k), Math.round(60 + 104 * k), Math.round(78 + 112 * k)];

/** The estimate as an image (a pixel per candle and row), worked out once an estimate and range (the Liquidity map's low / high handles, %). */
export class LiqImage {
  #key = ''; #canvas: HTMLCanvasElement | OffscreenCanvas | null = null; #norm = 1;
  image(e: LiqEstimate, range: { lo: number; hi: number } = { lo: 3, hi: 100 }, muted = false): { canvas: HTMLCanvasElement | OffscreenCanvas; norm: number } | null {
    const key = `${e.key}|${range.lo}|${range.hi}|${muted}`;
    if (this.#key === key && this.#canvas) return { canvas: this.#canvas, norm: this.#norm };
    const { cols, rows } = e, all: number[] = [];
    for (let i = 0; i < e.long.length; i += 7) { const x = e.long[i]! + e.short[i]!; if (x > 0) all.push(x); }
    all.sort((a, b) => a - b);
    const ref = all.length ? all[Math.floor(all.length * 0.99)]! : e.max || 1, norm = ref * range.hi / 100, floor = range.lo / 100 * ref;
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(cols, rows) : Object.assign(document.createElement('canvas'), { width: cols, height: rows });
    const g = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!g) return null;
    const img = g.createImageData(cols, rows);
    for (let i = 0; i < cols; i++) for (let r = 0; r < rows; r++) {
      const x = e.long[i * rows + r]! + e.short[i * rows + r]!;
      if (!(x > 0) || x < floor) continue;
      const k = Math.min(1, x / norm);
      if (k < 0.03) continue;
      const c = muted ? mutedColor(Math.pow(k, 0.6)) : liqColor(Math.pow(k, 0.6)), o = ((rows - 1 - r) * cols + i) * 4;
      img.data[o] = c[0]!; img.data[o + 1] = c[1]!; img.data[o + 2] = c[2]!; img.data[o + 3] = Math.round(255 * Math.min(1, 0.12 + 0.85 * Math.pow(k, 0.7)) * (muted ? 0.45 : 1));
    }
    g.putImageData(img, 0, 0);
    this.#key = key; this.#canvas = canvas; this.#norm = norm;
    return { canvas, norm };
  }
}

/** The colour a size takes on the Liquidations ramp (k 0-1), for the swept trails drawn beside the heat (ali/liquidity.ts too). */
export function liqRampColor(k: number): readonly number[] { return liqColor(Math.pow(Math.max(0, Math.min(1, k)), 0.6)); }

/**
 * A swept (mitigated) level's trail: from where the price took it, a thin line at its price that fades out over `fadeMs` (or runs on to
 * `until` at a steady faint alpha with 'keep'), a small tick where it was taken. Its alpha starts at a third of what the level had.
 */
export function paintSweptTrail(f: LayerFrame, px: number, tSwept: number, k: number, keep: boolean, fadeMs: number, until: number, thick: number, alpha: number): void {
  const { ctx, view: v, pw, ph } = f, y = v.yOf(px, ph);
  if (y < -4 || y > ph + 4) return;
  const tEnd = keep ? until : Math.min(until, tSwept + fadeMs), xa = v.xOf(tSwept, pw), xb = v.xOf(tEnd, pw);
  if (xb < 0 || xa > pw || xb - xa < 1) return;
  const c = liqRampColor(k), a = Math.min(0.55, (0.16 + 0.5 * Math.pow(k, 0.7)) * alpha), hh = Math.max(1, Math.min(2, thick));
  if (keep) ctx.fillStyle = rgba(c, a * 0.75);
  else {
    // The gradient runs over the whole fade even when the trail is cut short (by the live edge or the record): the alpha says its age.
    const xf = v.xOf(tSwept + fadeMs, pw), g = ctx.createLinearGradient(xa, 0, Math.max(xa + 1, xf), 0);
    g.addColorStop(0, rgba(c, a)); g.addColorStop(1, rgba(c, 0)); ctx.fillStyle = g;
  }
  ctx.fillRect(xa, y - hh / 2, xb - xa, hh);
  // The tick where it was taken: a short bright notch, so a swept level reads as taken, not as resting.
  ctx.fillStyle = rgba(c, Math.min(0.9, a * 2.2)); ctx.fillRect(xa - 1, y - 2.5, 2, 5);
}

/** The estimate's sweeps as trails, the largest first (at most 600 drawn), those under the low handle left out. */
function paintEstimateSweeps(f: LayerFrame, e: LiqEstimate, norm: number, o: LiqPaintOpts, opacity: number): void {
  const fadeMs = o.fadeMs ?? 4 * 3600_000, keep = o.swept === 'keep', until = Math.min(e.t0 + e.cols * e.tf, o.before ?? Infinity);
  const floor = (o.range?.lo ?? 3) / (o.range?.hi ?? 100) * norm, v = f.view, tL = v.tOf(0, f.pw), tR = v.tOf(f.pw, f.pw);
  const rowPx = Math.abs(v.yOf(0, f.ph) - v.yOf(e.step, f.ph));
  const list = e.sweeps.filter(s => s.usd >= floor && e.t0 + s.col * e.tf <= tR && (keep || e.t0 + s.col * e.tf + fadeMs >= tL)).sort((a, b) => b.usd - a.usd).slice(0, 600);
  for (const s of list) paintSweptTrail(f, e.p0 + (s.row + 0.5) * e.step, e.t0 + s.col * e.tf, Math.min(1, s.usd / norm), keep, fadeMs, until, rowPx, opacity);
}

/**
 * The estimate drawn under the candles: each level as a band from the candle that opened it to the one that liquidated it (or on past the
 * live edge, fading), and beside the price axis what rests now by row, shorts above the price and longs below, the largest clusters named.
 */
export interface LiqPaintOpts {
  /** The Liquidity map's range for this layer (%). */
  range?: { lo: number; hi: number };
  /** Drawn only before this time (the recorded Hyperliquid levels take over from it). */
  before?: number;
  /** What rests now carried past the last candle (off where real levels or the BTC stripe stand there). */
  carry?: boolean;
  /** Swept levels: hidden, a trail fading over `fadeMs` after the candle that took them, or kept to the live edge. */
  swept?: 'hide' | 'fade' | 'keep';
  fadeMs?: number;
  /** Drawn muted (slate, faint) under recorded levels, with no trails: gold's estimate under its Hyperliquid wallets' levels. */
  muted?: boolean;
}
export function paintLiquidationsAli(f: LayerFrame, e: LiqEstimate, img: LiqImage, mark: number, opacity: number, profile = true, o: LiqPaintOpts = {}): void {
  const { ctx, view: v, pw, ph } = f, got = img.image(e, o.range, o.muted);
  if (!got) return;
  const x0 = v.xOf(e.t0, pw), x1 = v.xOf(e.t0 + e.cols * e.tf, pw), yTop = v.yOf(e.p0 + e.rows * e.step, ph), yBot = v.yOf(e.p0, ph);
  const clipX = o.before !== undefined && Number.isFinite(o.before) ? Math.max(0, Math.min(pw, v.xOf(o.before, pw))) : pw;
  if (clipX <= 0) return;
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, clipX, ph); ctx.clip();
  ctx.globalAlpha = opacity; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(got.canvas as CanvasImageSource, x0, yTop, x1 - x0, yBot - yTop);
  if (o.swept && o.swept !== 'hide' && !o.muted) paintEstimateSweeps(f, e, got.norm, o, opacity);
  // Past the last candle: what rests now, carried on to the right edge, fading.
  if (x1 < pw && o.carry !== false) {
    ctx.globalAlpha = opacity * 0.75;
    ctx.drawImage(got.canvas as CanvasImageSource, e.cols - 1, 0, 1, e.rows, x1, yTop, pw - x1, yBot - yTop);
  }
  ctx.globalAlpha = 1;
  // The profile of what rests now, at the right edge.
  const rowPx = Math.abs(yBot - yTop) / e.rows, maxW = Math.min(110, pw * 0.16);
  // Rows grouped to at least 2 px.
  const group = Math.max(1, Math.ceil(2 / Math.max(rowPx, 1e-6)));
  const sums: { y: number; h: number; usd: number; long: boolean; price: number }[] = [];
  let top = 0;
  for (let r = 0; r < e.rows; r += group) {
    let l = 0, s = 0;
    for (let k = r; k < Math.min(e.rows, r + group); k++) { l += e.lastLong[k]!; s += e.lastShort[k]!; }
    const y = v.yOf(e.p0 + (r + group) * e.step, ph), h = Math.max(1, rowPx * group - 0.5), price = e.p0 + (r + group / 2) * e.step;
    if (y > ph || y + h < 0) continue;
    if (l > 0) sums.push({ y, h, usd: l, long: true, price });
    if (s > 0) sums.push({ y, h, usd: s, long: false, price });
    top = Math.max(top, l, s);
  }
  if (!profile) top = 0;
  if (top > 0) {
    for (const b of sums) {
      const w = maxW * Math.sqrt(b.usd / top);
      ctx.fillStyle = b.long ? 'rgba(80,200,255,0.55)' : 'rgba(255,190,60,0.6)';
      ctx.fillRect(pw - w, b.y, w, b.h);
    }
    ctx.font = `600 10px ${MONO}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    const named = [...sums].sort((a, b) => b.usd - a.usd).slice(0, 4), placed: number[] = [];
    for (const b of named) {
      const cy = b.y + b.h / 2; if (placed.some(y => Math.abs(y - cy) < 16) || cy < f.top + 24 || cy > ph - 40) continue;
      placed.push(cy);
      const text = `${b.long ? 'Long liq' : 'Short liq'} ${fmtPrice(b.price)} · $${amount(b.usd)}`, w = maxW * Math.sqrt(b.usd / top);
      const tw = ctx.measureText(text).width + 8, x = pw - w - 4;
      ctx.fillStyle = plateFill(0.85); fillRound(ctx, x - tw, cy - 8, tw, 16, R.label);
      ctx.fillStyle = b.long ? '#7fd6ff' : '#ffc24a'; ctx.fillText(text, x - 4, cy);
    }
  }
  // Labelled as an estimate, always.
  ctx.textAlign = 'right'; ctx.font = `10px ${MONO}`; ctx.fillStyle = 'rgba(200,200,210,0.75)';
  const what = e.source === 'oi' ? 'from open interest' : 'from volume (no OI)';
  ctx.fillText(o.muted ? (f.phone ? 'Liq. estimate (grey) · real levels on top' : `Grey: liquidation estimate ${what}, a model · coloured lines: recorded Hyperliquid levels`) : f.phone ? `Liq. map · estimate · ${e.levs}` : `Liquidation map · estimate ${what} · ${e.levs}`, pw - 4, f.top + 8);
  void mark;
  ctx.restore();
}
