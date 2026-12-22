# Ali Charts — agent guide

Ali Charts is a work-in-progress fork of LiquidityMapperFast (MIT, copyright Karl; `LICENSE` and `docs/upstream/AGENTS.md`). It is an order-flow charting app for gold (XAU / xyz:GOLD) and BTC, plus NAS100 and EURUSD. It is analysis context, not an auto-trader. Do not add cross-asset or BTC–gold correlation edges; tune each instrument on its own data.

Upstream LMF TypeScript, adapter, server, and test rules still apply to shared code: read `docs/upstream/AGENTS.md`. This file is the map for Ali's work.

## Directory map

| Path | Role |
| --- | --- |
| `src/app/ali/` | Ali Charts UI and studies: shell, liquidity layers, order flow, footprint, alerts, replay, rounded styles (`round.css`, `ali.css`, `ui.css`). |
| `tools/ali/` | Mac/box services: `server.mjs` (port 5180), `hl-recorder.mjs`, `fp-archive.mjs`, `ml-l4.mjs`, `mac-install.sh`, vendored hyparquet reader, edge-research scripts. |
| `docs/ali/` | Ali write-ups. Edge research summary: `docs/ali/edge-research.md`. |
| `src/server/ali/` | History recorder and server-side Ali helpers. |
| `tests/ali-*.test.mts` | Ali-focused tests. |
| `ALI-FORK.md` | Chronological fork log. |

## Commands

```bash
npm install
npm run dev:client    # Vite UI, http://localhost:5173
npm run dev           # full live server, http://127.0.0.1:8787
npm run typecheck
npm test              # ~30 known baseline failures; treat that as the baseline, not a regression, unless you just changed the failing area
npm run build:site
npm run hl:record     # Hyperliquid wallet recorder (usually a launchd agent on the Mac)
```

## Mac deploy

Do not deploy from this box onto the Mac unless the Mac is on and the user asked. Flow:

1. `git archive` the commit into `~/charting/lmf-deploy.tgz`
2. `~/charting/deploy.sh <commit>` (script lives next to the checkout on the Mac, not in this repo)
3. App: `127.0.0.1:5180`
4. Launchd agents via `tools/ali/mac-install.sh`: `com.alicharts.server`, `hl-recorder`, `history`, `fp-archive`, `ml-l4`

**Do not touch** port 7070 or Tailscale Serve 443 on the Mac — they belong to another app. This project uses 5180 only.

## Data sources

- **Binance:** keep requests light. The Mac's IP was banned once.
- **Hyperliquid:** public info API; wallet recorder writes under `~/charting/hl-data` (not in git).
- **MarketLens L4:** free for BTC (no key); stops, TPs, liquidation prices, book make-up. Other coins need a key the user would request. History is only what we record.
- **HyperTracker:** optional, off by default (`ENABLE_HYPERTRACKER` in `.env.example`). Credentials stay on the server if ever enabled.
- Recordings, `hl-data/`, parquet, jsonl, screenshots (`shots*/`), and deploy archives stay out of git (see `.gitignore`).

## UI rules

- Rounded tokens live in `src/app/ali/round.css`. Keep a TradingView / OpenMarket feel: modern, rounded, not the old square LiquidityMapper chrome.
- Controls use named presets with a short explanation, plus a Custom option — not raw numbers as the primary UI.
- Desktop can be advanced; the phone UI stays minimal.

## Edge research

Summary and what passed or failed: `docs/ali/edge-research.md`. Small, real, sustainable directional edges vs 50/50 are the goal (a 55/45 is useful). No auto-trading, no cross-asset edges.
