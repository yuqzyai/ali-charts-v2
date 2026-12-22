# Edge research scripts

Results and method: `docs/ali/edge-research.md`. Work dir: run from a scratch dir with `raw/`, `agg/`, `cache/`, `results/`.

1. `dl.sh`, `dl2.sh`, `dl3.sh` — bulk files from data.binance.vision (gentle, resumable; no REST).
2. `agg-all.sh` (→ `agg.mjs`) — aggTrades zips → 1m bars, 5m footprint, absorption groups.
3. `features.mjs`, `panel.mjs` — per-5m features, absorption/stack events, the feature panel.
4. `scan.mjs`, `bias.mjs`, `sr.mjs`, `levels.mjs` — the hypothesis families.
5. `levels-fit.mjs`, `skeptic.mjs`, `levels-skeptic.mjs` — selection and the Skeptic pass.
6. `levels-ship.mjs` — the fit in `src/app/ali/level-edge.ts`; `fixture.mjs` — the test fixture; `levels-percoin.mjs`; `signals.mjs`.

`stats.mjs` holds splits, block bootstrap, BH, logistic fit, Brier/AUC/calibration.

Added after the first pass: `levels-percoin.mjs` (per-instrument level fit vs pooled) and `signals.mjs` (direction hit-rates vs a coin
flip, per instrument, with the thresholds the app's `backtest-tags.ts` uses). Cross-asset features were removed by request.
