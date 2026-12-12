# Research report: CES 2024 attribute effects, IQ model, top-100 university model

Written 2026-12-12 for voter-sim. Everything labelled **[computed]** was calculated from microdata by the scripts in
`scripts/research/`. **[lit]** means a published figure I read in the source (or its abstract). **[memory]** means a
figure I recall but could not open the source to check. **[assumption]** is a modelling choice.

Files:
- `data/research/ces2024_params.json`: CES lean/turnout coefficients, conditional-distribution models and grid tables. The schema is under the `schema` key.
- `data/research/iq_top100_params.json`: IQ and top-100 parameters, with a `schema` key.
- Scripts: `ces_recode.py` and `ces2024_analysis.py` (CES), `gss_wordsum.py` (GSS), `iq_threshold_model.py`, `ipeds_top100.py` with `top100_list.py` (IPEDS), and `build_iq_top100_params.py`.

How to reproduce. Downloads go to the scratchpad and are not committed. Run every script with `python3 -I`.
- CES 2024: Harvard Dataverse doi:10.7910/DVN/X11EP6, file `CCES24_Common_OUTPUT_vv_topost_final.csv` (datafile 12050325; guide 12050326).
- GSS: `gss.norc.org/.../GSS_stata.zip` (gss7224_r3a).
- IPEDS: `nces.ed.gov/ipeds/datacenter/data/{C1985_CIP,C8990CIP,C9495_A,C2000_A,C2005_A,C2010_A,C2015_A,C2019_A,C2023_A,HD2023}.zip`.

---

## Part 1: CES 2024 Common Content (60,000 respondents, TargetSmart vote validation) [computed]

**Samples**
- Vote model: post-wave respondents with a validated 2024 general-election vote who reported voting for Harris or Trump.
  - n = 31,642, weighted by `vvweight_post`.
  - Harris two-party share comes out at 48.9%. The actual figure was 49.2%.
- Turnout model: citizens who took the post wave, n = 48,553, weighted by `commonpostweight`.
  - Validated turnout is 60.5%. The actual VEP turnout was about 64%; part of the gap is that respondents with no voter-file match count as non-voters.

**Regression specification**
- One weighted logit per outcome.
- Cell controls: all main effects plus all two-way interactions of race(6) × sex(2) × age(5 adult bands) × education(5). This includes white × college.
- State fixed effects.
- All attributes entered jointly. The "main" attribute set is:
  - Census-mappable: income, homeowner, marital status, veteran, uninsured, work (employment status × industry), parent of a child under 18.
  - Non-Census: religion, born-again (split white / non-white), attendance, gun in household, union household, LGBT, military family, urbanicity, stock ownership.
- Media items (news interest, social media, Fox News) go into a separate model because they are largely *consequences* of partisanship.
- Adding the attributes raises the pseudo-R² of the vote model from 0.13 (cells + state only) to 0.35.

**Columns in the tables below**
- **Lean partial**: coefficient on Harris log-odds from the joint model, relative to the reference category. The SE is HC0 and ignores the design effect, so read it as a lower bound; multiply by about 1.3–1.4.
- **Lean single**: cell + state controls plus this one attribute only.
- **Turnout partial**: validated-turnout log-odds coefficient.
- **rho**: average-marginal turnout ratio from the joint model, with the intercept shifted so overall turnout is 0.64, normalised so the population mean is 1. This plugs directly into the simulator's `rho`.
- **Raw**: weighted Harris two-party share in the category, with no controls.

**Which lean to use**
- Use **lean partial** if attributes are imputed jointly on the same PUMS records.
- Use **lean single** if the simulator applies an attribute on its own; it absorbs the effects of correlated attributes.
- The JSON key `recommended_for_sim` lists both, centred, along with rho.

**income** (ref: $50-75k)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Under $25k | +0.03 (0.10) | +0.19 | -0.21 (0.08) | 0.93 | 0.521 |
| $25-50k | +0.10 (0.08) | +0.22 | -0.06 (0.07) | 0.97 | 0.503 |
| $50-75k | 0 | 0 | 0 | 0.98 | 0.461 |
| $75-100k | -0.01 (0.08) | -0.07 | +0.18 (0.08) | 1.03 | 0.456 |
| $100-150k | -0.01 (0.08) | -0.03 | +0.23 (0.08) | 1.04 | 0.487 |
| $150-200k | -0.07 (0.10) | -0.07 | +0.28 (0.11) | 1.06 | 0.507 |
| $200k+ | +0.14 (0.11) | +0.21 | +0.33 (0.11) | 1.07 | 0.594 |
| Refused | -0.13 (0.09) | -0.18 | +0.27 (0.11) | 1.05 | 0.438 |

**homeowner** (ref: Owns home)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Owns home | 0 | 0 | 0 | 1.01 | 0.432 |
| Rents | -0.01 (0.06) | +0.38 | -0.20 (0.06) | 0.96 | 0.593 |
| Other arrangement | +0.09 (0.12) | +0.36 | +0.27 (0.17) | 1.08 | 0.59 |

**marital** (ref: Married)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Never married | +0.14 (0.07) | +0.79 | -0.27 (0.06) | 0.96 | 0.643 |
| Married | 0 | 0 | 0 | 1.04 | 0.401 |
| Divorced / separated | +0.13 (0.07) | +0.36 | -0.30 (0.07) | 0.96 | 0.494 |
| Widowed | +0.16 (0.09) | +0.20 | -0.19 (0.10) | 0.99 | 0.425 |

**veteran** (ref: Not a veteran)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Not a veteran | 0 | 0 | 0 | 0.99 | 0.51 |
| Veteran or active duty (self) | -0.41 (0.07) | -0.63 | +0.17 (0.08) | 1.04 | 0.312 |

**insurance** (ref: Insured)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Insured | 0 | 0 | 0 | 1.01 | 0.491 |
| Uninsured | -0.31 (0.14) | -0.08 | -0.35 (0.10) | 0.91 | 0.451 |

**work** (ref: Employed: professional/business/info/finance)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Employed: professional/business/info/finance | 0 | 0 | 0 | 0.94 | 0.552 |
| Employed: agriculture/mining/utilities/construction | -0.42 (0.16) | -0.71 | -0.23 (0.14) | 0.88 | 0.322 |
| Employed: manufacturing | -0.42 (0.13) | -0.45 | +0.03 (0.13) | 0.95 | 0.385 |
| Employed: transport/warehousing/wholesale | -0.07 (0.16) | -0.40 | +0.35 (0.14) | 1.03 | 0.405 |
| Employed: retail | -0.28 (0.14) | -0.20 | +0.16 (0.13) | 0.98 | 0.436 |
| Employed: leisure/hospitality/other services | -0.01 (0.11) | +0.07 | +0.28 (0.10) | 1.01 | 0.544 |
| Employed: health care/social assistance | -0.10 (0.13) | -0.12 | +0.44 (0.12) | 1.06 | 0.549 |
| Employed: educational services | +0.17 (0.10) | +0.03 | +0.55 (0.12) | 1.08 | 0.593 |
| Employed: government (federal/state/local) | -0.04 (0.12) | -0.05 | +0.41 (0.13) | 1.05 | 0.548 |
| Unemployed / laid off | -0.14 (0.15) | +0.02 | -0.05 (0.12) | 0.93 | 0.568 |
| Retired | +0.12 (0.09) | -0.00 | +0.25 (0.09) | 1.01 | 0.424 |
| Permanently disabled | +0.06 (0.12) | +0.09 | +0.38 (0.12) | 1.04 | 0.498 |
| Homemaker | -0.23 (0.12) | -0.50 | +0.28 (0.12) | 1.01 | 0.392 |
| Student | +0.01 (0.24) | +0.40 | +0.43 (0.18) | 1.05 | 0.691 |
| Other not working | +0.02 (0.19) | +0.06 | +0.14 (0.16) | 0.98 | 0.539 |

**parent** (ref: Not parent/guardian of child <18)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Not parent/guardian of child <18 | 0 | 0 | 0 | 1.02 | 0.498 |
| Parent/guardian of child <18 | -0.17 (0.07) | -0.57 | -0.39 (0.07) | 0.92 | 0.451 |

**religion** (ref: Protestant)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Protestant | 0 | 0 | 0 | 1.02 | 0.314 |
| Roman Catholic | -0.31 (0.06) | +0.45 | -0.33 (0.07) | 0.93 | 0.403 |
| Mormon (LDS) | -0.16 (0.21) | +0.08 | -0.17 (0.23) | 0.97 | 0.285 |
| Orthodox Christian | -0.37 (0.27) | +0.34 | -0.42 (0.38) | 0.91 | 0.37 |
| Jewish | +0.32 (0.11) | +1.35 | +0.14 (0.15) | 1.06 | 0.624 |
| Muslim | +0.05 (0.47) | +0.80 | -0.73 (0.29) | 0.82 | 0.673 |
| Other religion (Buddhist/Hindu/something else) | +0.22 (0.09) | +0.66 | -0.11 (0.09) | 0.99 | 0.48 |
| Atheist / agnostic | +1.44 (0.10) | +2.73 | +0.22 (0.09) | 1.08 | 0.845 |
| Nothing in particular | +0.36 (0.07) | +1.39 | -0.13 (0.07) | 0.98 | 0.617 |

**evang** (ref: Not born-again)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Not born-again | 0 | 0 | 0 | 1.00 | 0.611 |
| Born-again (white non-Hispanic) | -1.31 (0.07) | -2.07 | -0.03 (0.07) | 0.99 | 0.127 |
| Born-again (not white non-Hispanic) | -0.96 (0.15) | -1.49 | -0.02 (0.09) | 1.00 | 0.546 |

**attend** (ref: A few times a year / seldom)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Weekly or more | -0.65 (0.07) | -1.19 | +0.03 (0.06) | 1.00 | 0.263 |
| Monthly / a few times a month | -0.03 (0.09) | -0.37 | -0.26 (0.09) | 0.93 | 0.428 |
| A few times a year / seldom | 0 | 0 | 0 | 1.00 | 0.473 |
| Never | +0.28 (0.06) | +1.06 | +0.07 (0.06) | 1.01 | 0.683 |

**gun** (ref: No gun in household)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Personally owns a gun | -1.17 (0.05) | -1.32 | +0.32 (0.06) | 1.06 | 0.276 |
| Someone else in household owns a gun | -0.46 (0.07) | -0.59 | -0.04 (0.08) | 0.97 | 0.472 |
| No gun in household | 0 | 0 | 0 | 0.98 | 0.636 |
| Not sure | -1.77 (0.12) | -1.98 | +0.20 (0.12) | 1.03 | 0.191 |

**union** (ref: Never)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Current union member in household (self or other) | +0.36 (0.08) | +0.26 | +0.04 (0.08) | 1.00 | 0.588 |
| Former member only (self or household) | +0.23 (0.05) | +0.21 | +0.26 (0.06) | 1.05 | 0.487 |
| Never | 0 | 0 | 0 | 0.99 | 0.473 |

**lgbt** (ref: Straight and not transgender)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Straight and not transgender | 0 | 0 | 0 | 0.99 | 0.439 |
| LGBT (gay, lesbian, bisexual, other, or transgender) | +1.39 (0.11) | +1.97 | +0.32 (0.08) | 1.07 | 0.844 |
| Prefer not to say | +0.83 (0.22) | +0.81 | +0.07 (0.20) | 1.01 | 0.651 |

**milhh** (ref: No family military service)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| No family military service | 0 | 0 | 0 | 0.98 | 0.506 |
| Immediate family member serves/served (respondent not a veteran) | -0.06 (0.05) | +0.01 | +0.21 (0.05) | 1.03 | 0.466 |

**urban** (ref: Suburb)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| City | +0.13 (0.07) | +0.32 | -0.30 (0.06) | 0.94 | 0.63 |
| Suburb | 0 | 0 | 0 | 1.02 | 0.51 |
| Town | -0.04 (0.07) | -0.19 | +0.13 (0.08) | 1.05 | 0.437 |
| Rural area | -0.25 (0.06) | -0.53 | +0.01 (0.06) | 1.02 | 0.324 |

**investor** (ref: No stock investments)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Owns stocks/mutual funds | +0.13 (0.05) | -0.00 | +0.17 (0.05) | 1.03 | 0.49 |
| No stock investments | 0 | 0 | 0 | 0.98 | 0.488 |

**newsint** (ref: Some of the time)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Follows politics most of the time | +0.38 (0.06) | +0.20 | +0.47 (0.06) | 1.11 | 0.491 |
| Some of the time | 0 | 0 | 0 | 0.98 | 0.492 |
| Only now and then / hardly at all | -0.31 (0.09) | -0.27 | -0.62 (0.06) | 0.80 | 0.473 |

**socmedia** (ref: Did not)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Used social media in past 24h | +0.02 (0.06) | +0.17 | +0.10 (0.06) | 1.00 | 0.499 |
| Did not | 0 | 0 | 0 | 0.98 | 0.443 |

**foxnews** (ref: Did not watch Fox News in past 24h)

| Category | Lean partial (se) | Lean single | Turnout partial (se) | rho | Raw Harris 2-party |
|---|---|---|---|---|---|
| Did not watch Fox News in past 24h | 0 | 0 | 0 | 1.02 | 0.571 |
| Watched Fox News in past 24h | -2.35 (0.09) | -2.34 | -0.48 (0.06) | 0.90 | 0.121 |
### Key findings (CES, net of race×sex×age×edu cells and state)

**Religion and guns are the largest non-Census divides**
- White born-again: −1.31 partial (−2.07 single).
- Personal gun owner: −1.17 (−1.32).
- Atheist/agnostic vs Protestant: +1.44 (+2.73).
- LGBT: +1.39 (+1.97).
- Weekly attendance vs seldom: −0.65 (−1.19).
- Non-white born-again: −0.96.
- None of these has much turnout effect, except LGBT (+0.32) and gun owners (+0.32).

**Several current simulator values are too large once other attributes are controlled**
- Income: partial lean is flat (|coef| ≤ 0.14). Even single-attribute, low income is only +0.2. The existing simulator leans of +0.25 for under $25k are about right as *single* effects but should be ~0 as partial ones.
- Homeowner: partial lean is ~0; the single effect for renters is +0.38.
- Marital: never married is +0.14 partial (+0.79 single).
- These Census attributes mostly proxy for age and religiosity.

**Robust partial effects**
- Veteran: −0.41.
- Construction/extraction and manufacturing workers: −0.42.
- Union household (current): +0.36; former: +0.23.
- Rural vs suburban: −0.25.
- Parent of a child under 18: −0.17.
- Uninsured: −0.31, with a large SE.

**Turnout partials (rho)**
- Income: 0.93 for under $25k up to 1.07 for $200k+. This is much flatter than the current 0.72–1.15, which are raw CPS gaps that include the education and age effects already in the cells.
- Renters: 0.96.
- Never married: 0.96.
- Uninsured: 0.91.
- Parent of a child under 18: 0.92.
- Educational services and health-care workers: 1.06–1.08.
- Atheist/agnostic: 1.08.
- Catholic: 0.93.
- Muslim: 0.82.
- City dwellers: 0.94.

**Media items (separate model)**
- Fox News viewers in the past 24 hours: −2.36 lean.
- Following politics "most of the time": +0.37 lean and +0.47 turnout vs "some of the time".
- Hardly following politics: −0.62 turnout.

### Sanity checks vs published figures (Harris share of the two-party vote)

| Group | CES 2024 [computed] | Published |
|---|---|---|
| All validated voters | 48.9% | 49.2% (actual result) |
| White born-again/evangelical | 12.7% (≈87% Trump) | Pew validated voters: 81% Trump among white evangelical Protestants [lit, Pew 2025] |
| Current union household | 58.8% | Exit poll: 53–45 Harris (CBS via Roper) / 54–45 (ABC) [lit] |
| Gun in household | 33.6% | Fox News Voter Analysis: Trump +26 among gun-owner households (~37% Harris) [lit] |
| LGBT | 84.4% | NBC/CBS exit polls: 86% Harris [lit] |
| Rural | 32.4% | Pew validated: rural 69–29 Trump (29.6% two-party) [lit] |
| Weekly+ attenders | 26.3% | Pew: monthly+ attenders 64% Trump [lit] (different cut) |
| Veterans | 31.2% | Exit polls ~ 35–40% [memory] |
| Jewish | 62.4% | Pew/AP ~ 66–79% Harris [memory]; CES Jewish sample known to be more R |
| Unmarried women | 61.2% | Exit polls ~ 60–62% [memory] |

CES "born-again" self-identification is somewhat broader and more Republican than Pew's evangelical-Protestant classification, so the white-evangelical gap may be a little overstated. Otherwise CES tracks published figures within a few points.

### Conditional distributions for imputation [computed]

`conditional_models.<attr>.A` and `.B` are multinomial logits (softmax over all classes, light L2 smoothing). They are fitted on all adults with `commonweight` (`commonpostweight` for gun).
- Model A predictors: race, sex, age, education, plus race×college, age×college and female×college.
- Model B predictors: A plus income bucket (7), marital status (4), renter, Census region (4) and veteran.
- The exact encoding is in `schema.predictor_encoding`.
- `grid_A` gives model-A probabilities on all 300 adult cells.
- 16–17 year-olds: use the 18–24 row; CES has no minors.
- Attributes covered: religion, attend, gun, union, lgbt, milhh, urban, investor, parent, newsint, foxnews, bornagain.
- The white / non-white born-again categories come from bornagain × race.
- In-sample predicted shares match the observed shares to 4 decimals.

### Caveats (CES)

- CES is an opt-in online panel weighted to adults. Validated turnout is below the actual rate, and the attributes are self-reported.
- The income brackets did not match the simulator's buckets. The 20–30k and 70–80k brackets were split 50/50 at random. CES asks *family* income.
- "Work" uses industry, not occupation. The simulator's occupation classes cannot be mapped exactly.
- Partial coefficients of overlapping religious items split a shared effect. Sums for typical profiles are better determined than individual coefficients.
- Non-binary respondents (0.9%) are excluded. MENA respondents are coded White, as in Census 2020 race.

---

## Part 2: IQ model

### Evidence

**(i) IQ by education and age**
- WAIS standardization data (Kaufman, Salthouse, Scheiber & Chen 2016, *J. Psychoeducational Assessment* 34(5):421–441) [lit, read]:
  - Standardized β of 5-level education on FSIQ is .46–.61 for ages 20–74 (WAIS-R/III/IV), with adjusted R² .35–.47 including age and sex.
  - The male–female difference is trivial (β .06–.10).
  - Age × education interactions are null.
- Strenze (2007, *Intelligence* 35:401–426), meta-analysis: r(IQ, education) = .56, r(IQ, income) = .20 [memory of a well-known figure].
- Reynolds, Chastain, Kaufman & McLean (1987), WAIS-R: mean FSIQ 86.4 for ≤8 years of school and 100.1 for 12 years [lit, abstract snippet].
- WAIS-IV secondary summaries give 16+ years ≈ 107; this is unverified.
- NLSY79 AFQT and Add Health show similar gradients (Herrnstein & Murray 1994; Hauser & Huang) [memory, not re-checked].
- **GSS Wordsum, 2010–2024, n = 11,981 [computed]:**
  - Mean z by degree: <HS −0.84, HS −0.12, junior college −0.02, BA +0.46, graduate +0.68. Within-degree SD is 0.83–1.02.
  - Degree explains R² = .18 of Wordsum variance (r = .42; about .50 after correcting for Wordsum's ~.7 reliability).
  - Within a degree, older cohorts score higher (BA: 18–29 = +0.26 vs 65+ = +0.67). This reflects selection, since degrees were rarer, plus vocabulary growth with age.

**(ii) IQ and turnout**
- Deary, Batty & Gale (2008, *Intelligence* 36:548–555; British Cohort Study 1970): +38% prevalence of voting per SD of age-10 IQ, unadjusted; attenuated by education and social class [lit, abstract].
- Denny & Doyle (2008, *Brit. J. Pol. Sci.* 38:291–310; NCDS): cognitive ability is a significant determinant of turnout net of education [lit, abstract].
- Aarøe et al. (2021, *Nature Human Behaviour*; Danish conscription IQ): IQ and its polygenic predictors relate to turnout [memory/abstract-level].
- Hauser (2000, *Social Science Research*; GSS Wordsum): verbal ability predicts civic participation net of schooling [memory].
- **GSS [computed]:** with degree, income, age, sex, race and election fixed effects, self-reported turnout rises +0.30 log-odds per Wordsum SD (se .04); +0.28 for 2016/2020 only.

**(iii) IQ and vote choice net of education and income**
- Carl (2014, *Intelligence* 47:3–9): Republicans slightly higher on Wordsum, largely explained by SES [lit, abstract].
- Ganzach (2016, *Intelligence*): no meaningful party-ID difference [lit, cited].
- Ganzach, Hanoch & Choma (2019, *Soc. Psych. & Personality Sci.*; ANES Wordsum): verbal ability negatively predicts Trump support and vote in 2016, but not Romney in 2012 [lit, summary].
- Edwards et al. (2024, *Intelligence* 104; SIBS adoptive/biological siblings): within-family higher IQ and cognitive polygenic scores predict more liberal beliefs (beliefs, not vote) [lit, summary].
- Deary, Batty & Gale (2008, *Psych. Science* "Bright children become enlightened adults"): childhood IQ predicts socially liberal attitudes [memory].
- **GSS [computed]:** Democratic two-party presidential vote with degree, income, age, sex, race and election fixed effects:
  - +0.24 per Wordsum SD (se .04) pooled over 2008–2020.
  - The pooled effect is era-specific: 0.06 (se .05) for the 2008/2012 elections vs +0.38 for 2016/2020 (interaction +0.31, se .07).
  - 2016/2020 only: +0.31 (se .06); white non-Hispanic: +0.39 (se .07).
- **Disagreement in the literature:** party-ID studies (Carl, Ganzach) find ≈0 net effect, while Trump-era vote studies find a liberal/Democratic tilt. My GSS results show both are right for their eras.

### Proposed model (`iq_top100_params.json` → `iq`)

**Distribution of IQ given education and age**
- Age-normed IQ (100, 15) follows a latent-threshold model with corr(IQ, latent schooling) ρ = 0.55 (range 0.5–0.65).
- Education-category thresholds come from each age band's national education mix (simulator Census data).
- Resulting mean (SD) for ρ = 0.55 [computed from the model]:

| Age | <HS | HS/GED | Some college/assoc | BA | Graduate |
|---|---|---|---|---|---|
| 18–24* | 83.9 (12.9) | 92.4 (12.7) | 102.1 (13.0) | 105.1 (12.7) | 113.3 (13.0) |
| 25–34 | 83.9 (12.9) | 92.4 (12.7) | 98.9 (12.6) | 105.1 (12.7) | 113.3 (13.0) |
| 35–44 | 84.9 (13.0) | 92.7 (12.7) | 98.8 (12.6) | 104.4 (12.6) | 112.1 (13.1) |
| 45–64 | 85.8 (13.0) | 93.8 (12.7) | 100.0 (12.6) | 105.5 (12.6) | 112.8 (13.0) |
| 65+ | 86.0 (13.0) | 94.5 (12.7) | 100.9 (12.6) | 106.2 (12.6) | 113.1 (13.0) |

\*18–24 uses the 25–34 thresholds because many are still enrolled; "some college" is a mixture of eventual some-college and BA holders.

**Age, sex and income adjustments**
- 16–17 year-olds: N(100, 15).
- Sex: no adjustment.
- Optional income adjustment: shift the mean by +3 points per within-cell SD of log household income (γ = 0.2), with the variance reduced to match.
- This is close to the current simulator (87/95/100/107/113, SD 12). The main differences:
  - <HS is lower (84–86).
  - HS is lower (92–94).
  - The within-education SD is ~12.7, not 12.
  - Values vary mildly by cohort.
- Alternative tables for ρ = 0.5, 0.6 and 0.7 are in the JSON.

**Turnout effect**
- +0.25 log-odds per IQ SD, net of cell and income (range 0.1–0.4). That is about ×1.08 per SD at p = 0.64.

**Lean effect**
- +0.25 D log-odds per IQ SD net of cell and income for 2024 (range 0.0–0.45; based on GSS 2016/2020).
- Note that it was ≈0 before 2016.
- Apply it relative to the cell mean: lean += 0.25·(IQ_kept_mean − μ_cell)/15.

**Uncertainties**
- Wordsum is a verbal proxy. It is unclear whether the vote association runs through g or through verbal/cultural capital.
- Self-reported turnout in GSS is inflated.
- No 2024-specific IQ–vote estimate exists.
- Causal direction is not identified; the effect is descriptive, which is fine for a filter.

---

## Part 3: Top-100 university graduates

### Degree production from IPEDS completions [computed]

Shares are first majors, among all U.S. institutions, for the ~104 institutions on the U.S. News 2026 top-100 list. Ranks 1–50 were verified against a published list; ranks 51–105 are approximate [memory].

| Award year | BA total | BA share top-100 | top-50 | top-100 minus 14 marginal | men | women | Graduate-degree share top-100 |
|---|---|---|---|---|---|---|---|
| 1985 | 0.99M | 25.2% | 13.4% | 22.9% | 27.3% | 23.2% | 37.2% |
| 1995 | 1.18M | 23.0% | 12.2% | 20.8% | 25.5% | 21.0% | 34.6% |
| 2005 | 1.46M | 22.7% | 12.1% | 20.5% | 25.3% | 20.8% | 29.5% |
| 2015 | 1.92M | 20.4% | 10.5% | 18.2% | 22.9% | 18.5% | 28.5% |
| 2023 | 1.99M | 22.4% | 11.5% | 20.0% | 25.2% | 20.3% | 31.2% |

**Race (BA, 2015–2023, U.S. residents)**
- Multipliers vs average: White 0.98, Black 0.57, Hispanic 0.87, Asian 2.06, Native American 0.41, multiracial 1.21.
- Non-residents earn 45% of their BAs and 57% of their graduate degrees at top-100 schools; most leave the country.

### Proposed shares (`top100` in the JSON)

**Probability of top-100 attendance by age**
- Mapping from age to degree cohort, then adjustments:
  - Resident-only adjustment: ×0.97 for BA, ×0.86 for graduate degrees.
  - Assumed U.S.-educated share: 93% of BA holders and 88% of graduate holders [assumption].

| Age (2024) | P(top-100 \| BA, highest degree) | P(any top-100 degree \| graduate) | P(graduate degree itself from top-100) |
|---|---|---|---|
| 18–24 | 20.1% | 40.5% | 23.5% |
| 25–34 | 18.5% | 38.6% | 22.8% |
| 35–44 | 19.9% | 38.5% | 21.1% |
| 45–64 | 21.6% | 42.9% | 25.0% |
| 65+ | 22.7% | 46.0% | 27.9% |

- The current simulator assumption (14% of BA, 24% of graduate holders) is too low for BA holders. IPEDS shows 20–25% of BAs come from the top ~100.
- For graduate holders, 24% matches "graduate degree from a top-100" but undercounts "any degree".
- The 65+ value reuses 1985 data, since pre-1984 HEGIS data is not online.
- The "any degree" formula assumes graduate holders are 1.3× likelier to hold a top-100 BA, with a 0.85 correlation discount [assumption].

**Adjustments by sex, race and state**
- Sex multiplier: men 1.11, women 0.91 (IPEDS, all years).
- Race multipliers: as above. Apply the Asian ×2 only to U.S.-educated adults. In PUMS, treat immigrants who arrived after about age 22 as foreign-educated, with P ≈ 0 for BA-level attendance.
- State multiplier:
  - Formula: m_s = (0.65 + 0.35·[top-100 share of BAs conferred in state ÷ US]) × (grad/(BA+grad) ratio vs US)^1.5, normalised to mean 1 and capped at 3 (`state_multiplier`).
  - Examples: DC 2.9, MA 1.6, MD 1.36, CT 1.31, NY 1.22, CA 1.10, TX 0.88, ND 0.42, ID 0.49.
  - The weights are [assumption]. No public alumni-residence-by-state data was found.
  - Chetty, Deming & Friedman (2023, "Diversifying Society's Leaders?") document that Ivy-Plus graduates concentrate in a few high-skill metros [memory].
  - Delaware's 1.9 is inflated by the University of Delaware; consider capping small states at 1.5.

### Lean and turnout of top-100 graduates net of education

- **No U.S. survey with both vote and college identity was found.** CES, GSS and ANES do not record the college.
- **Causal evidence:** Firoozi (2026, "Education and Partisanship", regression discontinuities on UC admissions plus voter files) [lit, read]:
  - Each year at a highly selective UC lowers Republican registration by 2–3 pp, which is ~10 pp over four years.
  - On the extensive margin the gain goes to Democratic registration; on the selectivity margin it goes to non-partisan registration.
- **Selection and cohort evidence:** Acton, Cook & Ugalde (2025, CIRP freshman survey) [lit, read]:
  - Liberal identification was 52.3% at top-SAT-quintile colleges vs 34.6% elsewhere in 2019.
  - The gap was only 25.0% vs 21.3% in 1982.
- **Proposal:**
  - Lean vs other BA+ holders in the same cell: +0.35 (ages 18–44), +0.25 (45–64), +0.12 (65+); range 0.1–0.6.
  - An elite top-25 subset would warrant about +0.6. The top-100 is diluted by large, more conservative flagships (Texas A&M, Purdue, Clemson, Auburn, Baylor).
  - rho = 1.05 (range 1.00–1.12) [assumption].

### Main caveats

- Ranks 51–105 of the list are from memory; the sensitivity test shows ±2 points.
- The foreign-education shares and the state model are assumptions.
- The lean values are inferred from registration and freshman-ideology evidence, not measured vote choice.
- IPEDS counts degrees, not people. Only first majors are counted and double degrees are ignored.
