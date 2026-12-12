#!/usr/bin/env python3
"""Where people in prison and jail are counted: adult correctional-facility population (2020 Census PL 94-171,
table P5) by tract, summed to states, counties (Connecticut tracts to the 2022 planning regions) and 119th
congressional districts (tracts split by a district boundary shared by land area, as in build_xwalk.py).
Writes data/research/felony/corr_geo.json {states|counties|cds: {id: people}}.
usage: python3 -I scripts/census/felony_geo.py <pl2020_corr_tracts.csv> <geo dir> <out.json>
"""
import json, sys
import numpy as np, pandas as pd

t = pd.read_csv(sys.argv[1], dtype={"geoid": str})
t["tract"] = t.geoid.str[-11:]
g = sys.argv[2]
ct = json.load(open(f"{g}/ct_tracts.json"))
t["county"] = [ct.get(x, x[:5]) for x in t.tract]
t["state"] = t.tract.str[:2]
cd = pd.read_csv(f"{g}/tab20_cd11920_tract20_natl.txt", sep="|", dtype=str, encoding="utf-8-sig")
cd = cd[cd.GEOID_TRACT_20.notna() & cd.GEOID_CD119_20.notna()]
cd["share"] = cd.AREALAND_PART.astype(float) / cd.AREALAND_TRACT_20.astype(float).replace(0, np.nan)
cd["share"] = cd.share.fillna(1.0)
cd = cd.rename(columns={"GEOID_TRACT_20": "tract", "GEOID_CD119_20": "cd"})
cd["share"] = cd.groupby("tract")["share"].transform(lambda s: s / s.sum() if s.sum() > 0 else 1 / len(s))
m = t.merge(cd[["tract", "cd", "share"]], on="tract", how="left")
print("tracts without a district:", int(m.cd.isna().sum()))
m["c"] = m.correctional * m.share
out = {
    "source": "2020 Census PL 94-171 table P5 (P0050003, adult correctional facilities), by tract; scripts/census/felony_geo.py",
    "states": {k: int(v) for k, v in t.groupby("state").correctional.sum().items()},
    "counties": {k: int(v) for k, v in t.groupby("county").correctional.sum().items()},
    "cds": {k: round(float(v), 1) for k, v in m.groupby("cd").c.sum().items() if v > 0},
}
print({k: (len(v), sum(v.values())) for k, v in out.items() if k != "source"})
json.dump(out, open(sys.argv[3], "w"))
