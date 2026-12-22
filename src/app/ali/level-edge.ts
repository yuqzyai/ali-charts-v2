/**
 * BSL/SSL take-out chance (edge research 2026-11-21, docs/ali/edge-research.md; scripts tools/ali/edge-research/).
 *
 * Backtest: Binance USD-M BTCUSDT and XAUUSDT, Jan 1 – Nov 20 2026, a sample every hour, every cluster of the app's OI-based liquidation
 * estimate within 4 daily σ (524k level-samples); target: the level's near edge touched within the horizon. Fitted on Jan–Sep, judged once
 * on the untouched Oct 1 – Nov 20 hold-out.
 *  - `fair` (what the chart shows): distance (z for the horizon from the day's 5m σ, z for a day from the week's 1h σ, the coin) + this
 *    hour-of-week's usual 1h volatility over the last 5 weeks (sessions) + momentum toward the level (1h and 4h return in σ units).
 *    Hold-out Brier skill over distance alone: 15m +11.5 %, 1h +4.9 % (90 % CI +3.0…+6.5), 4h +2.0 % (+0.7…+3.6), 1D +1.2 %; better in
 *    9 of 9 walk-forward months at 1h, both coins.
 *  - `model` = fair + the liquidation inputs (path: liquidations on the way; liqShare: share of its side; oi4h). The Skeptic killed their
 *    edge: over the fair chance they add 4h +0.31 % (−0.26…+0.97), 1h −0.22 %; levels they rated +4 or more were taken 30.3 % vs 28.4 % fair
 *    (gap CI −7.7…+10.6). So the chart no longer ranks or labels levels by an "edge"; the model is kept in the level's detail only.
 *  - The earlier distance-only edge (06c3430, Jun–Nov) did not survive the stronger baseline either (4h vs distance alone +0.55 %, CI −0.11…+1.24).
 */
export type EdgeHorizon = '1h' | '4h';
export interface EdgeInputs {
  /** Log distance from the price to the level's near edge, over the horizon's σ (5m σ of the last day × √bars). */
  z: Record<EdgeHorizon, number>;
  /** The same distance over a day's σ from the last week of 1h closes. */
  zw: number;
  gold: boolean;
  /** log(1 + liquidations between the price and the level / the level's own), null when the level has no estimated liquidations. */
  path: number | null;
  /** The level's share of its side's estimated liquidations (0…1). */
  liqShare: number | null;
  /** Open interest's change over the last 4 h, in %, null when unknown. */
  oi4h: number | null;
  /** This hour-of-week's usual 1h volatility over the last 5 weeks of 1h closes, against every hour in them (null: not enough history). */
  seas: number | null;
  /** The last 1h and 4h price move toward the level, in units of the 5m σ × √bars (positive: moving toward it). */
  mom1h: number; mom4h: number;
}
interface Fit { base: readonly number[]; adj: readonly number[]; stats: readonly (readonly [number, number])[] }
/**
 * The fits (Jan 1 – Sep 30 2026, both coins pooled; tools/ali/edge-research/levels-ship.mjs → results/levels-ship.json).
 * base (fair): [1, ln z, z, ln zw, gold, ln seas, mom1h, mom4h]; adj: [1, path, liqShare, oi4h], each standardised and clamped ±4 sd,
 * fitted on top of the fair logit as a fixed offset.
 */
export const EDGE_FIT: Record<EdgeHorizon, Fit> = {
  '1h': { base: [-1.45472, -0.601359, -0.61027, -0.549518, -0.131969, 0.608928, 0.303509, 0.199697], adj: [-0.0134923, 0.0126272, 0.0867223, 0.200258], stats: [[0.714619, 0.638668], [0.0459242, 0.0358824], [0.582896, 3.92763]] },
  '4h': { base: [-0.788068, -0.187811, -0.842365, -0.758308, -0.0842432, 0.454013, 0.0928933, 0.184069], adj: [-0.00628133, 0.00969776, 0.0762108, 0.186525], stats: [[1.28298, 0.793503], [0.050437, 0.0399974], [0.342235, 3.61822]] },
};
/** Where the fits hold: closer than 0.35 σ is the noise band ("at price", a touch is all but certain), farther than 3 σ hardly ever touched. */
export const EDGE_Z = { min: 0.35, max: 3 } as const;
/**
 * On the chart: per side the largest clusters (by estimated liquidations) whose fair 4h chance is at least LV_MIN_P4 and that are not at
 * price; a waiting one replaces the smallest shown only when LV_SWAP× its size. The next target: the shown level with the highest fair 4h
 * chance among the sizeable ones (NEXT_MIN_SHARE of its side), changed only for one NEXT_SWAP points likelier.
 */
export const LV_MIN_P4 = 0.05, LV_SWAP = 1.5, NEXT_SWAP = 5;
/** A next target needs a sizeable cluster: at least this share of its side's estimated liquidations. */
export const NEXT_MIN_SHARE = 0.1;

const sig = (x: number): number => 1 / (1 + Math.exp(-x));
export interface LevelEdge {
  /** The fair chance per horizon (distance, session volatility, momentum): what the chart shows. */
  fair: Record<EdgeHorizon, number>;
  /** fair + the liquidation inputs (no edge out of sample; the level's detail only), and model − fair in points. */
  model: Record<EdgeHorizon, number>; edge: Record<EdgeHorizon, number>;
  /** Inside the noise band: shown in the list as "at price", never on the chart. */
  atPrice: boolean }
export function levelEdge(x: EdgeInputs): LevelEdge {
  const out: LevelEdge = { fair: { '1h': 0, '4h': 0 }, model: { '1h': 0, '4h': 0 }, edge: { '1h': 0, '4h': 0 }, atPrice: x.z['1h'] < EDGE_Z.min };
  const c4 = (v: number): number => Math.max(-4, Math.min(4, Number.isFinite(v) ? v : 0));
  for (const h of ['1h', '4h'] as const) {
    const f = EDGE_FIT[h], z = Math.max(1e-3, x.z[h]), zw = Math.max(1e-3, x.zw), seas = x.seas !== null && Number.isFinite(x.seas) ? Math.max(0.3, Math.min(3, x.seas)) : 1;
    const b = [1, Math.log(z), z, Math.log(zw), x.gold ? 1 : 0, Math.log(seas), c4(x.mom1h), c4(x.mom4h)];
    const lb = b.reduce((a, v, i) => a + v * f.base[i]!, 0), pb = sig(lb);
    const raw = [x.path, x.liqShare, x.oi4h], std = raw.map((v, i) => v === null || !Number.isFinite(v) ? 0 : Math.max(-4, Math.min(4, (v - f.stats[i]![0]) / f.stats[i]![1])));
    const pm = sig(lb + [1, ...std].reduce((a, v, i) => a + v * f.adj[i]!, 0));
    out.fair[h] = pb; out.model[h] = pm;
    const inFit = x.z[h] >= EDGE_Z.min && x.z[h] <= EDGE_Z.max && x.liqShare !== null && x.liqShare > 0;
    out.edge[h] = inFit ? Math.round((pm - pb) * 100) : 0;
  }
  return out;
}
/** An edge as the detail writes it: +8, −3, 0. */
export const edgePts = (e: number): string => `${e > 0 ? '+' : e < 0 ? '−' : ''}${Math.abs(Math.round(e))}`;
/** A chance as the chart writes it: 31 %. */
export const pctText = (p: number): string => `${Math.round(p * 100)} %`;
/**
 * This hour-of-week's usual 1h volatility from 1h klines [t, o, h, l, c, …] (closed ones), as the fit reads it: the squared 1h returns of the
 * same hour-of-week as the hour starting at `hourStart` over the last 5 weeks, against every hour in them. Null with fewer than 3 such weeks.
 */
export function seasOf(k1: readonly (readonly number[])[], hourStart: number): number | null {
  const HOUR = 3_600_000, close = new Map<number, number>();
  for (const k of k1) if (k[0]! + HOUR <= hourStart) close.set(k[0]! + HOUR, k[4]!);
  let s = 0, ns = 0, a = 0, na = 0;
  for (let k = 1; k <= 5 * 168; k++) { const t1 = hourStart - (k - 1) * HOUR, c1 = close.get(t1), c0 = close.get(t1 - HOUR); if (!c1 || !c0) continue; const r = Math.log(c1 / c0) ** 2; a += r; na++; if (k % 168 === 0) { s += r; ns++; } }
  return ns >= 3 && na > 200 && a > 0 ? Math.sqrt(s / ns) / Math.sqrt(a / na) : null;
}
