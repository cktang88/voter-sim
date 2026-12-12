#!/usr/bin/env bash
# usage: bash scripts/census/felony_pl_corr.sh <out dir>   (writes <st>.csv: tract GEOID, adult correctional pop, total GQ pop)
# tract-level adult correctional population (2020 PL 94-171 table P5, P0050003) for every state
set -u
B=https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File--PL_94-171
OUT=${1:?output dir}; mkdir -p $OUT; cd $OUT
one() {
  st=$1; ab=$(curl -sfL "$B/$st/" | grep -oE '[a-z]{2}2020\.pl\.zip' | head -1)
  [ -s "${ab%%2020*}.csv" ] && return
  curl -sfL --retry 4 -o "$st.zip" "$B/$st/$ab" || { echo "fail $st"; return; }
  p=${ab%%2020*}; unzip -o -q "$st.zip" "${p}geo2020.pl" "${p}000032020.pl" -d "$st"
  # geo: LOGRECNO is field 8, GEOID field 9, SUMLEV field 3; seg3: LOGRECNO field 5, P0050003 field 8 (P0050001 total GQ, field 6)
  awk -F'|' 'NR==FNR { if ($3=="140") g[$8]=$9; next } ($5 in g) && $8>0 { print g[$5]","$8","$6 }' "$st/${p}geo2020.pl" "$st/${p}000032020.pl" > "$p.csv"
  rm -rf "$st.zip" "$st"; echo "ok $st $(wc -l < $p.csv)"
}
export -f one; export B
echo Alabama Alaska Arizona Arkansas California Colorado Connecticut Delaware District_of_Columbia Florida Georgia Hawaii Idaho Illinois Indiana Iowa Kansas Kentucky Louisiana Maine Maryland Massachusetts Michigan Minnesota Mississippi Missouri Montana Nebraska Nevada New_Hampshire New_Jersey New_Mexico New_York North_Carolina North_Dakota Ohio Oklahoma Oregon Pennsylvania Rhode_Island South_Carolina South_Dakota Tennessee Texas Utah Vermont Virginia Washington West_Virginia Wisconsin Wyoming | tr ' ' '\n' | xargs -P 6 -I{} bash -c 'one {}'
