#!/bin/bash
# Ali Charts on the Mac: build the page and (re)install the background services as launchd user agents, so they run at login and come
# back after a crash or a reboot. Run from the checkout (~/charting/lmf). Touches nothing else: not Kronos (port 7070), not Tailscale.
#   com.alicharts.server        tools/ali/server.mjs on 127.0.0.1:5180: the page, the exchange relay, /ali-hl, /ali-history, /ali-fp
#   com.alicharts.hl-recorder   tools/ali/hl-recorder.mjs: Hyperliquid wallets -> ~/charting/hl-data
#   com.alicharts.history       src/server/ali/history-recorder.mts (built): XAU, NAS100, EURUSD recorded on the Mac -> ~/charting/history
#   com.alicharts.fp-archive    tools/ali/fp-archive.mjs: past footprint (Binance USD-M aggTrades by the minute, 45 days) -> ~/charting/fp-archive
#   com.alicharts.ml-l4       tools/ali/ml-l4.mjs: MarketLens L4 (BTC: every wallet's stops, take-profits, liquidation prices, book make-up) -> ~/charting/hl-data/ml, hist-ml, book-ml
set -euo pipefail
cd "$(dirname "$0")/../.."
APP="$PWD"; NODE="$(command -v node)"; LOGS="$HOME/charting/logs"; AGENTS="$HOME/Library/LaunchAgents"
mkdir -p "$LOGS" "$AGENTS"
if [ "${SKIP_BUILD:-0}" != 1 ]; then
  HLM_SOURCEMAP=off "$NODE" node_modules/.bin/vite build --config vite.config.mts --logLevel warn
  "$NODE" node_modules/.bin/tsc -p tsconfig.node.json
fi
plist() { # label script
  cat > "$AGENTS/$1.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$1</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$APP/$2</string></array>
  <key>WorkingDirectory</key><string>$APP</string>
  <key>EnvironmentVariables</key><dict><key>PORT</key><string>5180</string><key>HOST</key><string>127.0.0.1</string><key>PATH</key><string>$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOGS/$1.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$1.log</string>
</dict></plist>
PL
  local d="gui/$(id -u)"
  launchctl bootout "$d/$1" 2>/dev/null || true
  # bootout returns before the service is gone; bootstrapping it meanwhile fails ("5: Input/output error").
  for _ in $(seq 1 50); do launchctl print "$d/$1" >/dev/null 2>&1 || break; sleep 0.2; done
  for _ in 1 2 3 4 5; do launchctl bootstrap "$d" "$AGENTS/$1.plist" 2>/dev/null && break; sleep 1; done
  launchctl print "$d/$1" >/dev/null 2>&1 || { echo "FAILED to start $1" >&2; return 1; }
  echo "installed $1"
}
plist com.alicharts.server tools/ali/server.mjs
plist com.alicharts.hl-recorder tools/ali/hl-recorder.mjs
plist com.alicharts.history build/node/server/ali/history-recorder.mjs
plist com.alicharts.fp-archive tools/ali/fp-archive.mjs
plist com.alicharts.ml-l4 tools/ali/ml-l4.mjs
exit 0
