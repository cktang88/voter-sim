"""Share of bachelor's and graduate degrees conferred by U.S. News top-100 national universities, from IPEDS
Completions (nces.ed.gov/ipeds/datacenter/data/*.zip). Usage:
    python3 -I scripts/research/ipeds_top100.py <ipeds_dir> <out.json>
<ipeds_dir> holds the unzipped folders x_<FILE>/ (C1985_CIP, C8990CIP, C9495_A, C2000_A, C2005_A, C2010_A,
C2015_A, C2019_A, C2023_A, HD2023). Award levels: 5 = bachelor's; graduate = 7 master's, 9 doctor's (pre-2010),
10 first-professional (pre-2010), 17/18/19 doctor's research/professional/other (2010+). Only first majors
(MAJORNUM=1) where the field exists; CIP total rows ('99') excluded.
"""
import glob
import json
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from top100_list import MARGINAL, REST, TOP50  # noqa: E402

FILES = {1985: 'C1985_CIP', 1990: 'C8990CIP', 1995: 'C9495_A', 2000: 'C2000_A', 2005: 'C2005_A',
         2010: 'C2010_A', 2015: 'C2015_A', 2019: 'C2019_A', 2023: 'C2023_A'}
GRAD = {7, 9, 10, 17, 18, 19}
RACE_COLS = {'White': 'CWHITT', 'Black': 'CBKAAT', 'Hispanic': 'CHISPT', 'Asian': 'CASIAT',
             'American Indian/Alaska Native': 'CAIANT', 'Two or more': 'C2MORT', 'Nonresident': 'CNRALT', 'Unknown': 'CUNKNT'}


def load(d, year):
    f = sorted(glob.glob(os.path.join(d, f'x_{FILES[year]}', '*.csv')))
    f = [x for x in f if not x.lower().endswith('_rv.csv')] or f
    df = pd.read_csv(f[0], encoding='latin1', low_memory=False)
    df.columns = [c.replace('ï»¿', '').replace('﻿', '').upper() for c in df.columns]
    df['CIPCODE'] = df.CIPCODE.astype(str).str.strip('"').str.strip()
    df['AWLEVEL'] = pd.to_numeric(df.AWLEVEL, errors='coerce')
    df['UNITID'] = pd.to_numeric(df.UNITID, errors='coerce')
    df = df[~df.CIPCODE.isin(['99', '99.0', '99.0000', '990000', '99.'])]
    if 'MAJORNUM' in df:
        df = df[df.MAJORNUM == 1]
    if 'CTOTALT' in df:
        df['M'] = pd.to_numeric(df.CTOTALM, errors='coerce').fillna(0)
        df['W'] = pd.to_numeric(df.CTOTALW, errors='coerce').fillna(0)
    else:
        df['M'] = pd.to_numeric(df.CRACE15, errors='coerce').fillna(0)
        df['W'] = pd.to_numeric(df.CRACE16, errors='coerce').fillna(0)
    df['TOT'] = df.M + df.W
    return df


def main():
    d, dst = sys.argv[1], sys.argv[2]
    hd = pd.read_csv(os.path.join(d, 'x_HD2023', 'HD2023.csv'), encoding='latin1', low_memory=False)
    hd.columns = [c.replace('ï»¿', '').replace('﻿', '') for c in hd.columns]
    name2id = dict(zip(hd.INSTNM, hd.UNITID))
    state = dict(zip(hd.UNITID, hd.STABBR))
    top100 = {name2id[n] for n in TOP50 + REST}
    top50 = {name2id[n] for n in TOP50}
    core = top100 - {name2id[n] for n in MARGINAL}
    out = {'n_top100_institutions': len(top100), 'by_year': {}, 'by_race': {}, 'by_state_2019_2023': {}}
    for y in FILES:
        df = load(d, y)
        ba = df[df.AWLEVEL == 5]
        gr = df[df.AWLEVEL.isin(GRAD)]
        r = {}
        for lab, s in [('ba', ba), ('grad', gr)]:
            tot = s.TOT.sum()
            r[f'{lab}_total'] = int(tot)
            r[f'{lab}_share_top100'] = round(float(s[s.UNITID.isin(top100)].TOT.sum() / tot), 4)
            r[f'{lab}_share_top50'] = round(float(s[s.UNITID.isin(top50)].TOT.sum() / tot), 4)
            r[f'{lab}_share_top100_minus_marginal'] = round(float(s[s.UNITID.isin(core)].TOT.sum() / tot), 4)
            r[f'{lab}_share_top100_men'] = round(float(s[s.UNITID.isin(top100)].M.sum() / s.M.sum()), 4)
            r[f'{lab}_share_top100_women'] = round(float(s[s.UNITID.isin(top100)].W.sum() / s.W.sum()), 4)
        r['top100_institutions_found'] = int(ba[ba.UNITID.isin(top100)].UNITID.nunique())
        out['by_year'][y] = r
        if 'CTOTALT' in df:
            rr = {}
            for lab, s in [('ba', ba), ('grad', gr)]:
                for race, c in RACE_COLS.items():
                    v = pd.to_numeric(s[c], errors='coerce').fillna(0)
                    rr[f'{lab}_{race}'] = round(float(v[s.UNITID.isin(top100)].sum() / v.sum()), 4)
                nr = pd.to_numeric(s['CNRALT'], errors='coerce').fillna(0)
                res = s.TOT - nr
                rr[f'{lab}_resident_only_top100'] = round(float(res[s.UNITID.isin(top100)].sum() / res.sum()), 4)
                rr[f'{lab}_nonresident_fraction_of_all'] = round(float(nr.sum() / s.TOT.sum()), 4)
            out['by_race'][y] = rr
    # production by state of institution (BA, pooled 2019+2023)
    pool = pd.concat([load(d, 2019), load(d, 2023)])
    ba = pool[pool.AWLEVEL == 5].copy()
    ba['st'] = ba.UNITID.map(state)
    ba['T100'] = ba['TOT'].where(ba.UNITID.isin(top100), 0)
    g = ba.groupby('st')[['TOT', 'T100']].sum().rename(columns={'TOT': 'ba', 'T100': 'top100'})
    g['share'] = g.top100 / g.ba
    out['by_state_2019_2023'] = {k: {'ba_conferred': int(v.ba), 'top100_share_of_ba_conferred_in_state': round(float(v.share), 4)}
                                 for k, v in g.iterrows() if v.ba > 0}
    with open(dst, 'w') as fh:
        json.dump(out, fh, indent=1)
    print(json.dumps(out['by_year'], indent=1))
    print(json.dumps(out['by_race'], indent=1))


if __name__ == '__main__':
    main()
