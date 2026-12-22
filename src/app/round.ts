/**
 * Rounded plates for what the canvas paints (Ali, 2026-11-21: no square corners anywhere): the same radii as the page's CSS tokens
 * (ali/round.css), for price-axis tags, the labels beside levels and lines, and the boxes of readouts drawn over the map.
 */
export const R = { tag: 3, label: 4, card: 6 } as const;

/** Adds a rounded rectangle to the current path (a plain one where roundRect is missing or the box is too small to round). */
export function roundPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  if (k > 0 && typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, k); else ctx.rect(x, y, w, h);
}

/** Fills a rounded box in the current fillStyle. */
export function fillRound(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number = R.label): void {
  if (typeof ctx.roundRect !== 'function') { ctx.fillRect(x, y, w, h); return; } // an old browser, or a test's recording context
  ctx.beginPath(); roundPath(ctx, x, y, w, h, r); ctx.fill();
}

/** Strokes a rounded box in the current strokeStyle, on the half pixel so a 1 px line is crisp. */
export function strokeRound(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number = R.label): void {
  if (typeof ctx.roundRect !== 'function') { ctx.strokeRect(x, y, w, h); return; }
  ctx.beginPath(); roundPath(ctx, x, y, w, h, r); ctx.stroke();
}

/** Whether the page wears a light theme (theme.ts sets `data-theme`): canvas plates and their words follow it (Ali, 2026-11-22). */
export const lightUi = (): boolean => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light';
/** A label plate's fill: dark on a dark chart, white on a light one. */
export const plateFill = (a = 0.86): string => lightUi() ? `rgba(255,255,255,${Math.min(0.96, a + 0.08)})` : `rgba(10,10,12,${a})`;
/** A plate's outline and its plain words. */
export const plateEdge = (): string => lightUi() ? 'rgba(16,24,40,0.16)' : 'rgba(255,255,255,0.14)';
export const plateText = (): string => lightUi() ? 'rgba(29,33,41,0.92)' : 'rgba(220,222,228,0.9)';
/** A coloured word readable on the plate: on a light one, the colour darkened by a third. */
export const plateInk = (rgb: readonly number[], a = 1): string => { const k = lightUi() ? 0.62 : 1; return `rgba(${Math.round(rgb[0]! * k)},${Math.round(rgb[1]! * k)},${Math.round(rgb[2]! * k)},${a})`; };
