/**
 * Direction hit-rates of the order-flow readings that held up out of sample (tools/ali/edge-research/signals.mjs; docs/ali/edge-research.md).
 *
 * Each instrument was tested on its own data only (Binance UM perps, Jan 1 – Nov 20 2026; no cross-asset inputs). For every reading the firing
 * threshold came from Jan–Jul, was picked on Aug–Sep, and was judged once on the untouched Oct 1 – Nov 20 hold-out: how often the next bars'
 * return went the expected way when it fired, with a day-block bootstrap 95 % CI, the share of bars it fired on, and the months above 50 %.
 * Kept only where that CI excludes 50 %, it also holds on the return left after a past-returns / volatility / seasonality baseline, the
 * neighbouring thresholds stay above 50 %, ≥ 70 % of months are above 50 %, and it survives Benjamini–Hochberg (q ≤ 0.10) over all 56
 * signal × horizon tests. Small, real tilts for context, not trade signals: costs (~10 bps a round trip) eat most of them.
 */
export type Inst = 'BTC' | 'XAU';
export interface HitTag {
  /** What fired, in plain words, and the horizon the hit-rate is for. */
  name: string; horizon: string;
  /** The direction the backtest favours now (1 up, −1 down). */
  dir: 1 | -1;
  /** Hold-out hit-rate and its 95 % CI (0…1), the share of bars it fires on, and the months above 50 % (Jan–Nov 2026). */
  hit: number; lo: number; hi: number; coverage: number; months: string;
  /** Why, for the detail line. */
  text: string;
}

export function instOf(symbol: string | null | undefined): Inst | null {
  const s = (symbol ?? '').toUpperCase();
  return /^(BTC|XBT)/.test(s) ? 'BTC' : /^XAU/.test(s) ? 'XAU' : null;
}

/** "54 % (backtest)": the tag's short form. */
export const tagText = (t: HitTag): string => `${t.dir > 0 ? '↑' : '↓'} ${Math.round(t.hit * 100)} % (backtest)`;
export const tagDetail = (t: HitTag): string =>
  `${t.text} Backtest (hold-out Oct 1 – Nov 20 2026): the next ${t.horizon} went ${t.dir > 0 ? 'up' : 'down'} ${(t.hit * 100).toFixed(1)} % of the time (95 % CI ${(t.lo * 100).toFixed(1)}–${(t.hi * 100).toFixed(1)} %; a coin flip is 50 %), firing on ${(t.coverage * 100).toFixed(1)} % of bars; ${t.months} months above 50 %.`;

/**
 * The bias of one timeframe: `leanX` is its bar-made score in multiples of the timeframe's usual lean (1× is what reads ±5 %, 2× ±10 %).
 * Only gold passed, and against the lean: strong 5m/15m leans were followed by a small pullback. BTC's CIs touched 50 %; 1h and above failed.
 */
export function biasTag(inst: Inst | null, tfId: string, leanX: number): HitTag | null {
  if (inst !== 'XAU' || !Number.isFinite(leanX) || leanX === 0) return null;
  const dir: 1 | -1 = leanX > 0 ? -1 : 1, a = Math.abs(leanX);
  const why = (x: number): string => `Gold's ${tfId} inputs lean ${leanX > 0 ? 'bullish' : 'bearish'} at ≥ ${x * 5} %: on gold such leans were followed by a small pullback more often than not.`;
  if (tfId === '15m' && a >= 3) return { name: 'Bias 15m ≥ 15 %', horizon: 'hour (4 × 15m)', dir, hit: 0.669, lo: 0.580, hi: 0.750, coverage: 0.024, months: '9/11', text: `${why(3)} Rare (about 2 % of bars), so the CI is wide.` };
  if (tfId === '15m' && a >= 2) return { name: 'Bias 15m ≥ 10 %', horizon: '15m bar', dir, hit: 0.541, lo: 0.511, hi: 0.573, coverage: 0.126, months: '9/11', text: why(2) };
  if (tfId === '5m' && a >= 1.5) return { name: 'Bias 5m ≥ 7.5 %', horizon: '5m bar', dir, hit: 0.521, lo: 0.507, hi: 0.535, coverage: 0.260, months: '11/11', text: why(1.5) };
  return null;
}

/** BTC: the taker flow of the last three closed 5m bars, (2 × taker buys − volume) / volume. A one-sided extreme fades a little. */
export const CVD15_CENTER = 0.000645, CVD15_TH = 0.336;
export function cvdTag(inst: Inst | null, cvd15: number | null): HitTag | null {
  if (inst !== 'BTC' || cvd15 === null || !Number.isFinite(cvd15)) return null;
  const d = cvd15 - CVD15_CENTER; if (Math.abs(d) < CVD15_TH) return null;
  return { name: '15m taker flow', horizon: '15m', dir: d > 0 ? -1 : 1, hit: 0.536, lo: 0.512, hi: 0.562, coverage: 0.080, months: '11/11',
    text: `Takers were ${Math.round(Math.abs(d) * 50 + 50)} % one-sided (${d > 0 ? 'buying' : 'selling'}) over the last 15 minutes, among the top 5 % on BTC: such bursts faded slightly more often than they ran on.` };
}

/**
 * BTC: the book within ±1 %, ln(bids / asks). Measured on Binance's own ±1 % book depth (bookDepth snapshots); the panel reads the merged live
 * book instead, so the threshold is the same but the source is not: a close stand-in, not the measured series.
 */
export const BOOK1_CENTER = 0.0149, BOOK1_TH15 = 0.435, BOOK1_TH1H = 0.246;
export function bookTag(inst: Inst | null, lnRatio1: number | null): HitTag | null {
  if (inst !== 'BTC' || lnRatio1 === null || !Number.isFinite(lnRatio1)) return null;
  const d = lnRatio1 - BOOK1_CENTER, dir: 1 | -1 = d > 0 ? 1 : -1, x = Math.exp(Math.abs(d)).toFixed(2), side = d > 0 ? 'bids' : 'asks';
  const text = `${side === 'bids' ? 'Bids' : 'Asks'} outweigh the other side ${x}× within ±1 %: on BTC a heavier side of the book leaned the next move its way. Measured on Binance's ±1 % book; read here from the merged live book.`;
  if (Math.abs(d) >= BOOK1_TH15) return { name: 'Book ±1 %', horizon: '15m', dir, hit: 0.552, lo: 0.523, hi: 0.579, coverage: 0.071, months: '11/11', text };
  if (Math.abs(d) >= BOOK1_TH1H) return { name: 'Book ±1 %', horizon: 'hour', dir, hit: 0.539, lo: 0.507, hi: 0.566, coverage: 0.342, months: '11/11', text };
  return null;
}

/** Every reading that passed, per instrument, for the panel's list (whether or not it fires now). */
export const PASSED: Record<Inst, readonly string[]> = {
  BTC: ['15m taker flow at the top 5 % → fades over the next 15m: 53.6 % (51.2–56.2)', 'Book ±1 % at the top 25 % → its way over the next 15m: 55.2 % (52.3–57.9); top 50 % → next hour: 53.9 % (50.7–56.6)', 'Book ±5 % at the top 10 % → next 15m: 55.9 % (50.4–60.6), not read live (the live book does not reach ±5 %)'],
  XAU: ['Bias 5m ≥ 7.5 % → against it over the next 5m bar: 52.1 % (50.7–53.5)', 'Bias 15m ≥ 10 % → against it over the next 15m bar: 54.1 % (51.1–57.3)', 'Bias 15m ≥ 15 % → against it over the next hour: 66.9 % (58.0–75.0), rare'],
};
