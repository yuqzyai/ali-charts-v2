/**
 * A flame of half-width `r` centred on (x, y), as the current path: Ali's mark for an executed liquidation (the chart's flames and the
 * tape's), so it reads as something that happened, apart from the Liquidity map's open levels.
 */
export function flamePath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r * 0.05, y - r * 1.35);
  ctx.bezierCurveTo(x + r * 0.35, y - r * 0.85, x + r * 1.0, y - r * 0.45, x + r * 0.95, y + r * 0.25);
  ctx.bezierCurveTo(x + r * 0.9, y + r * 0.85, x + r * 0.45, y + r * 1.05, x, y + r * 1.05);
  ctx.bezierCurveTo(x - r * 0.45, y + r * 1.05, x - r * 0.95, y + r * 0.8, x - r * 0.95, y + r * 0.2);
  ctx.bezierCurveTo(x - r * 0.95, y - r * 0.3, x - r * 0.55, y - r * 0.55, x - r * 0.45, y - r * 0.95);
  ctx.bezierCurveTo(x - r * 0.25, y - r * 0.6, x - r * 0.15, y - r * 0.45, x - r * 0.05, y - r * 0.4);
  ctx.bezierCurveTo(x - r * 0.15, y - r * 0.8, x - r * 0.05, y - r * 1.1, x + r * 0.05, y - r * 1.35);
  ctx.closePath();
}
