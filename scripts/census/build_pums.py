#!/usr/bin/env python3
"""Build public/data/pums.{bin,json}: a weighted subsample of ACS 2024 1-year PUMS person records
(ages 16+) with each person's core cell (race x sex x age x education) and their category on every
Census attribute the simulator filters on. The browser uses these records to measure how attributes
co-occur *within* a cell and state (e.g. poverty vs. income vs. renting vs. no insurance), so stacked
filters are not treated as independent.

Non-Census traits (religion, born-again, worship attendance, guns, union, LGBT, urban/rural, parent,
military family, news interest, Fox News) are attached by statistical matching: each kept record borrows
all of them, together, from one randomly drawn CES 2024 respondent (Cooperative Election Study,
weighted) in the same matching class -- race, sex, age band, education, household income, marital
status, renter, veteran and Census region -- falling back to coarser classes when a class is empty.
Drawing every trait from one real person keeps their mutual correlations (born-again <-> weekly
worship <-> gun ownership) and their correlation with the Census traits used for matching.

Geography: every record keeps its 2020 PUMA (public/data/xwalk.json lists them and how each county and
district overlaps them), so the browser can give each place its own local mix of survey traits. The
matching classes include a settlement-density band (county people per sq. mile, CES respondents' own
county vs. the record's PUMA), so rural records borrow rural respondents' religion, guns, etc.

Attribute codes are stored as 4-bit nibbles (two records per byte).

usage: python3 -I scripts/census/build_pums.py <dir with csv_pus.zip, csv_hus.zip> <out dir> [ces rec.pkl] [ces24.csv]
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
xw = json.load(open(f"{out}/xwalk.json"))
pidx = {c: i for i, c in enumerate(xw["pumas"])}
puma_code = [f"{a:02d}{b:05d}" for a, b in zip(st, p.PUMA.values.astype(int))]
puma = np.array([pidx.get(c, -1) for c in puma_code])
assert (puma >= 0).all(), "PUMA codes not in crosswalk"
DENS_CUTS = [50, 200, 800, 3000]  # people per sq. mile
pdens = np.digitize(np.array(xw["pumaDensity"])[puma], DENS_CUTS)

# national weighted shares (adults 18+), for the cross-check against the ACS summary tables
adult = age >= 1
shares = {k: [float(w[adult & (attrs[k] == c)].sum() / w[adult].sum()) for c in range(K[k])] for k in ORDER}

# ---- subsample: >= 22% of records, at least 9,000 per state and 260 per PUMA (or all); reweight
rng = np.random.default_rng(20241105)
keep = np.zeros(n, bool)
wout = np.zeros(n)
st_n = pd.Series(st).value_counts(); pu_n = pd.Series(puma).value_counts()
pr = np.minimum(1.0, np.maximum.reduce([np.full(n, 0.22), 9000 / st_n.reindex(st).values, 260 / pu_n.reindex(puma).values]))
keep = rng.random(n) < pr
wout[keep] = w[keep] / pr[keep]
ix = np.where(keep)[0]
print("kept records:", len(ix))

# ---- statistical matching of CES respondents (non-Census traits)
CES_ATTRS = ["religion", "evang", "attend", "gun", "union", "lgbt", "urban", "parent", "milhh", "newsint", "foxnews"]
CES_K = {"religion": 9, "evang": 3, "attend": 4, "gun": 4, "union": 3, "lgbt": 3, "urban": 4, "parent": 2, "milhh": 2, "newsint": 3, "foxnews": 2}
REGION = {}
for f in [9, 23, 25, 33, 34, 36, 42, 44, 50]: REGION[f] = 0
for f in [17, 18, 19, 20, 26, 27, 29, 31, 38, 39, 46, 55]: REGION[f] = 1
for f in [1, 5, 10, 11, 12, 13, 21, 22, 24, 28, 37, 40, 45, 47, 48, 51, 54]: REGION[f] = 2
for f in [2, 4, 6, 8, 15, 16, 30, 32, 35, 41, 49, 53, 56]: REGION[f] = 3
match_level = None
if len(sys.argv) > 3:
    ces = pd.read_pickle(sys.argv[3])
    cf = pd.read_csv(sys.argv[4], usecols=["caseid", "countyfips"], dtype=str)
    ces = ces.merge(cf.assign(caseid=cf.caseid.astype(ces.caseid.dtype)), on="caseid", how="left")
    cd_ = xw["countyDensity"]
    ld = [cd_.get(str(c).zfill(5)) if isinstance(c, str) else None for c in ces.countyfips]
    print("CES respondents without county density:", sum(v is None for v in ld))
    ces["dens"] = [np.digitize(v, DENS_CUTS) if v is not None else -1 for v in ld]
    ces = ces[ces.sex.notna()].reset_index(drop=True)
    for k in CES_ATTRS:
        ces[k] = ces[k].fillna(CES_K[k] - 1).astype(int)
    cw = ces.commonweight.values
    ck = pd.DataFrame({"race": ces.race, "sex": ces.sex.astype(int), "age": ces.age, "edu": ces.edu,
                       "inc": ces.income.where(ces.income < 7, -1), "mar": ces.marital, "rent": (ces.homeowner >= 1).astype(int),
                       "vet": ces.veteran, "reg": ces.region, "dens": ces.dens})
    ck["inc3"] = np.select([ck.inc < 0, ck.inc <= 1, ck.inc <= 4], [-1, 0, 1], 2)
    pk = pd.DataFrame({"race": race[ix], "sex": sex[ix], "age": np.maximum(age[ix] - 1, 0), "edu": edu[ix],
                       "inc": attrs["income"][ix], "mar": attrs["marital"][ix], "rent": attrs["homeowner"][ix],
                       "vet": (attrs["veteran"][ix] == 0).astype(int), "reg": [REGION[v] for v in st[ix]], "dens": pdens[ix]})
    pk["inc3"] = np.select([pk.inc <= 1, pk.inc <= 4], [0, 1], 2)
    LEVELS = [["race", "sex", "age", "edu", "inc", "mar", "rent", "vet", "reg", "dens"],
              ["race", "sex", "age", "edu", "inc", "mar", "rent", "vet", "dens"],
              ["race", "sex", "age", "edu", "inc3", "mar", "rent", "dens"],
              ["race", "sex", "age", "edu", "inc3", "dens"],
              ["race", "age", "edu", "dens"],
              ["race", "sex", "age", "edu", "inc", "mar", "rent", "vet", "reg"],
              ["race", "sex", "age", "edu", "inc", "mar", "rent", "vet"],
              ["race", "sex", "age", "edu", "inc", "mar", "rent"],
              ["race", "sex", "age", "edu", "inc3", "mar", "rent"],
              ["race", "sex", "age", "edu", "inc3"],
              ["race", "sex", "age", "edu"],
              ["race", "age", "edu"],
              ["age", "edu"]]
    donor = np.full(len(ix), -1)
    match_level = np.full(len(ix), -1)
    for L, keys in enumerate(LEVELS):
        todo = np.where(donor < 0)[0]
        if not len(todo):
            break
        pool_ok = (ck.inc >= 0) if ("inc" in keys or "inc3" in keys) else np.ones(len(ck), bool)
        if "dens" in keys:
            pool_ok = pool_ok & (ck.dens >= 0)
        pools = {key: idx for key, idx in ck[pool_ok].groupby(keys).groups.items()}
        for key, ridx in pk.iloc[todo].groupby(keys).groups.items():
            pidx = pools.get(key)
            if pidx is None or len(pidx) < 3:
                continue
            pidx = np.asarray(pidx); pw = cw[pidx] / cw[pidx].sum()
            ridx = np.asarray(ridx)
            donor[ridx] = rng.choice(pidx, size=len(ridx), p=pw)
            match_level[ridx] = L
    assert (donor >= 0).all()
    for k in CES_ATTRS:
        v = np.zeros(n, np.int64); v[ix] = ces[k].values[donor]; attrs[k] = v
        K[k] = CES_K[k]
    ORDER += CES_ATTRS
    print("match level counts:", np.bincount(match_level).tolist())
    for k in CES_ATTRS:
        a = attrs[k][ix]; ww = wout[ix] * (age[ix] >= 1)
        print(" ", k, [round(100 * ww[a == c].sum() / ww.sum(), 1) for c in range(CES_K[k])])

def nib(a):
    a = a.astype(np.uint8)
    assert a.max() < 16
    if len(a) % 2:
        a = np.append(a, 0)
    return (a[0::2] | (a[1::2] << 4)).astype(np.uint8)

cols = [("st", st[ix].astype(np.uint8)), ("puma", puma[ix].astype(np.uint16)), ("cell", cell[ix].astype(np.uint16)), ("w", wout[ix].astype(np.float32))]
cols += [(k, nib(attrs[k][ix])) for k in ORDER]
buf, meta_cols, off = bytearray(), [], 0
for name, arr in cols:
    while len(buf) % 4:
        buf.append(0)
    meta_cols.append({"name": name, "type": "nibble" if name in ORDER else arr.dtype.name, "offset": len(buf)})
    buf += arr.tobytes()
open(f"{out}/pums.bin", "wb").write(bytes(buf))
json.dump({"source": "ACS 2024 1-year PUMS (persons 16+, 50 states + DC), weighted subsample with 2020 PUMA codes", "densityCuts": DENS_CUTS,
           "n": int(len(ix)), "columns": meta_cols, "attrs": ORDER, "K": K, "nationalShares18": shares,
           "matched": None if match_level is None else {"source": "CES 2024 Common Content (doi:10.7910/DVN/X11EP6), commonweight", "attrs": CES_ATTRS,
                                                         "levelCounts": np.bincount(match_level).tolist()}},
          open(f"{out}/pums.json", "w"), indent=1)
print("bytes:", len(buf))
for k in shares:
    print(k, [round(100 * v, 1) for v in shares[k]])
