# Edge research — Jan 1 – Nov 20 2026, BTC and gold (XAUUSDT), each on its own data

Scripts: `tools/ali/edge-research/` (run order in its README). Raw results (JSON) stay on the research box under `edge/results/`;
every number below comes from them. All compute ran on the box (the Mac's link is ~1.3 MB/s and it carries the live recorders).

**Goal (Ali, 2026-11-21).** The most accurate, real and sustainable edges, small ones included, as context for his own analysis — not a
money-making strategy. Each system is tested and tuned per instrument on that instrument's own data. Cross-asset links (BTC→gold,
EURUSD/DXY, PAXG/QQQ/SPY) are **dropped by request** and nothing cross-asset ships.

**Bottom line.**
* **Levels (BSL/SSL):** a *fair* take chance — distance + this hour-of-week's usual volatility + the move of the last 1h/4h toward the level —
  beats distance alone on the untouched hold-out at every horizon (15m +11.5 % Brier skill, 1h +4.9 %, 4h +2.0 %, 1D +1.2 %). The liquidation
  estimate's own inputs add nothing over it, so the earlier "edge over distance" (06c3430) was removed.
* **Direction (vs a 50/50 coin flip, hold-out, 95 % CI):** 7 of 56 signal × horizon tests passed every check —
  BTC: 15m taker-flow extremes fade (53.6 %), a heavy side of the ±1 % book leans the next 15m its way (55.2 %) and the next hour (53.9 %),
  the ±5 % book's extremes (55.9 %, rare); gold: strong 5m/15m order-flow leans are followed by a pullback (52.1 %, 54.1 %, and 66.9 % over the
  next hour at the rare ≥ 15 % lean). Nothing passed for BTC's bias, gold's CVD/absorption/book, or any timeframe at 1h and above.
* Everything else (≈ 1,200 tests: absorption marks and stacked-imbalance zones as S/R, sweep reversal, OI/funding/top-trader regimes,
  sessions, big trades, the liquidation estimate) stayed within noise out of sample.

## 1. Data

| Source | What | Coverage |
|---|---|---|
| data.binance.vision (bulk, no REST) | UM perps BTCUSDT, XAUUSDT aggTrades → 1m bars, 5m footprint (BTC $5 rows, XAU $0.1), absorption groups, big-trade flow | Jan 1 – Nov 20 2026 |
| data.binance.vision | metrics (OI, top-trader account/position ratios, global L/S), funding, bookDepth (±0.2/1/2/3/4/5 % cumulative notional) | same |
| data.binance.vision | EURUSDT, PAXGUSDT, QQQ/SPY-style klines | downloaded; **dropped by request** (cross-asset) |

**Gaps (nothing paid, no sign-ups):** no historical liquidation prints (Binance stopped the archive; the Hyperliquid S3 bucket is
requester-pays → skipped), so liquidation "clusters" are only the app's OI-based estimate; no order-book wall / pulled-order history (walls and
pulls untestable); bookDepth is Binance's own book, the app reads a merged live book; the Mac's own history archive covers ~30 h.

## 2. Method

* **Splits** — train Jan 1–Jul 31, validation (selection) Aug 1–Sep 29, **hold-out Oct 1–Nov 20, untouched until final**; 1-day embargo
  before each boundary.
* **No look-ahead** — a 5m bar's features use only data stamped inside or before it (bookDepth/metrics snapshots inside the bar, i.e. known
  at its close); the target starts at the next bar. Absorption thresholds use the previous `sdMinutes`, current minute excluded (as the app).
  A 1-bar-delayed version is reported for every survivor (lag decay), but no longer kills a signal: the app shows readings live (Ali).
* **Per instrument** — every fit, threshold and FDR family is per instrument (BTC on BTC, gold on gold). The level model was also refitted
  per instrument (§3 H1d); the data did not support separate parameters.
* **Baselines** — returns: residual after an OLS (train) on past 15m/1h/4h/1d returns, realised vol, hour-of-week seasonality, the last 5m
  return and |1h return|. Levels: distance only (B0) and the fair base B1app.
* **Statistics** — rank IC and hit-rates with day-block bootstrap (blocks ≥ 1 day and ≥ 2 × horizon, so overlapping labels are handled);
  Brier skill, AUC, calibration. Multiple testing: Benjamini–Hochberg on validation per instrument (scan), BH over all 56 hit-rate tests on
  the hold-out; hold-out confirmation always.
* **Costs** — 10 bps taker / 4 bps maker round trip, *reported as information* (Ali: context, not trading); no longer a kill criterion.

**Hypothesis count:** 816 return-predictability tests (scan; 128 cross-asset tests removed) + 209 level-model candidate tries + 56 S/R kinds
+ 30 bias families + 1 sweep test + 8 per-instrument level refits + 56 direction hit-rate tests ≈ 1,180.

## 3. Hypotheses, results, Skeptic

The Skeptic, per candidate: leakage (timestamps; lag 1/3 decay), snooping (count + FDR + hold-out), regime (per month), the instrument it
holds on, parameter neighbours, a stronger baseline, overlapping labels (block bootstrap), costs (information), survivorship of levels.

### H1 — BSL/SSL take probability (15m / 1h / 4h / 1D)

Samples: every hour, every app-estimated liquidation level within 4 daily σ, z ∈ [0.35, 3]; label = traded through within the horizon.
Levels are taken as the app would have drawn them *at that hour* (levels that later vanished stay in: no survivorship).

| Horizon | n hold | Fair base vs distance | AUC | BTC | gold | Liquidation inputs over fair base |
|---|---|---|---|---|---|---|
| 15m | 932 | **+11.5 % [7.8, 14.8]** | 0.784 → 0.839 | +10.4 % | +12.4 % | −0.4 % [−1.7, 0.5] |
| 1h | 3,735 | **+4.9 % [3.0, 6.5]** | 0.793 → 0.827 | +5.1 % | +4.8 % | −0.2 % [−1.0, 0.6] |
| 4h | 13,290 | **+2.0 % [0.7, 3.6]** | 0.780 → 0.793 | +0.7 % (ns) | +3.2 % | +0.3 % [−0.3, 1.0] |
| 1D | 47,264 | **+1.2 % [0.3, 2.2]** | 0.775 → 0.783 | +0.7 % (ns) | +1.6 % | −0.1 % [−0.5, 0.3] |

Ablation (15m hold-out): + session vol +5.7 % [2.1, 9.0]; + momentum +9.6 % [6.5, 12.3]; + plain realised vol ≈ 0; both +10.7 %.

**Skeptic:** leakage — session vol from the previous 5 weeks of 1h closes, momentum from closed 5m bars ✔; snooping — one pre-specified
family ✔; regime — positive in 8/9 walk-forward months at 15m, 9/9 at 1h and 4h, 8/9 at 1D ✔; instrument — both at 15m/1h, gold only at
4h/1D (BTC positive but not significant there) ⚠; survivorship ✔. **Verdict: SHIP** as the level label "BSL 31 % · $6.1M" = fair 4h chance.

**H1b — liquidation-estimate inputs over the fair base.** Forward selection on validation picked liqShare (+ path×oi4h) at 15m, liqShare at
1h, nothing at 4h, funding + NY at 1D. Hold-out: −0.66 %, −0.30 %, 0, −0.66 % → **KILLED**. The model shipped in 06c3430 vs distance on the
extended hold-out: 4h +0.55 % [−0.11, 1.24] → **KILLED** (its "+4 or better" levels were taken 30.3 % vs 28.4 % fair, gap CI −7.7…+10.6).

**H1c — sweep reversal** (after a big-share level is taken, does price come back?): hold-out big − small +0.15 σ [−0.12, 0.56] → **KILLED**.

**H1d — per-instrument level fit.** B1app fitted on each coin alone vs pooled (one curve, a gold intercept), decided on validation
(fit Jan–Jul, judge Aug–Sep): no horizon or coin gained (val skill −0.25 … +0.51 %, all p ≥ 0.48), so pooled stays. Hold-out agrees: per-coin
was worse for BTC 15m (−2.3 % [−3.7, −1.2]) and level elsewhere (−0.3 … +0.6 %, ns).

### H2 — Order-flow bias (the app's 5-part score), per timeframe

IC of the score vs the next 4 bars (y4):

| | BTC train / val / hold | gold train / val / hold |
|---|---|---|
| 5m | −0.034 / −0.055 / −0.036 | −0.023 / −0.010 / −0.048 |
| 15m | −0.044 / −0.022 / −0.022 | −0.019 / −0.044 / −0.007 |
| 1h, 4h, 1D | sign flips | sign flips |

Direction hit-rates (H4 table): **gold passes against the lean** at 5m (≥ 7.5 % lean, next bar 52.1 % [50.7, 53.5], 11/11 months) and 15m
(≥ 10 %, next bar 54.1 % [51.1, 57.3], 9/11; ≥ 15 %, next hour 66.9 % [58.0, 75.0], 2.4 % of bars, 9/11 months — rare, wide CI). BTC's
5m/15m are the same way (51.8–53.9 %) but their CIs touch 50 % → not shown. 1h and above: nothing on either.
**Skeptic:** it is mostly a short-term pullback after a one-sided burst; it still holds on the residual after the past-returns baseline
(gold 15m 54.7 % [51.6, 57.8]) ✔; neighbouring thresholds stay above 50 % ✔; FDR q ≤ 0.04 ✔ (gold 5m 4-bar: q 0.13 → killed).
**Verdict: SHIP for gold only**, as a tag on the 5m/15m rows.

### H3 — Scan: CVD, divergence, absorption, footprint stacks, big trades, book imbalance, liquidation estimate, OI/funding, top-trader ratios, sessions

816 tests (408 per instrument) → BH per instrument on validation: 24 selected → **12 confirmed on the hold-out, all BTC** (gold: none).

| BTC feature → horizon | Hold IC | Lag 1 | Lag 3 | Strong base | Months | Gross / net taker bps |
|---|---|---|---|---|---|---|
| cvd_15m → 15m | −0.030 | −0.020 [−0.038, 0.000] | −0.008 | −0.016 (ns)¹ | 11/11 | 1.7 / −8.3 |
| cvd_1h → 15m | −0.029 | −0.018 (ns) | −0.005 | −0.023 (ns)¹ | 11/11 | 0.8 / −9.2 |
| cvd_15m → 1h | −0.041 | −0.029 (ns) | −0.003 | −0.023 (ns)¹ | 11/11 | 3.6 / −6.4 |
| casc_1h → 15m | −0.024 | −0.014 (ns) | −0.001 | −0.022 ✔ | 11/11 | 0.0 / −10.0 |
| imb1 → 15m | +0.035 | +0.021 (ns) | +0.017 | +0.034 ✔ | 11/11 | 2.3 / −7.7 |
| imb5 → 15m | +0.026 | +0.023 ✔ | +0.016 | +0.026 ✔ | 11/11 | 2.9 / −7.1 |
| imb1Chg_1h → 15m | +0.040 | +0.021 (ns) | +0.008 | +0.038 ✔ | 11/11 | 0.0 / −10.0 |
| big1_15m → 15m | −0.027 | −0.020 (ns) | −0.011 | −0.014 (ns) | 11/11 | 0.6 / −9.4 |
| big1_15m → 1h | −0.041 | −0.029 (ns) | −0.003 | −0.023 (ns) | 10/11 | 2.3 / −7.7 |
| abs3 / abs5 / abs10_15m → 15m | +0.023 / +0.021 / +0.022 | ✔ / ✔ / ✔ | ≈ +0.01 | ≈ +0.012 (ns) | 11/11 | 0.3–0.5 / ≈ −9.6 |

¹ The Skeptic's stronger baseline contained the 15m CVD itself, so for the CVD rows it is partly circular; the hit-rate test (H4) uses a
baseline without it. Combined model of all 12: val IC +0.025 → hold-out −0.028 [−0.046, −0.008] → **combining is KILLED**.

Under the revised criteria (Ali: real and sustainable, lag 0 valid, costs informational, must add over the baseline) the direction test
(H4) decides: **cvd_15m → 15m, imb1 → 15m and → 1h, imb5 → 15m pass; casc_1h, imb1Chg_1h, big1, abs3/5/10, cvd_1h fail** (CI touches 50 %
on the hold-out, or nothing left over the baseline).

### H4 — Direction hit-rate vs a coin flip (every scan survivor and the bias, per instrument)

Firing thresholds from train (quantiles of |x − train median|; the bias in the app's lean multiples), the threshold picked on validation
(best hit-rate whose CI is above 50 % with ≥ 2 % coverage), judged once on the hold-out. Pass = hold-out CI above 50 %, still above 50 % on the
residual after the past-returns / vol / seasonality baseline, neighbouring thresholds above 50 %, ≥ 70 % of months above 50 %, BH q ≤ 0.10
over all 56. "Over base" = the same fires judged on the residual return; "lag 1" = the reading one bar late (information).

| Inst | Signal | Horizon | Reads | Threshold | Hold hit % [95 % CI] | Fires | Over base | Months > 50 % | Lag 1 | q | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|
| BTC | cvd_15m | 15m | against | top 5 % | 53.6 [51.2, 56.2] | 8.0 % | 52.4 [50.1, 54.9] | 11/11 | 52.1 | 0.029 | **PASS** |
| BTC | cvd_15m | 1h | against | top 5 % | 51.5 [47.5, 55.7] | 8.0 % | 51.3 [47.0, 55.4] | 9/11 | 52.3 | 0.514 | hold-out CI includes 50 % |
| BTC | cvd_1h | 15m | against | top 5 % | 54.5 [50.5, 58.2] | 7.7 % | 53.7 [49.6, 57.5] | 10/11 | 55.0 | 0.074 | nothing over the past-returns baseline |
| BTC | cvd_1h | 1h | against | top 25 % | 50.1 [46.7, 53.0] | 29.7 % | 50.3 [46.8, 53.4] | 9/11 | 49.3 | 0.849 | hold-out CI includes 50 % |
| BTC | casc_1h | 15m | against | top 10 % | 49.2 [45.8, 52.6] | 8.9 % | 48.8 [45.5, 52.0] | 9/11 | 48.3 | 1.000 | hold-out CI includes 50 % |
| BTC | casc_1h | 1h | against | top 10 % | 45.5 [39.9, 50.8] | 8.9 % | 44.8 [39.5, 49.8] | 8/11 | 45.5 | 1.000 | hold-out CI includes 50 % |
| BTC | imb1 | 15m | with | top 25 % | 55.2 [52.3, 57.9] | 7.1 % | 55.1 [52.1, 57.7] | 11/11 | 55.0 | 0.003 | **PASS** |
| BTC | imb1 | 1h | with | top 50 % | 53.9 [50.7, 56.6] | 34.2 % | 53.8 [50.7, 56.4] | 11/11 | 53.3 | 0.043 | **PASS** |
| BTC | imb5 | 15m | with | top 10 % | 55.9 [50.4, 60.6] | 2.7 % | 55.9 [50.6, 60.3] | 10/11 | 56.9 | 0.074 | **PASS** |
| BTC | imb5 | 1h | with | top 25 % | 49.6 [47.3, 53.0] | 28.4 % | 51.0 [48.8, 54.5] | 9/11 | 49.5 | 1.000 | hold-out CI includes 50 % |
| BTC | imb1Chg_1h | 15m | with | top 5 % | 50.5 [40.9, 60.4] | 0.7 % | 52.8 [42.2, 63.0] | 8/11 | 48.4 | 0.838 | hold-out CI includes 50 % |
| BTC | imb1Chg_1h | 1h | with | top 50 % | 51.6 [49.4, 53.8] | 37.2 % | 52.2 [50.0, 54.4] | 10/11 | 51.2 | 0.229 | hold-out CI includes 50 % |
| BTC | big1_15m | 15m | against | top 5 % | 53.5 [50.6, 56.2] | 7.3 % | 52.3 [49.0, 55.2] | 11/11 | 52.8 | 0.054 | nothing over the past-returns baseline |
| BTC | big1_15m | 1h | against | top 25 % | 52.0 [49.5, 54.6] | 32.3 % | 51.7 [49.1, 54.3] | 9/11 | 51.2 | 0.199 | hold-out CI includes 50 % |
| BTC | abs3_15m | 15m | with | top 25 % | 51.3 [49.9, 52.9] | 27.5 % | 50.8 [49.3, 52.4] | 11/11 | 52.3 | 0.194 | hold-out CI includes 50 % |
| BTC | abs3_15m | 1h | with | top 25 % | 51.4 [48.7, 54.1] | 27.5 % | 51.3 [48.8, 53.8] | 10/11 | 51.5 | 0.346 | hold-out CI includes 50 % |
| BTC | abs5_15m | 15m | with | top 10 % | 51.6 [49.2, 54.2] | 10.4 % | 51.1 [48.9, 53.6] | 11/11 | 51.8 | 0.252 | hold-out CI includes 50 % |
| BTC | abs5_15m | 1h | with | top 10 % | 52.5 [48.8, 56.3] | 10.4 % | 51.9 [48.1, 55.2] | 9/11 | 51.7 | 0.247 | hold-out CI includes 50 % |
| BTC | abs10_15m | 15m | with | top 5 % | 53.6 [49.1, 57.9] | 3.8 % | 52.7 [48.6, 57.1] | 10/11 | 53.3 | 0.199 | hold-out CI includes 50 % |
| BTC | abs10_15m | 1h | with | top 25 % | 51.8 [49.3, 54.0] | 24.9 % | 51.5 [49.0, 53.7] | 10/11 | 51.0 | 0.215 | hold-out CI includes 50 % |
| BTC | bias_5m | 1 bar | against | lean ≥ 10 % | 51.8 [49.4, 54.3] | 7.6 % | 51.7 [49.3, 54.1] | 11/11 | 51.3 | 0.229 | hold-out CI includes 50 % |
| BTC | bias_5m | 4 bars | against | lean ≥ 10 % | 53.9 [49.8, 57.4] | 7.6 % | 53.1 [49.2, 56.8] | 11/11 | 53.4 | 0.118 | hold-out CI includes 50 % |
| BTC | bias_15m | 1 bar | against | lean ≥ 10 % | 52.9 [50.0, 56.0] | 8.6 % | 52.6 [49.5, 56.0] | 11/11 | 52.8 | 0.131 | hold-out CI includes 50 % |
| BTC | bias_15m | 4 bars | against | lean ≥ 7.5 % | 52.0 [49.2, 54.8] | 24.6 % | 50.8 [48.0, 53.6] | 11/11 | 51.5 | 0.229 | hold-out CI includes 50 % |
| BTC | bias_1h | 1 bar | against | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| BTC | bias_1h | 4 bars | against | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| BTC | bias_4h | 1 bar | against | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| BTC | bias_4h | 4 bars | against | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | cvd_15m | 15m | against | top 10 % | 50.1 [47.0, 52.3] | 8.4 % | 51.7 [48.4, 54.0] | 5/11 | 49.1 | 0.838 | hold-out CI includes 50 % |
| XAU | cvd_15m | 1h | against | top 10 % | 50.5 [47.0, 53.3] | 8.5 % | 50.6 [46.8, 53.4] | 8/11 | 49.0 | 0.764 | hold-out CI includes 50 % |
| XAU | cvd_1h | 15m | against | top 5 % | 50.6 [44.6, 57.4] | 3.0 % | 51.7 [46.0, 58.1] | 8/11 | 50.9 | 0.831 | hold-out CI includes 50 % |
| XAU | cvd_1h | 1h | against | top 5 % | 57.9 [49.1, 66.9] | 3.0 % | 57.7 [49.3, 66.8] | 8/11 | 59.3 | 0.174 | hold-out CI includes 50 % |
| XAU | casc_1h | 15m | against | top 5 % | 50.9 [46.2, 56.0] | 4.0 % | 51.4 [46.9, 56.0] | 9/11 | 52.5 | 0.735 | hold-out CI includes 50 % |
| XAU | casc_1h | 1h | against | top 5 % | 45.9 [39.4, 52.0] | 4.1 % | 45.7 [39.6, 51.5] | 7/11 | 44.6 | 1.000 | hold-out CI includes 50 % |
| XAU | imb1 | 15m | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | imb1 | 1h | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | imb5 | 15m | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | imb5 | 1h | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | imb1Chg_1h | 15m | with | top 10 % | 51.9 [47.6, 56.1] | 7.7 % | 51.5 [47.8, 55.6] | 9/11 | 53.3 | 0.412 | hold-out CI includes 50 % |
| XAU | imb1Chg_1h | 1h | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | big1_15m | 15m | against | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | big1_15m | 1h | against | top 10 % | 51.9 [48.5, 55.0] | 11.2 % | 52.7 [49.3, 55.8] | 9/11 | 51.8 | 0.299 | hold-out CI includes 50 % |
| XAU | abs3_15m | 15m | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | abs3_15m | 1h | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | abs5_15m | 15m | with | top 25 % | 49.5 [47.7, 51.1] | 25.5 % | 50.0 [48.4, 51.6] | 8/11 | 49.2 | 1.000 | hold-out CI includes 50 % |
| XAU | abs5_15m | 1h | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | abs10_15m | 15m | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | abs10_15m | 1h | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | bias_5m | 1 bar | against | lean ≥ 7.5 % | 52.1 [50.7, 53.5] | 26.0 % | 52.0 [50.7, 53.3] | 11/11 | 51.8 | 0.029 | **PASS** |
| XAU | bias_5m | 4 bars | against | lean ≥ 10 % | 53.2 [50.4, 56.8] | 12.1 % | 53.6 [50.8, 56.9] | 11/11 | 53.5 | 0.128 | FDR q 0.128 > 0.10 |
| XAU | bias_15m | 1 bar | against | lean ≥ 10 % | 54.1 [51.1, 57.3] | 12.6 % | 54.7 [51.6, 57.8] | 9/11 | 52.8 | 0.043 | **PASS** |
| XAU | bias_15m | 4 bars | against | lean ≥ 15 % | 66.9 [58.0, 75.0] | 2.4 % | 66.6 [58.1, 74.0] | 9/11 | 66.4 | 0.002 | **PASS** |
| XAU | bias_1h | 1 bar | against | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | bias_1h | 4 bars | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | bias_4h | 1 bar | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |
| XAU | bias_4h | 4 bars | with | – | – | – | – | – | – | 1.000 | no threshold above 50 % on validation |

**Skeptic on the 7 passes:** look-ahead — features inside the bar, target from the next bar ✔; snooping — thresholds from train, picked on
val, 56 tests BH-controlled ✔; regime — 9–11 of 11 months above 50 % ✔ (gold 15m ≥ 15 %: Jan 36 %, Nov 50 %); instrument — each only where
it passed (BTC: flow/book; gold: bias) ✔; parameters — neighbouring thresholds above 50 % ✔ (imb5's next-lower threshold is 50.5 %: fragile);
baseline — holds on the residual ✔; overlap — day-block bootstrap ✔; costs — 1–3 bps gross against 10 bps taker: **context, not a
strategy** (information). Lag decay: BTC book signals barely decay (55.0 % at lag 1), BTC flow 53.6 → 52.1 %, gold bias 15m 54.1 → 52.8 %.

### H5 — Absorption marks and stacked-imbalance zones as support/resistance

Hold rate within 24 h, R = 0.5 σ1h, vs random-distance controls from the same hours.

| Kind | BTC val edge (pts) | BTC hold edge | gold hold edge |
|---|---|---|---|
| absorption k ≥ 3 / 5 / 10 / 20 | +0.6 / +0.3 / −0.2 / +0.4 (ns) | −0.8 / −0.2 / −0.3 / −0.2 (ns) | ≈ 0 (ns) |
| stacked 2_3_3 (app default) | −1.3 (ns) | +0.3 (ns) | ns |
| best train zone 2_4_3 (+1.9, p 0.003) | −1.0 (ns) | −0.9 (ns) | ns |
| any of 10 stack variants | none significant | none significant | some 4_x_x significantly *negative* |

**Skeptic:** train-only edges = parameter snooping; touch edges are trivial. **KILLED** on both instruments; per-instrument presets would
be noise, so the absorption presets and stacked defaults (ratio 3, N 3) stay.

### H6 — Liquidation clusters / cascades

Only the app's OI-based estimate is testable. As magnets: H1b (killed). As reversal: H1c (killed). Cascade proxy casc_1h: IC confirmed on
BTC but its direction hit-rate stays within a coin flip (49.2 %) → killed. **No verdict possible on real liquidation prints — data gap.**

### H7 — OI / funding regimes, top-trader ratios, sessions

None passed validation BH on either instrument (gold globChg_1d passed val, failed hold-out p 0.61); funding at 1D was picked for levels on
val and *hurt* the hold-out. **KILLED.**

### H8 — Cross-asset (dropped by request)

Ali asked (2026-11-21) to drop every cross-asset test. Already computed and now **removed from the scan and the level model**: BTC↔gold,
EURUSDT (DXY proxy), PAXGUSDT, QQQ/SPY returns at 5m–4h as features (128 scan tests; one, gold ← QQQ 5m, had passed validation and failed
the hold-out, p 0.88), and the other coin's 1h return as a level input (`xret`, never selected). Nothing cross-asset ships.

## 4. Kept vs killed

**Kept / shipped**
* Fair BSL/SSL chance (distance + session volatility + momentum toward the level), both instruments; pooled fit with a gold intercept.
* Direction tags (hold-out rate, "55 % (backtest)"): BTC 15m taker-flow extremes (fade), BTC ±1 % book (its way, 15m / 1h); gold 5m/15m
  bias leans (against). BTC ±5 % book passed but is not shown: the live book does not reach ±5 %.

**Killed** (reason)
* Liquidation-estimate edge over distance (06c3430) and liquidation inputs over the fair base — no hold-out gain.
* Sweep reversal — CI spans zero.
* Per-instrument level fits — no gain on validation (or hold-out).
* Bias on BTC (CI touches 50 %), on 1h and above for both; bias reweighting (train only).
* casc_1h, imb1Chg_1h, big1, abs3/5/10, cvd_1h on BTC — IC real but the direction rate stays within a coin flip or nothing left over the
  baseline; everything on gold except the bias.
* Combined multi-signal model — flips sign on the hold-out.
* Absorption marks / stacked zones as S/R — train-only edges.
* OI / funding / top-trader / sessions — nothing passed validation or the hold-out.
* Cross-asset — dropped by request.

## 5. Shipped app changes

* `level-edge.ts`: fit (Jan–Sep) with `seas`, `mom1h`, `mom4h`; `fair / model / edge / atPrice`; `seasOf`, `pctText`. Labels "BSL 31 % · $6.1M".
* `order-flow.ts`: `p4` (fair 4h %) replaces the edge score in labels, list and next-target pick; liquidation-model detail says it showed no
  edge out of sample; the bias detail says the lean is not a forecast (except where a tag shows a measured rate).
* `backtest-tags.ts` + order-flow panel: a small "↓ 54 % (backtest)" tag on a timeframe row when gold's 5m/15m lean fires, a "Backtested"
  section with BTC's 15m taker-flow and ±1 % book tags (book only when the live book reaches ±1 % both sides), each with its CI, coverage
  and months, and a line per tag in Insights.
* Tests: `tests/ali-level-edge.test.mts` (hold-out fixture from `fixture.mjs`), `tests/ali-backtest-tags.test.mts`.

`docs/ali/level-edge-backtest.md` (the earlier Jun–Nov study) is superseded by this document.
