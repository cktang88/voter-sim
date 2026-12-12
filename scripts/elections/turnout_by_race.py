#!/usr/bin/env python3
"""Who voted, by race, in the 2024 general election, from state voter files that record race
(writes data/elections/turnout_by_race.json; race groups as the simulator's: white, Black, Hispanic,
Asian, Native American, other/multiracial; people of unknown race are left out, so the shares are
among voters whose race is recorded).

Each county's entry is {"g": race -> group index, "n": voters per group}: Louisiana reports only white /
Black / other, so its "other" group covers Hispanic, Asian, Native American and other voters together.

North Carolina: NC State Board of Elections history_stats_20241105 (ballots cast by county x race x
ethnicity; Hispanic = ethnicity HL of any race).
South Carolina: SC Election Commission VREMS voter-history statistics, 2024 general, voted by county x race
(data/elections/turnout_race_sources/sc_2024GEN_voted_by_county_race.csv).
Louisiana: Secretary of State post-election statistics 2024_1105_par.xls, voted by parish x race
(white / Black / other; la_2024GEN_parish_race_tidy.csv).
Alabama: Secretary of State "2024 General Election Participation by Race" (PDF, parsed to
al_2024GEN_participation_by_race_county.csv).
usage: python3 -I scripts/elections/turnout_by_race.py <nc history_stats txt> [more sources ...]"""
import sys, json
import pandas as pd

counties = json.load(open("public/data/counties.json"))
name2fips = {}
for fid, nm in zip(counties["ids"], counties["names"]):
    st = fid[:2]
    name2fips[(st, nm.split(",")[0].replace(" County", "").replace(" Parish", "").upper())] = fid

out = {"sources": {}, "counties": {}, "states": {}, "unknownShare": {}}

FULL = [0, 1, 2, 3, 4, 5]
def add(st, rows, src, g=FULL):
    tot = [0.0] * (max(g) + 1)
    for fid, v in rows.items():
        out["counties"][fid] = {"g": g, "n": [int(x) for x in v]}
        tot = [a + b for a, b in zip(tot, v)]
    out["states"][st] = {"g": g, "n": [int(x) for x in tot]}
    out["sources"][st] = src

def fips(st, name):
    k = (st, name.upper().replace("SAINT ", "ST. ").replace("ST ", "ST. ").strip())
    if k in name2fips:
        return name2fips[k]
    alt = (st, k[1].replace(" PARISH", "").replace("DEKALB", "DE KALB"))
    for (s2, n2), f in name2fips.items():
        if s2 == st and n2.replace(" ", "").replace(".", "") == k[1].replace(" ", "").replace(".", ""):
            return f
    raise KeyError(k)

# ---- North Carolina
nc = pd.read_csv(sys.argv[1], sep="\t", dtype=str)
nc["n"] = nc.total_voters.astype(int)
def grp(r, e):
    if e == "HL": return 2
    return {"W": 0, "B": 1, "A": 3, "I": 4, "M": 5, "O": 5, "P": 5}.get(r, -1)
nc["g"] = [grp(r, e) for r, e in zip(nc.race_code, nc.ethnic_code)]
unk = nc.n[nc.g < 0].sum() / nc.n.sum()
rows = {}
for (cty, g), n in nc[nc.g >= 0].groupby(["county_desc", "g"]).n.sum().items():
    fid = name2fips[("37", cty)]
    rows.setdefault(fid, [0] * 6)[g] += n
add("37", rows, "NC State Board of Elections, history_stats_20241105 (s3://dl.ncsbe.gov/ENRS/2024_11_05)")
out["unknownShare"]["37"] = round(float(unk), 4)
print("NC counties", len(rows), "unknown race share", round(100 * unk, 1), "%")
SRC = "data/elections/turnout_race_sources/"
# ---- South Carolina
sc = pd.read_csv(SRC + "sc_2024GEN_voted_by_county_race.csv")
sc = sc[sc.county.notna() & (sc.county != "Totals") & (sc.isSummary == 0)]
rows = {fips("45", c): [w, b, h, a, n, o + m] for c, w, b, h, a, n, o, m in zip(sc.county, sc.white, sc.blackAA, sc.hispanic, sc.asian, sc.nativeAmerican, sc.other, sc.multiple)}
add("45", rows, "SC Election Commission VREMS voter history statistics, 2024 general (voted, by county x race)")
out["unknownShare"]["45"] = round(float(sc.unknown.sum() / sc.totalVoting.sum()), 4)
# ---- Louisiana (white / Black / other)
la = pd.read_csv(SRC + "la_2024GEN_parish_race_tidy.csv")
rows = {fips("22", p): [w, b, o] for p, w, b, o in zip(la.parish, la.voted_white, la.voted_black, la.voted_other)}
add("22", rows, "Louisiana Secretary of State post-election statistics, 2024_1105_par.xls (voted, by parish x race)", g=[0, 1, 2, 2, 2, 2])
out["unknownShare"]["22"] = 0.0
# ---- Alabama
al = pd.read_csv(SRC + "al_2024GEN_participation_by_race_county.csv")
al = al[al.county != "Totals"]
rows = {fips("01", c): [w, b, h, a + k, i, o] for c, w, b, h, a, k, i, o in zip(al.county, al.white, al.black, al.hispanic, al.asian, al.korean, al.american_indian, al.other)}
add("01", rows, "Alabama Secretary of State, 2024 General Election Participation by Race (ballots cast by county x race)")
out["unknownShare"]["01"] = round(float((al.not_identified.sum() + al.federal_only_registered.sum()) / al.total_ballots.sum()), 4)
for st in ["37", "45", "22", "01"]:
    n = out["states"][st]["n"]; print(st, "counties", sum(1 for f in out["counties"] if f.startswith(st)), "group shares %", [round(100 * x / sum(n), 1) for x in n], "unknown", out["unknownShare"][st])
json.dump(out, open("data/elections/turnout_by_race.json", "w"), separators=(",", ":"))
