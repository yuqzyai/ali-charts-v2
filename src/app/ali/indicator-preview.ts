import { pixelRatio } from '../pixel-ratio.ts';
import { GOLD_1H } from './gold-sample.ts';

/**
 * The Indicators dialog's previews: each indicator drawn on 120 real hourly candles of gold (`gold-sample.ts`), on a small canvas, so a
 * thumbnail shows what the indicator really looks like. Taker buys are not in the sample: where a preview needs a split (delta, CVD,
 * footprint, absorption), a candle's buying share is read from where it closed in its range, which is said in the dialog's note.
 */
type Bar = { o: number; h: number; l: number; c: number; v: number };
const BARS: Bar[] = GOLD_1H.map(r => ({ o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));

const UP = '#26c496', DOWN = '#f0603a', BID = '#8b6cff', ASK = '#ff5c8a', AMBER = '#f0b64a', BLUE = '#4d8bff', TEXT = '#d9d9de', GRID = 'rgba(255,255,255,.05)';

// ---- the studies' arithmetic, on closes or bars ----
const closes = (b: Bar[]): number[] => b.map(x => x.c);
function sma(xs: number[], n: number): number[] { const out: number[] = []; let s = 0; xs.forEach((x, i) => { s += x; if (i >= n) s -= xs[i - n]!; out.push(i >= n - 1 ? s / n : NaN); }); return out; }
function ema(xs: number[], n: number): number[] { const k = 2 / (n + 1), out: number[] = []; let e = NaN; for (const x of xs) { e = Number.isNaN(e) ? x : x * k + e * (1 - k); out.push(e); } return out; }
function wma(xs: number[], n: number): number[] { return xs.map((_, i) => { if (i < n - 1) return NaN; let s = 0, w = 0; for (let j = 0; j < n; j++) { s += xs[i - j]! * (n - j); w += n - j; } return s / w; }); }
function stdev(xs: number[], n: number): number[] { const m = sma(xs, n); return xs.map((_, i) => { if (i < n - 1) return NaN; let s = 0; for (let j = 0; j < n; j++) s += (xs[i - j]! - m[i]!) ** 2; return Math.sqrt(s / n); }); }
function tr(b: Bar[]): number[] { return b.map((x, i) => i ? Math.max(x.h - x.l, Math.abs(x.h - b[i - 1]!.c), Math.abs(x.l - b[i - 1]!.c)) : x.h - x.l); }
function rsi(xs: number[], n: number): number[] { let g = 0, l = 0; return xs.map((x, i) => { if (!i) return NaN; const d = x - xs[i - 1]!; g = (g * (n - 1) + Math.max(0, d)) / n; l = (l * (n - 1) + Math.max(0, -d)) / n; return i < n ? NaN : 100 - 100 / (1 + g / Math.max(1e-9, l)); }); }
const buyShare = (x: Bar): number => x.h > x.l ? 0.2 + 0.6 * (x.c - x.l) / (x.h - x.l) : 0.5;
function vwapLine(b: Bar[]): number[] { let pv = 0, v = 0; return b.map(x => { pv += (x.h + x.l + x.c) / 3 * x.v; v += x.v; return pv / Math.max(1e-9, v); }); }

interface Frame { ctx: CanvasRenderingContext2D; w: number; h: number; top: number; bottom: number; lo: number; hi: number; n: number; y(p: number): number; x(i: number): number; bw: number }
function frame(ctx: CanvasRenderingContext2D, w: number, h: number, b: Bar[], top: number, bottom: number, pad = 0.08, extra: number[] = []): Frame {
  let lo = Math.min(...b.map(x => x.l), ...extra.filter(Number.isFinite)), hi = Math.max(...b.map(x => x.h), ...extra.filter(Number.isFinite));
  const span = hi - lo || 1; lo -= span * pad; hi += span * pad;
  const n = b.length, bw = w / n;
  return { ctx, w, h, top, bottom, lo, hi, n, bw, y: p => top + (hi - p) / (hi - lo) * (bottom - top), x: i => (i + 0.5) * bw };
}
function candles(f: Frame, b: Bar[], alpha = 1, mark?: (i: number) => boolean): void {
  const { ctx } = f;
  b.forEach((x, i) => {
    const up = x.c >= x.o, cx = Math.round(f.x(i)) + 0.5, body = Math.max(1, f.bw * 0.62);
    ctx.globalAlpha = alpha * (mark && !mark(i) ? 0.35 : 1);
    ctx.strokeStyle = ctx.fillStyle = up ? UP : DOWN; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx, f.y(x.h)); ctx.lineTo(cx, f.y(x.l)); ctx.stroke();
    const y0 = f.y(Math.max(x.o, x.c)), y1 = f.y(Math.min(x.o, x.c));
    ctx.fillRect(cx - body / 2, y0, body, Math.max(1, y1 - y0));
  });
  ctx.globalAlpha = 1;
}
function line(f: Frame, ys: number[], color: string, width = 1.4, toY = f.y): void {
  const { ctx } = f; ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.beginPath();
  let on = false; ys.forEach((v, i) => { if (!Number.isFinite(v)) { on = false; return; } const X = f.x(i), Y = toY(v); if (on) ctx.lineTo(X, Y); else { ctx.moveTo(X, Y); on = true; } }); ctx.stroke();
}
function band(f: Frame, up: number[], dn: number[], fill: string): void {
  const { ctx } = f; ctx.fillStyle = fill; ctx.beginPath(); let first = true;
  up.forEach((v, i) => { if (!Number.isFinite(v)) return; if (first) { ctx.moveTo(f.x(i), f.y(v)); first = false; } else ctx.lineTo(f.x(i), f.y(v)); });
  for (let i = dn.length - 1; i >= 0; i--) if (Number.isFinite(dn[i]!)) ctx.lineTo(f.x(i), f.y(dn[i]!));
  ctx.closePath(); ctx.fill();
}
function grid(ctx: CanvasRenderingContext2D, w: number, h: number): void { ctx.strokeStyle = GRID; ctx.lineWidth = 1; for (let k = 1; k < 4; k++) { const y = Math.round(h * k / 4) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); } }
/** A pane under the candles: its own scale, with optional guide lines. */
function pane(ctx: CanvasRenderingContext2D, w: number, h: number, top: number, vals: number[][], colors: string[], o: { lo?: number; hi?: number; guides?: number[]; hist?: number[] } = {}): void {
  const all = [...vals.flat(), ...(o.hist ?? [])].filter(Number.isFinite);
  const lo = o.lo ?? Math.min(...all), hi = o.hi ?? Math.max(...all), n = (vals[0] ?? o.hist ?? []).length, bw = w / n;
  const y = (v: number): number => top + 4 + (hi - v) / ((hi - lo) || 1) * (h - top - 8);
  ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.moveTo(0, top + 0.5); ctx.lineTo(w, top + 0.5); ctx.stroke();
  for (const g of o.guides ?? []) { ctx.setLineDash([2, 3]); ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.beginPath(); ctx.moveTo(0, Math.round(y(g)) + 0.5); ctx.lineTo(w, Math.round(y(g)) + 0.5); ctx.stroke(); ctx.setLineDash([]); }
  if (o.hist) o.hist.forEach((v, i) => { if (!Number.isFinite(v)) return; ctx.fillStyle = v >= 0 ? 'rgba(38,196,150,.75)' : 'rgba(240,96,58,.75)'; const y0 = y(0), y1 = y(v); ctx.fillRect(i * bw + bw * 0.15, Math.min(y0, y1), Math.max(1, bw * 0.7), Math.max(1, Math.abs(y1 - y0))); });
  vals.forEach((vs, k) => { ctx.strokeStyle = colors[k]!; ctx.lineWidth = 1.3; ctx.beginPath(); let on = false; vs.forEach((v, i) => { if (!Number.isFinite(v)) { on = false; return; } const X = (i + 0.5) * bw, Y = y(v); if (on) ctx.lineTo(X, Y); else { ctx.moveTo(X, Y); on = true; } }); ctx.stroke(); });
}
/** Traded volume by price over the bars (each bar's volume spread over its range), `rows` rows between lo and hi. */
function profileOf(b: Bar[], lo: number, hi: number, rows: number): { buy: number[]; sell: number[] } {
  const buy = new Array<number>(rows).fill(0), sell = new Array<number>(rows).fill(0), step = (hi - lo) / rows;
  for (const x of b) { const a = Math.max(0, Math.floor((x.l - lo) / step)), z = Math.min(rows - 1, Math.floor((x.h - lo) / step)), share = x.v / (z - a + 1), bs = buyShare(x); for (let k = a; k <= z; k++) { buy[k]! += share * bs; sell[k]! += share * (1 - bs); } }
  return { buy, sell };
}

/** Draw the preview of the entry `key` ('l:<layer id>' or 's:<study id>') on `canvas`, sized by its CSS box. */
export function paintPreview(canvas: HTMLCanvasElement, key: string): void {
  const cssW = canvas.clientWidth || Number(canvas.getAttribute('width')) || 160, cssH = canvas.clientHeight || Number(canvas.getAttribute('height')) || 96;
  const dpr = Math.min(3, pixelRatio());
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d'); if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = cssW, h = cssH, id = key.slice(2), big = w > 260;
  ctx.fillStyle = '#0d0d10'; ctx.fillRect(0, 0, w, h); grid(ctx, w, h);
  // Small thumbnails show the last bars (fewer, wider candles); the large preview shows more.
  const count = big ? 90 : 48, b = BARS.slice(-count), xs = closes(b), full = closes(BARS), tail = <T,>(a: T[]): T[] => a.slice(-count);
  const paneIds = new Set(['rsi', 'macd', 'stoch', 'stochrsi', 'cci', 'willr', 'mom', 'roc', 'ao', 'mfi', 'adx', 'atr', 'bbw', 'obv', 'cmf', 'ad', 'delta', 'oi', 'funding', 'depth', 'ls', 'lt']);
  const inPane = paneIds.has(id), split = inPane ? h * 0.56 : h;
  const f = frame(ctx, w, h, b, 4, split - 4);
  switch (id) {
    // ---- on the candles: lines and bands ----
    case 'sma': case 'ema': case 'wma': case 'vwma': case 'hma': case 'linreg': {
      const n = 20, ma = id === 'ema' ? ema(full, n) : id === 'wma' || id === 'hma' ? wma(full, id === 'hma' ? 9 : n) : sma(full, n);
      candles(f, b, 0.9); line(f, tail(ma), id === 'ema' ? BLUE : id === 'linreg' ? '#c07cff' : AMBER, 1.6); break;
    }
    case 'macross': { candles(f, b, 0.8); line(f, tail(ema(full, 9)), BLUE, 1.5); line(f, tail(ema(full, 21)), AMBER, 1.5); break; }
    case 'bb': case 'kc': case 'dc': {
      const n = 20, mid = id === 'kc' ? ema(full, n) : sma(full, n), sd = stdev(full, n), atr = sma(tr(BARS), 10);
      const upA = id === 'dc' ? BARS.map((_, i) => i < n - 1 ? NaN : Math.max(...BARS.slice(i - n + 1, i + 1).map(x => x.h))) : mid.map((m, i) => m + (id === 'kc' ? 2 * atr[i]! : 2 * sd[i]!));
      const dnA = id === 'dc' ? BARS.map((_, i) => i < n - 1 ? NaN : Math.min(...BARS.slice(i - n + 1, i + 1).map(x => x.l))) : mid.map((m, i) => m - (id === 'kc' ? 2 * atr[i]! : 2 * sd[i]!));
      const g = frame(ctx, w, h, b, 4, h - 4, 0.04, [...tail(upA), ...tail(dnA)]);
      band(g, tail(upA), tail(dnA), 'rgba(77,139,255,.10)'); candles(g, b, 0.9); line(g, tail(upA), BLUE, 1.1); line(g, tail(dnA), BLUE, 1.1); if (id !== 'dc') line(g, tail(mid), AMBER, 1.1); break;
    }
    case 'supertrend': {
      const atr = sma(tr(BARS), 10); let dir = 1, st = NaN; const out: number[] = [], col: number[] = [];
      BARS.forEach((x, i) => { const m = (x.h + x.l) / 2, up = m - 3 * (atr[i] || 0), dn = m + 3 * (atr[i] || 0); if (Number.isNaN(st)) st = up; if (dir > 0) { st = Math.max(st, up); if (x.c < st) { dir = -1; st = dn; } } else { st = Math.min(st, dn); if (x.c > st) { dir = 1; st = up; } } out.push(st); col.push(dir); });
      const g = frame(ctx, w, h, b, 4, h - 4, 0.05, tail(out)); candles(g, b, 0.9);
      const o = tail(out), c = tail(col); for (let i = 1; i < o.length; i++) { ctx.strokeStyle = c[i]! > 0 ? UP : DOWN; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(g.x(i - 1), g.y(o[i - 1]!)); ctx.lineTo(g.x(i), g.y(c[i] === c[i - 1] ? o[i]! : o[i - 1]!)); ctx.stroke(); }
      break;
    }
    case 'vwap': case 'vwapBands': {
      const vw = vwapLine(b), sd = b.map((_, i) => Math.sqrt(b.slice(0, i + 1).reduce((a, x) => a + x.v * ((x.h + x.l + x.c) / 3 - vw[i]!) ** 2, 0) / Math.max(1e-9, b.slice(0, i + 1).reduce((a, x) => a + x.v, 0))));
      const up = vw.map((v, i) => v + sd[i]!), dn = vw.map((v, i) => v - sd[i]!), g = frame(ctx, w, h, b, 4, h - 4, 0.05, [...up, ...dn]);
      band(g, up, dn, 'rgba(240,182,74,.08)'); candles(g, b, 0.9); line(g, up, 'rgba(240,182,74,.55)', 1); line(g, dn, 'rgba(240,182,74,.55)', 1); line(g, vw, AMBER, 1.8); break;
    }
    case 'keyLevels': {
      candles(f, b, 0.9); const day = b.slice(-48, -24), lv: [number, string][] = [[Math.max(...day.map(x => x.h)), 'PDH'], [Math.min(...day.map(x => x.l)), 'PDL'], [day[0]!.o, 'PDO']];
      ctx.font = `600 9px ui-monospace, Menlo, monospace`; for (const [p, t] of lv) { const y = Math.round(f.y(p)) + 0.5; ctx.strokeStyle = t === 'PDO' ? 'rgba(255,255,255,.5)' : t === 'PDH' ? ASK : BID; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = ctx.strokeStyle; ctx.fillText(t, w - 26, y - 3); }
      break;
    }
    // ---- volume ----
    case 'volume': case 'highlight': {
      const g = frame(ctx, w, h, b, 4, h * 0.72), vmax = Math.max(...b.map(x => x.v)), base = sma(b.map(x => x.v), 20);
      const hot = (i: number): boolean => b[i]!.v > 2 * (base[i] || Infinity);
      candles(g, b, 0.9, id === 'highlight' ? hot : undefined);
      b.forEach((x, i) => { const bh = x.v / vmax * h * 0.26; ctx.fillStyle = id === 'highlight' && hot(i) ? AMBER : x.c >= x.o ? 'rgba(38,196,150,.55)' : 'rgba(240,96,58,.55)'; ctx.fillRect(g.x(i) - g.bw * 0.32, h - bh, Math.max(1, g.bw * 0.64), bh); });
      if (id === 'highlight') b.forEach((x, i) => { if (hot(i)) { ctx.fillStyle = 'rgba(240,182,74,.12)'; ctx.fillRect(g.x(i) - g.bw / 2, 0, g.bw, h); } });
      break;
    }
    case 'traded': case 'profile': case 'tpo': {
      const g = frame(ctx, w, h, b, 4, h - 4), rows = big ? 40 : 24, pr = profileOf(b, g.lo, g.hi, rows), tot = pr.buy.map((v, k) => v + pr.sell[k]!), mx = Math.max(...tot), rh = (g.bottom - g.top) / rows;
      candles(g, b, id === 'tpo' ? 0.25 : 0.85);
      const poc = tot.indexOf(mx), maxW = w * (id === 'tpo' ? 0.6 : 0.34);
      for (let k = 0; k < rows; k++) {
        const y = g.bottom - (k + 1) * rh;
        if (id === 'tpo') { const letters = Math.round(tot[k]! / mx * 14); ctx.font = `600 ${Math.max(6, rh - 1)}px ui-monospace, Menlo, monospace`; ctx.fillStyle = k === poc ? AMBER : 'rgba(150,170,255,.75)'; ctx.fillText('ABCDEFGHIJKLMN'.slice(0, letters), 4, y + rh - 1); continue; }
        const bw2 = pr.buy[k]! / mx * maxW, sw = pr.sell[k]! / mx * maxW;
        if (id === 'profile') { ctx.fillStyle = 'rgba(139,108,255,.6)'; ctx.fillRect(w - bw2, y + 0.5, bw2, rh - 1); ctx.fillStyle = 'rgba(255,92,138,.6)'; ctx.fillRect(w - bw2 - sw, y + 0.5, sw, rh - 1); }
        else { ctx.fillStyle = k === poc ? 'rgba(240,182,74,.85)' : 'rgba(38,196,150,.45)'; ctx.fillRect(w - bw2 - sw, y + 0.5, bw2, rh - 1); ctx.fillStyle = k === poc ? 'rgba(240,182,74,.85)' : 'rgba(240,96,58,.45)'; ctx.fillRect(w - sw, y + 0.5, sw, rh - 1); }
      }
      if (id === 'traded') { const y = Math.round(g.bottom - (poc + 0.5) * rh) + 0.5; ctx.strokeStyle = AMBER; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]); }
      break;
    }
    // ---- order flow & liquidity on the candles ----
    case 'heatmap': case 'liqLevels': {
      const g = frame(ctx, w, h, b, 4, h - 4), rows = 36, rh = (g.bottom - g.top) / rows, pr = profileOf(BARS.slice(-100), g.lo, g.hi, rows), tot = pr.buy.map((v, k) => v + pr.sell[k]!), mx = Math.max(...tot), last = b[b.length - 1]!.c;
      for (let k = 0; k < rows; k++) {
        const p = g.lo + (k + 0.5) * (g.hi - g.lo) / rows, y = g.bottom - (k + 1) * rh, a = Math.pow(tot[k]! / mx, 1.6);
        if (id === 'heatmap') { const grad = ctx.createLinearGradient(0, 0, w, 0); const c = p > last ? '255,92,138' : '139,108,255'; grad.addColorStop(0, `rgba(${c},${(a * 0.15).toFixed(3)})`); grad.addColorStop(1, `rgba(${c},${(a * 0.75).toFixed(3)})`); ctx.fillStyle = grad; ctx.fillRect(0, y, w, rh + 0.5); }
        else { const d = Math.abs(p - last) / (g.hi - g.lo); const heat = a * Math.exp(-d * 3); ctx.fillStyle = `rgba(${heat > 0.45 ? '255,214,90' : heat > 0.2 ? '255,120,60' : '120,40,160'},${Math.min(0.6, heat * 1.1).toFixed(3)})`; ctx.fillRect(0, y, w, rh + 0.5); }
      }
      candles(g, b, 0.95); break;
    }
    case 'hlWallets': case 'orderFlow': {
      candles(f, b, 0.9); const last = b[b.length - 1]!.c, highs = b.map((x, i) => ({ p: x.h, i })).sort((a, z) => z.p - a.p).slice(0, 3), lows = b.map((x, i) => ({ p: x.l, i })).sort((a, z) => a.p - z.p).slice(0, 3);
      ctx.font = `600 ${big ? 10 : 8}px ui-monospace, Menlo, monospace`;
      for (const [list, c, tag] of [[highs, '255,120,140', 'BSL'], [lows, '70,215,190', 'SSL']] as const) for (const { p, i } of list) {
        if (tag === 'BSL' ? p < last : p > last) continue;
        const y = Math.round(f.y(p)) + 0.5, x0 = f.x(i);
        if (id === 'orderFlow') { ctx.fillStyle = `rgba(${c},.10)`; ctx.fillRect(x0, y - 3, w - x0, 6); ctx.strokeStyle = `rgba(${c},.8)`; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(w, y); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = `rgba(${c},1)`; ctx.beginPath(); ctx.arc(x0, y, 2.2, 0, 7); ctx.fill(); if (big) ctx.fillText(tag, Math.min(w - 26, x0 + 6), y - 4); }
        else { for (let k = 0; k < 5; k++) { ctx.fillStyle = `rgba(${c},.75)`; ctx.beginPath(); ctx.arc(w * (0.55 + k * 0.09), y + (k % 2 ? 2 : -2), 2 + (k % 3), 0, 7); ctx.fill(); } }
      }
      break;
    }
    case 'liquidations': case 'bubbles': case 'absorption': {
      candles(f, b, 0.75); const vmax = Math.max(...b.map(x => x.v));
      b.forEach((x, i) => {
        const big1 = x.v > vmax * 0.45; if (!big1) return;
        const up = x.c >= x.o, r = 2 + x.v / vmax * (big ? 9 : 6);
        if (id === 'bubbles') { ctx.fillStyle = up ? 'rgba(38,196,150,.45)' : 'rgba(240,96,58,.45)'; ctx.strokeStyle = up ? UP : DOWN; ctx.beginPath(); ctx.arc(f.x(i), f.y((x.h + x.l) / 2), r, 0, 7); ctx.fill(); ctx.stroke(); }
        else if (id === 'liquidations') { const y = f.y(up ? x.h : x.l) + (up ? -r - 2 : r + 2); ctx.fillStyle = up ? 'rgba(255,92,138,.85)' : 'rgba(139,108,255,.85)'; ctx.beginPath(); ctx.moveTo(f.x(i), y - r); ctx.lineTo(f.x(i) + r, y); ctx.lineTo(f.x(i), y + r); ctx.lineTo(f.x(i) - r, y); ctx.closePath(); ctx.fill(); }
        else if (Math.abs(x.c - x.o) < (x.h - x.l) * 0.45) { const s = Math.max(4, r); ctx.strokeStyle = buyShare(x) < 0.5 ? BID : ASK; ctx.lineWidth = 1.5; ctx.strokeRect(f.x(i) - s / 2, f.y(x.c) - s / 2, s, s); }
      });
      break;
    }
    case 'footprint': {
      const few = BARS.slice(-(big ? 9 : 5)), g = frame(ctx, w, h, few, 4, h - 4, 0.03), rows = big ? 14 : 9, cw = g.bw * 0.86;
      ctx.font = `600 ${big ? 9 : 7}px ui-monospace, Menlo, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      few.forEach((x, i) => {
        const step = (x.h - x.l) / rows || 1, bs = buyShare(x);
        for (let k = 0; k < rows; k++) {
          const p = x.l + (k + 0.5) * step, wgt = Math.exp(-(((p - (x.o + x.c) / 2) / ((x.h - x.l) || 1)) ** 2) * 6), vol = x.v * wgt / rows * 3, buy = vol * (bs + (Math.sin(k * 1.7 + i) * 0.15)), sell = vol - buy, d = (buy - sell) / Math.max(1e-9, vol);
          const y0 = g.y(p + step / 2), y1 = g.y(p - step / 2);
          ctx.fillStyle = d > 0 ? `rgba(38,196,150,${(0.15 + Math.abs(d) * 0.6).toFixed(2)})` : `rgba(240,96,58,${(0.15 + Math.abs(d) * 0.6).toFixed(2)})`;
          ctx.fillRect(g.x(i) - cw / 2, y0, cw, Math.max(1, y1 - y0 - 0.5));
          if (big && y1 - y0 > 9) { ctx.fillStyle = TEXT; ctx.fillText(`${sell.toFixed(0)}×${buy.toFixed(0)}`, g.x(i), (y0 + y1) / 2); }
        }
      });
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; break;
    }
    // ---- columns beside the chart ----
    case 'cvd': case 'book': case 'stats': {
      const g = frame(ctx, w * 0.62, h, b, 4, h - 4); candles(g, b, 0.9);
      const x0 = w * 0.64, last = b[b.length - 1]!.c, rows = big ? 18 : 10, rh = (h - 8) / rows;
      ctx.fillStyle = '#121216'; ctx.fillRect(x0, 0, w - x0, h);
      for (let k = 0; k < rows; k++) {
        const y = 4 + k * rh, s = 0.25 + 0.75 * Math.abs(Math.sin(k * 2.3 + 1)), above = k < rows / 2;
        if (id === 'book') { ctx.fillStyle = above ? 'rgba(255,92,138,.55)' : 'rgba(139,108,255,.55)'; ctx.fillRect(x0 + 4, y + 1, (w - x0 - 8) * s, rh - 2); }
        else if (id === 'cvd') { const v = Math.sin(k * 1.3) * s; ctx.fillStyle = v > 0 ? 'rgba(38,196,150,.6)' : 'rgba(240,96,58,.6)'; const mid = x0 + (w - x0) / 2; ctx.fillRect(Math.min(mid, mid + v * (w - x0) / 2.2), y + 1, Math.abs(v) * (w - x0) / 2.2, rh - 2); }
        else { ctx.fillStyle = k % 2 ? 'rgba(255,255,255,.03)' : 'transparent'; ctx.fillRect(x0, y, w - x0, rh); ctx.fillStyle = 'rgba(217,217,222,.55)'; ctx.fillRect(x0 + 6, y + rh / 2 - 1, (w - x0 - 12) * s, 2); }
      }
      void last; break;
    }
    // ---- panes ----
    default: {
      candles(f, b, 0.85);
      const top = split + 2, all = BARS, cl = full, vol = all.map(x => x.v);
      let vals: number[][] = [], colors: string[] = [], o: { lo?: number; hi?: number; guides?: number[]; hist?: number[] } = {};
      switch (id) {
        case 'rsi': vals = [rsi(cl, 14)]; colors = ['#b28cff']; o = { lo: 0, hi: 100, guides: [70, 30] }; break;
        case 'macd': { const m = ema(cl, 12).map((v, i) => v - ema(cl, 26)[i]!), s = ema(m, 9); vals = [m, s]; colors = [BLUE, AMBER]; o = { hist: m.map((v, i) => v - s[i]!), guides: [0] }; break; }
        case 'stoch': case 'stochrsi': { const src = id === 'stochrsi' ? rsi(cl, 14) : cl; const k = src.map((v, i) => { if (i < 14) return NaN; const win = id === 'stochrsi' ? src.slice(i - 13, i + 1) : all.slice(i - 13, i + 1).flatMap(x => [x.h, x.l]); const lo = Math.min(...win), hi = Math.max(...win); return (v - lo) / ((hi - lo) || 1) * 100; }); vals = [sma(k, 3), sma(sma(k, 3), 3)]; colors = [BLUE, AMBER]; o = { lo: 0, hi: 100, guides: [80, 20] }; break; }
        case 'cci': { const tp = all.map(x => (x.h + x.l + x.c) / 3), m = sma(tp, 20); vals = [tp.map((v, i) => (v - m[i]!) / (0.015 * (stdev(tp, 20)[i]! || 1)))]; colors = ['#46c2c9']; o = { guides: [100, -100] }; break; }
        case 'willr': vals = [cl.map((v, i) => { if (i < 14) return NaN; const win = all.slice(i - 13, i + 1); const hi = Math.max(...win.map(x => x.h)), lo = Math.min(...win.map(x => x.l)); return (hi - v) / ((hi - lo) || 1) * -100; })]; colors = ['#b28cff']; o = { lo: -100, hi: 0, guides: [-20, -80] }; break;
        case 'mom': case 'roc': vals = [cl.map((v, i) => i < 10 ? NaN : id === 'mom' ? v - cl[i - 10]! : (v / cl[i - 10]! - 1) * 100)]; colors = [BLUE]; o = { guides: [0] }; break;
        case 'ao': { const mid = all.map(x => (x.h + x.l) / 2); o = { hist: sma(mid, 5).map((v, i) => v - sma(mid, 34)[i]!), guides: [0] }; break; }
        case 'mfi': vals = [rsi(all.map(x => (x.h + x.l + x.c) / 3 * Math.sqrt(x.v)), 14)]; colors = ['#46c2c9']; o = { lo: 0, hi: 100, guides: [80, 20] }; break;
        case 'adx': { const t = sma(tr(all), 14); vals = [all.map((x, i) => i ? Math.abs(x.c - all[i - 1]!.c) / (t[i] || 1) * 40 : NaN).map((v, i, a) => i < 14 ? NaN : a.slice(i - 13, i + 1).reduce((s, z) => s + z, 0) / 14)]; colors = ['#f0b64a']; o = { guides: [25] }; break; }
        case 'atr': vals = [sma(tr(all), 14)]; colors = [DOWN]; break;
        case 'bbw': vals = [stdev(cl, 20).map((s, i) => 4 * s / (sma(cl, 20)[i] || 1) * 100)]; colors = [BLUE]; break;
        case 'obv': { let s = 0; vals = [all.map((x, i) => (s += i ? Math.sign(x.c - all[i - 1]!.c) * x.v : 0))]; colors = [BLUE]; break; }
        case 'cmf': vals = [sma(all.map(x => (2 * buyShare(x) - 1) * x.v), 20).map((v, i) => v / (sma(vol, 20)[i] || 1))]; colors = ['#46c2c9']; o = { guides: [0] }; break;
        case 'ad': { let s = 0; vals = [all.map(x => (s += (2 * buyShare(x) - 1) * x.v))]; colors = [AMBER]; break; }
        case 'delta': { const d = all.map(x => (2 * buyShare(x) - 1) * x.v); let s = 0; const cvd = d.map(v => (s += v)); const mx = Math.max(...d.map(Math.abs)), cm = Math.max(...cvd.map(Math.abs)); o = { hist: d.map(v => v / mx), guides: [0] }; vals = [cvd.map(v => v / cm)]; colors = [AMBER]; break; }
        case 'oi': { let s = 100; vals = [all.map((x, i) => (s += (i ? Math.sign(x.c - all[i - 1]!.c) : 0) * x.v / 40 + Math.sin(i / 7) * 0.4))]; colors = ['#46c2c9']; break; }
        case 'funding': o = { hist: all.map((x, i) => (cl[i]! - sma(cl, 8)[i]!) / x.c * 1000 || 0), guides: [0] }; break;
        case 'depth': { const pr = all.map((_, i) => 50 + Math.sin(i / 5) * 12); vals = [pr, pr.map((v, i) => 100 - v + Math.cos(i / 4) * 6)]; colors = [BID, ASK]; break; }
        case 'ls': vals = [all.map((x, i) => 50 + (rsi(cl, 14)[i] || 50) * 0.3 - 15)]; colors = [BLUE]; o = { guides: [50] }; break;
        case 'lt': o = { hist: all.map((x, i) => Math.sin(i * 0.9) * x.v / 100) }; break;
      }
      pane(ctx, w, h, top, vals.map(tail), colors, { ...o, hist: o.hist ? tail(o.hist) : undefined });
    }
  }
}
