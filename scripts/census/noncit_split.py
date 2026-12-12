#!/usr/bin/env python3
"""Legal-status split of non-citizens by race x age band (MODELED), printed as a TS table.
Base race-level split [LPR, temporary visa, undocumented] (DHS OHSS / Pew, as before) is spread over age
with relative age profiles (DHS OHSS LPR & nonimmigrant population estimates; Pew Research / MPI
undocumented age profiles: mostly 25-54, few 65+; temporary visas concentrated among students and
young workers), then raked so each race's total split is unchanged. Non-citizen counts by race x age
come from ACS 2024 PUMS.   usage: python3 -I noncit_split.py <pums dir>"""
import sys, zipfile
import numpy as np, pandas as pd
z = zipfile.ZipFile(sys.argv[1] + "/csv_pus.zip")
parts = [pd.read_csv(z.open(m), usecols=["AGEP", "CIT", "RAC1P", "HISP", "PWGTP", "STATE"]) for m in ["psam_pusa.csv", "psam_pusb.csv"]]
p = pd.concat(parts); p = p[(p.AGEP >= 16) & (p.CIT == 5) & (p.STATE != 72)]
race = np.full(len(p), 5); r1 = p.RAC1P.values
race[r1 == 1] = 0; race[r1 == 2] = 1; race[np.isin(r1, [3, 4, 5])] = 4; race[r1 == 6] = 3; race[p.HISP.values != 1] = 2
age = np.digitize(p.AGEP.values, [18, 25, 35, 45, 65])
n = np.zeros((6, 6)); np.add.at(n, (race, age), p.PWGTP.values)
base = np.array([[0.55, 0.15, 0.30], [0.55, 0.10, 0.35], [0.42, 0.05, 0.53], [0.55, 0.20, 0.25], [0.50, 0.10, 0.40], [0.50, 0.10, 0.40]])
#            16-17 18-24 25-34 35-44 45-64 65+
m = np.array([[0.9, 0.6, 0.8, 1.0, 1.15, 1.6],     # LPR: older
              [0.7, 3.0, 1.8, 0.8, 0.35, 0.15],    # temporary visa: students, young workers
              [1.0, 1.0, 1.15, 1.2, 0.9, 0.35]])   # undocumented: prime working age, few seniors
out = np.zeros((6, 6, 3))
for r in range(6):
    lam = np.ones(3)
    for _ in range(200):
        s = base[r][None, :] * m.T * lam[None, :]
        s /= s.sum(1, keepdims=True)
        tot = (n[r][:, None] * s).sum(0) / n[r].sum()
        lam *= base[r] / tot
    out[r] = s
print("noncitizens 16+ by race x age (M):", np.round(n / 1e6, 2).tolist())
print("export const NONCIT_SPLIT_RA = [")
for r in range(6):
    print("  [" + ", ".join("[" + ", ".join(f"{v:.3f}" for v in out[r, a]) + "]" for a in range(6)) + "],")
print("];")
