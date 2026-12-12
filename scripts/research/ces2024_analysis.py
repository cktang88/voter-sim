"""CES 2024 analysis for voter-sim: partial lean / turnout coefficients and conditional attribute
distributions. Usage:
    python3 -I scripts/research/ces2024_analysis.py <CCES24_Common_OUTPUT_vv_topost_final.csv> <out.json>
Requires pandas, numpy, statsmodels, scikit-learn.
"""
import json
import os
import sys
import warnings

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ces_recode import CATS, recode  # noqa: E402

warnings.filterwarnings('ignore')

CELL = ['race', 'sex', 'age', 'edu']
# reference category for every attribute (index into CATS[attr])
REF = {'income': 2, 'homeowner': 0, 'marital': 1, 'veteran': 0, 'insurance': 0, 'work': 0, 'parent': 0,
       'religion': 0, 'evang': 0, 'attend': 2, 'gun': 2, 'union': 2, 'lgbt': 0, 'milhh': 0, 'urban': 1,
       'investor': 1, 'newsint': 1, 'socmedia': 1, 'foxnews': 0, 'bornagain': 0}
CENSUS_ATTRS = ['income', 'homeowner', 'marital', 'veteran', 'insurance', 'work', 'parent']
SOCIAL_ATTRS = ['religion', 'evang', 'attend', 'gun', 'union', 'lgbt', 'milhh', 'urban', 'investor']
MEDIA_ATTRS = ['newsint', 'socmedia', 'foxnews']
MAIN = CENSUS_ATTRS + SOCIAL_ATTRS
TURNOUT_P0 = 0.64   # approx. actual 2024 turnout of voting-eligible citizens (U.S. Elections Project ~63.9%)


def dummies(df, col, ref, prefix=None, ncat=None):
    prefix = prefix or col
    ncat = ncat or len(CATS[col])
    out = {}
    for k in range(ncat):
        if k == ref:
            continue
        out[f'{prefix}[{k}]'] = (df[col] == k).astype(float)
    return pd.DataFrame(out, index=df.index)


def cell_design(df, with_state=True):
    """All two-way interactions of race, sex, age, edu (+ state fixed effects). Reference: White NH, male,
    45-64, HS/GED, state = most populous in sample."""
    refs = {'race': 0, 'sex': 0, 'age': 3, 'edu': 1}
    main = {c: dummies(df, c, refs[c]) for c in CELL}
    parts = [pd.DataFrame({'const': 1.0}, index=df.index)] + list(main.values())
    for i, a in enumerate(CELL):
        for b in CELL[i + 1:]:
            for ca in main[a]:
                for cb in main[b]:
                    v = main[a][ca] * main[b][cb]
                    if v.sum() >= 1:
                        parts.append(pd.DataFrame({f'{ca}:{cb}': v}))
    if with_state:
        top = df.state.value_counts().index[0]
        st = pd.get_dummies(df.state, prefix='state', dtype=float)
        parts.append(st.drop(columns=f'state_{top}'))
    X = pd.concat(parts, axis=1)
    X = X.loc[:, X.std() > 0].copy()
    X['const'] = 1.0
    return X


class Fit:
    def __init__(self, params, bse, dev, dev0):
        self.params, self.bse, self.deviance, self.null_deviance = params, bse, dev, dev0


def fit_logit(y, X, w, ridge=1e-6):
    """Weighted logistic regression by IRLS (weights normalised to mean 1), with HC0 sandwich SEs.
    Written in numpy to keep memory small (statsmodels GLM used >10 GB here)."""
    cols = X.columns
    A = np.ascontiguousarray(X.values, dtype=float)
    y = np.asarray(y, dtype=float)
    w = np.asarray(w, dtype=float); w = w / w.mean()
    b = np.zeros(A.shape[1])
    for _ in range(100):
        eta = A @ b
        p = 1 / (1 + np.exp(-eta))
        W = w * p * (1 - p)
        H = (A * W[:, None]).T @ A + ridge * np.eye(len(b))
        g = A.T @ (w * (y - p))
        step = np.linalg.solve(H, g)
        b += step
        if np.max(np.abs(step)) < 1e-8:
            break
    p = 1 / (1 + np.exp(-(A @ b)))
    Hinv = np.linalg.inv((A * (w * p * (1 - p))[:, None]).T @ A + ridge * np.eye(len(b)))
    S = A * (w * (y - p))[:, None]
    V = Hinv @ (S.T @ S) @ Hinv
    eps = 1e-12
    dev = -2 * np.sum(w * (y * np.log(p + eps) + (1 - y) * np.log(1 - p + eps)))
    p0 = np.average(y, weights=w)
    dev0 = -2 * np.sum(w * (y * np.log(p0) + (1 - y) * np.log(1 - p0)))
    return Fit(pd.Series(b, index=cols), pd.Series(np.sqrt(np.diag(V)), index=cols), dev, dev0)


def attr_design(df, attrs):
    return pd.concat([dummies(df, a, REF[a]) for a in attrs], axis=1)


def coef_table(res, attrs, df, w):
    out = {}
    for a in attrs:
        cats = CATS[a]
        shares = np.array([w[df[a] == k].sum() for k in range(len(cats))]) / w.sum()
        b = np.zeros(len(cats)); se = np.zeros(len(cats))
        for k in range(len(cats)):
            if k == REF[a]:
                continue
            n = f'{a}[{k}]'
            if n in res.params:
                b[k] = res.params[n]; se[k] = res.bse[n]
        centered = b - (shares * b).sum()
        out[a] = {'categories': cats, 'reference': cats[REF[a]], 'coef': np.round(b, 3).tolist(),
                  'se': np.round(se, 3).tolist(), 'coef_centered': np.round(centered, 3).tolist(),
                  'share_in_fit_sample': np.round(shares, 4).tolist()}
    return out


def calibrate_offset(eta, w, target):
    lo, hi = -10.0, 10.0
    for _ in range(60):
        mid = (lo + hi) / 2
        if np.average(1 / (1 + np.exp(-(eta + mid))), weights=w) > target:
            hi = mid
        else:
            lo = mid
    return (lo + hi) / 2


def turnout_ratios(res, X, df, w, attrs):
    """Average-marginal turnout ratios: set attribute to category k for everyone, predict, average.
    Two versions: in-sample (CES validated turnout level) and with the intercept shifted so the mean
    equals TURNOUT_P0. rho_norm divides by the population-weighted mean so sum(share*rho)=1."""
    eta0 = X.values @ res.params.values
    off = calibrate_offset(eta0, w, TURNOUT_P0)
    out = {}
    for a in attrs:
        K = len(CATS[a])
        cols = [f'{a}[{k}]' for k in range(K) if k != REF[a]]
        cols = [c for c in cols if c in X]
        base = eta0 - X[cols].values @ res.params[cols].values
        m_in, m_cal = [], []
        for k in range(K):
            eta = base + (res.params[f'{a}[{k}]'] if f'{a}[{k}]' in res.params else 0)
            m_in.append(np.average(1 / (1 + np.exp(-eta)), weights=w))
            m_cal.append(np.average(1 / (1 + np.exp(-(eta + off))), weights=w))
        shares = np.array([w[df[a] == k].sum() for k in range(K)]) / w.sum()
        m_in, m_cal = np.array(m_in), np.array(m_cal)
        out[a] = {'p_in_sample': np.round(m_in, 4).tolist(), 'p_calibrated': np.round(m_cal, 4).tolist(),
                  'ratio_vs_ref_calibrated': np.round(m_cal / m_cal[REF[a]], 3).tolist(),
                  'rho_norm_calibrated': np.round(m_cal / (shares * m_cal).sum(), 3).tolist()}
    return out


def run_regressions(o):
    res = {}
    # ---------------- vote choice: validated 2024 voters, Harris vs Trump, vvweight_post
    v = o[o.tookpost & o.voted.eq(1) & o.harris.notna() & o.vvweight_post.notna() & o.sex.notna()
          & o.gun.notna()].copy()
    wv = v.vvweight_post
    Xc = cell_design(v)
    # ---------------- turnout: citizens who took post wave, commonpostweight
    t = o[o.tookpost & o.citizen & o.commonpostweight.notna() & o.sex.notna() & o.gun.notna()].copy()
    wt = t.commonpostweight
    Xt = cell_design(t)
    res['samples'] = {'vote_model_n': int(len(v)), 'turnout_model_n': int(len(t)),
                      'harris_two_party_share_weighted': round(float(np.average(v.harris, weights=wv)), 4),
                      'validated_turnout_citizens_weighted': round(float(np.average(t.voted, weights=wt)), 4)}
    for name, attrs in [('main', MAIN), ('main_plus_media', MAIN + MEDIA_ATTRS)]:
        Xv = pd.concat([Xc, attr_design(v, attrs)], axis=1)
        rv = fit_logit(v.harris.astype(float), Xv, wv)
        Xtt = pd.concat([Xt, attr_design(t, attrs)], axis=1)
        rt = fit_logit(t.voted.astype(float), Xtt, wt)
        res[f'lean_{name}'] = coef_table(rv, attrs, v, wv)
        res[f'turnout_{name}'] = coef_table(rt, attrs, t, wt)
        res[f'turnout_ratio_{name}'] = turnout_ratios(rt, Xtt, t, wt, attrs)
        print(name, 'vote pseudoR2', round(1 - rv.deviance / rv.null_deviance, 3), 'turnout', round(1 - rt.deviance / rt.null_deviance, 3), flush=True)
    # cells-only baseline fit statistics
    r0 = fit_logit(v.harris.astype(float), Xc, wv)
    res['samples']['vote_pseudoR2_cells_state_only'] = round(1 - r0.deviance / r0.null_deviance, 4)
    # single-attribute conditional gaps
    single_v, single_t = {}, {}
    for a in MAIN + MEDIA_ATTRS:
        rv = fit_logit(v.harris.astype(float), pd.concat([Xc, attr_design(v, [a])], axis=1), wv)
        rt = fit_logit(t.voted.astype(float), pd.concat([Xt, attr_design(t, [a])], axis=1), wt)
        single_v.update(coef_table(rv, [a], v, wv)); single_t.update(coef_table(rt, [a], t, wt))
    res['lean_single'] = single_v
    res['turnout_single'] = single_t
    # raw weighted D two-party shares and turnout by category (descriptive)
    raw = {}
    for a in MAIN + MEDIA_ATTRS + ['bornagain']:
        K = len(CATS[a])
        raw[a] = {'categories': CATS[a],
                  'harris_two_party': [round(float(np.average(v.harris[v[a] == k], weights=wv[v[a] == k])), 3) if (v[a] == k).sum() > 30 else None for k in range(K)],
                  'n_voters': [int((v[a] == k).sum()) for k in range(K)],
                  'validated_turnout': [round(float(np.average(t.voted[t[a] == k], weights=wt[t[a] == k])), 3) if (t[a] == k).sum() > 30 else None for k in range(K)]}
    res['raw'] = raw
    # extra sanity crosstabs
    sc = {}
    def share(mask):
        return round(float(np.average(v.harris[mask], weights=wv[mask])), 3), int(mask.sum())
    sc['white_bornagain_harris2p'] = share((v.race == 0) & (v.bornagain == 1))
    sc['white_not_bornagain_harris2p'] = share((v.race == 0) & (v.bornagain == 0))
    sc['white_catholic_harris2p'] = share((v.race == 0) & (v.religion == 1))
    sc['hispanic_catholic_harris2p'] = share((v.race == 2) & (v.religion == 1))
    sc['black_bornagain_harris2p'] = share((v.race == 1) & (v.bornagain == 1))
    sc['union_household_current_harris2p'] = share(v.union == 0)
    sc['gun_in_household_harris2p'] = share(v.gun.isin([0, 1]))
    sc['no_gun_harris2p'] = share(v.gun == 2)
    sc['lgbt_harris2p'] = share(v.lgbt == 1)
    sc['veteran_harris2p'] = share(v.veteran == 1)
    sc['rural_harris2p'] = share(v.urban == 3)
    sc['jewish_harris2p'] = share(v.religion == 4)
    sc['weekly_attenders_harris2p'] = share(v.attend == 0)
    sc['parents_u18_harris2p'] = share(v.parent == 1)
    sc['married_harris2p'] = share(v.marital == 1)
    sc['unmarried_women_harris2p'] = share((v.marital != 1) & (v.sex == 1))
    res['sanity'] = sc
    return res, v, t


# ---------------------------------------------------------------------------------------------
# Conditional distributions (multinomial logit) for imputation onto Census/PUMS records
def cond_design(df, model):
    cols = {}
    def add(col, ref, ncat):
        for k in range(ncat):
            if k != ref:
                cols[f'{col}[{k}]'] = (df[col] == k).astype(float)
    add('race', 0, 6); add('sex', 0, 2); add('age', 0, 5); add('edu', 1, 5)
    col = (df.edu >= 3).astype(float)
    for k in range(1, 6):
        cols[f'race[{k}]:college'] = (df.race == k).astype(float) * col
    for k in range(1, 5):
        cols[f'age[{k}]:college'] = (df.age == k).astype(float) * col
    cols['sex[1]:college'] = (df.sex == 1).astype(float) * col
    if model == 'B':
        add('income', 2, 7); add('marital', 1, 4); add('region', 2, 4)
        cols['renter'] = (df.homeowner != 0).astype(float)
        cols['veteran'] = df.veteran.astype(float)
    return pd.DataFrame(cols, index=df.index)


COND_ATTRS = SOCIAL_ATTRS + ['parent', 'newsint', 'foxnews', 'bornagain']


def fit_conditionals(o):
    out = {}
    for a in COND_ATTRS:
        if a == 'evang':
            continue  # derive from bornagain x race
        post = a == 'gun'
        d = o[o.sex.notna()].copy()
        wcol = 'commonpostweight' if post else 'commonweight'
        d = d[d[wcol].notna() & d[a].notna()]
        if a == 'foxnews':
            wcol = 'commonweight'
        res = {}
        for model in ['A', 'B']:
            dd = d if model == 'A' else d[d.income != 7]
            X = cond_design(dd, model)
            w = dd[wcol].values / dd[wcol].mean()
            y = dd[a].astype(int).values
            clf = LogisticRegression(C=1.0, max_iter=3000)
            clf.fit(X.values, y, sample_weight=w)
            classes = clf.classes_.tolist()
            coef = clf.coef_; ic = clf.intercept_
            if len(classes) == 2:  # binary: sklearn returns one row = log-odds of classes[1]
                coef = np.vstack([np.zeros_like(coef[0]), coef[0]]); ic = np.array([0.0, ic[0]])
            # fit check: weighted mean predicted vs observed
            p = clf.predict_proba(X.values)
            obs = np.array([np.average(y == c, weights=w) for c in classes])
            res[model] = {'n': int(len(dd)), 'weight': wcol, 'classes': [CATS[a][c] for c in classes],
                          'intercept': np.round(ic, 4).tolist(),
                          'coef': {f: np.round(coef[:, j], 4).tolist() for j, f in enumerate(X.columns)},
                          'observed_shares': np.round(obs, 4).tolist(),
                          'mean_predicted': np.round(p.T @ w / w.sum(), 4).tolist()}
        out[a] = res
    return out


def predict_conditional(m, X):
    """Reproduce a conditional model's predictions from the JSON coefficients (softmax)."""
    eta = np.tile(np.array(m['intercept']), (len(X), 1))
    for f, c in m['coef'].items():
        eta += np.outer(X[f].values, np.array(c))
    eta -= eta.max(axis=1, keepdims=True)
    e = np.exp(eta)
    return e / e.sum(axis=1, keepdims=True)


def grid_tables(cond):
    """Model-A predictions on the full race(6) x sex(2) x age(5 adult bands) x edu(5) grid."""
    import itertools
    g = pd.DataFrame(list(itertools.product(range(6), range(2), range(5), range(5))), columns=CELL)
    X = cond_design(g, 'A')
    out = {}
    for a, mm in cond.items():
        P = predict_conditional(mm['A'], X)
        out[a] = {'classes': mm['A']['classes'], 'p': np.round(P, 4).tolist()}
    return out


SCHEMA = {
    'overview': 'Estimates from the Cooperative Election Study (CES) 2024 Common Content, Harvard Dataverse doi:10.7910/DVN/X11EP6 '
                '(file CCES24_Common_OUTPUT_vv_topost_final.csv, TargetSmart vote validation). Produced by '
                'scripts/research/ces2024_analysis.py (recodes in scripts/research/ces_recode.py). All numbers are computed '
                'from the microdata, not remembered.',
    'categories': 'Exact category labels for every variable; the integer code of a category = its index in the list. '
                  'See ces_recode.py for the mapping from CES source codes.',
    'samples': 'vote model: post-wave respondents with a validated 2024 general-election vote record (TS_g2024 1-6) who '
               'reported Harris or Trump (CC24_410, falling back to pre-wave early-vote report CC24_364a), weighted by '
               'vvweight_post. Turnout model: U.S. citizens (cit1=1) who took the post wave, weighted by commonpostweight; '
               'voted = validated record (unmatched respondents count as non-voters, CES guide option 1). Respondents with '
               'gender other than male/female (0.9%) are excluded from all models.',
    'cell_controls': 'Every lean/turnout regression contains intercept + main effects AND all two-way interactions of '
                     'race(6) x sex(2) x age(5: 18-24,25-34,35-44,45-64,65+) x edu(5) (includes white x college), plus state '
                     'fixed effects (inputstate). Coefficients therefore are shifts relative to otherwise-identical people in '
                     'the same cell and state.',
    'lean_main': 'Partial effects on log-odds of Harris (vs Trump) two-party vote from ONE weighted logit with cell+state '
                 'controls and ALL attributes in MAIN jointly. Per attribute: coef (vs reference category; reference=0), se '
                 '(HC0 sandwich, weights normalised to mean 1; ignores design effects, so treat as lower bounds), '
                 'coef_centered (coef minus its share-weighted mean among voters), share_in_fit_sample (weighted share of '
                 'each category among the regression sample).',
    'lean_main_plus_media': 'Same as lean_main with news interest, social-media use and Fox News viewing added (these are '
                            'largely consequences of partisanship; use only for those attributes themselves).',
    'lean_single': 'Single-attribute conditional gap: cell+state controls + that attribute alone. Absorbs effects of correlated '
                   'attributes. Use these if the simulator applies an attribute in isolation (independent of other '
                   'attributes); use lean_main if attributes are jointly imputed on the same records (PUMS).',
    'turnout_main / turnout_single / turnout_main_plus_media': 'Same structures for log-odds of validated turnout among citizens.',
    'turnout_ratio_*': 'Average-marginal turnout by category, from the joint turnout model: p_in_sample (CES turnout level, '
                       'weighted mean 0.605), p_calibrated (intercept shifted so overall turnout = 0.64, the approximate actual '
                       '2024 VEP turnout), ratio_vs_ref_calibrated, rho_norm_calibrated = p_calibrated / share-weighted mean '
                       '(directly usable as relative turnout rho, mean 1 over citizens).',
    'raw': 'Descriptive weighted Harris two-party share among validated voters and validated turnout among citizens, by category, no controls.',
    'sanity': '[share, n] weighted Harris two-party share for selected groups (compare with published figures in REPORT.md).',
    'conditional_models': 'Multinomial logits P(attribute | predictors) for imputation. sklearn LogisticRegression (lbfgs, '
                          'softmax over ALL classes, L2 C=1 on weights normalised to mean 1 -> light smoothing; intercept unpenalised). '
                          'Prediction: eta_k = intercept[k] + sum_f x_f * coef[f][k]; P_k = exp(eta_k)/sum_j exp(eta_j). '
                          'Binary attributes are expressed with a zero first row so the same formula applies. Model A uses '
                          'predictor encoding A; model B uses A + B. Fit on all adults 18+ (citizens and non-citizens), weight '
                          'commonweight (commonpostweight for gun, a post-wave item). Model B dropped income refusers. '
                          'observed_shares vs mean_predicted is an in-sample check.',
    'predictor_encoding': {
        'A': {'race[k]': 'k=1..5 dummy (ref 0 White non-Hispanic); race codes per categories.race',
              'sex[1]': 'female', 'age[k]': 'k=1..4 dummies for 25-34,35-44,45-64,65+ (ref 18-24)',
              'edu[k]': 'k in {0,2,3,4} dummies (ref 1 = HS/GED)',
              'race[k]:college': 'race dummy x college (college = edu>=3, BA or more)',
              'age[k]:college': 'age dummy x college', 'sex[1]:college': 'female x college'},
        'B': {'income[k]': 'k in {0,1,3,4,5,6} household/family income bucket dummies (ref 2 = $50-75k); buckets per categories.income',
              'marital[k]': 'k in {0,2,3} (ref 1 married; domestic partnership counted as never married)',
              'region[k]': 'k in {0,1,3} Census region dummies (ref 2 South); 0 NE 1 MW 2 S 3 W',
              'renter': '1 if not owner (renting or other arrangement)', 'veteran': '1 if veteran or currently serving'},
        '16-17 year-olds': 'CES samples 18+. For 16-17 use the 18-24 row (all age dummies 0), and for model B use the '
                           "parents' household income; marital=never married, veteran=0.",
    },
    'grid_A': 'Model A evaluated on all 300 cells; p[i] row order: i = ((race*2 + sex)*5 + age)*5 + edu with the adult age '
              'index 0..4 (= sim age index 1..5). Each row sums to 1 over classes.',
    'recommended_for_sim': 'Convenience table: for each attribute, lean = lean_main.coef_centered (partial) and '
                           'lean_single_centered, rho = turnout_ratio_main.rho_norm_calibrated.',
    'caveats': ['CES is an opt-in online panel weighted to the adult population; validated turnout (0.605 among citizens) '
                'is below actual (~0.64) partly because unmatched registrants count as non-voters.',
                'Income: CES asks FAMILY income in brackets that do not match ours; 20-30k and 70-80k brackets were split '
                'between neighbouring buckets at random (50/50, seeded).',
                'Work: CES asks industry, not occupation; categories are industry groups for the employed, not the '
                'simulator occupation classes.',
                'Standard errors ignore the weighting design effect (~1.5-2x variance); coefficients with |coef|<2 se are noise.',
                'Partial coefficients for strongly overlapping categories (religion, born-again, attendance) split a shared '
                'religious-conservatism effect; their SUM for typical combinations is better determined than each one.'],
}


def recommended(res):
    rec = {}
    for a in MAIN + MEDIA_ATTRS:
        src = 'main' if a in MAIN else 'main_plus_media'
        L, S = res[f'lean_{src}'][a], res['lean_single'][a]
        sh = np.array(L['share_in_fit_sample'])
        sc = np.array(S['coef'])
        rec[a] = {'categories': L['categories'], 'lean_partial': L['coef_centered'],
                  'lean_single': np.round(sc - (sh * sc).sum(), 3).tolist(),
                  'rho': res[f'turnout_ratio_{src}'][a]['rho_norm_calibrated']}
    return rec


def main():
    src, dst = sys.argv[1], sys.argv[2]
    o = recode(src)
    res, v, t = run_regressions(o)
    cond = fit_conditionals(o)
    out = {'schema': SCHEMA, 'categories': CATS, 'samples': res.pop('samples'),
           'recommended_for_sim': recommended(res)}
    out.update(res)
    out['conditional_models'] = cond
    out['grid_A'] = grid_tables(cond)
    with open(dst, 'w') as f:
        json.dump(out, f, indent=1)
    print('wrote', dst)


if __name__ == '__main__':
    main()
