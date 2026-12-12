#!/usr/bin/env python3
"""Build public/data/pums.{bin,json}: a weighted subsample of ACS 2024 1-year PUMS person records
(ages 16+) with each person's core cell (race x sex x age x education) and their category on every
Census attribute the simulator filters on. The browser uses these records to measure how attributes
co-occur *within* a cell and state (e.g. poverty vs. income vs. renting vs. no insurance), so stacked
filters are not treated as independent.

usage: python3 -I scripts/census/build_pums.py <dir with csv_pus.zip, csv_hus.zip> <out dir>
"""
import json, sys, zipfile
import numpy as np
import pandas as pd

src, out = sys.argv[1], sys.argv[2]

P_COLS = ["SERIALNO", "STATE", "PUMA", "PWGTP", "AGEP", "SEX", "RAC1P", "HISP", "RAC2P", "SCHL", "CIT", "ESR", "OCCP",
          "HICOV", "MIL", "MAR", "DIS", "MIG", "MIGSP", "MIGPUMA", "LANX", "LANP", "ENG", "FOD1P", "POVPIP", "PINCP", "ADJINC"]
H_COLS = ["SERIALNO", "TYPEHUGQ", "TEN", "HINCP", "ACCESSINET", "LAPTOP", "SMARTPHONE", "TABLET", "COMPOTHX"]


def read(zipname, cols, members):
    z = zipfile.ZipFile(f"{src}/{zipname}")
    parts = []
    for m in members:
        with z.open(m) as f:
            df = pd.read_csv(f, usecols=cols, dtype={"SERIALNO": str}, low_memory=False)
        parts.append(df)
    return pd.concat(parts, ignore_index=True)


p = read("csv_pus.zip", P_COLS, ["psam_pusa.csv", "psam_pusb.csv"])
p = p[(p.AGEP >= 16) & (p.STATE != 72)].copy()
h = read("csv_hus.zip", H_COLS, ["psam_husa.csv", "psam_husb.csv"])
p = p.merge(h, on="SERIALNO", how="left")
print("persons 16+:", len(p), "weighted:", p.PWGTP.sum())

n = len(p)
# ---- core cell
race = np.full(n, 5)
r1 = p.RAC1P.values
race[r1 == 1] = 0
race[r1 == 2] = 1
race[np.isin(r1, [3, 4, 5])] = 4
race[r1 == 6] = 3
race[p.HISP.values != 1] = 2
sex = (p.SEX.values == 2).astype(int)
age = np.digitize(p.AGEP.values, [18, 25, 35, 45, 65])
schl = p.SCHL.fillna(1).values
edu = np.select([schl <= 15, schl <= 17, schl <= 20, schl == 21], [0, 1, 2, 3], 4)
cell = ((race * 2 + sex) * 6 + age) * 5 + edu

attrs = {}
cit = p.CIT.values
attrs["citizenship"] = np.select([cit <= 3, cit == 4], [0, 1], 2)  # 2 = non-citizen (split by legal status in the browser)

adj = p.ADJINC.values / 1e6
gq = p.TYPEHUGQ.fillna(1).values > 1
inc = np.where(gq | p.HINCP.isna(), p.PINCP.fillna(0).values, p.HINCP.fillna(0).values) * adj
attrs["income"] = np.digitize(inc, [25000, 50000, 75000, 100000, 150000, 200000])
pov = p.POVPIP.values
attrs["poverty"] = np.where(np.nan_to_num(pov, nan=500) < 100, 0, 1)

esr = p.ESR.fillna(6).values
occ = p.OCCP.fillna(0).values
occ_cat = np.select([occ <= 3550, occ <= 4655, occ <= 5940, occ <= 7640, occ <= 9760], [0, 1, 2, 3, 4], 0)
attrs["occupation"] = np.select([np.isin(esr, [1, 2]), np.isin(esr, [4, 5]), esr == 3], [occ_cat, 5, 6], 7)

ten = p.TEN.fillna(3).values
attrs["homeowner"] = np.where(np.isin(ten, [1, 2]) & ~gq, 0, 1)
attrs["insurance"] = np.where(p.HICOV.values == 2, 1, 0)
attrs["veteran"] = np.where(p.MIL.values == 2, 0, 1)
mar = p.MAR.values
attrs["marital"] = np.select([mar == 5, mar == 1, np.isin(mar, [3, 4]), mar == 2], [0, 1, 2, 3], 0)
attrs["disability"] = np.where(p.DIS.values == 1, 0, 1)
mig = p.MIG.fillna(1).values
same_st = p.MIGSP.values == p.STATE.values
same_puma = p.MIGPUMA.values == p.PUMA.values
attrs["mobility"] = np.select([mig == 1, mig == 2, same_st & same_puma, same_st], [0, 4, 1, 2], 3)
nodev = (p.LAPTOP == 2) & (p.SMARTPHONE == 2) & (p.TABLET == 2) & (p.COMPOTHX == 2)
attrs["internet"] = np.select([gq, nodev.values, p.ACCESSINET.values == 3], [0, 2, 1], 0)
lanx, lanp, eng = p.LANX.fillna(2).values, p.LANP.fillna(0).values, p.ENG.fillna(1).values
fluent = eng == 1
attrs["language"] = np.select([lanx != 1, (lanp == 1200) & fluent, lanp == 1200, fluent], [0, 1, 2, 3], 4)
hisp = p.HISP.values
attrs["hispOrigin"] = np.select([hisp == 1, hisp == 2, hisp == 3, hisp == 4, hisp == 5, hisp <= 12, hisp <= 22], [7, 0, 1, 2, 3, 4, 5], 6)
r2 = p.RAC2P.values
amap = {4000: 0, 4005: 0, 4015: 1, 4008: 2, 4014: 3, 4003: 4, 4002: 5}
attrs["asianOrigin"] = np.where(race == 3, np.vectorize(lambda v: amap.get(v, 6))(r2), 7)
fod = p.FOD1P.fillna(0).values.astype(int)
g = fod // 100
se = np.isin(g, [11, 13, 21, 24, 36, 37, 50, 52, 55]) | np.isin(fod, [4000, 4005, 4006, 4007, 4009])
se &= fod != 5102
ser = np.isin(g, [61, 25]) | np.isin(fod, [1401, 5102, 4002])
attrs["field"] = np.select([edu < 3, se, ser, g == 62, g == 23], [5, 0, 1, 2, 3], 4)

ORDER = ["citizenship", "income", "poverty", "occupation", "homeowner", "insurance", "veteran", "marital", "disability",
         "mobility", "internet", "language", "hispOrigin", "asianOrigin", "field"]
K = {"citizenship": 3, "income": 7, "poverty": 2, "occupation": 8, "homeowner": 2, "insurance": 2, "veteran": 2, "marital": 4,
     "disability": 2, "mobility": 5, "internet": 3, "language": 5, "hispOrigin": 8, "asianOrigin": 8, "field": 6}

w = p.PWGTP.values.astype(float)
st = p.STATE.values.astype(int)

# national weighted shares (adults 18+), for the cross-check against the ACS summary tables
adult = age >= 1
shares = {k: [float(w[adult & (attrs[k] == c)].sum() / w[adult].sum()) for c in range(K[k])] for k in ORDER}

# ---- subsample: at least 9,000 records per state (or all), ~13% elsewhere; reweight
rng = np.random.default_rng(20241105)
keep = np.zeros(n, bool)
wout = np.zeros(n)
for s in np.unique(st):
    idx = np.where(st == s)[0]
    pr = min(1.0, max(0.13, 9000 / len(idx)))
    k = idx[rng.random(len(idx)) < pr]
    keep[k] = True
    wout[k] = w[k] / pr
ix = np.where(keep)[0]
print("kept records:", len(ix))

cols = [("st", st[ix].astype(np.uint8)), ("cell", cell[ix].astype(np.uint16)), ("w", wout[ix].astype(np.float32))]
cols += [(k, attrs[k][ix].astype(np.uint8)) for k in ORDER]
buf, meta_cols, off = bytearray(), [], 0
for name, arr in cols:
    while len(buf) % 4:
        buf.append(0)
    meta_cols.append({"name": name, "type": arr.dtype.name, "offset": len(buf)})
    buf += arr.tobytes()
open(f"{out}/pums.bin", "wb").write(bytes(buf))
json.dump({"source": "ACS 2024 1-year PUMS (persons 16+, 50 states + DC), weighted subsample",
           "n": int(len(ix)), "columns": meta_cols, "attrs": ORDER, "K": K, "nationalShares18": shares},
          open(f"{out}/pums.json", "w"), indent=1)
print("bytes:", len(buf))
for k in ORDER:
    print(k, [round(100 * v, 1) for v in shares[k]])
