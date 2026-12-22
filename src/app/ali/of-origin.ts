// Where an order-flow liquidity level starts on the chart (pure: tested without a page).

/**
 * Where a level starts on the chart: the newest candle that reached it (for liquidity above, a high at or over it; below, a low at or under
 * it) is its origin, the swing it rests beyond, and it has stood untouched since. When the live candle itself reached it, it is taken.
 */
export function originOf(candles: readonly (readonly (number | undefined)[])[], px: number, side: 'above' | 'below'): { from: number; mitigated: boolean } {
  for (let i = candles.length - 1; i >= 0; i--) {
    const c = candles[i]!;
    if (side === 'above' ? c[2]! >= px : c[3]! <= px) return { from: c[0]!, mitigated: i === candles.length - 1 };
  }
  return { from: candles[0]?.[0] ?? 0, mitigated: false };
}
