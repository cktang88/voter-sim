#!/usr/bin/env python3
"""Who is in adult correctional facilities, by state (ACS 2020-2024 5-year): age by sex (B26101), education of
those 25+ (B26106) and race / Hispanic origin (B26103A-I). Writes data/research/felony/acs_corr_state.json:
  {fips: {"ageM": [18-24, 25-34, 35-44, 45-64, 65+], "ageF": [...], "edu": [<HS, HS, some college, BA+],
          "race": [white NH, Black, Hispanic, Asian, Native, other]}}
usage: python3 -I scripts/census/felony_acs.py <dir with acsdt5y2024-b26101/b26106/b26103?.dat as b26*.dat> <out.json>
"""
import json, sys

d = sys.argv[1]
def load(t):
    rows = open(f"{d}/{t}.dat").read().strip().split("\n")
    hdr = rows[0].split("|")
    out = {}
    for r in rows[1:]:
        f = r.split("|")
        out[f[0][-2:]] = dict(zip(hdr, f))
    return out
def E(row, tab, n):
    v = row.get(f"{tab}_E{n:03d}", "0")
    return float(v) if v not in ("", "null", None) else 0.0
a, e = load("b26101"), load("b26106")
race = {L: load(f"b26103{L.lower()}") for L in "ABCDEFGHI"}
res = {}
for st in a:
    r = a[st]
    def bands(first):  # first = line of "18 to 24" in the block
        v = [E(r, "B26101", first + k) for k in range(8)]  # 18-24,25-34,35-44,45-54,55-64,65-74,75-84,85+
        return [v[0], v[1], v[2], v[3] + v[4], v[5] + v[6] + v[7]]
    ed = [E(e[st], "B26106", n) for n in (17, 18, 19, 20)]
    g = {L: E(race[L][st], f"B26103{L}", 4) for L in "ABCDEFGHI"}
    tot = E(r, "B26101", 100)
    # H = white alone not Hispanic, I = Hispanic; race-alone tables include Hispanics of that race
    wnh, hisp = g["H"], g["I"]
    black, asian, native = g["B"], g["D"], g["C"]
    other = max(0.0, tot - wnh - hisp - black - asian - native)
    res[st] = {"ageM": bands(112), "ageF": bands(122), "edu": ed, "race": [wnh, black, hisp, asian, native, other], "total": tot}
print(len(res), "states; US total", sum(v["total"] for v in res.values()))
json.dump({"source": "ACS 2020-2024 5-year B26101, B26106, B26103A-I (adult correctional facilities)", "states": res}, open(sys.argv[2], "w"))
