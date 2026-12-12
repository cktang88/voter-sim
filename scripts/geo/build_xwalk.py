#!/usr/bin/env python3
"""Build public/data/xwalk.json: how each state, county and congressional district (119th) overlaps the
2020 Public Use Microdata Areas (PUMAs) that ACS PUMS person records are coded to, by 2020 population.

  alpha[geo][puma] = population of (geo ∩ puma) / population of geo

Tract populations: 2020 Census centers-of-population file. Tract -> PUMA: Census 2020 relationship file.
Tract -> CD119: Census relationship file (tracts split by a district boundary are shared by land area).
Connecticut tracts are assigned to the 2022 planning regions by population centroid (ct_tracts.mjs).
Also writes each county's population density (2020 pop / 2024 Gazetteer land area), used to give PUMS
records a settlement-density context for matching survey respondents (who report their county).

usage: python3 -I scripts/geo/build_xwalk.py <geo dir> <public/data>
"""
import json, sys, zipfile, io
import numpy as np
import pandas as pd

g, out = sys.argv[1], sys.argv[2]
pop = pd.read_csv(f"{g}/tractpop.txt", dtype=str, encoding="utf-8-sig")
pop["tract"] = pop.STATEFP + pop.COUNTYFP + pop.TRACTCE
pop["pop"] = pop.POPULATION.astype(float)
ct = json.load(open(f"{g}/ct_tracts.json"))
pop["county"] = [ct.get(t, t[:5]) for t in pop.tract]
tp = pd.read_csv(f"{g}/2020_Census_Tract_to_2020_PUMA.txt", dtype=str, encoding="utf-8-sig")
tp["tract"] = tp.STATEFP + tp.COUNTYFP + tp.TRACTCE
tp["puma"] = tp.STATEFP + tp.PUMA5CE
df = pop.merge(tp[["tract", "puma"]], on="tract", how="left")
miss = df.puma.isna()
print("tracts without PUMA:", int(miss.sum()), "pop", df["pop"][miss].sum())
df = df[~miss & (df.STATEFP.astype(int) <= 56)]
pumas = sorted(df.puma.unique())
pidx = {p: i for i, p in enumerate(pumas)}

def alphas(key):
    t = df.groupby([key, "puma"])["pop"].sum().reset_index()
    tot = t.groupby(key)["pop"].sum()
    res = {}
    for k, grp in t.groupby(key):
        T = tot[k]
        if T <= 0:
            continue
        res[k] = [[pidx[p], round(v / T, 5)] for p, v in zip(grp.puma, grp["pop"]) if v / T >= 1e-4]
    return res

counties = alphas("county")
states = alphas("STATEFP")

# congressional districts: tract pop split by land-area share
cd = pd.read_csv(f"{g}/tab20_cd11920_tract20_natl.txt", sep="|", dtype=str, encoding="utf-8-sig")
cd = cd[cd.GEOID_TRACT_20.notna() & cd.GEOID_CD119_20.notna()]
cd["share"] = cd.AREALAND_PART.astype(float) / cd.AREALAND_TRACT_20.astype(float).replace(0, np.nan)
cd["share"] = cd.share.fillna(1.0)
cd = cd.rename(columns={"GEOID_TRACT_20": "tract", "GEOID_CD119_20": "cd"})
# tracts with zero land area: split evenly
cd["share"] = cd.groupby("tract")["share"].transform(lambda s: s / s.sum() if s.sum() > 0 else 1 / len(s))
m = cd[["tract", "cd", "share"]].merge(df[["tract", "pop", "puma"]], on="tract")
m["pop"] = m["pop"] * m["share"]
t = m.groupby(["cd", "puma"])["pop"].sum().reset_index()
tot = t.groupby("cd")["pop"].sum()
cds = {}
for k, grp in t.groupby("cd"):
    cds[k] = [[pidx[p], round(v / tot[k], 5)] for p, v in zip(grp.puma, grp["pop"]) if v / tot[k] >= 1e-4]

# county density (people per sq. mile of land)
z = zipfile.ZipFile(f"{g}/2024_Gaz_counties_national.zip")
gz = pd.read_csv(io.TextIOWrapper(z.open(z.namelist()[0]), "utf-8"), sep="\t", dtype=str)
gz.columns = [c.strip() for c in gz.columns]
area = dict(zip(gz.GEOID, gz.ALAND_SQMI.astype(float)))
cpop = df.groupby("county")["pop"].sum()
dens = {c: round(float(cpop[c] / max(area.get(c, np.nan), 0.1)), 2) for c in cpop.index if c in area}
# CES reports Connecticut respondents by the old (pre-2022) counties: add those from 2020 tract areas
zt = zipfile.ZipFile(f"{g}/2020_Gaz_tracts_national.zip")
gt = pd.read_csv(io.TextIOWrapper(zt.open(zt.namelist()[0]), "utf-8"), sep="\t", dtype=str)
gt.columns = [c.strip() for c in gt.columns]
gt = gt[gt.GEOID.str.startswith("09")]
ta = dict(zip(gt.GEOID, gt.ALAND_SQMI.astype(float)))
old = pop[pop.STATEFP == "09"].copy()
old["a"] = [ta.get(t, 0.0) for t in old.tract]
for c, x in old.groupby(old.tract.str[:5]):
    dens[c] = round(float(x["pop"].sum() / max(x.a.sum(), 0.1)), 2)
print("counties w/o area:", [c for c in cpop.index if c not in area][:10])
# PUMA density context: population-weighted mean of its tracts' county log-density
df["ld"] = [np.log(max(dens.get(c, 1.0), 0.1)) for c in df.county]
pd_ = df.groupby("puma").apply(lambda x: float(np.exp(np.average(x.ld, weights=np.maximum(x["pop"], 1e-9)))), include_groups=False)
puma_pop = df.groupby("puma")["pop"].sum()
json.dump({"source": "2020 Census tract populations; Census 2020 tract-PUMA and tract-CD119 relationship files; 2024 Gazetteer",
           "pumas": pumas, "pumaPop": [int(puma_pop[p]) for p in pumas], "pumaDensity": [round(float(pd_[p]), 2) for p in pumas],
           "states": states, "counties": counties, "cds": cds, "countyDensity": dens},
          open(f"{out}/xwalk.json", "w"), separators=(",", ":"))
print("pumas", len(pumas), "counties", len(counties), "cds", len(cds), "states", len(states))
