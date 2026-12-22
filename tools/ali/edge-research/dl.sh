B=https://data.binance.vision/data
g(){ [ -s "$2" ] || curl -sf --retry 3 -o "$2" "$1/$2" || rm -f "$2"; }
for s in XAUUSDT BTCUSDT; do
 for m in 06 07 08 09 10; do g $B/futures/um/monthly/aggTrades/$s $s-aggTrades-2026-$m.zip; done
 d=2026-11-01; while [ "$d" != "2026-11-21" ]; do g $B/futures/um/daily/aggTrades/$s $s-aggTrades-$d.zip; d=$(date -I -d "$d + 1 day"); done
done
for s in QQQUSDT SPYUSDT PAXGUSDT; do
 for m in 05 06 07 08 09 10; do g $B/futures/um/monthly/klines/$s/5m $s-5m-2026-$m.zip; done
 d=2026-11-01; while [ "$d" != "2026-11-21" ]; do g $B/futures/um/daily/klines/$s/5m $s-5m-$d.zip; g $B/futures/um/daily/metrics/$s $s-metrics-$d.zip; d=$(date -I -d "$d + 1 day"); done
done
for m in 05 06 07 08 09 10; do g $B/spot/monthly/klines/EURUSDT/5m EURUSDT-5m-2026-$m.zip; done
d=2026-11-01; while [ "$d" != "2026-11-21" ]; do g $B/spot/daily/klines/EURUSDT/5m EURUSDT-5m-$d.zip; d=$(date -I -d "$d + 1 day"); done
echo ALLDONE
