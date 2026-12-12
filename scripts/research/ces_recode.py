"""Recode the CES 2024 Common Content (Harvard Dataverse doi:10.7910/DVN/X11EP6, file
CCES24_Common_OUTPUT_vv_topost_final.csv, datafile id 12050325) into the voter-sim categories.

Codes below were checked against the CES 2024 guide (CES_2024_GUIDE_vv.pdf, datafile 12050326)
by matching frequency counts. Run with `python3 -I`. Input path is argv[1].
"""
import numpy as np
import pandas as pd

USECOLS = (
    'caseid tookpost commonweight commonpostweight vvweight_post birthyr gender4 educ race hispanic cit1 '
    'inputstate region CC24_410 CC24_364a urbancity child18 employ pew_bornagain pew_churatd religpew '
    'marstat union unionhh ownhome newsint faminc_new milstat_1 milstat_2 milstat_3 milstat_4 milstat_5 '
    'healthins_6 industry sexuality transgender gunown TS_g2024 investor CC24_300_1 CC24_300b_5'
).split()

# ---- category labels (index = code used in the recoded frame) ------------------------------
CATS = {
    'race': ['White non-Hispanic', 'Black', 'Hispanic', 'Asian', 'Native American', 'Other/Multiracial'],
    'sex': ['Male', 'Female'],
    'age': ['18-24', '25-34', '35-44', '45-64', '65+'],          # sim age index = this + 1
    'edu': ['<HS', 'HS/GED', 'Some college/associate', "Bachelor's", 'Graduate'],
    'region': ['Northeast', 'Midwest', 'South', 'West'],
    # ---- Census-mappable attributes
    'income': ['Under $25k', '$25-50k', '$50-75k', '$75-100k', '$100-150k', '$150-200k', '$200k+', 'Refused'],
    'homeowner': ['Owns home', 'Rents', 'Other arrangement'],
    'marital': ['Never married', 'Married', 'Divorced / separated', 'Widowed'],
    'veteran': ['Not a veteran', 'Veteran or active duty (self)'],
    'insurance': ['Insured', 'Uninsured'],
    'work': ['Employed: professional/business/info/finance', 'Employed: agriculture/mining/utilities/construction',
             'Employed: manufacturing', 'Employed: transport/warehousing/wholesale', 'Employed: retail',
             'Employed: leisure/hospitality/other services', 'Employed: health care/social assistance',
             'Employed: educational services', 'Employed: government (federal/state/local)',
             'Unemployed / laid off', 'Retired', 'Permanently disabled', 'Homemaker', 'Student', 'Other not working'],
    'parent': ['Not parent/guardian of child <18', 'Parent/guardian of child <18'],
    # ---- non-Census attributes
    'religion': ['Protestant', 'Roman Catholic', 'Mormon (LDS)', 'Orthodox Christian', 'Jewish', 'Muslim',
                 'Other religion (Buddhist/Hindu/something else)', 'Atheist / agnostic', 'Nothing in particular'],
    'bornagain': ['Not born-again/evangelical', 'Born-again/evangelical'],
    'evang': ['Not born-again', 'Born-again (white non-Hispanic)', 'Born-again (not white non-Hispanic)'],
    'attend': ['Weekly or more', 'Monthly / a few times a month', 'A few times a year / seldom', 'Never'],
    'gun': ['Personally owns a gun', 'Someone else in household owns a gun', 'No gun in household', 'Not sure'],
    'union': ['Current union member in household (self or other)', 'Former member only (self or household)', 'Never'],
    'lgbt': ['Straight and not transgender', 'LGBT (gay, lesbian, bisexual, other, or transgender)', 'Prefer not to say'],
    'milhh': ['No family military service', 'Immediate family member serves/served (respondent not a veteran)'],
    'urban': ['City', 'Suburb', 'Town', 'Rural area'],
    'investor': ['Owns stocks/mutual funds', 'No stock investments'],
    'newsint': ['Follows politics most of the time', 'Some of the time', 'Only now and then / hardly at all'],
    'socmedia': ['Used social media in past 24h', 'Did not'],
    'foxnews': ['Did not watch Fox News in past 24h', 'Watched Fox News in past 24h'],
}

STATE_FIPS_TO_REGION = None  # CES provides `region` directly


def recode(path):
    d = pd.read_csv(path, usecols=USECOLS, low_memory=False)
    o = pd.DataFrame({'caseid': d.caseid})
    o['tookpost'] = d.tookpost.eq(2)  # 2 = took post-election wave (1 = did not)
    for w in ['commonweight', 'commonpostweight', 'vvweight_post']:
        o[w] = pd.to_numeric(d[w], errors='coerce')
    # race (Census convention: any Hispanic origin -> Hispanic). CES race codes: 1 White 2 Black 3 Hispanic
    # 4 Asian 5 Native American 6 Two or more 7 Other 8 Middle Eastern (MENA -> White, as in Census 2020 race).
    hisp = d.hispanic.eq(1) | d.race.eq(3)
    r = d.race.map({1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 5, 8: 0})
    r[hisp] = 2
    o['race'] = r.astype(int)
    o['sex'] = d.gender4.map({1: 0, 2: 1})  # non-binary/other -> NaN (0.9% of sample), dropped from models
    age = 2024 - d.birthyr
    o['agey'] = age
    o['age'] = pd.cut(age, [17, 24, 34, 44, 64, 200], labels=False)
    o['edu'] = d.educ.map({1: 0, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4})
    o['region'] = d.region - 1
    o['state'] = d.inputstate
    o['citizen'] = d.cit1.eq(1)
    # 2024 validated turnout: voted if TS_g2024 in 1..6; matched non-voter (7) or unmatched (NaN) = non-voter
    o['voted'] = d.TS_g2024.between(1, 6).astype(int)
    # presidential vote (post wave CC24_410: 1 Harris 2 Trump); fall back to pre-wave early-vote report
    pv = d.CC24_410.copy()
    pv = pv.where(pv.notna(), d.CC24_364a)
    o['harris'] = pv.map({1: 1, 2: 0})
    # ---- income: faminc_new 1 <10k 2 10-20 3 20-30 4 30-40 5 40-50 6 50-60 7 60-70 8 70-80 9 80-100
    # 10 100-120 11 120-150 12 150-200 13 200-250 14 250-350 15 350-500 16 500+ 97 refused.
    # Brackets straddling our cut points (20-30k, 70-80k) are split at random 50/50 (seeded).
    rng = np.random.default_rng(20241105)
    u = rng.random(len(d)) < 0.5
    f = d.faminc_new
    inc = pd.Series(np.nan, index=d.index)
    inc[f.isin([1, 2])] = 0
    inc[f.eq(3)] = np.where(u[f.eq(3).values], 0, 1)
    inc[f.isin([4, 5])] = 1
    inc[f.isin([6, 7])] = 2
    inc[f.eq(8)] = np.where(u[f.eq(8).values], 2, 3)
    inc[f.eq(9)] = 3
    inc[f.isin([10, 11])] = 4
    inc[f.eq(12)] = 5
    inc[f.isin([13, 14, 15, 16])] = 6
    inc[f.eq(97) | f.isna()] = 7
    o['income'] = inc.astype(int)
    o['homeowner'] = d.ownhome.map({1: 0, 2: 1, 3: 2}).fillna(2)
    # marstat 1 married 2 separated 3 divorced 4 widowed 5 never 6 domestic partnership (-> never married, as ACS legal status)
    o['marital'] = d.marstat.map({1: 1, 2: 2, 3: 2, 4: 3, 5: 0, 6: 0}).fillna(0)
    # milstat_1 = currently serving, _3 = served previously (self); _2/_4 family current/previous
    vet = d.milstat_1.eq(1) | d.milstat_3.eq(1)
    o['veteran'] = vet.astype(int)
    o['milhh'] = ((d.milstat_2.eq(1) | d.milstat_4.eq(1)) & ~vet).astype(int)
    o['insurance'] = d.healthins_6.eq(1).astype(int)
    # employ 1 FT 2 PT 3 temp laid off 4 unemployed 5 retired 6 perm disabled 7 homemaker 8 student 9 other
    # industry 1 Agri 2 Mining 3 Utilities 4 Construction 5 Manufacturing 6 Prof&business 7 Educational
    # 8 Health care 9 Leisure&hosp 10 Other services 11 Wholesale 12 Retail 13 Transport 14 Information
    # 15 Financial 16 Federal govt 17 State&local govt
    indg = d.industry.map({1: 1, 2: 1, 3: 1, 4: 1, 5: 2, 6: 0, 7: 7, 8: 6, 9: 5, 10: 5, 11: 3, 12: 4, 13: 3,
                           14: 0, 15: 0, 16: 8, 17: 8}).fillna(0)
    emp = d.employ
    work = pd.Series(14, index=d.index)
    work[emp.isin([1, 2])] = indg[emp.isin([1, 2])]
    work[emp.isin([3, 4])] = 9
    work[emp.eq(5)] = 10
    work[emp.eq(6)] = 11
    work[emp.eq(7)] = 12
    work[emp.eq(8)] = 13
    o['work'] = work.astype(int)
    o['parent'] = d.child18.eq(1).astype(int)
    # religpew 1 Prot 2 Cath 3 Mormon 4 Orthodox 5 Jewish 6 Muslim 7 Buddhist 8 Hindu 9 Atheist 10 Agnostic
    # 11 Nothing in particular 12 Something else
    o['religion'] = d.religpew.map({1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 6, 9: 7, 10: 7, 11: 8, 12: 6}).fillna(8)
    ba = d.pew_bornagain.eq(1)
    o['bornagain'] = ba.astype(int)
    o['evang'] = np.where(~ba, 0, np.where(o.race.eq(0), 1, 2))
    # pew_churatd 1 >weekly 2 weekly 3 1-2/month 4 few/year 5 seldom 6 never 7 don't know
    o['attend'] = d.pew_churatd.map({1: 0, 2: 0, 3: 1, 4: 2, 5: 2, 6: 3, 7: 2}).fillna(2)
    # gunown 1 personally 2 someone in hh 3 no one 8 not sure (post wave)
    o['gun'] = d.gunown.map({1: 0, 2: 1, 3: 2, 8: 3})
    # union 1 current 2 former 3 never; unionhh 1 current 2 former 3 never 4 not sure
    cur = d.union.eq(1) | d.unionhh.eq(1)
    former = (d.union.eq(2) | d.unionhh.eq(2)) & ~cur
    o['union'] = np.where(cur, 0, np.where(former, 1, 2))
    # sexuality 1 straight 2 lesbian 3 gay man 4 bisexual 5 other 6 prefer not; transgender 1 yes 2 no 3 pnts
    lg = d.sexuality.isin([2, 3, 4, 5]) | d.transgender.eq(1)
    pn = d.sexuality.eq(6) & ~lg
    o['lgbt'] = np.where(lg, 1, np.where(pn, 2, 0))
    # urbancity 1 city 2 suburb 3 town 4 rural 5 other (-> town, n=370)
    o['urban'] = d.urbancity.map({1: 0, 2: 1, 3: 2, 4: 3, 5: 2}).fillna(1)
    o['investor'] = d.investor.map({1: 0, 2: 1}).fillna(1)
    o['newsint'] = d.newsint.map({1: 0, 2: 1, 3: 2, 4: 2, 7: 2}).fillna(2)
    o['socmedia'] = d.CC24_300_1.map({1: 0, 2: 1}).fillna(1)
    o['foxnews'] = d.CC24_300b_5.eq(1).astype(int)
    for c in CATS:
        if c in o and c not in ('sex', 'age', 'edu', 'gun'):
            o[c] = o[c].astype(int)
    return o
