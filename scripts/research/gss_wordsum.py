"""GSS Wordsum (10-item vocabulary test; a common verbal-IQ proxy) vs education, age, turnout and
presidential vote, GSS survey years 2010-2024 (cumulative file gss7224_r3a.dta from gss.norc.org).
Usage: python3 -I scripts/research/gss_wordsum.py <gss7224_r3a.dta> <out.json>
Each survey year's retrospective vote question refers to the previous presidential election.
"""
import json
import os
import sys

import numpy as np
import pandas as pd
import pyreadstat

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ces2024_analysis import fit_logit  # noqa: E402

ELECTION = {2010: '08', 2012: '08', 2014: '12', 2016: '12', 2018: '16', 2022: '20', 2024: '20'}
COLS = ('year wordsum degree age sex race hispanic realinc wtssps wtssall ' +
        ' '.join(f'pres{e} vote{e}' for e in set(ELECTION.values()))).split()


def wmean(x, w):
    return float(np.average(x, weights=w))


def wsd(x, w):
    m = np.average(x, weights=w)
    return float(np.sqrt(np.average((x - m) ** 2, weights=w)))


def main():
    df, _ = pyreadstat.read_dta(sys.argv[1], usecols=COLS, encoding='latin1', apply_value_formats=False)
    for c in df.columns:
        df[c] = pd.to_numeric(df[c], errors='coerce').astype(float)
    df = df[df.year.isin(ELECTION) & df.wordsum.notna() & df.degree.notna() & df.age.notna()].copy()
    df['w'] = df.wtssps.fillna(df.wtssall)
    df = df[df.w.notna() & (df.w > 0)]
    df['voted'] = np.nan
    df['dem'] = np.nan
    for y, e in ELECTION.items():
        m = df.year == y
        df.loc[m, 'voted'] = df.loc[m, f'vote{e}'].map({1: 1.0, 2: 0.0})
        df.loc[m, 'dem'] = df.loc[m, f'pres{e}'].map({1: 1.0, 2: 0.0})
        df.loc[m, 'election'] = 2000 + int(e)
    # standardise Wordsum to mean 0, SD 1 among all adults in these years (weighted) -> "IQ-scale" = 100 + 15 z
    mu, sd = wmean(df.wordsum, df.w), wsd(df.wordsum, df.w)
    df['z'] = (df.wordsum - mu) / sd
    out = {'source': 'General Social Survey cumulative 1972-2024 (release 3a), NORC; survey years ' + str(sorted(ELECTION)),
           'n': int(len(df)), 'wordsum_mean': round(mu, 3), 'wordsum_sd': round(sd, 3)}
    deg = ['<HS', 'HS', 'Associate', "Bachelor's", 'Graduate']
    df['ageg'] = pd.cut(df.age, [17, 29, 44, 64, 120], labels=['18-29', '30-44', '45-64', '65+'])
    tab = {}
    for d in range(5):
        s = df[df.degree == d]
        row = {'n': int(len(s)), 'mean_z': round(wmean(s.z, s.w), 3), 'sd_z': round(wsd(s.z, s.w), 3)}
        for g in ['18-29', '30-44', '45-64', '65+']:
            t = s[s.ageg == g]
            if len(t) > 30:
                row[g] = {'n': int(len(t)), 'mean_z': round(wmean(t.z, t.w), 3), 'sd_z': round(wsd(t.z, t.w), 3)}
        tab[deg[d]] = row
    out['wordsum_z_by_degree_age'] = tab
    # share of Wordsum variance explained by degree (weighted)
    means = df.groupby('degree').apply(lambda s: wmean(s.z, s.w))
    resid = df.z - df.degree.map(means)
    out['r2_degree_on_wordsum'] = round(1 - wmean(resid ** 2, df.w) / wmean(df.z ** 2, df.w), 3)
    # income (log real family income, 1986 dollars) within degree
    df['lninc'] = np.log(df.realinc.clip(lower=1000))
    df['inc_missing'] = df.realinc.isna().astype(float)
    df['lninc'] = df.lninc.fillna(df.lninc.median())
    df['lninc_z'] = (df.lninc - df.lninc.mean()) / df.lninc.std()
    rows = df[df.realinc.notna()]
    out['corr_wordsum_lninc'] = round(float(np.corrcoef(rows.z, rows.lninc)[0, 1]), 3)
    out['corr_wordsum_degree'] = round(float(np.corrcoef(df.z, df.degree)[0, 1]), 3)

    def design(s, with_z=True, inc=True, trump_inter=False):
        X = pd.DataFrame({'const': 1.0}, index=s.index)
        if with_z:
            X['z'] = s.z
        if trump_inter:
            X['z:trump_era'] = s.z * (s.election >= 2016)
        for d in [0, 2, 3, 4]:
            X[f'deg{d}'] = (s.degree == d).astype(float)
        for g in ['18-29', '30-44', '65+']:
            X[f'age{g}'] = (s.ageg == g).astype(float)
        X['female'] = (s.sex == 2).astype(float)
        X['black'] = (s.race == 2).astype(float)
        X['other_race'] = (s.race == 3).astype(float)
        X['hispanic'] = (s.hispanic.fillna(1) > 1).astype(float)
        if inc:
            X['lninc_z'] = s.lninc_z
            X['inc_missing'] = s.inc_missing
        for e in [2012, 2016, 2020]:
            X[f'el{e}'] = (s.election == e).astype(float)
        return X

    res = {}
    t = df[df.voted.notna()]
    for name, kw in [('turnout_z_only_plus_demog', dict(inc=False)), ('turnout_full', {})]:
        X = design(t, **kw)
        if name == 'turnout_z_only_plus_demog':
            X = X.drop(columns=[c for c in X if c.startswith('deg')])
        f = fit_logit(t.voted, X, t.w)
        res[name] = {'z_coef': round(float(f.params['z']), 3), 'z_se': round(float(f.bse['z']), 3), 'n': int(len(t))}
    v = df[df.dem.notna()]
    for name, kw in [('dem_z_plus_demog_no_edu', dict(inc=False)), ('dem_full', {}), ('dem_full_trump_interaction', dict(trump_inter=True))]:
        X = design(v, **kw)
        if name == 'dem_z_plus_demog_no_edu':
            X = X.drop(columns=[c for c in X if c.startswith('deg')])
        f = fit_logit(v.dem, X, v.w)
        r = {'z_coef': round(float(f.params['z']), 3), 'z_se': round(float(f.bse['z']), 3), 'n': int(len(v))}
        if 'z:trump_era' in f.params:
            r['z_x_trump_era_coef'] = round(float(f.params['z:trump_era']), 3)
            r['z_x_trump_era_se'] = round(float(f.bse['z:trump_era']), 3)
        if 'deg3' in f.params:
            r['bachelor_vs_hs'] = round(float(f.params['deg3']), 3)
            r['graduate_vs_hs'] = round(float(f.params['deg4']), 3)
        res[name] = r
    # white respondents only, Trump-era elections (2016, 2020)
    vw = v[(v.race == 1) & (v.hispanic.fillna(1) == 1) & (v.election >= 2016)]
    f = fit_logit(vw.dem, design(vw), vw.w)
    res['dem_full_white_nh_2016_2020'] = {'z_coef': round(float(f.params['z']), 3), 'z_se': round(float(f.bse['z']), 3), 'n': int(len(vw))}
    vt = v[v.election >= 2016]
    f = fit_logit(vt.dem, design(vt), vt.w)
    res['dem_full_2016_2020'] = {'z_coef': round(float(f.params['z']), 3), 'z_se': round(float(f.bse['z']), 3), 'n': int(len(vt))}
    tt = t[t.election >= 2016]
    f = fit_logit(tt.voted, design(tt), tt.w)
    res['turnout_full_2016_2020'] = {'z_coef': round(float(f.params['z']), 3), 'z_se': round(float(f.bse['z']), 3), 'n': int(len(tt))}
    out['regressions'] = res
    out['notes'] = ('z = Wordsum standardised among adults; coefficients are log-odds per 1 SD of Wordsum, controls: degree (5), '
                    'age group, sex, race, Hispanic, log real family income (z) + missing flag, election FE. Turnout and vote '
                    'are self-reported (GSS over-reports turnout). Wordsum correlates ~0.7 with full-scale IQ, so per-IQ-SD '
                    'effects are larger than per-Wordsum-SD by up to ~1/0.7 if the association runs through g.')
    with open(sys.argv[2], 'w') as fh:
        json.dump(out, fh, indent=1)
    print(json.dumps(out, indent=1))


if __name__ == '__main__':
    main()
