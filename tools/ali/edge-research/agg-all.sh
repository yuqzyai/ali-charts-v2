# Process every finished aggTrades zip into ../agg (4 parallel workers, skip done ones). Run after the downloads.
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "${AC_RESEARCH_DIR:-research-data/edge}"
ls raw/*-aggTrades-*.zip | while read z; do o=agg/$(basename $z .zip).json; [ -s $o ] || echo "$z $o"; done | xargs -P ${P:-4} -n 2 node --max-old-space-size=3000 "$HERE/agg.mjs"
