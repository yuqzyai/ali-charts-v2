B=https://data.binance.vision/data
g(){ [ -s "$2" ] || curl -sf --retry 3 -o "$2" "$1/$2" || rm -f "$2"; }
for s in XAUUSDT BTCUSDT; do
 for m in 01 02 03 04 05 06 07 08 09 10; do g $B/futures/um/monthly/klines/$s/5m $s-5m-2026-$m.zip; g $B/futures/um/monthly/fundingRate/$s $s-fundingRate-2026-$m.zip; done
 g $B/futures/um/monthly/klines/$s/5m $s-5m-2025-12.zip
 d=2025-12-01; while [ "$d" != "2026-11-21" ]; do g $B/futures/um/daily/metrics/$s $s-metrics-$d.zip; g $B/futures/um/daily/bookDepth/$s $s-bookDepth-$d.zip; [[ "$d" > "2026-10-31" ]] && g $B/futures/um/daily/klines/$s/5m $s-5m-$d.zip; d=$(date -I -d "$d + 1 day"); done
 for m in 01 02 03 04 05; do g $B/futures/um/monthly/aggTrades/$s $s-aggTrades-2026-$m.zip; done
done
for s in QQQUSDT SPYUSDT PAXGUSDT; do d=2026-04-01; while [ "$d" != "2026-11-01" ]; do g $B/futures/um/daily/metrics/$s $s-metrics-$d.zip; d=$(date -I -d "$d + 1 day"); done; done
for m in 01 02 03 04; do g $B/spot/monthly/klines/EURUSDT/5m EURUSDT-5m-2026-$m.zip; g $B/futures/um/monthly/klines/PAXGUSDT/5m PAXGUSDT-5m-2026-$m.zip; done
g $B/spot/monthly/klines/EURUSDT/5m EURUSDT-5m-2025-12.zip
echo ALLDONE2
