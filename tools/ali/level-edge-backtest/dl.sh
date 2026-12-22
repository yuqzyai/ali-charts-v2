for s in BTCUSDT XAUUSDT; do for k in metrics bookDepth; do
d=2026-05-01; while [ "$d" != "2026-11-21" ]; do f=$s-$k-$d.zip; [ -s $f ] || curl -sf -o $f https://data.binance.vision/data/futures/um/daily/$k/$s/$f || rm -f $f; d=$(date -I -d "$d + 1 day"); done; done
for m in 05 06 07 08 09 10; do f=$s-1m-2026-$m.zip; [ -s $f ] || curl -sf -o $f https://data.binance.vision/data/futures/um/monthly/klines/$s/1m/$f; done
d=2026-11-01; while [ "$d" != "2026-11-21" ]; do f=$s-1m-$d.zip; [ -s $f ] || curl -sf -o $f https://data.binance.vision/data/futures/um/daily/klines/$s/1m/$f || rm -f $f; d=$(date -I -d "$d + 1 day"); done
done; echo DLDONE
