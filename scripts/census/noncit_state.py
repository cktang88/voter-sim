#!/usr/bin/env python3
"""State variation in the undocumented share of non-citizens (writes data/research/noncit_state.json).

Pew Research Center's 2023 state estimates of unauthorized immigrants (all ages; data/research/
pew_unauthorized_2023.csv) are divided by each state's ACS 2024 non-citizens (all ages) to get a relative
intensity u_s / u_US. Each state's undocumented share among its 16+ non-citizens (from the national race x
age split in model.ts) is then scaled by that intensity, through a single odds multiplier per state solved
by bisection; LPR and temporary-visa shares scale down proportionally. National totals stay those of the
race x age split; only their distribution across states changes.
usage: python3 -I scripts/census/noncit_state.py <pums dir>"""
import sys, re, json, zipfile
import numpy as np, pandas as pd

z = zipfile.ZipFile(sys.argv[1] + "/csv_pus.zip")
p = pd.concat([pd.read_csv(z.open(m), usecols=["AGEP", "CIT", "RAC1P", "HISP", "PWGTP", "STATE"]) for m in ["psam_pusa.csv", "psam_pusb.csv"]])
p = p[(p.CIT == 5) & (p.STATE != 72)]
race = np.full(len(p), 5); r1 = p.RAC1P.values
race[r1 == 1] = 0; race[r1 == 2] = 1; race[np.isin(r1, [3, 4, 5])] = 4; race[r1 == 6] = 3; race[p.HISP.values != 1] = 2
age = np.digitize(p.AGEP.values, [18, 25, 35, 45, 65])
p = p.assign(race=race, age=age)
all_ages = p.groupby("STATE").PWGTP.sum()
src = open("src/model.ts").read()
m = re.search(r"export const NONCIT_SPLIT = (\[.*?\]);\n", src, re.S)
split = np.array(json.loads(re.sub(r",\s*\]", "]", re.sub(r"//.*", "", m.group(1)))))  # [race][age][LPR,temp,undoc]
names = {"Alabama": 1, "Alaska": 2, "Arizona": 4, "Arkansas": 5, "California": 6, "Colorado": 8, "Connecticut": 9, "Delaware": 10, "District of Columbia": 11, "Florida": 12, "Georgia": 13, "Hawaii": 15, "Idaho": 16, "Illinois": 17, "Indiana": 18, "Iowa": 19, "Kansas": 20, "Kentucky": 21, "Louisiana": 22, "Maine": 23, "Maryland": 24, "Massachusetts": 25, "Michigan": 26, "Minnesota": 27, "Mississippi": 28, "Missouri": 29, "Montana": 30, "Nebraska": 31, "Nevada": 32, "New Hampshire": 33, "New Jersey": 34, "New Mexico": 35, "New York": 36, "North Carolina": 37, "North Dakota": 38, "Ohio": 39, "Oklahoma": 40, "Oregon": 41, "Pennsylvania": 42, "Rhode Island": 44, "South Carolina": 45, "South Dakota": 46, "Tennessee": 47, "Texas": 48, "Utah": 49, "Vermont": 50, "Virginia": 51, "Washington": 53, "West Virginia": 54, "Wisconsin": 55, "Wyoming": 56}
pew = pd.read_csv("data/research/pew_unauthorized_2023.csv")
pew["fips"] = pew.state.map(names)
u = {int(f): float(v) / all_ages[int(f)] for f, v in zip(pew.fips, pew.unauthorized_2023)}
u_us = pew.unauthorized_2023.astype(float).sum() / all_ages.sum()
a16 = p[p.AGEP >= 16]
out = {}
for f, g in a16.groupby("STATE"):
    n = np.zeros((6, 6)); np.add.at(n, (g.race.values, g.age.values), g.PWGTP.values)
    base = (n * split[:, :, 2]).sum() / n.sum()
    target = min(0.9, base * u[f] / u_us)
    def share(k):
        o = split[:, :, 2] / (1 - split[:, :, 2]) * k
        return (n * o / (1 + o)).sum() / n.sum()
    lo, hi = 1e-3, 1e3
    for _ in range(80):
        mid = (lo * hi) ** 0.5
        lo, hi = (mid, hi) if share(mid) < target else (lo, mid)
    out[f"{f:02d}"] = round((lo * hi) ** 0.5, 4)
    print(f"{f:02d} undocumented share of 16+ non-citizens: national split {base:.2f} -> {share(out[f'{f:02d}']):.2f} (odds x{out[f'{f:02d}']})")
json.dump({"source": "Pew Research Center 2023 state estimates (pew_unauthorized_2023.csv) / ACS 2024 PUMS non-citizens", "undocOddsMultiplier": out}, open("data/research/noncit_state.json", "w"), indent=1)
