"""Assemble data/research/iq_top100_params.json from:
  - GSS Wordsum results (gss_wordsum.py output)
  - IPEDS top-100 completions (ipeds_top100.py output)
  - the simulator's national education-by-age shares (public/data/states.bin)
Usage: python3 -I scripts/research/build_iq_top100_params.py <gss_results.json> <ipeds_top100.json> <out.json>
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from iq_threshold_model import table  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FIPS = {'01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC', '12': 'FL',
        '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY', '22': 'LA', '23': 'ME',
        '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT', '31': 'NE', '32': 'NV', '33': 'NH',
        '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH', '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI',
        '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT', '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI',
        '56': 'WY', '72': 'PR'}
AGES = ['16-17', '18-24', '25-34', '35-44', '45-64', '65+']


def census_cells():
    m = json.load(open(os.path.join(ROOT, 'public/data/states.json')))
    b = np.fromfile(os.path.join(ROOT, 'public/data/states.bin'), dtype='<f4')
    cells = {}
    for g in range(m['count']):
        cells[m['ids'][g]] = b[g * m['stride']: g * m['stride'] + 360].reshape(6, 2, 6, 5).astype(float)
    return cells


def iq_section(gss, cells):
    tot = sum(cells.values())
    ae = tot.sum(axis=(0, 1))
    shares = ae / ae.sum(1, keepdims=True)
    tabs = {}
    for rho in [0.5, 0.55, 0.6, 0.7]:
        t = {AGES[a]: table(shares[a], rho) for a in range(2, 6)}
        # 18-24: attainment is incomplete. Use 25-34 thresholds (eventual attainment); current "some college"
        # = mixture of eventual some-college + BA (25-34 shares), BA/grad = 25-34 BA/grad values.
        t25 = table(shares[2], rho); s25 = shares[2]
        wsc = s25[2] / (s25[2] + s25[3])
        mu = wsc * t25[2][0] + (1 - wsc) * t25[3][0]
        var = wsc * (t25[2][1] ** 2 + (t25[2][0] - mu) ** 2) + (1 - wsc) * (t25[3][1] ** 2 + (t25[3][0] - mu) ** 2)
        t['18-24'] = [t25[0], t25[1], (round(mu, 1), round(var ** 0.5, 1)), t25[3], t25[4]]
        t['16-17'] = [(100.0, 15.0)] * 5
        tabs[str(rho)] = {a: t[a] for a in AGES}
    reg = gss['regressions']
    return {
        'scale': 'Age-normed (deviation) IQ: mean 100, SD 15 within each age cohort of the U.S. population. Not race-specific.',
        'model': {
            'description': 'Latent-threshold (bivariate-normal) model. IQ = 100 + 15 Z; latent schooling propensity S ~ N(0,1) with '
                           'corr(Z,S) = rho. Within an age band, education category k is S between thresholds implied by that '
                           "band's national education shares (simulator Census data). IQ | k is approximately normal with "
                           'mean = 100 + 15 rho E[S|k] and sd = 15 sqrt(1 - rho^2 + rho^2 Var[S|k]). Because thresholds differ by '
                           'cohort, the same degree implies a higher mean IQ in cohorts where it was rarer.',
            'rho_central': 0.55, 'rho_range': [0.5, 0.65],
            'rho_basis': 'Strenze (2007) meta-analysis r(IQ, education) = .56 for longitudinal studies; WAIS-R/III/IV standardization '
                         'samples: standardized beta of 5-level education on FSIQ .46-.61 (ages 20-74, Kaufman et al. 2016); GSS '
                         'Wordsum vs 5-level degree r = .42 observed (computed here), ~.50 after correcting for Wordsum reliability.',
            'eighteen_to_24': 'Attainment incomplete; uses 25-34 thresholds; "some college" = mixture of eventual some-college and BA.',
            'sixteen_17': 'N(100, 15): still in school, no attainment information.',
            'sex': 'No adjustment (WAIS male-female FSIQ differences trivial, standardized beta .06-.10; GSS Wordsum female +0.03 SD).',
            'income_adjustment': {
                'formula': 'IQ | edu, age, income ~ N(mu_ka + 15*gamma*u, sd_ka^2 - (15*gamma)^2), u = z-score of log household income '
                           'within the (education, age) cell (mean 0, sd 1 within cell).',
                'gamma': 0.2, 'gamma_range': [0.1, 0.25],
                'basis': 'GSS 2010-2024 (computed): Wordsum on degree + age + sex + z(log real family income): +0.16 Wordsum SD per SD log income; '
                         'divided by Wordsum-g loading (~0.75) gives ~0.2 IQ SD (3 points). Strenze (2007) r(IQ, income) = .20 overall.'},
        },
        'tables_mean_sd_by_rho': {'order': 'per age band: list over education [<HS, HS/GED, some college/associate, BA, graduate] of [mean, sd]',
                                  **tabs},
        'current_sim_for_comparison': {'means': [87, 95, 100, 107, 113], 'sd': 12},
        'gss_wordsum_by_degree_computed': gss['wordsum_z_by_degree_age'],
        'gss_note': 'GSS degree "high school" includes some college without a degree. Wordsum is a 10-item vocabulary test '
                    '(reliability ~.7, correlation with full-scale IQ ~.7) and is NOT age-normed (vocabulary rises with age).',
        'turnout_effect': {
            'logodds_per_IQ_SD_net_of_cell_and_income': 0.25, 'range': [0.1, 0.4],
            'approx_rho_per_SD_at_p0_0_64': round(float(1 / (1 + np.exp(-(np.log(.64 / .36) + .25))) / .64), 3),
            'basis': {'gss_computed': reg['turnout_full'], 'gss_computed_2016_2020': reg['turnout_full_2016_2020'],
                      'gss_computed_without_education_controls': reg['turnout_z_only_plus_demog'],
                      'literature': 'Deary, Batty & Gale (2008, Intelligence 36:548-555; BCS70): +38% prevalence of voting in 2001 per SD '
                                    'of age-10 IQ before adjustment; attenuated by education/social class. Denny & Doyle (2008, BJPolS '
                                    '38:291-310; NCDS): ability a significant turnout determinant net of education. Aaroe et al. '
                                    '(2021, Nature Human Behaviour): conscription IQ predicts turnout in Denmark.'}},
        'lean_effect': {
            'D_logodds_per_IQ_SD_net_of_cell_and_income': 0.25, 'range': [0.0, 0.45],
            'basis': {'gss_computed_2016_2020': reg['dem_full_2016_2020'], 'gss_computed_white_nh_2016_2020': reg['dem_full_white_nh_2016_2020'],
                      'gss_computed_2008_2020_with_trump_era_interaction': reg['dem_full_trump_interaction'],
                      'literature': 'Carl (2014, Intelligence 47:3-9): small Republican advantage in GSS Wordsum, largely explained by SES. '
                                    'Ganzach (2016, Intelligence): no meaningful party-ID difference. Ganzach, Hanoch & Choma (2019, SPPS): '
                                    'ANES Wordsum negatively predicts Trump support/vote in 2016 but not Romney in 2012. Edwards et al. (2024, '
                                    'Intelligence 104): within-family IQ/cognitive PGS predict more liberal beliefs.'},
            'note': 'Effect is era-specific: ~0 before 2016 (GSS z coef 0.06 +/- 0.05 for 2008/2012) and ~0.3 per Wordsum SD in 2016/2020 '
                    'net of degree and income. 2024 assumed similar to 2016/2020 (education realignment persisted).'},
        'how_to_apply': 'For each cell (and income), IQ ~ N(mu, sd). A filter [lo, hi] keeps fraction Phi((hi-mu)/sd) - Phi((lo-mu)/sd). '
                        'The kept group has mean IQ m_kept; apply lean += b_lean*(m_kept - mu)/15 and turnout logit += b_turn*(m_kept - mu)/15 '
                        '(first-order; integrate over the truncated normal for precision).',
    }


def top100_section(ip, cells):
    by = {int(k): v for k, v in ip['by_year'].items()}
    race = {int(k): v for k, v in ip['by_race'].items()}
    # resident-only adjustment factor (int'l students mostly leave): ratio of resident-only to all-student share, 2010-2023 mean
    adjb = np.mean([race[y]['ba_resident_only_top100'] / by[y]['ba_share_top100'] for y in race])
    adjg = np.mean([race[y]['grad_resident_only_top100'] / by[y]['grad_share_top100'] for y in race])
    FOREIGN_ED_BA, FOREIGN_ED_GRAD = 0.93, 0.88   # assumed share of BA / grad holders educated in the U.S.

    def ba(ys):
        return float(np.mean([by[y]['ba_share_top100'] for y in ys])) * adjb * FOREIGN_ED_BA

    def gr(ys):
        return float(np.mean([by[y]['grad_share_top100'] for y in ys])) * adjg * FOREIGN_ED_GRAD
    cohorts = {'18-24': [2023], '25-34': [2015, 2019], '35-44': [2005, 2010], '45-64': [1985, 1990, 1995, 2000], '65+': [1985]}
    ba_share = {a: round(ba(ys), 3) for a, ys in cohorts.items()}
    BA_LIFT, CORR = 1.3, 0.85
    grad_cohorts = {'18-24': [2023], '25-34': [2019, 2023], '35-44': [2010, 2015], '45-64': [1990, 1995, 2000, 2005], '65+': [1985, 1990]}
    grad_any = {}
    grad_only = {}
    for a, ys in grad_cohorts.items():
        g = gr(ys)
        b = min(ba_share[a] * BA_LIFT, 0.9)
        grad_only[a] = round(g, 3)
        grad_any[a] = round(g + b * (1 - g) * CORR, 3)
    # race/sex multipliers (US residents, 2015-2023 BA)
    rm = {}
    for lab, col in [('White non-Hispanic', 'White'), ('Black', 'Black'), ('Hispanic', 'Hispanic'), ('Asian', 'Asian'),
                     ('Native American', 'American Indian/Alaska Native'), ('Other/Multiracial', 'Two or more')]:
        rm[lab] = round(float(np.mean([race[y][f'ba_{col}'] / race[y]['ba_resident_only_top100'] for y in [2015, 2019, 2023]])), 2)
    sm = {'Male': round(float(np.mean([by[y]['ba_share_top100_men'] / by[y]['ba_share_top100'] for y in by])), 3),
          'Female': round(float(np.mean([by[y]['ba_share_top100_women'] / by[y]['ba_share_top100'] for y in by])), 3)}
    # state multiplier
    prod = {k: v['top100_share_of_ba_conferred_in_state'] for k, v in ip['by_state_2019_2023'].items()}
    nat_prod = sum(v['ba_conferred'] * v['top100_share_of_ba_conferred_in_state'] for v in ip['by_state_2019_2023'].values()) / \
        sum(v['ba_conferred'] for v in ip['by_state_2019_2023'].values())
    gr_ratio, babase = {}, {}
    for fips, c in cells.items():
        adult = c[:, :, 2:, :].sum(axis=(0, 1, 2))
        gr_ratio[fips] = adult[4] / (adult[3] + adult[4]); babase[fips] = adult[3] + adult[4]
    natg = sum(gr_ratio[f] * babase[f] for f in cells) / sum(babase.values())
    raw = {f: min((0.65 + 0.35 * prod.get(FIPS[f], 0) / nat_prod) * (gr_ratio[f] / natg) ** 1.5, 3.0) for f in cells if f in FIPS}
    norm = sum(raw[f] * babase[f] for f in raw) / sum(babase[f] for f in raw)
    state_mult = {FIPS[f]: round(raw[f] / norm, 3) for f in sorted(raw)}
    return {
        'definition': 'Attended/graduated from one of the ~104 institutions in the U.S. News 2026 Best National Universities top 100 '
                      '(ties). Ranks 1-50 verified against a published 2026 list; ranks 51-105 compiled from memory (approximate). '
                      'List: scripts/research/top100_list.py.',
        'ipeds_computed': {'by_year': ip['by_year'], 'by_race_resident': ip['by_race'],
                           'note': 'Share of degrees conferred (first majors) by the top-100 institutions among ALL U.S. institutions. '
                                   'Sensitivity: dropping the 14 least-certain members lowers shares by ~2 points; top-50 alone is ~half.'},
        'adjustments': {'resident_only_factor_ba': round(float(adjb), 3), 'resident_only_factor_grad': round(float(adjg), 3),
                        'us_educated_share_assumed_ba': FOREIGN_ED_BA, 'us_educated_share_assumed_grad': FOREIGN_ED_GRAD,
                        'note': 'International students (45% of top-100 grad degrees) mostly leave; foreign-educated immigrants '
                                'hold degrees from no U.S. school. U.S.-educated shares are assumptions (ACS/NSCG suggest ~7% of BA '
                                'and ~12% of graduate holders earned their highest degree abroad; not verified here).'},
        'p_top100_given_bachelors_by_age': ba_share,
        'p_any_top100_degree_given_graduate_by_age': grad_any,
        'p_graduate_degree_from_top100_by_age': grad_only,
        'graduate_formula': f'P(any) = g + b*(1-g)*{CORR}, g = top-100 share of graduate degrees (adjusted), b = {BA_LIFT} x '
                            "BA share (grad-degree holders are likelier to hold elite BAs; assumption). Use P(graduate from top-100) "
                            "alone if the filter means 'highest degree from a top-100 university'.",
        'race_multiplier_vs_resident_average': rm,
        'race_multiplier_note': 'From IPEDS 2015-2023 BA conferrals. Apply to U.S.-educated holders; the Asian multiplier '
                                '(~2) should be applied only to U.S.-educated Asian adults (foreign-educated immigrants get ~0). '
                                'Renormalise so the national share by age is preserved.',
        'sex_multiplier': sm,
        'state_multiplier': state_mult,
        'state_model': 'm_s = min(3, (0.65 + 0.35*prod_s/prod_US) * (gradshare_s/gradshare_US)^1.5), normalised to BA-holder-weighted mean 1. '
                       'prod_s = top-100 share of BAs conferred in state s (IPEDS 2019+2023); gradshare = graduate / (BA+grad) among '
                       'adults 25+ (simulator Census data), a proxy for elite-graduate in-migration to high-skill metros. The 0.35 '
                       'in-state-production weight and the 1.5 exponent are ASSUMPTIONS (no public alumni-residence data by state was '
                       'found; Chetty, Deming & Friedman 2023 document Ivy-Plus graduates concentrating in a few metros). Cap P at 0.6.',
        'lean': {'D_logodds_vs_other_BA_same_cell': {'18-44': 0.35, '45-64': 0.25, '65+': 0.12}, 'range': [0.1, 0.6],
                 'basis': 'No U.S. probability survey with vote and college identity was found (CES/GSS/ANES do not record the '
                          'college). Firoozi (2026 version, "Education and Partisanship"; RD on UC admissions): each year at a highly '
                          'selective UC lowers Republican registration 2-3 pp (=> ~10 pp over 4 years, mostly to non-partisan). Acton, '
                          'Cook & Ugalde (2025, CIRP freshmen): liberal identification 52.3% at top-SAT-quintile colleges vs 34.6% '
                          'elsewhere in 2019, but only 25.0% vs 21.3% in 1982 -> cohort gradient. The top-100 includes many large '
                          'flagships (Texas A&M, Purdue, Clemson, Auburn, Baylor...), diluting the elite effect; an elite (top-25) '
                          'subset would warrant ~+0.6.'},
        'rho': {'turnout_ratio_vs_other_BA_same_cell': 1.05, 'range': [1.0, 1.12],
                'basis': 'Assumption: selective-college graduates vote at higher rates (Bell et al. 2024 find colleges raise '
                         'post-college voting; Tufts NSLVE campus voting rates are highest at selective privates), net of degree level '
                         'the gap is modest.'},
    }


def main():
    gss = json.load(open(sys.argv[1]))
    ip = json.load(open(sys.argv[2]))
    cells = census_cells()
    out = {
        'schema': {
            'iq': 'P(IQ | education, age[, income]) tables, turnout and lean effects. Numbers marked computed come from GSS/IPEDS '
                  'microdata processed by scripts in scripts/research/; literature values are cited in REPORT.md.',
            'top100': 'Shares of degree holders who attended a U.S. News top-100 national university, by age, with race/sex/state '
                      'multipliers, and proposed lean/rho.',
            'age_bands': AGES,
            'education_order': ['<HS', 'HS/GED', 'Some college/associate', "Bachelor's", 'Graduate'],
        },
        'iq': iq_section(gss, cells),
        'top100': top100_section(ip, cells),
    }
    with open(sys.argv[3], 'w') as fh:
        json.dump(out, fh, indent=1)
    print(json.dumps({k: out['top100'][k] for k in ['p_top100_given_bachelors_by_age', 'p_any_top100_degree_given_graduate_by_age',
                                                   'p_graduate_degree_from_top100_by_age', 'race_multiplier_vs_resident_average',
                                                   'sex_multiplier', 'adjustments']}, indent=1))
    print(json.dumps(out['iq']['tables_mean_sd_by_rho']['0.55']))
    print(json.dumps(out['top100']['state_multiplier']))


if __name__ == '__main__':
    main()
