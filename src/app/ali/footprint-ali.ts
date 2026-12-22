import type { CandleRow } from '../store.ts';
import type { ProfileAnswer } from '../../shared/footprint.ts';
import { footprintLayout, type FootprintData, type LodFrame } from '../panes/footprint.ts';
import { amount, type LayerFrame } from './layers.ts';
import { fillRound, plateFill, plateEdge, plateText } from '../round.ts';

/**
 * Ali Charts' footprint (phase 4). Root cause of the broken-looking candles (measured on gold, 2026-11-21): the venues added together do not
 * trade at one price. Hyperliquid's and Deribit's gold perpetuals sat about $7 to $8 under OKX's and Bitget's, so their trades landed in rows
 * several dollars below the chart's candle: a candle's ladder was split in two, part of it outside the candle, and the rows inside it looked
 * incomplete. Here every venue's rows are moved by its basis to the chart market's price before they are added up (`VenueBasis`), the
 * ladder is filled from its lowest to its highest row (a row nobody traded is an empty cell, not a hole), and a candle with no recorded
 * trades (the page was closed then) or recorded only in part says so instead of drawing nothing or half a ladder.
 */

export type FpRow = [low: number, buy: number, sell: number];
export interface AlignedBar { t: number; rows: FpRow[]; buy: number; sell: number; minutes: number | undefined }

/** Each venue's price offset to the chart market (its price minus the chart's), worked out from the bars where both traded. */
export class VenueBasis {
  #key = '';
  readonly offsets = new Map<string, number>();
  /** How many bars each offset was read from (0: none, the venue's prices are taken as they are). */
  readonly samples = new Map<string, number>();
  /** Each bar's own offsets, where the venue and the chart market both traded in it enough to tell (closer than the overall one). */
  readonly perBar = new Map<number, Map<string, number>>();
  /** The chart's candles by start, for the range a bar's rows are kept inside. */
  candles = new Map<number, CandleRow>();

  get key(): string { return this.#key; }
  update(data: FootprintData, candles: readonly CandleRow[], chartInst: string): void {
    const last = candles[candles.length - 1];
    const key = `${data.version}|${data.step}|${candles.length}|${last?.[0] ?? 0}|${chartInst}`;
    if (key === this.#key) return;
    this.#key = key;
    const byT = new Map<number, CandleRow>(); for (const c of candles) byT.set(c[0], c);
    this.candles = byT; this.perBar.clear();
    const half = data.step / 2, found = new Map<string, { off: number; w: number }[]>();
    for (const bar of data.bars.values()) {
      if (!bar.parts) continue;
      const vw = new Map<string, { v: number; pv: number }>();
      bar.rows.forEach((row, i) => {
        for (const [inst, buy, sell] of bar.parts![i] ?? []) {
          const v = buy + sell; if (!(v > 0)) continue;
          const o = vw.get(inst) ?? { v: 0, pv: 0 }; o.v += v; o.pv += v * (row[0] + half); vw.set(inst, o);
        }
      });
      const own = vw.get(chartInst), c = byT.get(bar.t);
      // The chart market's own average price in the bar where it traded, else its candle's typical price.
      const ref = own && own.v > 0 ? own.pv / own.v : c ? (c[2] + c[3] + c[4]) / 3 : NaN;
      if (!Number.isFinite(ref)) continue;
      const mine = new Map<string, number>();
      for (const [inst, o] of vw) {
        if (inst === chartInst) continue;
        const off = o.pv / o.v - ref;
        const list = found.get(inst) ?? []; list.push({ off, w: Math.sqrt(o.v) }); found.set(inst, list);
        if (own && own.v > 0) mine.set(inst, off);
      }
      if (mine.size) this.perBar.set(bar.t, mine);
    }
    for (const [inst, list] of found) {
      // A weighted median: a bar where one venue printed a single odd trade does not move the offset.
      list.sort((a, b) => a.off - b.off);
      const total = list.reduce((s, x) => s + x.w, 0); let acc = 0, med = list[0]!.off;
      for (const x of list) { acc += x.w; if (acc >= total / 2) { med = x.off; break; } }
      this.offsets.set(inst, med); this.samples.set(inst, list.length);
    }
    this.offsets.set(chartInst, 0);
  }
  of(inst: string): number { return this.offsets.get(inst) ?? 0; }
}

/** The bars with every venue's rows moved to the chart market's price and added up again on the data's own rows. */
export class AlignedBars {
  #key = ''; #bars = new Map<number, AlignedBar>();
  get(data: FootprintData, basis: VenueBasis): Map<number, AlignedBar> {
    const key = basis.key;
    if (key === this.#key) return this.#bars;
    this.#key = key;
    const step = data.step, half = step / 2, out = new Map<number, AlignedBar>();
    for (const bar of data.bars.values()) {
      const cells = new Map<number, [number, number]>();
      bar.rows.forEach((row, i) => {
        const parts = bar.parts?.[i];
        if (parts && parts.length) {
          for (const [inst, buy, sell] of parts) {
            const off = basis.perBar.get(bar.t)?.get(inst) ?? basis.of(inst);
            const k = Math.floor((row[0] + half - off) / step + 1e-9), c = cells.get(k) ?? [0, 0];
            c[0] += buy; c[1] += sell; cells.set(k, c);
          }
        } else {
          const k = Math.round(row[0] / step), c = cells.get(k) ?? [0, 0];
          c[0] += row[1]; c[1] += row[2]; cells.set(k, c);
        }
      });
      if (!cells.size) continue;
      // Inside the chart candle's range: what a venue traded beyond it (its own spread in the minute, or what is left of its basis) is put
      // on the candle's nearest row, so the ladder is the candle's, as a footprint of one market is.
      const candle = basis.candles.get(bar.t);
      if (candle && basis.offsets.size > 1) {
        const kHi = Math.floor(candle[2] / step + 1e-9), kLo = Math.floor(candle[3] / step + 1e-9);
        for (const k of [...cells.keys()]) {
          if (k >= kLo && k <= kHi) continue;
          const to = k > kHi ? kHi : kLo, c = cells.get(k)!, d = cells.get(to) ?? [0, 0];
          d[0] += c[0]; d[1] += c[1]; cells.set(to, d); cells.delete(k);
        }
      }
      const ks = [...cells.keys()], lo = Math.min(...ks), hi = Math.max(...ks), rows: FpRow[] = [];
      let buy = 0, sell = 0;
      // From the lowest row to the highest, every row: one nobody traded is an empty cell.
      if (hi - lo <= 4000) for (let k = lo; k <= hi; k++) { const c = cells.get(k) ?? [0, 0]; rows.push([k * step, c[0], c[1]]); buy += c[0]; sell += c[1]; }
      out.set(bar.t, { t: bar.t, rows, buy, sell, minutes: bar.minutes });
    }
    this.#bars = out;
    return out;
  }
}

/**
 * Past footprint bars from the Mac's footprint archive (`/ali-fp/v1/<coin>`, tools/ali/fp-archive.mjs: Binance USD-M aggTrades by the
 * minute, kept for weeks): the page records only while it is open and imports a day at most, so a 4h or 1D candle from last week had no
 * cells. Asked for the candles around the view on the rows the footprint draws; a page not served by the Mac (no such address) asks again
 * only every few minutes.
 */
export class FootprintArchive {
  #key = ''; #busy = ''; #retryAt = 0;
  /** The archive's bars by candle start, on rows of `step`, in dollars. */
  bars = new Map<number, AlignedBar>();
  step = 0; fine = 0; version = 0;
  /** What the archive covers of the window asked (it answered these candles, traded or not). */
  spans: [number, number][] = [];
  ensure(coin: string, tfMs: number, off: number, t0: number, t1: number, step: number, now: number, onLoad: () => void): void {
    if (!coin || !(tfMs >= 60_000) || !(t1 > t0)) return;
    // The window in blocks of 128 candles (a pan within them asks nothing), at most 1,500 candles and 55 days; near now asked again every 5 minutes.
    const block = tfMs * 128, span = Math.min(1_500 * tfMs, 55 * 86_400_000);
    let from = Math.floor((t0 - off) / block) * block + off - block, to = Math.ceil((t1 - off) / block) * block + off + block;
    to = Math.min(to, Math.ceil((now - off) / tfMs) * tfMs + off); if (to - from > span) from = to - span;
    const recent = to > now - 86_400_000 ? Math.floor(now / 300_000) : 0;
    const key = `${coin}|${tfMs}|${off}|${from}|${to}|${step}|${recent}`;
    if (key === this.#key || key === this.#busy || now < this.#retryAt) return;
    this.#busy = key;
    const url = `./ali-fp/v1/${coin.toLowerCase()}?tf=${tfMs}&off=${off}&from=${from}&to=${to}&step=${step}`;
    void fetch(url, { cache: 'no-store' }).then(async r => {
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error(String(r.status));
      const d = await r.json() as { fine: number; step: number; spans: [number, number][]; bars: [number, number, number, number[], number[]][] };
      if (this.#busy !== key) return;
      const bars = new Map<number, AlignedBar>();
      for (const [t, minutes, lo, buys, sells] of d.bars) {
        const rows: FpRow[] = []; let buy = 0, sell = 0;
        buys.forEach((b, i) => { const s2 = sells[i] ?? 0; rows.push([(lo + i) * d.step, b, s2]); buy += b; sell += s2; });
        bars.set(t, { t, rows, buy, sell, minutes });
      }
      this.bars = bars; this.step = d.step; this.fine = d.fine || this.fine; this.spans = d.spans; this.#key = key; this.version++;
      onLoad();
    }).catch(() => { this.#retryAt = Date.now() + 300_000; }).finally(() => { if (this.#busy === key) this.#busy = ''; });
  }
}

/**
 * The recorded bars with the archive's where the page has none for a candle or recorded fewer of its minutes (a candle the page saw whole
 * keeps its own). The archive is Binance's alone and the recording adds up every venue counted, so the archive's cells are scaled by how
 * the two compare on the candles both hold whole (the median ratio of their volumes): otherwise one shading scale for the view made the
 * archived candles faint grey beside the recorded ones. With fewer than two such candles they are drawn as they are. The same map back
 * when the archive has nothing to add.
 */
export function withArchive(bars: Map<number, AlignedBar>, arch: FootprintArchive, step: number): Map<number, AlignedBar> {
  if (!arch.bars.size || !(step > 0) || Math.abs(arch.step - step) > step * 1e-6) return bars;
  const whole = (b: AlignedBar | undefined, a: AlignedBar): b is AlignedBar => !!b && (b.minutes === undefined || b.minutes >= (a.minutes ?? 0) * 0.9);
  const ratios: number[] = [];
  for (const [t, a] of arch.bars) { const b = bars.get(t); if (whole(b, a) && b.minutes !== undefined && a.buy + a.sell > 0 && b.buy + b.sell > 0) ratios.push((b.buy + b.sell) / (a.buy + a.sell)); }
  ratios.sort((x, y) => x - y);
  const k = ratios.length >= 2 ? Math.max(1, Math.min(20, ratios[Math.floor(ratios.length / 2)]!)) : 1;
  let out: Map<number, AlignedBar> | null = null;
  for (const [t, a] of arch.bars) {
    if (whole(bars.get(t), a)) continue;
    (out ??= new Map(bars)).set(t, k === 1 ? a : { ...a, rows: a.rows.map(r => [r[0], r[1] * k, r[2] * k] as FpRow), buy: a.buy * k, sell: a.sell * k });
  }
  return out ?? bars;
}

/** A profile answer with each instrument's rows moved by its venue's offset (the volume profile adds venues up the same way). */
export function shiftedProfile(answer: ProfileAnswer, basis: VenueBasis): ProfileAnswer {
  return { ...answer, instruments: answer.instruments.map(inst => {
    const off = basis.of(inst.id);
    return off ? { ...inst, rows: inst.rows.map(r => [r[0] - off, r[1], r[2]] as typeof r) } : inst;
  }) };
}

// ---- the look ----------------------------------------------------------------------------------------------------------------------

/** What the footprint shows (the presets fill these; Custom exposes them). */
export interface FootprintLook {
  /** Numbers in the cells when zoomed in enough (bid × ask); off: coloured cells only. */
  numbers: boolean;
  /** How a cell is shaded: by the row's delta, or each side by its own volume. */
  shade: 'delta' | 'volume';
  /** Diagonal imbalances in bold colour, at this ratio (1.5 to 6). */
  imbalance: boolean; ratio: number;
  /** The candle's point of control outlined. */
  poc: boolean;
  /** Delta and volume under each candle. */
  summary: boolean;
  /** Each candle's whole ladder outlined. */
  outline: boolean;
}
export const FOOTPRINT_LOOKS: Record<'simple' | 'balanced' | 'detailed', FootprintLook> = {
  simple: { numbers: false, shade: 'delta', imbalance: false, ratio: 3, poc: true, summary: false, outline: false },
  balanced: { numbers: true, shade: 'delta', imbalance: true, ratio: 3, poc: true, summary: true, outline: true },
  detailed: { numbers: true, shade: 'volume', imbalance: true, ratio: 2, poc: true, summary: true, outline: true },
};

/** What each footprint cell says (TradingView's / ATAS's common choices). */
export type FpCells = 'bidask' | 'delta' | 'total' | 'imbalance';
export const FP_CELLS: Record<FpCells, { name: string; short: string; text: string }> = {
  bidask: { name: 'Bid × Ask', short: 'Bid × Ask', text: 'Left: volume sold into the bid. Right: volume bought at the ask.' },
  delta: { name: 'Delta', short: 'Delta', text: 'One number per row: bought minus sold. Green: buyers led; red: sellers led.' },
  total: { name: 'Total volume', short: 'Volume', text: 'One number per row: everything traded at that price, brighter where more traded.' },
  imbalance: { name: 'Imbalance', short: 'Imbalance', text: 'Bid × Ask, but only diagonal imbalances are lit; the rest fades back.' },
};
export const FP_CELL_IDS = Object.keys(FP_CELLS) as FpCells[];

const BUY = [38, 196, 150] as const, SELL = [240, 96, 58] as const, AMBER = '#ffb02e';
const rgba = (c: readonly number[], a: number): string => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** How the footprint draws at this zoom: numbers, cells, or nothing (candles too narrow). */
export function fpMode(slot: number, rowPx: number, look: FootprintLook): 'numbers' | 'cells' | 'off' {
  const col = footprintLayout(slot).colWidth;
  if (look.numbers && col >= 54 && rowPx >= 11) return 'numbers';
  if (slot >= 7 && rowPx >= 1.5) return 'cells';
  return 'off';
}

export interface FootprintPaint {
  bars: Map<number, AlignedBar>; step: number; candles: readonly CandleRow[];
  /** The span the bars were answered for: a candle inside it without a bar had no trades recorded. */
  answered: { from: number; to: number } | null;
  now: number; until: number; units: boolean; look: FootprintLook;
  /** What each cell says. */
  cells?: FpCells;
}

export function paintFootprint2(f: LayerFrame, p: FootprintPaint, lod: LodFrame): void {
  const { ctx, view: v, pw, ph, tfMs } = f, step = p.step, cells = p.cells ?? 'bidask';
  // Imbalance cells need the imbalance test whatever the look says.
  const look = cells === 'imbalance' && !p.look.imbalance ? { ...p.look, imbalance: true } : p.look;
  if (!(step > 0) || lod.barAlpha <= 0.01) return;
  const slot = pw * tfMs / (v.t1 - v.t0), rowPx = Math.abs(v.yOf(0, ph) - v.yOf(step, ph)), mode = fpMode(slot, rowPx, look);
  if (mode === 'off') return;
  const layout = footprintLayout(slot), w = layout.colWidth;
  // In a replay only the candles closed by its moment: a bar's cells are summed over the whole bar, so the one under way would show its future.
  const inView = (t: number): boolean => t + tfMs >= v.t0 && t <= v.t1 && (p.until === Infinity ? t <= p.until : t + tfMs <= p.until);
  const shown = p.candles.filter(c => inView(c[0]));
  const unit = (usd: number, low: number): number => p.units ? usd / Math.max(1e-9, low + step / 2) : usd;
  // One scale for the view: the busiest row and the largest side and delta of what is on screen.
  let maxVol = 0, maxSide = 0, maxDelta = 0;
  for (const c of shown) {
    const b = p.bars.get(c[0]); if (!b) continue;
    for (const [low, buy, sell] of b.rows) { const y = v.yOf(low, ph); if (y < -rowPx || y > ph + rowPx) continue; maxVol = Math.max(maxVol, buy + sell); maxSide = Math.max(maxSide, buy, sell); maxDelta = Math.max(maxDelta, Math.abs(buy - sell)); }
  }
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, pw, ph); ctx.clip();
  ctx.globalAlpha = lod.barAlpha;
  const gap = rowPx >= 6 ? 1 : 0;
  // One font for every cell: as tall as the rows allow, as wide as half a column holds six characters.
  const fontPx = Math.max(8.5, Math.min(12.5, rowPx * 0.72, (w / 2 - 6) / 3.6));
  const minutesOf = (t: number): number => Math.max(1, Math.min(tfMs, p.now - t + 1) / 60_000);
  for (const c of shown) {
    const t = c[0], left = v.xOf(t, pw) + layout.colLeft;
    if (left > pw || left + w < 0) continue;
    const b = p.bars.get(t), yHi = v.yOf(c[2], ph), yLo = v.yOf(c[3], ph);
    if (!b) {
      // Inside the answered span without trades: nothing recorded or archived then (or nothing traded): a faint outline, not a hole.
      if (p.answered && t >= p.answered.from && t < p.answered.to) noData(ctx, left, Math.min(yHi, yLo) - rowPx / 2, w, Math.abs(yLo - yHi) + rowPx);
      continue;
    }
    const rows = b.rows, last = rows[rows.length - 1]!;
    const yTopAll = v.yOf(last[0] + step, ph), yBotAll = v.yOf(rows[0]![0], ph);
    const expected = Math.floor(minutesOf(t)), partial = (b.minutes !== undefined && b.minutes < expected - (t + tfMs > p.now ? 1 : 0) && tfMs > 60_000)
      || c[2] > last[0] + step * 1.5 || c[3] < rows[0]![0] - step * 0.5;
    let poc = -1, pocVol = 0;
    for (let i = 0; i < rows.length; i++) { const tv = rows[i]![1] + rows[i]![2]; if (tv > pocVol) { pocVol = tv; poc = i; } }
    for (let i = 0; i < rows.length; i++) {
      const [low, buy, sell] = rows[i]!, yTop = v.yOf(low + step, ph), h = Math.max(1, rowPx - gap);
      if (yTop + h < 0 || yTop > ph) continue;
      const total = buy + sell, delta = buy - sell;
      const below = rows[i - 1], above = rows[i + 1];
      const buyImb = look.imbalance && buy > 0 && !!below && buy >= look.ratio * Math.max(below[2], 1e-9) && (below[2] > 0 || buy >= maxVol * 0.08);
      const sellImb = look.imbalance && sell > 0 && !!above && sell >= look.ratio * Math.max(above[1], 1e-9) && (above[1] > 0 || sell >= maxVol * 0.08);
      if (mode === 'numbers') {
        const mid = left + w / 2, cy = yTop + h / 2;
        ctx.textBaseline = 'middle';
        if (cells === 'delta' || cells === 'total') {
          // One number per row, centred.
          if (cells === 'delta') {
            const share = maxDelta > 0 ? Math.abs(delta) / maxDelta : 0;
            ctx.fillStyle = total > 0 ? rgba(delta >= 0 ? BUY : SELL, 0.07 + 0.55 * share) : 'rgba(255,255,255,0.025)';
          } else ctx.fillStyle = total > 0 ? rgba([120, 160, 255], 0.05 + 0.5 * Math.sqrt(total / (maxVol || 1))) : 'rgba(255,255,255,0.025)';
          ctx.fillRect(left, yTop, w, h);
          if (total > 0) {
            const big = cells === 'delta' ? Math.abs(delta) >= maxDelta * 0.6 : total >= maxVol * 0.6;
            ctx.textAlign = 'center'; ctx.font = `${big ? '700 ' : ''}${fontPx}px ${MONO}`;
            ctx.fillStyle = cells === 'delta' ? (delta === 0 ? 'rgba(236,237,241,0.5)' : delta > 0 ? '#5ff0bf' : '#ff8f75') : 'rgba(236,237,241,0.92)';
            ctx.fillText(cells === 'delta' ? `${delta > 0 ? '+' : ''}${amount(unit(delta, low))}` : amount(unit(total, low)), mid, cy);
          }
        } else {
          const quiet = cells === 'imbalance';
          if (quiet) {
            ctx.fillStyle = 'rgba(255,255,255,0.03)'; ctx.fillRect(left, yTop, w, h);
            if (sellImb) { ctx.fillStyle = rgba(SELL, 0.45); ctx.fillRect(left, yTop, w / 2 - 0.5, h); }
            if (buyImb) { ctx.fillStyle = rgba(BUY, 0.45); ctx.fillRect(mid + 0.5, yTop, w / 2 - 0.5, h); }
          } else if (look.shade === 'volume') {
            ctx.fillStyle = rgba(SELL, 0.05 + 0.55 * Math.sqrt(sell / (maxSide || 1))); ctx.fillRect(left, yTop, w / 2 - 0.5, h);
            ctx.fillStyle = rgba(BUY, 0.05 + 0.55 * Math.sqrt(buy / (maxSide || 1))); ctx.fillRect(mid + 0.5, yTop, w / 2 - 0.5, h);
          } else {
            const share = maxDelta > 0 ? Math.abs(delta) / maxDelta : 0;
            ctx.fillStyle = total > 0 ? rgba(delta >= 0 ? BUY : SELL, 0.07 + 0.5 * share) : 'rgba(255,255,255,0.025)'; ctx.fillRect(left, yTop, w, h);
          }
          if (total > 0) {
            const dim = quiet ? 0.32 : 0.9;
            ctx.textAlign = 'right'; ctx.font = `${sellImb ? '700 ' : ''}${fontPx}px ${MONO}`;
            ctx.fillStyle = sellImb ? (quiet ? '#ffd2c6' : '#ff7a5c') : sell > 0 ? `rgba(236,237,241,${dim})` : 'rgba(236,237,241,0.28)';
            ctx.fillText(amount(unit(sell, low)), mid - 5, cy);
            ctx.textAlign = 'left'; ctx.font = `${buyImb ? '700 ' : ''}${fontPx}px ${MONO}`;
            ctx.fillStyle = buyImb ? (quiet ? '#c9ffeb' : '#42e6ae') : buy > 0 ? `rgba(236,237,241,${dim})` : 'rgba(236,237,241,0.28)';
            ctx.fillText(amount(unit(buy, low)), mid + 5, cy);
          }
          ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(Math.round(mid) - 0.5, yTop, 1, h);
        }
      } else if (total > 0) {
        // Zoomed out: a bar of the row's volume, grey where neither side clearly led, the side's colour where one did.
        const vShare = Math.sqrt(total / (maxVol || 1)), bw = Math.max(1.5, w * (0.18 + 0.82 * vShare)), led = Math.abs(delta) / total;
        if (cells === 'total') ctx.fillStyle = rgba([120, 160, 255], 0.08 + 0.6 * vShare ** 1.2);
        else if (cells === 'delta') ctx.fillStyle = rgba(delta >= 0 ? BUY : SELL, 0.06 + 0.8 * (maxDelta > 0 ? Math.abs(delta) / maxDelta : 0));
        else if (cells === 'imbalance') ctx.fillStyle = buyImb ? rgba(BUY, 0.75) : sellImb ? rgba(SELL, 0.75) : rgba([150, 152, 160], 0.06 + 0.2 * vShare);
        else ctx.fillStyle = led < 0.2 ? rgba([150, 152, 160], 0.08 + 0.5 * vShare ** 1.3) : rgba(delta >= 0 ? BUY : SELL, 0.1 + 0.72 * vShare ** 1.2);
        ctx.fillRect(left, yTop, cells === 'delta' ? w : bw, h);
      }
      if (look.poc && i === poc && pocVol > 0 && (mode === 'numbers' || (rowPx >= 5 && slot >= 18))) {
        const bw = mode === 'numbers' ? w : Math.max(1.5, w * (0.18 + 0.82 * Math.sqrt(total / (maxVol || 1))));
        ctx.strokeStyle = AMBER; ctx.lineWidth = mode === 'numbers' ? 1.5 : 1;
        ctx.strokeRect(left + 0.75, yTop + 0.75, Math.max(1, bw - 1.5), Math.max(1, h - 1.5));
      }
    }
    if (mode === 'numbers' && look.outline) {
      ctx.strokeStyle = partial ? 'rgba(255,190,90,0.55)' : 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1; ctx.setLineDash(partial ? [3, 3] : []);
      ctx.strokeRect(Math.round(left) + 0.5, Math.round(yTopAll) + 0.5, Math.round(w) - 1, Math.round(yBotAll - yTopAll) - 1); ctx.setLineDash([]);
    }
    if (partial && mode === 'numbers' && yTopAll > 14) {
      ctx.font = `600 9px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillStyle = 'rgba(255,190,90,0.85)';
      ctx.fillText('partial', left + w / 2, yTopAll - 2);
    }
  }
  // The candles' delta and volume along the foot of the chart, where a candle is wide enough to print them.
  if (look.summary && slot >= 34) {
    const rowH = f.phone ? 26 : 30, top = ph - rowH;
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(10,10,12,0.88)'; ctx.fillRect(0, top, pw, rowH);
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(0, top, pw, 1);
    const sp = Math.max(8.5, Math.min(11, slot / 7));
    ctx.font = `${sp}px ${MONO}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const c of shown) {
      const cx = v.xOf(c[0], pw) + slot / 2; if (cx < -slot || cx > pw + slot) continue;
      const b = p.bars.get(c[0]);
      if (!b) { if (p.answered && c[0] >= p.answered.from && c[0] < p.answered.to) { ctx.fillStyle = 'rgba(160,163,172,0.28)'; ctx.fillText('·', cx, top + rowH / 2); } continue; }
      const mid = b.rows[Math.floor(b.rows.length / 2)]?.[0] ?? c[4];
      const d = unit(b.buy - b.sell, mid), vol = unit(b.buy + b.sell, mid);
      ctx.fillStyle = d >= 0 ? '#42e6ae' : '#ff7a5c'; ctx.fillText(`${d >= 0 ? '+' : ''}${amount(d)}`, cx, top + rowH * 0.32);
      ctx.fillStyle = 'rgba(220,222,228,0.75)'; ctx.fillText(amount(vol), cx, top + rowH * 0.74);
    }
    ctx.fillStyle = 'rgba(10,10,12,0.96)'; ctx.fillRect(0, top + 1, 28, rowH - 1);
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(160,163,172,0.9)'; ctx.font = `600 ${Math.min(9.5, sp)}px ${MONO}`;
    ctx.fillText('Δ', 5, top + rowH * 0.32); ctx.fillText('Vol', 5, top + rowH * 0.74);
  }
  fpKey(ctx, cells, ph - (look.summary && slot >= 34 ? (f.phone ? 26 : 30) : 0), mode === 'numbers', f.phone);
  ctx.restore();
}

/** The on-chart key: what the footprint's cells say, bottom left above the Δ row. */
function fpKey(ctx: CanvasRenderingContext2D, cells: FpCells, bottom: number, numbers: boolean, phone: boolean): void {
  const sw = (c: string, x: number, y: number): void => { ctx.fillStyle = c; fillRound(ctx, x, y - 4, 8, 8, 2); };
  ctx.save(); ctx.globalAlpha = 1;
  const fs = phone ? 10 : 11, y = bottom - 14;
  ctx.font = `600 ${fs}px ${MONO}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  const title = `${phone ? 'FP' : 'Footprint'}: ${FP_CELLS[cells].name}`;
  const parts: [string, string][] = cells === 'delta' ? [['#42e6ae', 'buyers'], ['#ff7a5c', 'sellers']]
    : cells === 'total' ? [['rgba(120,160,255,0.85)', 'volume']]
    : cells === 'imbalance' ? [['#42e6ae', 'buy imb.'], ['#ff7a5c', 'sell imb.']]
    : [['#ff7a5c', 'bid (sold)'], ['#42e6ae', 'ask (bought)']];
  // A short chart has little room above the volume: the key keeps to its colours there and leaves out the hint, so it covers fewer candles.
  const short = bottom < 460;
  if (short) for (const part of parts) part[1] = part[1].replace(/ \((sold|bought)\)$/, '');
  const tail = numbers || phone || short ? '' : '  · zoom in for numbers';
  ctx.font = `${fs}px ${MONO}`;
  let wTot = ctx.measureText(title).width + 14;
  for (const [, t] of parts) wTot += ctx.measureText(t).width + 22;
  wTot += ctx.measureText(tail).width;
  ctx.fillStyle = plateFill(0.66); ctx.beginPath(); ctx.roundRect(6, y - 10, wTot, 20, 4); ctx.fill();
  ctx.strokeStyle = plateEdge(); ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(6.5, y - 9.5, wTot - 1, 19, 4); ctx.stroke();
  let x = 12;
  ctx.font = `600 ${fs}px ${MONO}`; ctx.fillStyle = plateText(); ctx.fillText(title, x, y); x += ctx.measureText(title).width + 12;
  ctx.font = `${fs}px ${MONO}`;
  for (const [c, t] of parts) { sw(c, x, y); x += 12; ctx.fillStyle = plateText(); ctx.fillText(t, x, y); x += ctx.measureText(t).width + 10; }
  if (tail) { ctx.fillStyle = plateText(); ctx.fillText(tail, x - 10, y); }
  ctx.restore();
}

/**
 * A candle no trades are known for (before anything was recorded or archived, or a market the archive does not hold): only a faint dotted
 * outline of its range, so the ladder's rhythm carries on without a hatched block drawing the eye.
 */
function noData(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  if (h < 2 || w < 3) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(160,163,172,0.14)'; ctx.setLineDash([1, 3]); ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w) - 1, Math.max(1, Math.round(h) - 1));
  ctx.restore();
}
