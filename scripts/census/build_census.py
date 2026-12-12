#!/usr/bin/env python3
"""Build per-geography population cells + attribute share tables from ACS summary files.

Inputs (from fetch_acs.sh):  RAW/1y/*.dat (ACS 2025 1-year: states + 119th-Congress districts)
                             RAW/5y/*.dat (ACS 2020-2024 5-year: counties)
                             RAW/shells1y.txt, RAW/shells5y.txt, RAW/geos1y_names.txt, RAW/counties5y_names.txt
Outputs: public/data/{states,cds,counties}.bin (Float32) + .json (layout + geo ids/names)

Core cell model (per geography): race(6) x sex(2) x age(6) x education(5) = 360 cells of
*all residents* aged 16+. Citizenship is stored separately as shares by race x sex x minor/adult.
The joint race x age x education table is not published by the Census Bureau, so it is fitted
with iterative proportional fitting (IPF) to three published 2-way margins per sex:
   race x age (B01001B-I), age x education (B15001), race x education for 25+ (C15002B-I).
Extra attributes (income, poverty, veteran ...) are stored as shares conditioned on the
dimensions the ACS crosses them with (usually sex x age) and are assumed independent of the
other cell dimensions within that condition.
"""
import json, math, os, re, sys
import numpy as np

RAW = sys.argv[1]
OUT = sys.argv[2]
os.makedirs(OUT, exist_ok=True)

RACES = ["White (non-Hispanic)", "Black", "Hispanic/Latino", "Asian", "Native American", "Other / Multiracial"]
SEXES = ["Male", "Female"]
AGES = ["16–17", "18–24", "25–34", "35–44", "45–64", "65+"]
AGE_RANGES = [(16, 17), (18, 24), (25, 34), (35, 44), (45, 64), (65, 120)]
EDUS = ["Less than high school", "High school / GED", "Some college / associate", "Bachelor's degree", "Graduate degree"]
NR, NS, NA, NE = 6, 2, 6, 5
NCELL = NR * NS * NA * NE


def load_shells(path):
    rows = {}
    stack = {}
    for line in open(path, encoding="latin-1"):
        p = line.rstrip("\n").split("|")
        if len(p) < 5 or p[0] == "Table ID":
            continue
        t, _, ind, uid, label = p[:5]
        try:
            ind = int(ind)
        except ValueError:
            continue
        stack[ind] = label.strip().rstrip(":")
        for k in list(stack):
            if k > ind:
                del stack[k]
        if uid:
            rows.setdefault(t, {})[uid.split("_")[1]] = tuple(stack[i] for i in sorted(stack))
    return rows


class Dataset:
    def __init__(self, folder, shells, geo_prefixes):
        self.folder = folder
        self.shells = shells
        self.geo_prefixes = geo_prefixes
        self.cache = {}
        self.geos = None

    def table(self, t):
        """returns (labels dict colid->path, dict colid -> np.array over self.geos)"""
        if t in self.cache:
            return self.cache[t]
        path = os.path.join(self.folder, t.lower() + ".dat")
        lines = open(path).read().splitlines() if os.path.exists(path) else []
        if not lines:  # table unavailable: every value missing
            print(f"  warning: {path} missing; using fallback", file=sys.stderr)
            res = (self.shells[t.upper()], {k: np.full(len(self.geos), np.nan) for k in self.shells[t.upper()]})
            self.cache[t] = res
            return res
        header = lines[0].split("|")
        idx = {h.split("_E")[1]: i for i, h in enumerate(header) if "_E" in h}
        rows = {}
        for ln in lines[1:]:
            p = ln.split("|")
            if p[0].startswith(self.geo_prefixes):
                rows[p[0]] = p
        if self.geos is None:
            self.geos = sorted(rows)
        data = {}
        for cid, i in idx.items():
            arr = np.full(len(self.geos), np.nan)
            for gi, g in enumerate(self.geos):
                r = rows.get(g)
                if r is None or i >= len(r):
                    continue
                try:
                    v = float(r[i])
                    if v >= 0:
                        arr[gi] = v
                except ValueError:
                    pass
            data[cid] = arr
        res = (self.shells[t.upper()], data)
        self.cache[t] = res
        return res


def age_range(label):
    s = label.lower()
    m = re.search(r"under (\d+) years", s)
    if m:
        return (0, int(m.group(1)) - 1)
    m = re.search(r"(\d+) (?:to|and) (\d+) years", s)
    if m:
        return (int(m.group(1)), int(m.group(2)))
    m = re.search(r"(\d+) years and over", s)
    if m:
        return (int(m.group(1)), 120)
    m = re.search(r"householder (\d+) to (\d+) years", s)
    if m:
        return (int(m.group(1)), int(m.group(2)))
    m = re.search(r"householder (\d+) years and over", s)
    if m:
        return (int(m.group(1)), 120)
    m = re.search(r"^(\d+) years$", s)
    if m:
        return (int(m.group(1)), int(m.group(1)))
    return None


def band_weights(rng):
    """fraction of an age range [lo,hi] falling in each of our 6 bands (uniform within range)."""
    lo, hi = rng
    hi_eff = min(hi, 90)
    n = hi_eff - lo + 1
    w = np.zeros(NA)
    for b, (blo, bhi) in enumerate(AGE_RANGES):
        ov = min(hi_eff, bhi) - max(lo, blo) + 1
        if ov > 0:
            w[b] = ov / n
    return w


def find_age(path):
    for lab in path:
        r = age_range(lab)
        if r:
            return r
    return None


def sex_of(path):
    for lab in path:
        if lab == "Male":
            return 0
        if lab == "Female":
            return 1
    return None


# ---------------------------------------------------------------- core population
RACE_TABLE_SUFFIX = {"A": "a", "B": "b", "C": "c", "D": "d", "E": "e", "F": "f", "G": "g", "H": "h", "I": "i"}


def pop_by_sex_age(ds, t):
    """B01001x -> array [G, 2, 6] for ages 16+ (15-17 band scaled by 2/3)."""
    labels, data = ds.table(t)
    G = len(ds.geos)
    out = np.zeros((G, NS, NA))
    for cid, path in labels.items():
        s = sex_of(path)
        if s is None or len(path) < 3:
            continue
        rng = age_range(path[-1])
        if not rng:
            continue
        w = band_weights(rng)
        if w.sum() == 0:
            continue
        v = np.nan_to_num(data[cid])
        out[:, s, :] += v[:, None] * w[None, :]
    return out


def table_missing(ds, t):
    labels, data = ds.table(t)
    return np.all(np.stack([np.isnan(v) for v in data.values()]), axis=0)


def fill_from_state(ds, arr, missing, total):
    """rows suppressed in a small geography: use the state's ratio (same table / total) times local total."""
    sidx = {g[9:11]: i for i, g in enumerate(ds.geos) if g.startswith("0400000US")}
    for i, g in enumerate(ds.geos):
        if missing[i] and g[9:11] in sidx:
            j = sidx[g[9:11]]
            ratio = np.divide(arr[j], total[j], out=np.zeros_like(arr[j]), where=total[j] > 0)
            arr[i] = ratio * total[i]
    return arr


def race_pop(ds):
    P = {k: pop_by_sex_age(ds, "b01001" + k) for k in "abcdefghi"}
    tot0 = pop_by_sex_age(ds, "b01001")
    for k in "abcdefghi":
        miss = table_missing(ds, "b01001" + k)
        if miss.any():
            print(f"  b01001{k}: {miss.sum()} geos suppressed -> state ratio", file=sys.stderr)
            P[k] = fill_from_state(ds, P[k], miss, tot0)
    H, I, A = P["h"], P["i"], P["a"]
    hisp_nonwhite = np.maximum(I - np.maximum(A - H, 0), 0)
    known = 0.04 * P["b"] + 0.01 * P["d"] + 0.30 * P["c"] + 0.10 * P["e"]
    rest = hisp_nonwhite - known
    fg = P["f"] + P["g"]
    scale_known = np.where(rest < 0, np.divide(hisp_nonwhite, known, out=np.zeros_like(known), where=known > 0), 1.0)
    rest = np.clip(rest, 0, fg)
    black = P["b"] * (1 - 0.04 * scale_known)
    asian = P["d"] * (1 - 0.01 * scale_known)
    native = P["c"] * (1 - 0.30 * scale_known)
    other = P["e"] * (1 - 0.10 * scale_known) + fg - rest
    R = np.stack([H, black, I, asian, native, other], axis=1)  # [G, race, sex, age]
    # rescale to official total (B01001) by sex x age, keeping race proportions
    tot = pop_by_sex_age(ds, "b01001")
    s = R.sum(axis=1)
    R = R * np.divide(tot, s, out=np.ones_like(tot), where=s > 0)[:, None]
    return R


def citizenship(ds):
    """[G, race, sex, minor/adult, (native, naturalized, noncitizen)] shares."""
    G = len(ds.geos)
    def one(t):
        labels, data = ds.table(t)
        out = np.zeros((G, NS, 2, 3))
        for cid, path in labels.items():
            s = sex_of(path)
            if s is None or len(path) < 4:
                continue
            m = 0 if any("Under 18" in l for l in path) else 1
            last = path[-1]
            k = {"Native": 0, "Naturalized U.S. citizen": 1, "Not a U.S. citizen": 2}.get(last)
            if k is None:
                continue
            out[:, s, m, k] += np.nan_to_num(data[cid])
        return out
    tabs = {k: one("b05003" + k) for k in "bcdefghi"}
    tabs["base"] = one("b05003")
    groups = [tabs["h"], tabs["b"], tabs["i"], tabs["d"], tabs["c"], tabs["e"] + tabs["f"] + tabs["g"]]
    out = np.zeros((G, NR, NS, 2, 3))
    nat = tabs["base"].sum(axis=0)
    for r, c in enumerate(groups):
        tot = c.sum(axis=-1, keepdims=True)
        fb = tabs["base"] / np.maximum(tabs["base"].sum(axis=-1, keepdims=True), 1)
        sh = np.where(tot >= 30, c / np.maximum(tot, 1e-9), fb)
        out[:, r] = sh
    return out


def edu_age(ds):
    """B15001 -> [G, sex, age(5 adult bands), edu5]"""
    labels, data = ds.table("b15001")
    G = len(ds.geos)
    out = np.zeros((G, NS, 5, NE))
    emap = {"Less than 9th grade": 0, "9th to 12th grade, no diploma": 0, "High school graduate (includes equivalency)": 1,
            "Some college, no degree": 2, "Associate's degree": 2, "Bachelor's degree": 3, "Graduate or professional degree": 4}
    amap = {(18, 24): 0, (25, 34): 1, (35, 44): 2, (45, 64): 3, (65, 120): 4}
    for cid, path in labels.items():
        if len(path) < 4:
            continue
        s = sex_of(path)
        a = amap.get(age_range(path[2]))
        e = emap.get(path[3])
        if s is None or a is None or e is None:
            continue
        out[:, s, a, e] += np.nan_to_num(data[cid])
    return out


def edu_race(ds):
    """C15002x -> [G, race, sex, edu4] (25+), NaN where unavailable."""
    G = len(ds.geos)
    def one(t):
        labels, data = ds.table(t)
        out = np.zeros((G, NS, 4))
        miss = np.zeros(G, bool)
        emap = {"Less than high school diploma": 0, "High school graduate (includes equivalency)": 1,
                "Some college or associate's degree": 2, "Bachelor's degree or higher": 3}
        for cid, path in labels.items():
            if len(path) < 3:
                continue
            s = sex_of(path)
            e = emap.get(path[-1])
            if s is None or e is None:
                continue
            miss |= np.isnan(data[cid])
            out[:, s, e] += np.nan_to_num(data[cid])
        out[miss] = np.nan
        return out
    t = {k: one("c15002" + k) for k in "bcdeghi"}
    return np.stack([t["h"], t["b"], t["i"], t["d"], t["c"], t["e"] + t["g"]], axis=1)


def ipf_cells(R, EA, ER):
    """R [race, sex, age6] pop; EA [sex, age5, edu5]; ER [race, sex, edu4] (25+). -> [race, sex, age6, edu5]"""
    X = np.zeros((NR, NS, NA, NE))
    X[:, :, 0, 0] = R[:, :, 0]  # 16-17: still in school -> less than HS
    for s in range(NS):
        T1 = R[:, s, 1:]  # race x age5
        T2 = EA[s].copy()  # age5 x edu5
        for a in range(5):
            tot = T1[:, a].sum()
            st = T2[a].sum()
            T2[a] = T2[a] * (tot / st) if st > 0 else tot / NE
        T3 = ER[:, s, :].copy()  # race x edu4 (25+)
        x = np.ones((NR, 5, NE))
        x *= T1[:, :, None] / NE
        for _ in range(60):
            # age x edu
            cur = x.sum(axis=0)
            x *= np.divide(T2, cur, out=np.zeros_like(T2), where=cur > 0)[None]
            # race x edu4 for 25+
            for r in range(NR):
                if np.any(np.isnan(T3[r])):
                    continue
                pop25 = T1[r, 1:].sum()
                tt = T3[r].sum()
                if tt <= 0 or pop25 <= 0:
                    continue
                tgt = T3[r] * pop25 / tt
                sub = x[r, 1:, :]
                cur4 = np.array([sub[:, 0].sum(), sub[:, 1].sum(), sub[:, 2].sum(), sub[:, 3:].sum()])
                f = np.divide(tgt, cur4, out=np.ones(4), where=cur4 > 0)
                sub[:, 0] *= f[0]; sub[:, 1] *= f[1]; sub[:, 2] *= f[2]; sub[:, 3:] *= f[3]
            # race x age (exact)
            cur = x.sum(axis=2)
            x *= np.divide(T1, cur, out=np.zeros_like(T1), where=cur > 0)[:, :, None]
            z = (cur == 0) & (T1 > 0)
            if z.any():
                for r, a in zip(*np.nonzero(z)):
                    x[r, a, :] = T1[r, a] / NE
        X[:, s, 1:, :] = x
    return X


# ---------------------------------------------------------------- attributes
def shares_sa(ds, t, cat_of, K, min_age=0):
    """generic sex x age conditioned shares. cat_of(path) -> category index or None."""
    labels, data = ds.table(t)
    G = len(ds.geos)
    cnt = np.zeros((G, NS, NA, K))
    for cid, path in labels.items():
        s = sex_of(path)
        rng = find_age(path)
        k = cat_of(path)
        if s is None or rng is None or k is None:
            continue
        w = band_weights(rng)
        cnt[:, s, :, k] += np.nan_to_num(data[cid])[:, None] * w[None, :]
    return cnt.reshape(G, NS * NA, K)


def shares_a(ds, t, cat_of, K, age_of=find_age):
    labels, data = ds.table(t)
    G = len(ds.geos)
    cnt = np.zeros((G, NA, K))
    for cid, path in labels.items():
        rng = age_of(path)
        k = cat_of(path)
        if rng is None or k is None:
            continue
        w = band_weights(rng)
        cnt[:, :, k] += np.nan_to_num(data[cid])[:, None] * w[None, :]
    return cnt


def shares_none(ds, t, cat_of, K):
    labels, data = ds.table(t)
    G = len(ds.geos)
    cnt = np.zeros((G, 1, K))
    for cid, path in labels.items():
        k = cat_of(path)
        if k is None:
            continue
        cnt[:, 0, k] += np.nan_to_num(data[cid])
    return cnt


def normalize(cnt):
    """counts [G, C, K] -> shares; rows with <20 people fall back to the all-geography pooled row."""
    cnt = np.where(np.isfinite(cnt), cnt, 0)
    tot = cnt.sum(axis=-1, keepdims=True)
    nat = cnt.sum(axis=0, keepdims=True)
    ntot = nat.sum(axis=-1, keepdims=True)
    nat_sh = np.divide(nat, ntot, out=np.full_like(nat, 1.0 / cnt.shape[-1]), where=ntot > 0)
    sh = np.where(tot >= 20, cnt / np.maximum(tot, 1e-9), np.broadcast_to(nat_sh, cnt.shape))
    s = sh.sum(axis=-1, keepdims=True)
    return np.divide(sh, s, out=np.full_like(sh, 1.0 / sh.shape[-1]), where=s > 0)


def householder_remap(cnt):
    """householder-age shares -> person-age shares: 16-17 live with parents (35-64 householders);
    18-24 half on their own, half with parents."""
    out = cnt.copy()
    parents = cnt[:, 3] + cnt[:, 4]
    out[:, 0] = parents
    ps = parents.sum(-1, keepdims=True); ys = cnt[:, 1].sum(-1, keepdims=True)
    out[:, 1] = 0.5 * cnt[:, 1] / np.maximum(ys, 1e-9) + 0.5 * parents / np.maximum(ps, 1e-9)
    out[:, 1] *= 1000  # keep above min-count threshold
    return out


def build_attributes(ds, R):
    G = len(ds.geos)
    A = {}
    # household income by age of householder
    brackets = [(0, 25000), (25000, 50000), (50000, 75000), (75000, 100000), (100000, 150000), (150000, 200000), (200000, 1e12)]
    def inc_cat(path):
        lab = path[-1]
        if lab.startswith("Less than"):
            lo = 0
        else:
            m = re.match(r"\$([\d,]+)", lab)
            if not m:
                return None
            lo = int(m.group(1).replace(",", ""))
        for i, (a, b) in enumerate(brackets):
            if a <= lo < b:
                return i
    hh_age = lambda path: next((age_range(l) for l in path if l.startswith("Householder")), None)
    A["income"] = normalize(householder_remap(shares_a(ds, "b19037", inc_cat, 7, hh_age)))
    A["homeowner"] = normalize(householder_remap(shares_a(ds, "b25007",
        lambda p: ({"Owner occupied": 0, "Renter occupied": 1}.get(p[1]) if len(p) > 2 else None), 2, hh_age)))
    A["poverty"] = normalize(shares_sa(ds, "b17001", lambda p: (0 if "below" in p[1] else 1) if len(p) > 3 else None, 2))
    # employment + occupation
    emp = shares_sa(ds, "b23001", lambda p: {"Employed": 0, "Unemployed": 1, "Not in labor force": 2, "In Armed Forces": 3}.get(p[-1]) if len(p) > 3 else None, 4)
    labels, data = ds.table("c24010")
    occ = np.zeros((G, NS, 5))
    top = ["Management, business, science, and arts occupations", "Service occupations", "Sales and office occupations",
           "Natural resources, construction, and maintenance occupations", "Production, transportation, and material moving occupations"]
    for cid, path in labels.items():
        if len(path) == 3 and path[2] in top:
            occ[:, sex_of(path), top.index(path[2])] += np.nan_to_num(data[cid])
    occ_sh = normalize(occ)  # [G, sex, 5]
    emp_sh = normalize(emp)  # [G, 12, 4]
    eo = np.zeros((G, NS * NA, 8))
    for s in range(NS):
        for a in range(NA):
            c = s * NA + a
            eo[:, c, :5] = emp_sh[:, c, 0:1] * occ_sh[:, s, :]
            eo[:, c, 5] = emp_sh[:, c, 3]
            eo[:, c, 6] = emp_sh[:, c, 1]
            eo[:, c, 7] = emp_sh[:, c, 2]
    A["occupation"] = eo
    vet = shares_sa(ds, "b21001", lambda p: {"Veteran": 0, "Nonveteran": 1}.get(p[-1]) if len(p) > 3 else None, 2)
    vet[:, [0, NA], 0] = 0; vet[:, [0, NA], 1] = 1000
    A["veteran"] = normalize(vet)
    def mar(p):
        if len(p) < 4:
            return None
        if "Separated" in p or "Divorced" in p:
            return 2
        if "Never married" in p:
            return 0
        if "Now married" in p:
            return 1
        if "Widowed" in p:
            return 3
    A["marital"] = normalize(shares_sa(ds, "b12002", mar, 4))
    A["disability"] = normalize(shares_sa(ds, "b18101", lambda p: {"With a disability": 0, "No disability": 1}.get(p[-1]), 2))
    A["insurance"] = normalize(shares_sa(ds, "b27001", lambda p: {"With health insurance coverage": 0, "No health insurance coverage": 1}.get(p[-1]), 2))
    A["internet"] = normalize(shares_a(ds, "b28005", lambda p: (0 if "Internet" in p[-1] and "Without" not in p[-1] else 1 if "Without" in p[-1] else 2 if p[-1] == "No computer" else None) if len(p) >= 3 else None, 3))
    mob = {"Same house 1 year ago": 0, "Moved within same county": 1, "Moved from different county within same state": 2, "Moved from different state": 3, "Moved from abroad": 4}
    A["mobility"] = normalize(shares_a(ds, "b07001", lambda p: mob.get(p[1]) if len(p) > 2 else None, 5))
    # language by age, then allocated to races
    def lang(p):
        if len(p) < 3:
            return None
        l = p[2]
        if l == "Speak only English":
            return 0
        if len(p) < 4:
            return None
        fluent = p[3] == 'Speak English "very well"'
        if l.startswith("Speak Spanish"):
            return 1 if fluent else 2
        if l.startswith("Speak Asian"):
            return 3 if fluent else 4
        return 5 if fluent else 6
    L = shares_a(ds, "b16004", lang, 7)  # [G, age, 7] counts (Spanish f/l, Asian f/l, other f/l)
    lang_sh = normalize(L)
    Rsum = R.sum(axis=2)  # [G, race, age]
    out = np.zeros((G, NR, NA, 5))  # English only, Spanish fluent, Spanish limited, Other fluent, Other limited
    for a in range(NA):
        pop = Rsum[:, :, a]
        T = pop.sum(axis=1)
        sp = lang_sh[:, a, 1:3] * T[:, None]
        asl = lang_sh[:, a, 3:5] * T[:, None]
        oth = lang_sh[:, a, 5:7] * T[:, None]
        alloc = np.zeros((G, NR, 5))
        # Spanish -> Hispanic first
        spT = sp.sum(1); toH = np.minimum(spT, 0.92 * pop[:, 2]); rem = spT - toH
        fr = np.divide(sp, spT[:, None], out=np.zeros_like(sp), where=spT[:, None] > 0)
        alloc[:, 2, 1:3] += toH[:, None] * fr
        nonh = pop.copy(); nonh[:, 2] = 0; nonh[:, 3] *= 0.2
        wn = np.divide(nonh, nonh.sum(1, keepdims=True), out=np.zeros_like(nonh), where=nonh.sum(1, keepdims=True) > 0)
        alloc[:, :, 1:3] += (rem[:, None] * wn)[:, :, None] * fr[:, None, :]
        # Asian languages -> Asian first
        aT = asl.sum(1); toA = np.minimum(aT, 0.85 * pop[:, 3]); rem = aT - toA
        fr = np.divide(asl, aT[:, None], out=np.zeros_like(asl), where=aT[:, None] > 0)
        alloc[:, 3, 3:5] += toA[:, None] * fr
        o = pop.copy(); o[:, 2] = 0; o[:, 3] = 0
        wo = np.divide(o, o.sum(1, keepdims=True), out=np.zeros_like(o), where=o.sum(1, keepdims=True) > 0)
        alloc[:, :, 3:5] += (rem[:, None] * wo)[:, :, None] * fr[:, None, :]
        # other languages: proportional to non-Hispanic population
        oT = oth.sum(1)
        fr = np.divide(oth, oT[:, None], out=np.zeros_like(oth), where=oT[:, None] > 0)
        o = pop.copy(); o[:, 2] *= 0.1
        wo = np.divide(o, o.sum(1, keepdims=True), out=np.zeros_like(o), where=o.sum(1, keepdims=True) > 0)
        alloc[:, :, 3:5] += (oT[:, None] * wo)[:, :, None] * fr[:, None, :]
        nonEng = alloc[:, :, 1:].sum(-1)
        alloc[:, :, 1:] *= np.minimum(1, np.divide(pop, nonEng, out=np.ones_like(pop), where=nonEng > 0))[:, :, None]
        alloc[:, :, 0] = np.maximum(pop - alloc[:, :, 1:].sum(-1), 0)
        out[:, :, a, :] = alloc
    A["language"] = normalize(out.reshape(G, NR * NA, 5))
    # field of bachelor's degree (25+ with BA or higher)
    fields = ["Science and Engineering", "Science and Engineering Related Fields", "Business", "Education", "Arts, Humanities, and Other"]
    A["field"] = normalize(shares_none(ds, "c15010", lambda p: fields.index(p[-1]) if p[-1] in fields and len(p) == 2 else None, 5))
    # Hispanic origin
    hmap = {"Mexican": 0, "Puerto Rican": 1, "Cuban": 2, "Dominican (Dominican Republic)": 3, "Central American": 4, "South American": 5, "Other Hispanic or Latino": 6}
    A["hispOrigin"] = normalize(shares_none(ds, "b03001", lambda p: hmap.get(p[2]) if len(p) == 3 else None, 7))
    # Asian origin
    amap = {"Chinese, except Taiwanese": 0, "Taiwanese": 0, "Asian Indian": 1, "Filipino": 2, "Vietnamese": 3, "Korean": 4, "Japanese": 5}
    def asian(p):
        if p[-1] == "Total":
            return None
        if p[-1] in amap:
            return amap[p[-1]]
        if len(p) == 3 or p[-1] in ("Other Asian, specified", "Other Asian, not specified", "Two or more Asian"):
            return 6
        return None
    A["asianOrigin"] = normalize(shares_none(ds, "b02015", asian, 7))
    return A


def cvap_params(ds, keep, cells_all, cit):
    """Citizenship varies by age and education, not just race x sex. Fit per-geography log-odds
    offsets alpha[age band] and beta[education] (and gamma[race,sex]) so that adult citizens match
    the published CVAP tables B29001 (by age) and B29002 (by education) while preserving the
    race x sex citizen totals of B05003. Returns [G, 12 + 6 + 5]: gamma, alpha, beta."""
    _, A = ds.table("b29001"); _, E = ds.table("b29002")
    out = np.zeros((len(keep), 23))
    for j, i in enumerate(keep):
        X = cells_all[j]  # race, sex, age6, edu5
        c0 = cit[i][:, :, 1, 0] + cit[i][:, :, 1, 1]  # race x sex adult citizen share
        L0 = np.log(np.clip(c0, 1e-4, 1 - 1e-4) / (1 - np.clip(c0, 1e-4, 1 - 1e-4)))
        Trs = (X[:, :, 1:, :].sum((2, 3)) * c0)
        ta = np.array([A[k][i] for k in ("002", "003", "004", "005")])
        te = np.array([E["002"][i] + E["003"][i], E["004"][i], E["005"][i] + E["006"][i], E["007"][i], E["008"][i]])
        if not (np.all(np.isfinite(ta)) and np.all(np.isfinite(te))) or ta.sum() <= 0:
            continue
        tot = Trs.sum()
        ta = ta / ta.sum() * tot; te = te / te.sum() * tot
        g = np.zeros((6, 2)); al = np.zeros(5); be = np.zeros(5)
        # our adult bands 18-24, 25-34, 35-44, 45-64, 65+ -> B29001 groups 18-29, 30-44, 45-64, 65+
        Mg = np.array([[1, 0, 0, 0], [0.5, 0.5, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]])
        Xa = X[:, :, 1:, :]
        for it in range(80):
            def cs():
                return 1 / (1 + np.exp(-(L0[:, :, None, None] + g[:, :, None, None] + al[None, None, :, None] + be[None, None, None, :])))
            C = Xa * cs(); cur = C.sum((0, 1, 3)) @ Mg
            # bounded steps; zero/near-zero published cells (sampling noise in small places) are skipped
            for k in range(5):
                tk = Mg[k] @ ta; ck = Mg[k] @ cur
                if tk > 0 and ck > 0: al[k] += 0.5 * np.log(np.clip(tk / ck, 0.7, 1.4))
            C = Xa * cs(); cur = C.sum((0, 1, 2))
            ok = (te > 0) & (cur > 0)
            be[ok] += 0.7 * np.log(np.clip(te[ok] / cur[ok], 0.7, 1.4))
            C = Xa * cs(); cur = C.sum((2, 3))
            ok = (Trs > 0) & (cur > 0)
            g[ok] += 0.7 * np.log(np.clip(Trs[ok] / cur[ok], 0.7, 1.4))
            al = np.clip(al, -2.5, 2.5); be = np.clip(be, -2.5, 2.5); g = np.clip(g, -2.5, 2.5)
        out[j, :12] = g.reshape(-1); out[j, 13:18] = al; out[j, 18:] = be
    return out


ATTR_ORDER = ["income", "homeowner", "poverty", "occupation", "veteran", "marital", "disability", "insurance",
              "internet", "mobility", "language", "field", "hispOrigin", "asianOrigin"]
ATTR_COND = {"income": "a", "homeowner": "a", "poverty": "sa", "occupation": "sa", "veteran": "sa", "marital": "sa",
             "disability": "sa", "insurance": "sa", "internet": "a", "mobility": "a", "language": "ra", "field": "none",
             "hispOrigin": "none", "asianOrigin": "none"}


def build(ds, name, geo_filter, names, er_fallback=None):
    R = race_pop(ds)  # [G, race, sex, age]
    keep = [i for i, g in enumerate(ds.geos) if geo_filter(g)]
    cit = citizenship(ds)
    EA = edu_age(ds)
    ER = edu_race(ds)
    if er_fallback is not None:
        # rows missing in the county file: use the state's race x sex education shares (1-year)
        for i, g in enumerate(ds.geos):
            st = er_fallback.get(g[9:11])
            if st is None:
                continue
            for r in range(NR):
                for sx in range(NS):
                    if np.any(np.isnan(ER[i, r, sx])):
                        ER[i, r, sx] = st[r, sx]
    A = build_attributes(ds, R)
    G = len(keep)
    cells = np.zeros((G, NCELL), np.float32)
    for j, i in enumerate(keep):
        X = ipf_cells(R[i], EA[i], ER[i])
        cells[j] = X.reshape(-1)
    cp = cvap_params(ds, keep, cells.reshape(G, NR, NS, NA, NE), cit)
    parts = [cells, cit[keep].reshape(G, -1).astype(np.float32), cp.astype(np.float32)]
    layout = {"cells": [0, NCELL], "cit": [NCELL, NR * NS * 2 * 3], "citAdj": [NCELL + 72, 23]}
    off = NCELL + NR * NS * 2 * 3 + 23
    attrs = []
    for k in ATTR_ORDER:
        arr = A[k][keep].astype(np.float32)
        n = arr.shape[1] * arr.shape[2]
        parts.append(arr.reshape(G, -1))
        attrs.append({"key": k, "cond": ATTR_COND[k], "offset": off, "C": arr.shape[1], "K": arr.shape[2]})
        off += n
    blob = np.concatenate(parts, axis=1).astype("<f4")
    blob.tofile(os.path.join(OUT, name + ".bin"))
    ids = [ds.geos[i].split("US")[1] for i in keep]
    meta = {"stride": off, "count": G, "layout": layout, "attrs": attrs, "ids": ids,
            "names": [names.get(ds.geos[i], ds.geos[i]) for i in keep]}
    json.dump(meta, open(os.path.join(OUT, name + ".json"), "w"))
    tot = cells.sum()
    print(f"{name}: {G} geos, stride {off}, {blob.nbytes/1e6:.1f} MB, pop16+ {tot/1e6:.2f}M")
    return cells, keep, ER


def er_by_state(ds):
    ER = edu_race(ds)
    out = {}
    for i, g in enumerate(ds.geos):
        if g.startswith("0400000US"):
            e = ER[i]
            out[g[9:11]] = e / np.maximum(np.nansum(e, axis=-1, keepdims=True), 1e-9)
    return out


def read_names(path):
    d = {}
    for ln in open(path):
        if "|" in ln:
            g, n = ln.rstrip("\n").split("|", 1)
            d[g] = n
    return d


sh1 = load_shells(os.path.join(RAW, "shells1y.txt"))
sh5 = load_shells(os.path.join(RAW, "shells5y.txt"))
n1 = read_names(os.path.join(RAW, "geos1y_names.txt"))
n5 = read_names(os.path.join(RAW, "counties5y_names.txt"))

ds1 = Dataset(os.path.join(RAW, "1y"), sh1, ("0400000US", "5001900US"))
build(ds1, "states", lambda g: g.startswith("0400000US") and g[9:11] != "72", n1)
build(ds1, "cds", lambda g: g.startswith("5001900US") and g[9:11] not in ("72", "11"), n1, er_fallback=er_by_state(ds1))
ds5 = Dataset(os.path.join(RAW, "5y"), sh5, ("0500000US",))
build(ds5, "counties", lambda g: g[9:11] != "72", n5, er_fallback=er_by_state(ds1))

# summary of the core cell fit for the nation (sanity)
