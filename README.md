<div align="center">

# Ali Charts

**I built Ali Charts to see what public exchange data can actually tell me about liquidity. It puts order flow, footprint charts and liquidity maps in one workspace, with clear labels for observed data, estimates and out-of-sample results.**

![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6?logo=typescript&logoColor=white)
![Node](https://img.shields.io/badge/Node-%E2%89%A522.5-339933?logo=node.js&logoColor=white)
![Rust → WASM](https://img.shields.io/badge/Rust-WASM%20kernels-b7410e?logo=rust&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-green)
![Status](https://img.shields.io/badge/status-V2%20work%20in%20progress-orange)

<img src="docs/img/btc-15m.svg" alt="Ali Charts: BTC/USDT 15m with bid × ask footprint, visible-range volume profile (POC, VAH, VAL) and the merged order book" width="100%">

<sub>BTC/USDT, 15m, live public data: bid × ask footprint, visible-range volume profile (POC / VAH / VAL) and the merged order book on the right.
Captured headlessly on 15 Dec 2026; two exchanges were not reachable from the capture machine, so 9 of 11 venues are merged here.</sub>

</div>

---

## Why I built it

I follow gold, index and FX markets, and the tools I wanted — a liquidity heatmap, a real footprint, liquidation and stop-loss maps —
are either paywalled or show "signals" that nobody has tested. So I built my own on top of an open-source engine, and gave it one rule:

> **A number on the chart has to be either a measurement or a backtested probability with its hold-out result next to it. Never a hunch.**

That rule ended up shaping the project more than any feature. Most of my hypotheses failed, and the chart says so.

## What it does

| Area | What you get |
|---|---|
| **Markets** | Gold (XAU / XAUUSDT / Hyperliquid xyz:GOLD), NAS100, EURUSD and BTC, built from crypto-exchange perpetuals; order books and trades merged across venues (Binance, Bybit, OKX, Bitget, Deribit, Hyperliquid, Kraken, Coinbase and more). |
| **Liquidity map** | Four separate layers — **Order Book**, **Stop Losses**, **Take Profits**, **Liquidations** — each with its own range slider, drawn as continuous lines that end where price swept them. Hyperliquid stop / TP / liquidation levels come from recorded wallets, not guesses; the OI-based liquidation model is always labelled *estimate*. |
| **Order-book heatmap** | Bookmap-style history of resting liquidity with threshold, wall persistence and contrast controls. |
| **Footprint** | Real bid × ask cells per candle, delta shading, diagonal imbalances, per-bar POC, Δ / volume row; adapts to zoom (numbers → cells → candles). |
| **Volume profile & VWAP** | Visible-range profile with buy/sell split, POC, 70 % value area (VAH / VAL); session, rolling or anchored VWAP with bands. |
| **Order flow** | CVD, divergence, absorption, book imbalance and pulled walls combined into a per-timeframe bias, plus BSL / SSL levels taken **only from the liquidity map** (no "equal highs" folklore). |
| **Research tags** | Levels show a *fair* probability of being reached (e.g. `BSL 31 % · $6.1M`); direction tags show their hold-out hit rate (e.g. `55 % (backtest)`). Only signals that passed are shown. |
| **Workflow** | Bar replay, chart alerts (with phone notifications through an installed PWA), drawing tools, named presets with short explanations, layouts, JSON save / export. |
| **Phone + desktop** | TradingView-style desktop shell; a touch-first phone layout with bottom tabs and long-press menus. |

<img src="docs/img/btc-1h.svg" alt="Ali Charts: BTC/USDT 1h over three days with footprint and volume profile" width="100%">

<sub>Same market on 1h: three days of footprint with the profile's point of control and value area.</sub>

## Research: what held up and what didn't

The research code is in [`tools/ali/edge-research/`](tools/ali/edge-research) and the full write-up, with every table, is in
[`docs/ali/edge-research.md`](docs/ali/edge-research.md). Everything below is copied from that report.

**Data.** Free bulk files from data.binance.vision, 1 Jan – 20 Nov 2026, BTCUSDT and XAUUSDT perpetuals: aggregated trades (→ 1-minute bars
and 5-minute footprints), open interest, top-trader ratios, funding, and cumulative book depth at ±0.2 … 5 %. Each instrument is tested only on
its own data; cross-asset links were deliberately dropped.

**Method.**

- Train 1 Jan – 31 Jul · validation (all selection) 1 Aug – 29 Sep · **hold-out 1 Oct – 20 Nov, untouched until the final run**; 1-day embargo at each boundary.
- No look-ahead: a bar's features use only data stamped inside or before it; the target starts at the next bar.
- Day-block bootstrap for confidence intervals (handles overlapping labels); Benjamini–Hochberg false-discovery control across the test families.
- Every candidate went through a written "skeptic" review: leakage, data snooping, per-month stability, neighbouring parameters, a stronger baseline.
- About **1,180 hypotheses** were tested in total.

**Findings (hold-out).**

| Question | Result | Verdict |
|---|---|---|
| Will price reach a liquidity level? Fair model (distance + hour-of-week volatility + 1h/4h momentum) vs distance alone | Brier skill **+11.5 %** at 15m [7.8, 14.8], +4.9 % at 1h, +2.0 % at 4h, +1.2 % at 1D; AUC 0.784 → 0.839 at 15m; positive in 8–9 of 9 walk-forward months | **Shipped** as the level label |
| Do liquidation-cluster features add anything on top of that? | −0.4 %, −0.2 %, +0.3 %, −0.1 % (all CIs include 0) | **Killed** — an earlier "liquidation edge" turned out to be distance in disguise and was removed |
| Direction vs a coin flip (56 signal × horizon tests) | 7 passed every check, e.g. BTC ±1 % book imbalance → next 15m **55.2 %** [52.3, 57.9]; BTC 15m taker-flow extremes fade **53.6 %**; gold 15m order-flow lean fades **54.1 %** | **Shipped** as tags, per instrument only |
| Absorption / stacked imbalances as support-resistance, sweep reversals, OI / funding / session regimes, combined multi-signal model | Within noise out of sample; the combined model flipped sign on the hold-out | **Killed** |

**What this means.** The surviving effects are small and short-horizon: roughly 1–3 bps gross against ~10 bps taker costs. They are useful
*context* for a discretionary read, not a trading strategy, and the app presents them that way. Known gaps: no free historical liquidation
prints and no order-book wall history, so those ideas remain untested rather than disproven.

## Architecture

```mermaid
flowchart LR
  subgraph EX["Public market data (no keys)"]
    CEX["Exchange REST + WebSocket<br/>Binance · Bybit · OKX · Bitget · Deribit · Kraken · Coinbase …"]
    HL["Hyperliquid info API"]
    ML["MarketLens L4 feed<br/>(Hyperliquid node, BTC)"]
    BV["data.binance.vision<br/>bulk archives"]
  end

  subgraph SVC["Background services · tools/ali"]
    REC["hl-recorder<br/>wallet stops / TPs / liquidations"]
    L4["ml-l4<br/>every-wallet L4 aggregate"]
    FP["fp-archive<br/>minute footprints"]
    HIST["history recorder<br/>candles + book history"]
    SRV["server.mjs<br/>static app · exchange relay · history API"]
  end

  subgraph APP["Browser app · src/app"]
    ENG["Multi-venue engine<br/>(LiquidityMapperFast)"]
    ALI["Ali Charts layer · src/app/ali<br/>liquidity map · footprint · profile · order flow · replay · alerts"]
    WASM["Rust → WASM kernels"]
  end

  subgraph RES["Research · tools/ali/edge-research"]
    PIPE["features → scan → skeptic → hold-out"]
  end

  CEX --> ENG
  CEX -. via relay on phones .-> SRV
  HL --> REC --> SRV
  ML --> L4 --> SRV
  CEX --> FP --> SRV
  CEX --> HIST --> SRV
  SRV --> ALI
  ENG --> ALI
  WASM --> ENG
  BV --> PIPE -- "fitted coefficients + hold-out rates" --> ALI
```

- **Browser app** — TypeScript, no framework, canvas/WebGL rendering; heavy aggregation in small Rust kernels compiled to WebAssembly.
- **Services** — plain Node.js processes that keep recording while the browser is closed and serve history to it.
- **Research** — standalone Node scripts; their outputs are frozen into the app (`src/app/ali/level-edge.ts`, `backtest-tags.ts`) so the chart and the report can't drift apart.

## Quick start

Requires Node 22.5+.

```bash
git clone https://github.com/yuqzyai/ali-charts-v2.git
cd ali-charts-v2
npm ci
npm run dev:client        # UI with hot reload → http://localhost:5173/?coin=BTC  (or XAU, NAS100, EURUSD)
```

Full local setup (built page, relay and history services):

```bash
npm run build             # typecheck, Node build, Vite build
node tools/ali/server.mjs # → http://127.0.0.1:5180
npm run hl:record         # optional: Hyperliquid wallet recorder
node tools/ali/ml-l4.mjs  # optional: MarketLens L4 aggregator (BTC)
node tools/ali/fp-archive.mjs   # optional: footprint archive
```

`tools/ali/mac-install.sh` installs the services as macOS launchd user agents so they survive reboots.

**No API keys are required.** Everything reads free public market data. Exchanges that are unreachable from your network are shown as offline
and the rest keep working.

## Configuration

Copy `.env.example` to `.env` and change what you need. All settings are optional. The main ones:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `5180` / `127.0.0.1` | Where `server.mjs` listens |
| `ALI_HL_DIR` | `~/charting/hl-data` | Wallet recorder and L4 output |
| `ALI_HISTORY_DIR` | `~/charting/history` | Recorded candle / book history |
| `ALI_FP_DIR` | `~/charting/fp-archive` | Footprint archive |
| `ALI_ML_COINS` | `BTC` | Markets for the L4 aggregator |
| `HYPERTRACKER_API_KEY` | *(empty)* | Optional paid data source inherited from upstream; off unless `ENABLE_HYPERTRACKER=true` |
| `AC_RESEARCH_DIR` | `research-data/edge` | Scratch directory for the research pipeline |

## Tests

```bash
npm run typecheck
npm test
```

The V2 test run passed **3,849 of 3,869 tests**. The 20 remaining failures cover interface defaults, themes, translation coverage,
compact layouts, timeframes and saved layouts. All 107 targeted tests and four separate security tests passed.

## Project layout

| Path | What lives there |
|---|---|
| `src/app/ali/` | Ali Charts UI and studies: shell, liquidity layers, footprint, order flow, level model, replay, alerts |
| `tools/ali/` | Recorders, relay server, research and backtest scripts |
| `src/server/ali/` | History recorder |
| `docs/ali/` | Research write-ups |
| `ALI-FORK.md` | Changelog of everything changed from upstream |
| `src/`, `crates/`, `tests/` | The LiquidityMapperFast engine, adapters, WASM kernels and test suite |

## Roadmap

- [ ] Update the 20 upstream tests to the fork's defaults; add CI for the full suite
- [ ] CME data (GC, NQ, 6E) next to the crypto-perp proxies
- [ ] Real liquidation-print history, to test the liquidation ideas that are currently untestable
- [ ] Re-run the research on new out-of-sample months and publish the drift
- [ ] Multi-chart layouts; an always-on server instead of a laptop

## How this was built

Ali Charts was built on Karl's open-source LiquidityMapperFast chart engine. The project's idea, the liquidity layers, the research method, and all decisions are mine. I brought my ideas to life with Grok Bot, an AI model.

## Disclaimer

This is a personal research and visualisation project. **Nothing here is financial advice**, and nothing in it is a trading system. The
backtested effects are small, short-horizon and below typical trading costs. Market data comes from third-party public endpoints and may
be delayed, incomplete or wrong. Use at your own risk.

## Credits

- **[LiquidityMapperFast](https://github.com/Karlheinzniebuhr/LiquidityMapperFast)** by Karl — the engine this project is
  forked from and built on (MIT). The original README is kept in [`docs/upstream/`](docs/upstream/LiquidityMapperFast-README.md).
- **[hyparquet](https://github.com/hyparam/hyparquet)** (MIT) — vendored Parquet reader used by the L4 aggregator.
- Market data: Binance, Bybit, OKX, Bitget, Deribit, Hyperliquid, MarketLens and the other public exchange APIs.

## License

[MIT](LICENSE) — © 2026 Karl (LiquidityMapperFast) and © 2026 Ali Savaş (Ali Charts modifications).
