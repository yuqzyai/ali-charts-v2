# BSL/SSL edge backtest (2026-11-21)

> **Superseded** by `docs/ali/edge-research.md` (Jan–Nov 2026, untouched Oct–Nov hold-out): the edge over distance described here did not hold up.

Ali's point: a level a few dollars from the price has a 93 % touch chance for anyone. Distance is not an edge. The chart now shows and
ranks levels by **edge**: the model's touch chance minus a distance-and-volatility-only chance, in points. The code is in
`src/app/ali/level-edge.ts`, the backtest in `tools/ali/level-edge-backtest/`.

## Data (free, months long)
- Binance USD-M BTCUSDT and XAUUSDT 5m klines with taker buys, Jun 1 – Nov 20 2026 (May is warm-up). Source: data.binance.vision.
- Binance `metrics`, every 5 min: open interest and the top traders' long/short ratio. Binance `fundingRate`.
- Binance `bookDepth`: cumulative book notional at ±0.2/1/2/3/4/5 % about every 45 s. This is the only months-long book history there is.
- Not available for free:
  - Hyperliquid liquidation, fill and OI history. HL's API gives about 5,000 candles and funding history. Its S3 node data is requester-pays.
  - Binance liquidation snapshots (discontinued).
  - Price-level book walls, pulls and persistence. The Mac's recorders keep the footprint (since Oct 7), m1 history and HL wallet snapshots, but no order book.

## Setup
- **Levels:** every cluster of the app's own OI-based liquidation estimate (the same model as `estimateLiquidations`, run on 5m bars and OI), within 4 daily σ. Samples are taken hourly: 143k BTC and 124k gold level-samples.
- **Target:** the level's near edge is touched within the horizon (1h, 4h, 1D).
- **Scope:** levels at 0.35–3 σ of the horizon. Closer is the noise band; farther is almost never touched.
- **Baseline:** logistic on ln z, z, ln z(day from a week of 1h closes), and the coin. Nothing else.
- **Splits:**
  - A: train Jun–Aug, feature selection on Sep, test Oct 1 – Nov 20.
  - B: train Jun–Jul, select on Aug, test Sep 1 – Nov 20.
- **Metrics:** Brier skill vs the baseline, with a 90 % CI from a day-block bootstrap. Also AUC, log loss, and the hit rate per edge bucket.
- **Inputs tried:**
  - Flow: cluster size vs neighbours (share, log ratio, rank), size vs volume, liquidations on the way, taker CVD toward the level (1h/4h/1D), OI change (1h/4h), OI×CVD, top-trader L/S, funding, kline absorption.
  - Book: depth on the way, its 1-h change, the ±0.2 % imbalance.

## Results (out of sample)
Free forward selection picked different inputs on the two splits. Only three inputs recurred and were theory-backed:
- `path`: liquidations resting between the price and the level.
- `liqShare`: the level's share of its side's liquidations.
- `oi4h`: open interest's change over 4 hours.

Fixed to those three:

The model is the baseline's own logit plus the three inputs, fitted on top of it as a fixed offset. So an edge can only come from the inputs, never from distance.

| horizon | split | Brier skill vs distance | 90 % CI | AUC base → model | edge +3…+10: taken vs distance said | edge ≥ +10 |
|---|---|---|---|---|---|---|
| 1h | A | −0.03 % | −1.0 … +1.0 | 0.793 → 0.804 | 20.2 % vs 14.8 % (n 377) | 30.6 % vs 31.4 % (n 36) |
| 1h | B | +0.40 % | −0.4 … +1.1 | 0.791 → 0.803 | 18.0 % vs 14.5 % (n 550) | 43.9 % vs 32.7 % (n 66) |
| 4h | A | +0.74 % | +0.18 … +1.30 | 0.781 → 0.784 | 27.6 % vs 22.3 % (n 645) | 32.7 % vs 28.7 % (n 52) |
| 4h | B | +0.38 % | −0.25 … +0.86 | 0.794 → 0.798 | 26.0 % vs 20.3 % (n 1044) | 44.4 % vs 30.0 % (n 81) |
| 1D | A | −0.01 % | −0.3 … +0.3 | 0.776 → 0.775 | 35.8 % vs 34.3 % | none |
| 1D | B | −0.07 % | −0.4 … +0.3 | 0.783 → 0.782 | 32.0 % vs 29.4 % | none |

A first fit gave the model its own distance terms. It scored a little higher (4h +0.7 / +0.9 %), but it could give edge to distance alone when the live volatility read differed, so it was not shipped.

- **Honest read:** there is a real but **small** edge at 4h. Levels at +3…+10 are taken 5–6 points more often than distance says on both splits. The Brier gain is significant on split A only. Most of it comes from gold; BTC is about flat.
  - At 1h the ranking improves (AUC +0.012), but the Brier gain is not significant.
  - At 1D there is no edge.
  - About 85 % of levels get an edge between −3 and +3, so most levels have none. The chart therefore shows only levels at +4 or more, and nothing when none qualify.
- **Dropped** for no out-of-sample lift: CVD toward the level, OI×CVD, top-trader L/S, funding, kline absorption, and size vs volume.
- **Book layer:** Binance bookDepth added nothing on top of the core model (Brier 0.09136 → 0.09178 at 4h, split B; 0.09275 → 0.09256 on A, within noise), so it was dropped.
  - Walls, pulls and resting-size persistence could not be tested: no recorded book history exists on the Mac.
  - The live book terms remain only in the old probability, shown in the panel detail.

## In the app
- **Shown edge:** the 4h edge, rounded, e.g. `BSL +8 · $60M`. The panel keeps the old probability and the 1h edge in each level's detail.
- **At price:** a level within 0.35 σ of an hour, or within one chart bar's ATR, is never drawn. The list marks it "at price".
- **Hysteresis:** a level is shown from +4 and kept down to +2. Another level must beat it by 3 to replace it.
- **Next target:** the shown level with the highest edge that holds at least 10 % of its side's liquidations. It changes only for one at least 3 points better.
- **Live gaps:**
  - The live liquidation estimate is built from the chart's candles and OI, not the backtest's 5m-since-May run. Share and path are relative, so they carry over, but not exactly.
  - OI is read from Binance's 5-minute OI history, one light call every 5 minutes.
- **Tests:** `tests/ali-level-edge.test.mts` checks the at-price rule and the ordering. It also checks lift on an Oct–Nov sample of 3,024 backtest rows (in-sample for the shipped fit; the out-of-sample numbers are the table above).
