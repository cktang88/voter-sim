#!/usr/bin/env bash
# Downloads ACS table-based summary files from www2.census.gov and keeps only the
# geographies we use: nation, states, 119th-Congress districts (1-year 2025) and counties (5-year 2020-2024).
set -euo pipefail
OUT=${1:?usage: fetch_acs.sh OUTDIR}
mkdir -p "$OUT/1y" "$OUT/5y"
TABLES="b01001 b01001a b05003a c15002a b01001b b01001c b01001d b01001e b01001f b01001g b01001h b01001i
b05003 b05003b b05003c b05003d b05003e b05003f b05003g b05003h b05003i
c15002b c15002c c15002d c15002e c15002f c15002g c15002h c15002i b15001
b19037 b17001 b23001 c24010 b21001 b12002 b18101 b27001 b16004 b25007 b28005 c15010 b07001 b03001 b02015 b29001 b29002"
B1=https://www2.census.gov/programs-surveys/acs/summary_file/2025/table-based-SF/data/1YRData
B5=https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData
for t in $TABLES; do
  [ -s "$OUT/1y/$t.dat" ] || curl -sf --retry 4 "$B1/acsdt1y2025-$t.dat" | grep -E '^(GEO_ID|0100000US\||0400000US|5001900US)' > "$OUT/1y/$t.dat" &
  [ -s "$OUT/5y/$t.dat" ] || curl -sf --retry 4 "$B5/acsdt5y2024-$t.dat" | grep -E '^(GEO_ID|0500000US)' > "$OUT/5y/$t.dat" &
  wait
done
