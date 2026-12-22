import { t } from '../i18n.ts';
import { price as fmtPrice, usd } from '../format.ts';
import type { Palette } from '../theme.ts';
import type { KeyTag } from '../keylevels/paint.ts';
import { ANCHORS, newDrawing, positionFigures, positionShow, type Anchor, type DrawColor, type Drawing } from './model.ts';
import { channelLines, extendSegment, fibLevels, handlesOf, noteBox, positionBox, rangeBox, strokesOf, type Projection, type Pt, type Segment } from './geometry.ts';
import type { DrawController } from './controller.ts';
import type { SnapField } from './magnet.ts';
import { fillRound, strokeRound, R } from '../round.ts';

/**
 * How the drawings look on the map (draw/controller.ts holds them): every stroke over a halo in the background's own tone, so it reads over
 * bright heat as the candles do; a zone and a channel lightly filled, so the heat shows through. The committed drawings are drawn on the
 * map's own canvas (a screenshot shows them); what belongs to editing (the selection's handles, the pointer's highlight, the drawing being
 * placed, the magnet's catch) on a canvas of its own above it, which a screenshot leaves out.
 */

const AMBER = '#f5a524';
const CUT_FAR = 1e7;
/** A colour role on this theme: the text's, a blue and an amber that read on every background, the point of control's purple, buy, sell. */
export function colorOf(c: DrawColor, p: Palette): string {
  switch (c) {
    case 'ink': return p.text;
    case 'blue': return p.dark ? '#5aa2ff' : '#1f5fd1';
    case 'amber': return AMBER;
    case 'purple': return p.poc;
    case 'bid': return p.bid;
    case 'ask': return p.ask;
  }
}

const FONT = '600 11px ui-sans-serif, system-ui, sans-serif', NOTE_FONT = '12px ui-sans-serif, system-ui, sans-serif';
/** A note's text is cut into lines this wide (px), at most this many. */
const NOTE_W = 220, NOTE_LINES = 4;

const halo = (p: Palette): string => p.dark ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.8)';
/** The plot the strokes are cut to (set by each paint; a clip still bounds what shows). */
let plotBox = { x0: -CUT_FAR, y0: -CUT_FAR, x1: CUT_FAR, y1: CUT_FAR };
const cutToPlot = (s: Segment): Segment | null => extendSegment(s.a, s.b, false, false, plotBox);

/** Far past the plot's edges, where a stroke is cut. */
const CUT = 24;
/** The line pattern: dotted, dashed or solid. */
const patternOf = (dashed: boolean | number[]): number[] => Array.isArray(dashed) ? dashed : dashed ? [6, 4] : [];
/** A drawing's line pattern (Ali's dotted over the original's dashed). */
const dashOf = (d: Drawing): number[] => d.ext?.dotted ? [1.5, 3] : d.style.dashed ? [6, 4] : [];
/** A drawing's colour: its own CSS colour (Ali's) or its role's in the theme. */
export const drawColorOf = (d: Drawing, p: Palette): string => d.ext?.color ?? colorOf(d.style.color, p);
/** The labels' size and colour for the drawing being painted (Ali's text options). */
let labelPx = 11, labelInk: string | null = null;
/** The bar's length, for a measure's candle count (set by the page; 0: not said). */
export const paintContext = { barMs: 0, mark: 0, now: 0 };
/** A new position's account and risk when it has none of its own (Ali's settings keep the last ones chosen; TradingView's defaults). */
export const positionDefaults = { account: 10_000, riskPct: 1 };

/** TradingView's position colours: a teal-green profit side and a red loss side, that read on dark and light charts alike. */
const WIN = '#089981', LOSS = '#f23645';
const POS_FONT = '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, "Segoe UI", system-ui, sans-serif';
const signed = (x: number, text: string): string => `${x > 0 ? '+' : x < 0 ? '−' : ''}${text}`;
const money = (x: number): string => signed(x, `$${Math.abs(x) >= 1000 ? usd(Math.abs(x)) : Math.abs(x).toFixed(Math.abs(x) >= 100 ? 0 : 2)}`);
const qtyOf = (q: number): string => q >= 100 ? Math.round(q).toLocaleString('en-US') : q >= 1 ? q.toFixed(2) : q.toPrecision(3);
/** A rounded label plate (TradingView's position pills): its centre at (x, y), kept inside the plot; returns its box. */
function pill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bg: string, fg: string, pr: Projection, alpha: number, border = ''): { x: number; y: number; w: number; h: number } {
  ctx.save(); ctx.font = POS_FONT; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  const w = Math.ceil(ctx.measureText(text).width) + 14, hh = 20, dpr = ctx.getTransform().a || 1, snap = (v: number): number => Math.round(v * dpr) / dpr;
  const cx = Math.max(w / 2 + 2, Math.min(pr.w - w / 2 - 2, x)), x0 = snap(cx - w / 2), y0 = snap(y - hh / 2);
  ctx.globalAlpha = alpha; ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 1;
  ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(x0, y0, w, hh, 4); ctx.fill();
  ctx.shadowColor = 'transparent';
  if (border) { ctx.strokeStyle = border; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(x0 + 0.5, y0 + 0.5, w - 1, hh - 1, 3.5); ctx.stroke(); }
  ctx.fillStyle = fg; ctx.fillText(text, snap(cx), snap(y) + 0.5);
  ctx.restore();
  return { x: x0, y: y0, w, h: hh };
}

/**
 * A long or short position as TradingView draws it (Ali, 2026-11-21: the old one looked pixelated): two flat translucent zones snapped to
 * device pixels (profit teal-green, loss red, or the drawing's own colours), a thin entry line across, and rounded pills: the target's and
 * the stop's outside their edges (price, percent, points, the amount won or lost for the account and risk set), the entry's in the middle
 * (side, risk/reward, the quantity that risks that share, and the open P&L while the position runs at the price now).
 */
function paintPosition(ctx: CanvasRenderingContext2D, d: Drawing, pr: Projection, p: Palette, alpha: number): void {
  const b = positionBox(d, pr), f = positionFigures(d), e = d.ext, dpr = ctx.getTransform().a || 1, snap = (v: number): number => Math.round(v * dpr) / dpr;
  const win = e?.winColor ?? WIN, loss = e?.lossColor ?? LOSS, za = e?.zoneAlpha ?? 0.2, show = positionShow(e);
  const x0 = snap(Math.min(b.x0, b.x1)), x1 = snap(Math.max(b.x0, b.x1)), ye = snap(b.entry), yt = snap(b.target), ys = snap(b.stop);
  ctx.save();
  ctx.globalAlpha = za * alpha;
  ctx.fillStyle = win; ctx.fillRect(x0, Math.min(ye, yt), x1 - x0, Math.abs(yt - ye));
  ctx.fillStyle = loss; ctx.fillRect(x0, Math.min(ye, ys), x1 - x0, Math.abs(ys - ye));
  // The far edges a shade stronger, one device pixel, so the zones end crisply over the heatmap.
  const hair = 1 / dpr;
  ctx.globalAlpha = Math.min(1, za * 2.6) * alpha;
  ctx.fillStyle = win; ctx.fillRect(x0, yt < ye ? yt : yt - hair, x1 - x0, hair);
  ctx.fillStyle = loss; ctx.fillRect(x0, ys < ye ? ys : ys - hair, x1 - x0, hair);
  // The entry: a one-pixel line in the text's tone.
  ctx.globalAlpha = 0.85 * alpha; ctx.fillStyle = p.dark ? '#b2b5be' : '#5d606b'; ctx.fillRect(x0, ye - hair / 2 - (dpr >= 2 ? hair / 2 : 0), x1 - x0, Math.max(hair, 1));
  ctx.restore();
  // The account's risk in money, the quantity that risks it, and what each side is worth.
  const account = e?.account ?? positionDefaults.account, riskPct = e?.riskPct ?? positionDefaults.riskPct, risk$ = account * riskPct / 100;
  const qty = f.risk > 0 ? risk$ / f.risk : 0, reward$ = qty * f.reward, narrow = pr.w < 520;
  const pct = (x: number): string => `${x < 1 ? x.toFixed(2) : x.toFixed(1)}%`, ratio = Number.isFinite(f.ratio) ? f.ratio.toFixed(2) : '–';
  const sideText = (word: string, price: number, pc: number, pts: number, amount: number, sign: number): string => {
    const parts = [word];
    if (show.price) parts.push(fmtPrice(price));
    if (show.pct) parts.push(signed(sign, pct(pc)));
    if (show.pts && !narrow) parts.push(signed(sign, fmtPrice(pts)));
    if (show.usd && account > 0) parts.push(money(sign * amount));
    return parts.join('  ');
  };
  const vx0 = Math.max(x0, 0), vx1 = Math.min(x1, pr.w), cx = (vx0 + vx1) / 2, up = yt < ye;
  const minimal = !show.price && !show.pct && !show.usd && !show.pts;
  // Outside its edge where the plot has room, else just inside it.
  const place = (y: number, away: number): number => { const out = y + away * 14; return out < 11 || out > pr.h - 11 ? y - away * 14 : out; };
  if (!minimal) {
    pill(ctx, sideText('Target', f.target, f.rewardPct, f.reward, reward$, 1), cx, place(yt, up ? -1 : 1), win, '#fff', pr, alpha);
    pill(ctx, sideText('Stop', f.stop, f.riskPct, f.risk, risk$, -1), cx, place(ys, up ? 1 : -1), loss, '#fff', pr, alpha);
  }
  // The entry's: the open P&L while the position runs (its start passed, its end not yet) at the price now.
  const mid = [f.side === 'long' ? 'Long' : 'Short', `R:R ${ratio}`];
  if (show.qty && qty > 0 && !narrow) mid.push(`Qty ${qtyOf(qty)}`);
  const live = paintContext.mark > 0 && paintContext.now >= d.points[0]!.t && paintContext.now <= d.points[1]!.t;
  let midBg = p.dark ? 'rgba(30,31,36,0.94)' : 'rgba(255,255,255,0.95)', midFg = p.text;
  if (live) {
    const move = (paintContext.mark - f.entry) * (f.side === 'long' ? 1 : -1), pl = qty * move;
    mid.push(`P&L ${account > 0 && qty > 0 ? money(pl) : signed(move, fmtPrice(Math.abs(move)))}`);
    midFg = move >= 0 ? (p.dark ? '#4fd1b0' : WIN) : (p.dark ? '#ff7d86' : LOSS);
  }
  // Beside the box on the entry line (left of it, else right), so the entry's handles never sit on its text; inside only when neither fits.
  const midText = mid.join('  ');
  ctx.save(); ctx.font = POS_FONT; const mw = Math.ceil(ctx.measureText(midText).width) + 14; ctx.restore();
  const mx = x0 - 13 - mw / 2 >= mw / 2 + 2 ? x0 - 13 - mw / 2 : x1 + 13 + mw / 2 <= pr.w - mw / 2 - 2 ? x1 + 13 + mw / 2 : cx;
  pill(ctx, midText, mx, mx === cx ? place(ye, up ? 1 : -1) : ye, midBg, midFg, pr, alpha, p.dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)');
  if (d.text) label(ctx, d.text, vx0 + 4, Math.min(yt, ys) - 34 < 6 ? Math.max(yt, ys) + 34 : Math.min(yt, ys) - 34, p.text, p, 'left', alpha);
}
function strokeSegments(ctx: CanvasRenderingContext2D, all: readonly Segment[], color: string, width: number, dashed: boolean | number[], p: Palette, alpha = 1): void {
  const segs = all.map(s => cutToPlot(s)).filter((s): s is Segment => s !== null);
  if (!segs.length) return;
  const path = (): void => { ctx.beginPath(); for (const s of segs) { ctx.moveTo(s.a.x, s.a.y); ctx.lineTo(s.b.x, s.b.y); } };
  ctx.save();
  ctx.globalAlpha = alpha * 0.9; ctx.strokeStyle = halo(p); ctx.lineWidth = width + 3; ctx.setLineDash([]); path(); ctx.stroke();
  ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(patternOf(dashed)); path(); ctx.stroke();
  ctx.restore();
}

/** Text over a small plate in the background's tone, so it reads over the heat; `align` places it left, right or centred on `x`. */
function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, p: Palette, align: CanvasTextAlign = 'left', alpha = 1): void {
  ctx.save();
  ctx.font = labelPx === 11 ? FONT : `600 ${labelPx}px ui-sans-serif, system-ui, sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = align;
  const w = ctx.measureText(text).width, x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2, hh = labelPx / 2 + 2.5;
  ctx.globalAlpha = 0.82 * alpha; ctx.fillStyle = p.panel; fillRound(ctx, x0 - 3, y - hh, w + 6, hh * 2, R.label);
  ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.fillText(text, x, y);
  ctx.restore();
}

/** Notes laid out, by text (a few hundred at most: a coin keeps 100 drawings). */
const noteCache = new Map<string, { lines: string[]; size: { w: number; h: number } }>();
/** The note font in use (Ali's text size changes it for one note at a time). */
let notePx = 12;
const noteFont = (): string => notePx === 12 ? NOTE_FONT : `${notePx}px ui-sans-serif, system-ui, sans-serif`;
const noteLineH = (): number => Math.round(notePx * 1.25);
function noteLayout(ctx: CanvasRenderingContext2D, text: string, px = 12): { lines: string[]; size: { w: number; h: number } } {
  const key = px === 12 ? text : `${px}|${text}`;
  let hit = noteCache.get(key);
  if (hit) return hit;
  notePx = px;
  try {
    const lines = noteLines(ctx, text);
    ctx.save(); ctx.font = noteFont();
    const size = { w: Math.max(...lines.map(l => ctx.measureText(l).width)) + 14, h: lines.length * noteLineH() + 8 };
    ctx.restore();
    if (noteCache.size > 400) noteCache.clear();
    hit = { lines, size }; noteCache.set(key, hit);
    return hit;
  } finally { notePx = 12; }
}

/** A note's lines: the text cut at words to fit `NOTE_W`, at most `NOTE_LINES` (the last ends with an ellipsis when there is more). */
export function noteLines(ctx: CanvasRenderingContext2D, text: string): string[] {
  ctx.save(); ctx.font = noteFont();
  const words = (text.trim() || t('Note')).split(/\s+/), lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= NOTE_W || !line) line = next; else { lines.push(line); line = word; }
    if (lines.length === NOTE_LINES) break;
  }
  if (lines.length < NOTE_LINES && line) lines.push(line);
  else if (line && lines.length === NOTE_LINES) lines[NOTE_LINES - 1] = `${lines[NOTE_LINES - 1]}…`;
  // A word longer than a line is cut to fit, found by halving (a 500-letter word is a dozen measurements, not five hundred).
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (ctx.measureText(line).width <= NOTE_W) continue;
    let lo = 1, hi = line.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(`${line.slice(0, mid)}…`).width <= NOTE_W) lo = mid; else hi = mid - 1; }
    lines[i] = `${line.slice(0, lo)}…`;
  }
  ctx.restore();
  return lines;
}

/** The size of a note's text box. */
export function noteSizeOf(ctx: CanvasRenderingContext2D, d: Drawing): { w: number; h: number } { return noteLayout(ctx, d.text, d.ext?.fontSize ?? 12).size; }

/** A small bell, for a level that sounds when the price reaches it. */
function bell(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.save(); ctx.fillStyle = color; ctx.beginPath();
  ctx.moveTo(x - 4, y + 3); ctx.quadraticCurveTo(x - 4, y - 5, x, y - 5); ctx.quadraticCurveTo(x + 4, y - 5, x + 4, y + 3); ctx.closePath(); ctx.fill();
  ctx.fillRect(x - 5, y + 2.5, 10, 1.5); ctx.beginPath(); ctx.arc(x, y + 5, 1.4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

/** One drawing, as it looks committed (`alpha` below 1: the one being placed). */
export function paintDrawing(ctx: CanvasRenderingContext2D, d: Drawing, pr: Projection, p: Palette, alpha = 1): void {
  plotBox = { x0: -CUT, y0: -CUT, x1: pr.w + CUT, y1: pr.h + CUT };
  const color = drawColorOf(d, p), w = d.style.width, dash = dashOf(d), x = d.ext;
  labelPx = x?.fontSize ?? 11; labelInk = x?.textColor ?? null;
  try { paintKind(ctx, d, pr, p, alpha, color, w, dash); } finally { labelPx = 11; labelInk = null; }
}

/** A fill of a drawing's: its own (Ali's), none when switched off, else its colour at `a`. */
function fillWith(ctx: CanvasRenderingContext2D, d: Drawing, color: string, a: number, alpha: number): boolean {
  if (d.ext?.fillOn === false) return false;
  if (d.ext?.fill) { ctx.globalAlpha = alpha; ctx.fillStyle = d.ext.fill; } else { ctx.globalAlpha = a * alpha; ctx.fillStyle = color; }
  return true;
}
const pctText = (x: number): string => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}%`;
function spanText(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 48) return r ? `${h}h ${r}m` : `${h}h`;
  const dd = Math.floor(h / 24), rh = h % 24;
  return rh ? `${dd}d ${rh}h` : `${dd}d`;
}
/** A fib level's label as the drawing asks: share, price, both or none. */
function fibText(d: Drawing, ratio: number, price: number): string {
  const mode = d.ext?.fib?.labels ?? 'both', r = d.ext?.fib ? `${+(ratio).toFixed(3)}` : String(ratio);
  return mode === 'none' ? '' : mode === 'percent' ? `${+(ratio * 100).toFixed(1)}%` : mode === 'price' ? fmtPrice(price) : `${r} (${fmtPrice(price)})`;
}
/** An arrow head at `b`, pointing from `a`. */
function arrowHead(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, color: string, alpha: number): void {
  const ang = Math.atan2(b.y - a.y, b.x - a.x), s = 7;
  ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.beginPath();
  ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - s * Math.cos(ang - 0.45), b.y - s * Math.sin(ang - 0.45)); ctx.lineTo(b.x - s * Math.cos(ang + 0.45), b.y - s * Math.sin(ang + 0.45)); ctx.closePath(); ctx.fill(); ctx.restore();
}

function paintKind(ctx: CanvasRenderingContext2D, d: Drawing, pr: Projection, p: Palette, alpha: number, color: string, w: number, dash: number[]): void {
  const ink = labelInk ?? color;
  switch (d.kind) {
    case 'level': {
      const y = pr.y(d.points[0]!.p);
      strokeSegments(ctx, strokesOf(d, pr), color, w, dash, p, alpha);
      if (d.alert) bell(ctx, pr.w - 10, y - 9, color);
      if (d.text) label(ctx, d.text, pr.w - (d.alert ? 20 : 6), y - 10, ink, p, 'right', alpha);
      return;
    }
    case 'vline': {
      strokeSegments(ctx, strokesOf(d, pr), color, w, dash, p, alpha);
      if (d.text) label(ctx, d.text, pr.x(d.points[0]!.t) + 5, 14, ink, p, 'left', alpha);
      return;
    }
    case 'trend': {
      const segs = strokesOf(d, pr);
      strokeSegments(ctx, segs, color, w, dash, p, alpha);
      if (d.ext?.priceLabels) for (const q of d.points) { const qx = pr.x(q.t), other = d.points.find(o => o !== q)!; label(ctx, fmtPrice(q.p), qx, pr.y(q.p) + (q.p >= other.p ? -12 : 12), ink, p, 'center', alpha); }
      if (d.text && segs[0]) { const a = { x: pr.x(d.points[0]!.t), y: pr.y(d.points[0]!.p) }, b = { x: pr.x(d.points[1]!.t), y: pr.y(d.points[1]!.p) }; label(ctx, d.text, (a.x + b.x) / 2, (a.y + b.y) / 2 - 12, ink, p, 'center', alpha); }
      return;
    }
    case 'zone': {
      const [a, b] = d.points;
      const x0 = Math.min(pr.x(a!.t), pr.x(b!.t)), x1 = d.extendRight ? pr.w : Math.max(pr.x(a!.t), pr.x(b!.t)), y0 = Math.min(pr.y(a!.p), pr.y(b!.p)), y1 = Math.max(pr.y(a!.p), pr.y(b!.p));
      ctx.save(); if (fillWith(ctx, d, color, 0.13, alpha)) ctx.fillRect(x0, y0, x1 - x0, y1 - y0); ctx.restore();
      strokeSegments(ctx, strokesOf(d, pr), color, w, dash, p, alpha);
      if (d.text) label(ctx, d.text, Math.max(x0, 0) + 6, y0 + 10, ink, p, 'left', alpha);
      return;
    }
    case 'fib': case 'fibext': {
      const levels = fibLevels(d, pr), own = d.ext?.fib !== undefined;
      ctx.save();
      // Between each level and the next: the original's two soft bands, or (Ali's levels) each level's own colour, as TradingView fills them.
      if (d.ext?.fillOn !== false) {
        const sorted = [...levels].sort((a, b) => a.y - b.y);
        for (let i = 0; i + 1 < sorted.length; i++) {
          const l = sorted[i]!, n = sorted[i + 1]!;
          if (own || d.kind === 'fibext' || d.ext?.fill) { ctx.globalAlpha = (d.ext?.fill ? 1 : 0.1) * alpha; ctx.fillStyle = d.ext?.fill ?? (l.color ?? color); }
          else { ctx.globalAlpha = (i % 2 ? 0.035 : 0.06) * alpha; ctx.fillStyle = color; }
          ctx.fillRect(l.x0, l.y, l.x1 - l.x0, n.y - l.y);
        }
      }
      ctx.restore();
      const pts = d.points.map(q => ({ x: pr.x(q.t), y: pr.y(q.p) }));
      const path: Segment[] = d.kind === 'fibext' ? [{ a: pts[0]!, b: pts[1]! }, { a: pts[1]!, b: pts[2]! }] : [{ a: pts[0]!, b: pts[1]! }];
      strokeSegments(ctx, path, color, 1, true, p, alpha * 0.7);
      for (const l of levels) {
        strokeSegments(ctx, [{ a: { x: l.x0, y: l.y }, b: { x: l.x1, y: l.y } }], l.color ?? color, w, dash, p, alpha);
        const text = fibText(d, l.ratio, l.price);
        if (text) label(ctx, text, Math.max(l.x0, 0) + 4, l.y - 8, labelInk ?? l.color ?? color, p, 'left', alpha);
      }
      if (d.text && levels[0]) label(ctx, d.text, (Math.max(levels[0].x0, 0) + Math.min(levels[0].x1, pr.w)) / 2, Math.min(...levels.map(l => l.y)) - 22, ink, p, 'center', alpha);
      return;
    }
    case 'range': case 'measure': {
      const r = rangeBox(d, pr), [a, b] = d.points as [Anchor, Anchor], up = b.p >= a.p, tone = d.kind === 'measure' ? (up ? (d.ext?.color ?? '#2962ff') : (d.ext?.color ?? '#f23645')) : color;
      ctx.save(); if (fillWith(ctx, d, tone, 0.16, alpha)) ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0); ctx.restore();
      if (d.kind === 'range') strokeSegments(ctx, [{ a: { x: r.x0, y: r.y0 }, b: { x: r.x1, y: r.y0 } }, { a: { x: r.x0, y: r.y1 }, b: { x: r.x1, y: r.y1 } }], tone, w, dash, p, alpha);
      const mx = (r.x0 + r.x1) / 2, my = (r.y0 + r.y1) / 2;
      const v0 = { x: mx, y: r.ya }, v1 = { x: mx, y: r.yb };
      strokeSegments(ctx, [{ a: v0, b: v1 }], tone, 1, false, p, alpha);
      if (Math.abs(r.yb - r.ya) > 10) arrowHead(ctx, v0, v1, tone, alpha);
      if (d.kind === 'measure') {
        const h0 = { x: r.xa, y: my }, h1 = { x: r.xb, y: my };
        strokeSegments(ctx, [{ a: h0, b: h1 }], tone, 1, false, p, alpha);
        if (Math.abs(r.xb - r.xa) > 10) arrowHead(ctx, h0, h1, tone, alpha);
      }
      if (d.ext?.stats !== false) {
        const dp = b.p - a.p, bars = paintContext.barMs > 0 ? Math.round((b.t - a.t) / paintContext.barMs) : null;
        const line1 = `${dp >= 0 ? '' : '−'}${fmtPrice(Math.abs(dp))} (${pctText(dp / a.p * 100)})`;
        const text = d.kind === 'range' ? line1 : `${line1} · ${bars !== null ? `${bars} bars, ` : ''}${spanText(b.t - a.t)}`;
        label(ctx, text, mx, up ? r.y0 - 12 : r.y1 + 12, labelInk ?? tone, p, 'center', alpha);
      }
      if (d.text) label(ctx, d.text, mx, up ? r.y1 + 12 : r.y0 - 12, ink, p, 'center', alpha);
      return;
    }
    case 'channel': {
      const { base, parallel } = channelLines(d, pr);
      if (base && parallel) {
        ctx.save(); if (fillWith(ctx, d, color, 0.07, alpha)) { ctx.beginPath();
        ctx.moveTo(base.a.x, base.a.y); ctx.lineTo(base.b.x, base.b.y); ctx.lineTo(parallel.b.x, parallel.b.y); ctx.lineTo(parallel.a.x, parallel.a.y); ctx.closePath(); ctx.fill(); } ctx.restore();
        const mid = extendSegment({ x: (base.a.x + parallel.a.x) / 2, y: (base.a.y + parallel.a.y) / 2 }, { x: (base.b.x + parallel.b.x) / 2, y: (base.b.y + parallel.b.y) / 2 }, false, false, { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 });
        if (mid) strokeSegments(ctx, [mid], color, 1, true, p, alpha * 0.6);
      }
      strokeSegments(ctx, strokesOf(d, pr), color, w, dash, p, alpha);
      if (d.text && base) label(ctx, d.text, (base.a.x + base.b.x) / 2, (base.a.y + base.b.y) / 2 - 12, ink, p, 'center', alpha);
      return;
    }
    case 'position': {
      paintPosition(ctx, d, pr, p, alpha);
      return;
    }
    case 'note': {
      const px = d.ext?.fontSize ?? 12, x = pr.x(d.points[0]!.t), y = pr.y(d.points[0]!.p), layout = noteLayout(ctx, d.text, px), box = noteBox(d, pr, layout.size);
      if (d.leader) strokeSegments(ctx, strokesOf(d, pr), color, 1, false, p, alpha);
      ctx.save();
      ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.94 * alpha; ctx.fillStyle = p.panel; fillRound(ctx, box.x, box.y, box.w, box.h, R.card);
      if (d.ext?.fill && d.ext.fillOn !== false) { ctx.globalAlpha = alpha; ctx.fillStyle = d.ext.fill; fillRound(ctx, box.x, box.y, box.w, box.h, R.card); }
      ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = w; strokeRound(ctx, box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, R.card - 0.5);
      ctx.fillStyle = labelInk ?? p.text; ctx.font = px === 12 ? NOTE_FONT : `${px}px ui-sans-serif, system-ui, sans-serif`; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      const lh = Math.round(px * 1.25);
      layout.lines.forEach((line, i) => ctx.fillText(line, box.x + 7, box.y + 5 + i * lh));
      ctx.restore();
      return;
    }
  }
}

/** Whether a drawing can show on the plot at all (its time span or its price reaches it), so the rest are not drawn. */
function inView(d: Drawing, pr: Projection): boolean {
  if (d.kind === 'level') return pr.y(d.points[0]!.p) >= -2 && pr.y(d.points[0]!.p) <= pr.h + 2 && (d.extendLeft || pr.x(d.points[0]!.t) <= pr.w);
  if (d.kind === 'vline') { const x = pr.x(d.points[0]!.t); return x >= -2 && x <= pr.w + 2; }
  // A position wholly left or right of the plot is not drawn: its labels, placed beside it, would stand alone at the plot's edge.
  if (d.kind === 'position') { const x0 = pr.x(d.points[0]!.t), x1 = pr.x(d.points[1]!.t); return x1 >= 0 && x0 <= pr.w; }
  return true;
}

/**
 * The committed drawings on the map's canvas, clipped to the plot; the tags of the levels for the price axis, placed with the key levels'
 * (the person's own come first).
 */
export function paintDrawings(ctx: CanvasRenderingContext2D, draw: DrawController, pr: Projection, p: Palette): KeyTag[] {
  draw.noteSize = d => noteSizeOf(ctx, d);
  const list = draw.shown(), tags: KeyTag[] = [];
  if (!list.length) return tags;
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pr.w, pr.h); ctx.clip();
  for (const d of list) {
    if (!inView(d, pr)) continue;
    paintDrawing(ctx, d, pr, p);
    if (d.kind === 'level') tags.push({ key: `draw|${d.id}`, y: pr.y(d.points[0]!.p), rank: -10, text: fmtPrice(d.points[0]!.p), older: false, color: drawColorOf(d, p) });
  }
  ctx.restore();
  return tags;
}

/** What the magnet caught, as the label beside its ring says it. */
function caughtText(field: SnapField, price: string, size: string): string {
  switch (field) {
    case 'open': return t('Open {price}', { price });
    case 'high': return t('High {price}', { price });
    case 'low': return t('Low {price}', { price });
    case 'close': return t('Close {price}', { price });
    case 'wall': return t('Wall {usd} at {price}', { usd: size, price });
  }
}

/** What belongs to editing, on its own canvas: the hovered drawing lit, the selection's handles, the drawing being placed, the magnet's catch. */
export function paintEditing(ctx: CanvasRenderingContext2D, draw: DrawController, pr: Projection, p: Palette): void {
  plotBox = { x0: -CUT, y0: -CUT, x1: pr.w + CUT, y1: pr.h + CUT };
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, pr.w, pr.h); ctx.clip();
  const hovered = draw.hover && draw.hover.id !== draw.selected ? draw.shown().find(d => d.id === draw.hover!.id) ?? null : null;
  if (hovered) strokeSegments(ctx, strokesOf(hovered, pr), hovered.kind === 'position' ? '#2962ff' : drawColorOf(hovered, p), hovered.kind === 'position' ? 1 : hovered.style.width + 3, false, p, hovered.kind === 'position' ? 0.5 : 0.3);
  const sel = draw.shown().find(d => d.id === draw.selected);
  if (sel) {
    const color = drawColorOf(sel, p);
    if (sel.kind !== 'position') strokeSegments(ctx, strokesOf(sel, pr), color, sel.style.width + 4, false, p, 0.22);
    for (const h of handlesOf(sel, pr, draw.edgeMin)) {
      // Round handles as TradingView's: a light ring with a soft shadow, larger on a narrow (touch) screen.
      const r = pr.w < 520 ? 6 : 4.5;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 4;
      ctx.fillStyle = p.panel; ctx.beginPath(); ctx.arc(h.x, h.y, r + 0.75, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      ctx.strokeStyle = sel.locked ? p.muted : sel.kind === 'position' ? '#2962ff' : color; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(h.x, h.y, r, 0, Math.PI * 2); ctx.stroke();
    }
  }
  const draft = draw.draft, cursor = draw.cursor;
  if (draw.tool) {
    const kind = draw.tool, points = [...(draft?.points ?? []), ...(cursor ? [cursor.at] : [])];
    // A position as it would be with the next point where the pointer is (a target twice as far as the stop while only that is placed);
    // none while the pointer is on the wrong side of the entry.
    const shaped = kind === 'position' && points.length > 1 ? draw.shapePosition(points) : null;
    if (shaped) paintDrawing(ctx, { ...newDrawing(kind, shaped, 0), ...draw.preset }, pr, p, 0.75);
    // The drawing as it would be with the next point where the pointer is: the missing points sit on the pointer too.
    else if (kind !== 'position' && points.length && (points.length > 1 || ANCHORS[kind] === 1)) {
      while (points.length < ANCHORS[kind]) points.push(points[points.length - 1]!);
      paintDrawing(ctx, { ...newDrawing(kind, points, 0), ...draw.preset }, pr, p, 0.75);
    }
    for (const q of draft?.points ?? []) { ctx.fillStyle = p.text; ctx.beginPath(); ctx.arc(pr.x(q.t), kind === 'vline' ? pr.h / 2 : pr.y(q.p), 3.5, 0, Math.PI * 2); ctx.fill(); }
  }
  if (cursor?.snap) {
    const s = cursor.snap;
    ctx.strokeStyle = p.text; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cursor.x, cursor.y, 6, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = p.text; ctx.beginPath(); ctx.arc(cursor.x, cursor.y, 2, 0, Math.PI * 2); ctx.fill();
    const text = caughtText(s.field, fmtPrice(s.p), `$${usd(s.usd ?? 0)}`);
    const right = cursor.x > pr.w - 170;
    label(ctx, text, right ? cursor.x - 10 : cursor.x + 10, cursor.y - 14, p.text, p, right ? 'right' : 'left');
  }
  ctx.restore();
}
