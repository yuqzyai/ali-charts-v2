# Ali's fork of LiquidityMapperFast (branch `ali-main`)

Upstream: https://github.com/liquiditymapperfast/liquiditymapperfast.github.io (MIT, see LICENSE; copyright Karl).

## Phase 1 (2026-11-20)
- Built-in non-crypto markets in `src/shared/coins.ts` (`EXTRA_COINS`), always present whatever `coins.json` says:
  - `XAU` (gold): Binance XAUUSDT, Bybit XAUUSDT, OKX XAU-USDT-SWAP (ctVal 0.001), Bitget XAUUSDT, Deribit GOLD_USDC-PERPETUAL, Hyperliquid xyz:GOLD
  - `NAS100`: OKX US100-USDT-SWAP (ctVal 1), Bitget NDX100USDT, Hyperliquid xyz:XYZ100
  - `EURUSD`: Bitget EURUSDUSDT, Hyperliquid xyz:EUR
  - Sizes are in the underlying (oz, index points, EUR); OKX contracts are multiplied by ctVal (re-read live at start).
- Hyperliquid HIP-3 (deployer dex `xyz`): listing symbols may carry a lowercase `dex:` prefix; the connector subscribes l2Book/trades with
  that coin name. Optional per-listing `sigFigs` for Hyperliquid's l2Book (4 for these: $1 bands on gold, $10 on NAS100).
- `scripts/extra-markets-smoke.mts`: `npm run build:tools && node build/tools/scripts/extra-markets-smoke.mjs 45` checks every venue.

Open: `npm install`, `npm run dev:client`, then http://localhost:5173/?coin=XAU (or NAS100, EURUSD).

## Phase 2 (2026-11-20): Ali Charts UI
- New frame `src/app/ali/` (shell.ts, ali.css, indicators.ts, tickers.ts, icons.ts), mounted from main.ts; the original toolbar/dock are hidden, not removed.
  - Phone (≤640 px): header (symbol, price, 24h change + volume from Bitget, indicator badge), legend rows with ⋯ menus, floating draw pill,
    timeframe chips + full timeframe grid with favourites, tab bar (Watchlist, Alerts, symbol pill, Indicators, More).
  - Desktop: TradingView-like top bar (symbol search, timeframes, chart type, Indicators, Layouts, Alert, Replay, Screenshot, Save ▾, theme,
    settings, fullscreen), left drawing toolbar, right strip + watchlist panel with 24h stats.
  - Indicators dialog (search + categories): heatmap, footprint, volume/liquidity profile, volume, VWAP, liquidation map, liquidations,
    large trades, absorption, TPO, key levels, volume anomalies, EMA 20/50, SMA 200, Bollinger, RSI, MACD (built-in scripts), delta, CVD, OI,
    funding, depth, long/short, bar stats, order book.
  - Manual Save (Ctrl+S) / Revert / Export / Import JSON (`ali-save-v1` + backup.ts). About screen keeps the MIT credit.
- Look: 'obsidian' theme (black, white/orange candles, violet bids, pink asks). Heatmap style 'dashes' (heatmap/gl.ts): thin level lines,
  only levels above the view's spread, walls (≥ p96) thick and white, short sample holes carried forward. Liquidity profile redrawn for the
  theme (`#paintProfileAli`): thin rows off the price axis, the 4 largest walls white with sizes, faint cumulative line.
- Timeframes 1m 2m 3m 5m 10m 15m 30m 45m 1h 2h 4h 6h 8h 12h 1D 3D 1W 1M (aggregated client-side; 1W Monday-aligned, 1M calendar).
- Defaults (`ali-defaults-v4`, once): XAU, heatmap + footprint + liquidity profile + volume on, the rest off; footprint of the chart market;
  wider default candles so the footprint shows. The chart market skips switched-off venues (hub.ts `defaultMarket`).

## Phase 3 (2026-11-21): heatmap, footprint, volume profile, liquidation map

- **Heatmap** (`heatmap/gl.ts`, `lut.ts`): there's a threshold (default 35%) so faint levels are not drawn, and a wall-persistence option that keeps a level drawn across short gaps. The **Levels** style (OpenMarket-like) is the default. **Heatmap** is a Bookmap-like single colour ramp, and **Bid/Ask** is also available. Settings are in a popover from the legend's "…": style, contrast, threshold, persistence, auto contrast, venues and reset.
- **Footprint** (`ali/layers.ts` `paintFootprintAli`): a real bid × ask footprint with delta-shaded cells, diagonal imbalances (ratio set in the settings, 150–600%), a POC box per bar, and a Δ / Vol row. It adapts to zoom: it shows numbers when columns are wide enough, otherwise coloured cells, otherwise the candles only.
- **Volume profile** (`paintVolumeProfileAli`): covers the visible range, with buy and sell volume split. It shows the POC line, VAH/VAL (70% value area) and value-area shading.
- **Liquidation map (est.)** (`estimateLiquidations`): open interest added in each candle is spread over the 5/10/25/50/100x leverage tiers and split long/short by taker side. Falling OI and price touches clear levels. Without OI history it falls back to volume. It is always labelled as an estimate.
- **UI**:
  - desktop edge rails are removed
  - the phone drawing pill hides under sheets
  - switching symbol shows a cover (it still reloads)
  - new timeframes 3M, 6M and 1Y
  - Ali defaults are now `ali-defaults-v5`
- **Tests**: 2 more failures than phase 2 (29 vs 27). Both are intentional, because Ali's defaults show the volume profile on desktop.

## Phase 4 and after (2026-11-21)

- Bar replay dialog (what history is held, honest start points), footprint "Cells show" (Bid × Ask, Delta, Total volume, Imbalance) with an on-chart key.
- Hyperliquid Wallets layer: `npm run hl:record` (tools/ali/hl-recorder.mjs) polls Hyperliquid's free public info API (leaderboard, clearinghouseState,
  frontendOpenOrders, trades feed) within about half the 1200-weight/min limit and writes ~/charting/hl-data/<COIN>.json; the dev server serves it at
  /ali-hl/<COIN>.json. Gold is xyz:GOLD (trade.xyz HIP-3). "All wallets" means every wallet the recorder has seen trade, not every holder.
- Order Flow Analysis: bias (CVD, divergence, absorption, book imbalance, pulled walls) with confidence and reasons, and BSL/SSL taken
  only from the liquidity map: every cluster of estimated liquidations, resting book across merged venues and Hyperliquid wallet
  liq/stop/TP levels in a ±5 % band, ranked by size, each with its source breakdown and a chance of being reached from distance,
  size vs recent volume, CVD bias, 5-min aggression, resting walls (persistence minus pulls) and book thinning/refill; plus the likely
  next target. No equal highs/lows. Estimates, not signals.
- Phone: long press on the chart opens the chart menu (iOS Safari sends no contextmenu).
- 2026-11-21 (Ali's feedback): the Order flow panel floats over the chart (drag by its head, kept per desktop/phone; fold to its summary; dock
  from its head or settings). BSL/SSL drawn thin with a tight glow and small tags at the right edge; how many per side is a setting (Minimal
  1+1, Focused 2+2, Standard 3+3 default, Full 5+5, Custom 0–10), minor clusters (< 1/8 of the side's largest) left off. Bias reads an edge:
  each timeframe's lean against its own usual lean (median over its history; that median reads 5 %), |edge| < 5 % Neutral, 5–10 % Slightly,
  ≥ 10 % Bullish/Bearish. The original's Hyperliquid liquidation-levels column ("Liquidations" menu, BTC) is off unless switched on in the
  Liquidation Map's Style tab.
- 2026-11-21 (footprint "no data"): the page records trades only while open and imports at most a day (a phone 3 hours), so older candles had
  no cells. The Mac now keeps a footprint archive (tools/ali/fp-archive.mjs, launchd com.alicharts.fp-archive): Binance USD-M aggTrades
  summed per minute and price row, from data.binance.vision's daily files (45 days back) and the REST aggTrades for today, in
  ~/charting/fp-archive/<coin>/<day>.bin (BTC, ETH, SOL, XAU by default; ALI_FP_COINS). server.mjs answers /ali-fp/v1/<coin> with bars on
  the footprint's rows; the page (`FootprintArchive`, `withArchive`) fills candles it did not record or recorded only partly. Archive cells
  are Binance's alone (smaller than an all-venue recording). Candles nothing covers keep only a faint dotted outline instead of the hatch.
- 2026-11-21 (bias audit): each timeframe's bias now reads price trend and CVD trend (35 % each), absorption and delta divergence (15 % each), each
  first divided by its own usual size on that timeframe (mean |reading| over its history, capped 3×) so the weights mean equal say;
  none of them predicted the next four bars out of sample on May–Nov 2026 Binance 5m klines (|IC| < 0.05 on 5m–1h, signs unstable), so the
  weights are not fitted to returns. The live book's imbalance and pulled walls are capped nudges (≤ 1.5 / 1 points on 5m–15m, half on 1h,
  none above). Pulled walls only count walls that vanished while still inside the watched band (before, every bid wall leaving the band's
  bottom in a rally counted as "pulled bids", bearish). Rows are smoothed (EMA ~ a quarter of the bar) with 1.5-point hysteresis; each row's
  Why lists every input's points. Absorption: one row per timeframe with each event (who, where, strength, when, plain words) and dashed
  ABS ▲/▼ markers on the chart. BSL/SSL levels are sticky (`#stick`): stable price, ~30 s smoothing, kept until traded through or minor for
  90 s, replaced only by one 8 points likelier; next target changes only for 5 points.
- Archived footprint cells are scaled to the recording by the median volume ratio on candles both hold whole.

## 2026-11-21: absorption, bar replay, long/short, BSL/SSL edge
- **Absorption:** the Order Flow layer no longer draws ABS marks on the chart. Absorption stays in its panel text and bias inputs.
  - The standalone Absorption indicator has its own settings: Sensitive, Balanced, Strict, Whales, or Custom (threshold mode, k, lookback, minimum size). The Style tab sets the floor and ceiling colours, marker size and size labels.
  - The markers are rings with a chevron and a hairline to the level. The legend shows "N floor · M ceiling · max $X".
  - Eye-hide and remove work like any other indicator.
- **Bar replay (`src/app/ali/replay.ts`):**
  - TradingView-style, stepping one candle at a time. Pick the start with the scissors cursor and a cut-line preview, or by date, first bar or a random bar.
  - Step back and forward, play/pause at 0.5–10 candles/s, Real time, and exit. Keys: Shift+→ / ← / ↓.
  - Changing the timeframe keeps the replay's moment.
  - Indicators, the footprint, VP, OF and the legend only read up to the replay's moment. The book, pulled walls and HL wallets are live-only and are left out.
  - Drawings can be edited during a replay.
- **Long/Short (`draw/paint.ts paintPosition`):**
  - Rendering is device-pixel crisp with TradingView colours and rounded pills for Target and Stop (price, %, points, $). The entry pill sits beside the box and shows R:R, Qty and live P&L.
  - Handles are round.
  - Settings: an Inputs tab (account, risk presets, place the target at nR, flip). The Style tab has label presets, colours and zone fill.
- **BSL/SSL edge (`src/app/ali/level-edge.ts`, `docs/ali/level-edge-backtest.md`):**
  - Levels are ranked and shown by their 4h edge over a distance-only baseline. The model was backtested on BTC and XAU, Jun–Nov 2026, out of sample.
  - Levels at price never appear on the chart. Nothing is drawn when no level has an edge.

## 2026-11-21: Liquidity map (four layers), the original liquidation stripe back, executed-liquidation flames, liquidity alerts

- **The old look back.** Phase 3 (1b4c977) had put the open-interest estimate where the original LiquidityMapper stripe stood and 74e98bd
  hid its column; the rounded-label commits (52631c3, a44a455) were not the cause. For BTC the original stripe (HyperTracker's Hyperliquid
  levels of every position, right of the live edge, heat-pane `#paintLiquidationLevels`) draws again, with the live edge framed 20 % ahead
  while the map is on (heat-pane `#marginFrac`) so it has its room. The estimate is now an option, off by default.
- **Four layers like MarketLens** (`ali/liquidity.ts`, the chart's "Liquidity" pill): Order Book (the heatmap; its threshold and
  contrast are the range), Stop Losses, Take Profits, Liquidations. Each on its own (Only) or together, each with a two-handle range (low
  hides small levels, high is where the colour tops out), presets Major only / Balanced / Every level with a line on each, Custom and number
  boxes. Recorded minutes are heat under the candles (thin lines when zoomed in), what rests now is carried to the live edge, with
  right-edge lanes and the largest clusters named. BTC hover on a wall: its orders, wallets and largest wallet (MarketLens L4).
- **Data.** BTC: MarketLens's free L4 WebSocket of its own Hyperliquid node (`tools/ali/ml-l4.mjs`, vendored hyparquet for the Parquet
  frames): every order, trigger order and position, aggregated per minute (`hl-data/hist-ml`, ±10 %), the live aggregate every 10 s
  (`hl-data/ml/BTC.json`) and big-order events (`hl-data/book-ml`, requotes collapsed). Raw frames are never kept. Other coins: the
  Hyperliquid recorder's followed wallets (frontendOpenOrders, clearinghouseState), now also history per minute (`hl-data/hist`) and a
  fairer scheduler (holders no longer starve discovery). HL l2Book snapshots every 30 s and wall add/pull/through events
  (`tools/ali/hl-book.mjs`, `hl-data/book`, BTC ETH SOL xyz:GOLD). Served at `/ali-hl/ml/<COIN>.json` and `/ali-hl/hist/<COIN>.json`.
- **Executed liquidations** are flames (Ali mode), apart from the open liquidation levels; the legend gives the count and the largest in
  view (each kind on its own size scale, trade bubbles likewise) and says when Binance's sampled feed (largest per second) is among them.
- **Liquidity alerts** (`ali/lq-alerts.ts`, Alerts card in the Liquidity panel): near a big SL / TP / liquidation cluster, or a big BTC wall
  pulled before the price reached it; presets Big only / Normal / Sensitive / Custom with number boxes; through the page's chime, toast,
  notification and log, at most three at once, quiet 15 min a cluster, nothing for what is already near when switched on.
- **Mac.** `mac-install.sh` adds the launchd agent `com.alicharts.ml-l4` beside the recorder.
