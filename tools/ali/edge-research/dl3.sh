B=https://data.binance.vision/data
g(){ for a in 1 2 3 4 5; do curl -sf -C - --speed-limit 200000 --speed-time 20 -o "$2" "$1/$2" && return 0; sleep 2; done; echo FAIL $2; }
export -f g
( for m in 01 02 03 04 05; do echo "$B/futures/um/monthly/aggTrades/BTCUSDT BTCUSDT-aggTrades-2026-$m.zip"; done ) | xargs -P 5 -n 2 bash -c 'g "$0" "$1"'
for m in 01 02 03 04; do g $B/spot/monthly/klines/EURUSDT/5m EURUSDT-5m-2026-$m.zip; g $B/futures/um/monthly/klines/PAXGUSDT/5m PAXGUSDT-5m-2026-$m.zip; done
g $B/spot/monthly/klines/EURUSDT/5m EURUSDT-5m-2025-12.zip
echo ALLDONE3
