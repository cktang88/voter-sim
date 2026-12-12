// The voter model: who is in the population (Census cells + attribute shares), how likely each
// group is to vote and how it leans, and the filters / policy scenarios that change who may vote.
import { NR, NS, NA, NE, NCELL, cellIndex } from './data';
import type { GeoSet, AttrMeta } from './data';
import { jointCorrection, NM } from './joint';
import type { Pums, JointCorr, Xwalk } from './joint';
import { geoAdjust } from './joint';
import PARTIALS from './partials.json';
import RAKE from './rake_adj.json';
import NONCIT_STATE from '../data/research/noncit_state.json';
import FELONY from './felony.json';
/**
 * Post-calibration raking offsets (scripts/model/rake_national.ts): the base model is fitted on the national pool,
 * but every state is then calibrated to its real result, which moves national group margins. These offsets are
 * solved so that, after calibration, national group turnout and vote shares match the targets.
 */
export const RAKE_ADJ: typeof RAKE = JSON.parse(JSON.stringify(RAKE));
import CES_BASE from '../data/research/ces_base_model.json';
import IQ_TOP from '../data/research/iq_top100_params.json';
import { STATE_ABBR as STATE_ABBR_M } from './data';

/** Mutually adjusted (partial) effects fitted on Census microdata — see src/joint.ts fitPartials. */
const PART = PARTIALS as Record<string, { lean: number[]; rho: number[] }>;
export const leanOf = (d: AttrDef) => PART[d.key]?.lean ?? d.lean;
export const rhoOf = (d: AttrDef) => PART[d.key]?.rho ?? d.rho;
/**
 * Non-citizens have no vote record, so their lean and turnout are assumptions. f.noncitSens = -1 / +1 gives the
 * sensitivity bounds used for the range shown in the app: lean -/+0.3 logit and turnout ratio +0.2 (more
 * non-citizens voting magnifies whichever way they lean).
 */
const NONCIT_LEAN_BAND = 0.3, NONCIT_RHO_BAND = 0.2;
const leanFor = (f: Filters) => (d: AttrDef) => (d.key === 'citizenship' && f.noncitSens ? leanOf(d).map((v, k) => (k >= 2 ? v + f.noncitSens! * NONCIT_LEAN_BAND : v)) : leanOf(d));
const rhoFor = (f: Filters) => (d: AttrDef) => (d.key === 'citizenship' && f.noncitSens ? rhoOf(d).map((v, k) => (k >= 2 ? Math.min(1, v + NONCIT_RHO_BAND) : v)) : rhoOf(d));

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
export const logit = (p: number) => Math.log(p / (1 - p));

// ------------------------------------------------------------------------------------------
// Attributes. lean = shift in log-odds of voting Democratic relative to otherwise-identical
// people (same race, sex, age band, education, place); rho = relative turnout propensity.
// Values are rough conditional effects from 2024 validated-voter studies (Pew, Catalist, CES)
// and the CPS Voting Supplement. They only matter when a filter removes part of a group.
export interface AttrDef {
  key: string;
  label: string;
  group: string;
  cats: string[];
  lean: number[];
  rho: number[];
  source: string;
  modeled?: boolean;
  /** from a survey (CES), attached to Census records by statistical matching */
  survey?: boolean;
  /** categories in the real-world (baseline) electorate; default all */
  baseline?: number[];
  defaultAllowed?: number[];
}

export const ATTRS: AttrDef[] = [
  {
    key: 'citizenship', label: 'Citizenship & legal status', group: 'Who is eligible',
    cats: ['Native-born citizen', 'Naturalized citizen', 'Green-card holder (LPR)', 'Temporary visa holder', 'Undocumented immigrant'],
    lean: [0, 0.1, 0.15, 0.15, 0.2], rho: [1, 0.86, 0.7, 0.55, 0.5], baseline: [0, 1], defaultAllowed: [0, 1],
    source: 'Citizen vs non-citizen: ACS B05003 (by race, sex, age). Split of non-citizens into LPR / temporary / undocumented is MODELED from DHS OHSS and Pew Research estimates (≈48% / 10% / 42% nationally, varying by race). Non-citizen turnout and lean are assumptions.',
  },
  {
    key: 'felony', label: 'Felony conviction (voting rights)', group: 'Who is eligible',
    cats: ['No disqualifying felony conviction', 'Finished sentence, still barred (10 states, e.g. FL, TN, VA, AL, MS)', 'On felony probation or parole (barred in 25 states)', 'In prison or jail for a felony (barred everywhere but ME, VT, DC)'],
    lean: [0, 0, 0, 0], rho: [1, 0.45, 0.35, 0.25], baseline: [0], defaultAllowed: [0], modeled: true,
    source: 'Counts by state and status: The Sentencing Project, Locked Out 2024 (4.0M people barred under 2024 state law; Tables 2–6 by race and sex). Placed into race × sex × age × education cells with the ACS 2020–24 profile of each state’s correctional population (age by sex, education, race) and national BJS profiles for probation/parole and finished sentences; people in prison or jail are placed in the counties and districts that hold the facilities (2020 Census P5). People with felony records vote at lower rates even where allowed (Burch 2011; Meredith & Morse 2015), so if restored they turn out at an assumed 45% / 35% / 25% of similar people; their lean is that of similar people (MODELED).',
  },
  {
    key: 'voterId', label: 'Voter ID requirement', group: 'Who is eligible',
    cats: ['Has the required ID / document', 'Lacks it'], lean: [0, 0.1], rho: [1, 0.55], modeled: true,
    source: 'MODELED. Share of voting-age citizens lacking each document: strict photo ID ≈9%, documentary proof of citizenship ≈9% (Brennan Center 2024 “Citizens Without Proof”), valid passport ≈50% lack one (State Dept. passport counts). Higher among Black, Hispanic, young, elderly and less-educated citizens. States that already require strict photo ID are not double-counted.',
  },
  {
    key: 'income', label: 'Household income', group: 'Economics',
    cats: ['Under $25k', '$25–50k', '$50–75k', '$75–100k', '$100–150k', '$150–200k', '$200k+'],
    lean: [0.144, 0.171, -0.048, -0.12, -0.078, -0.121, 0.167], rho: [0.927, 0.968, 0.984, 1.033, 1.045, 1.059, 1.07],
    source: 'ACS B19037 (household income by age of householder), made education- and race-specific with ACS 2024 PUMS microdata. Partisan lean and turnout: CES 2024 validated voters, within-cell single-attribute estimates.',
  },
  {
    key: 'poverty', label: 'Poverty status', group: 'Economics', cats: ['Below poverty line', 'At or above poverty line'],
    lean: [0.12, 0], rho: [0.92, 1], source: 'ACS B17001 (by sex and age) + PUMS. Lean/turnout set from the CES under-$25k estimate (CES does not ask poverty status).',
  },
  {
    key: 'occupation', label: 'Work & occupation', group: 'Economics',
    cats: ['Management / professional / science / arts', 'Service', 'Sales & office', 'Construction / natural resources / maintenance', 'Production / transportation', 'Active-duty military', 'Unemployed', 'Not in labor force (retired, student, homemaker…)'],
    lean: [0.07, 0.14, -0.14, -0.65, -0.36, -0.4, 0.09, 0.05], rho: [1.0, 1.0, 0.98, 0.88, 0.95, 0.66, 0.925, 1.01],
    source: 'ACS B23001 (employment by sex & age) × C24010 (occupation by sex) + PUMS. Lean/turnout mapped from CES 2024 industry & work-status estimates (CES asks industry, not occupation); military is an assumption.',
  },
  {
    key: 'homeowner', label: 'Homeowner or renter', group: 'Economics', cats: ['Owns home', 'Rents'],
    lean: [-0.135, 0.247], rho: [1.013, 0.959], source: 'ACS B25007 (tenure by age of householder) + PUMS. Partisan lean and turnout: CES 2024 validated voters, within-cell single-attribute estimates.',
  },
  {
    key: 'insurance', label: 'Health insurance', group: 'Economics', cats: ['Insured', 'Uninsured'],
    lean: [0.005, -0.078], rho: [1.007, 0.913], source: 'ACS B27001 (by sex and age) + PUMS. Partisan lean and turnout: CES 2024 validated voters, within-cell single-attribute estimates.',
  },
  {
    key: 'veteran', label: 'Veteran status', group: 'Life & family', cats: ['Veteran', 'Not a veteran'],
    lean: [-0.562, 0.068], rho: [1.04, 0.995], source: 'ACS B21001 (by sex and age) + PUMS. Partisan lean and turnout: CES 2024 validated voters, within-cell single-attribute estimates.',
  },
  {
    key: 'marital', label: 'Marital status', group: 'Life & family', cats: ['Never married', 'Married', 'Divorced / separated', 'Widowed'],
    lean: [0.485, -0.301, 0.056, -0.098], rho: [0.965, 1.038, 0.959, 0.988], source: 'ACS B12002 (by sex and age) + PUMS. Partisan lean and turnout: CES 2024 validated voters, within-cell single-attribute estimates.',
  },
  {
    key: 'disability', label: 'Disability', group: 'Life & family', cats: ['Has a disability', 'No disability'],
    lean: [0.05, 0], rho: [0.9, 1], source: 'ACS B18101 (by sex and age).',
  },
  {
    key: 'mobility', label: 'Where they lived a year ago', group: 'Life & family',
    cats: ['Same home', 'Moved within county', 'Moved from elsewhere in state', 'Moved from another state', 'Moved from abroad'],
    lean: [0, 0.1, 0.1, 0.1, 0.2], rho: [1.05, 0.8, 0.75, 0.7, 0.5], source: 'ACS B07001 (by age).',
  },
  {
    key: 'internet', label: 'Internet at home', group: 'Life & family', cats: ['Broadband / internet', 'Computer, no internet', 'No computer'],
    lean: [0, -0.05, -0.05], rho: [1.02, 0.8, 0.7], source: 'ACS B28005 (by age).',
  },
  {
    key: 'language', label: 'Language spoken at home', group: 'Heritage & language',
    cats: ['English only', 'Spanish (fluent English)', 'Spanish (limited English)', 'Other language (fluent English)', 'Other language (limited English)'],
    lean: [0, 0, 0.1, 0.1, 0.1], rho: [1.03, 0.92, 0.7, 0.9, 0.7],
    source: 'ACS B16004 (language by age and English ability). Allocation to racial groups is modeled (Spanish speakers assigned to Hispanic residents first, Asian languages to Asian residents first).',
  },
  {
    key: 'hispOrigin', label: 'Hispanic origin', group: 'Heritage & language',
    cats: ['Mexican', 'Puerto Rican', 'Cuban', 'Dominican', 'Central American', 'South American', 'Other Hispanic', 'Not Hispanic'],
    lean: [0.05, 0.45, -1.1, 0.4, 0, -0.15, 0.05, 0], rho: [0.95, 0.95, 1.15, 0.9, 0.85, 1, 1, 1],
    source: 'ACS B03001 (Hispanic origin), applied within the Hispanic group.',
  },
  {
    key: 'asianOrigin', label: 'Asian origin', group: 'Heritage & language',
    cats: ['Chinese / Taiwanese', 'Indian', 'Filipino', 'Vietnamese', 'Korean', 'Japanese', 'Other Asian', 'Not Asian'],
    lean: [0.1, 0.35, -0.25, -0.6, -0.05, 0.3, 0.05, 0], rho: [1, 1.05, 1, 1.05, 0.95, 1.1, 0.9, 1],
    source: 'ACS B02015 (Asian alone by detailed group), applied within the Asian group.',
  },
  {
    key: 'field', label: "College major (bachelor's)", group: 'Education & ability',
    cats: ['Science & engineering', 'Health / S&E-related', 'Business', 'Education', 'Arts, humanities & other', "No bachelor's degree"],
    lean: [0.1, 0.05, -0.35, 0.35, 0.5, 0], rho: [1, 1, 1, 1.05, 1, 1],
    source: "ACS C15010 (field of first bachelor's degree, 25+), applied to bachelor's and graduate degree holders.",
  },
  {
    key: 'top100', label: 'Top-100 university graduate', group: 'Education & ability',
    cats: ['Graduated from a top-100 university', 'Other 4-year college graduate', 'No 4-year degree'],
    lean: [0.28, 0, 0], rho: [1.05, 1, 1], modeled: true,
    source: "MODELED — the Census does not ask where you went to school. Top-100 (U.S. News 2026 national universities) schools confer 20–25% of U.S. bachelor's degrees (IPEDS completions 1985–2023), so ≈19–23% of bachelor's holders by age and ≈39–46% of graduate-degree holders (any degree) are assumed to hold one, adjusted by race and sex (IPEDS conferrals) and by state (graduate-degree concentration; an assumption). Lean +0.28 log-odds vs. other graduates (Firoozi 2026 UC admissions study; CIRP freshman surveys), turnout ×1.05: both assumptions, no survey records the college.",
  },
];

export const SURVEY_ATTRS: AttrDef[] = [
  {
    key: 'religion', label: 'Religion', group: 'Religion & identity', survey: true,
    cats: ["Protestant", "Roman Catholic", "Mormon (LDS)", "Orthodox Christian", "Jewish", "Muslim", "Other religion (Buddhist/Hindu/something else)", "Atheist / agnostic", "Nothing in particular"],
    lean: [-0.842, -0.39, -0.764, -0.506, 0.51, -0.043, -0.186, 1.887, 0.549], rho: [1.019, 0.931, 0.974, 0.906, 1.056, 0.816, 0.989, 1.076, 0.985],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region).',
  },
  {
    key: 'evang', label: 'Born-again / evangelical', group: 'Religion & identity', survey: true,
    cats: ["Not born-again / evangelical", "Born-again / evangelical (white)", "Born-again / evangelical (people of color)"],
    lean: [0.627, -1.439, -0.863], rho: [1.002, 0.994, 0.997],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region).',
  },
  {
    key: 'attend', label: 'Religious service attendance', group: 'Religion & identity', survey: true,
    cats: ["Weekly or more", "Monthly", "A few times a year / seldom", "Never"],
    lean: [-1.234, -0.406, -0.04, 1.018], rho: [1.005, 0.927, 0.997, 1.015],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region).',
  },
  {
    key: 'lgbt', label: 'LGBT identity', group: 'Religion & identity', survey: true,
    cats: ["Straight, not transgender", "LGBT", "Prefer not to say"],
    lean: [-0.238, 1.736, 0.575], rho: [0.991, 1.074, 1.01],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region).',
  },
  {
    key: 'gun', label: 'Gun ownership', group: 'Community & lifestyle', survey: true,
    cats: ["Personally owns a gun", "Someone else at home owns one", "No gun at home", "Not sure"],
    lean: [-0.762, -0.03, 0.556, -1.42], rho: [1.061, 0.966, 0.976, 1.027],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region).',
  },
  {
    key: 'union', label: 'Union household', group: 'Community & lifestyle', survey: true,
    cats: ["Current union household", "Former union household", "Never union"],
    lean: [0.18, 0.133, -0.078], rho: [0.996, 1.053, 0.986],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region).',
  },
  {
    key: 'urban', label: 'City, suburb or rural', group: 'Community & lifestyle', survey: true,
    cats: ["City", "Suburb", "Town", "Rural area"],
    lean: [0.383, 0.063, -0.129, -0.468], rho: [0.936, 1.016, 1.051, 1.019],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region). Varies by state but not yet by county or district within a state.',
  },
  {
    key: 'parent', label: 'Parent of a child under 18', group: 'Community & lifestyle', survey: true,
    cats: ["Not a parent of a minor", "Parent / guardian of a child under 18"],
    lean: [0.108, -0.461], rho: [1.023, 0.918],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region).',
  },
  {
    key: 'milhh', label: 'Military family', group: 'Community & lifestyle', survey: true,
    cats: ["No family military service", "Immediate family serves / served"],
    lean: [-0.002, 0.003], rho: [0.979, 1.034],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region).',
  },
  {
    key: 'newsint', label: 'Follows politics', group: 'Media & news', survey: true,
    cats: ["Most of the time", "Some of the time", "Now and then / hardly at all"],
    lean: [0.125, -0.079, -0.347], rho: [1.106, 0.983, 0.804],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region).',
  },
  {
    key: 'foxnews', label: 'Watches Fox News', group: 'Media & news', survey: true,
    cats: ["Did not watch Fox News that day", "Watched Fox News that day"],
    lean: [0.428, -1.913], rho: [1.024, 0.898],
    source: 'Cooperative Election Study (CES) 2024, validated voters: within race × sex × age × education cells and state. Not a Census item: each Census person record borrows it from a matched CES respondent (same race, sex, age, education, income, marital status, renting, veteran status, region). Media choice largely follows partisanship rather than causing it.',
  },
];
ATTRS.push(...SURVEY_ATTRS);

export const ATTR_BY_KEY = Object.fromEntries(ATTRS.map(a => [a.key, a]));

// ------------------------------------------------------------------------------------------
// Base national model: logistic turnout and logistic Democratic two-party preference with
// race, sex, age, education and a white x college interaction. Coefficients are fitted at
// start-up so the nation-wide electorate reproduces these published group figures.
export const TURNOUT_TARGETS = {
  // 2024 turnout among citizens. Level and race gaps follow validated-vote studies (Pew validated voters,
  // Catalist; CPS self-reports overstate turnout, most for Black and Hispanic citizens); age and education
  // gradients from the CPS Nov 2024 supplement. The cell structure (interactions) comes from CES 2024.
  race: [0.70, 0.56, 0.48, 0.53, 0.50, 0.56],
  sex: [0.62, 0.66],
  age: [0.40, 0.47, 0.56, 0.62, 0.69, 0.74],
  edu: [0.36, 0.52, 0.64, 0.77, 0.83],
};
export const PREF_TARGETS = {
  // two-party Democratic share among 2024 voters (Pew validated voters / Catalist / AP VoteCast blend), approx.
  race: [0.44, 0.85, 0.52, 0.60, 0.43, 0.52],
  sex: [0.44, 0.53],
  age: [0.56, 0.55, 0.52, 0.50, 0.44, 0.49],
  /** education among WHITE voters (other groups' education gradients come from CES 2024) */
  whiteEdu: [0.31, 0.30, 0.37, 0.52, 0.60],
};
export interface BaseModel { turnLogit: Float64Array; prefLogit: Float64Array; coefs: Record<string, number[]> }

/** State x race offsets (CES 2024, ridge-shrunk toward national race effects): preference and turnout log-odds. */
export const STATE_RACE_PREF = CES_BASE.stateRacePref as Record<string, number[]>;
/** posterior SD of each state x race preference offset (log-odds), from the ridge fit's information */
export const STATE_RACE_PREF_SD = (CES_BASE as any).stateRacePrefSd as Record<string, number[]>;
export const STATE_RACE_TURN = CES_BASE.stateRaceTurn as Record<string, number[]>;
/** age turnout coefficients of the fitted model (for the midterm / off-year turnout shape) */
export let turnAgeCoef: number[] = [];

export function fitBaseModel(states: GeoSet): BaseModel {
  // national pool of adult citizens per cell
  const pool = new Float64Array(NCELL);
  const cs = [0, 0, 0];
  for (let g = 0; g < states.count; g++) {
    const cells = states.cells(g);
    for (let r = 0; r < NR; r++) for (let s = 0; s < NS; s++) for (let a = 0; a < NA; a++) for (let e = 0; e < NE; e++) {
      states.citizenship(g, r, s, a, e, cs);
      pool[cellIndex(r, s, a, e)] += cells[cellIndex(r, s, a, e)] * (cs[0] + cs[1]);
    }
  }
  const dims = (i: number) => { const e = i % NE, a = Math.floor(i / NE) % NA, s = Math.floor(i / (NE * NA)) % NS, r = Math.floor(i / (NE * NA * NS)); return { r, s, a, e }; };
  const tc = { race: new Array(NR).fill(0), sex: [0, 0], age: new Array(NA).fill(0), edu: new Array(NE).fill(0) };
  const turn = new Float64Array(NCELL);
  // CES 2024 cell log-odds (all two-way interactions) as the starting surface; main effects are then raked
  // to the published national margins, so interactions come from the survey and levels from validated data.
  const ces = (arr: number[], i: number) => { const d = dims(i); return arr[((d.r * NS + d.s) * 5 + Math.max(d.a - 1, 0)) * NE + d.e]; };
  const cesT = Float64Array.from({ length: NCELL }, (_, i) => ces(CES_BASE.turn, i));
  const cesP = Float64Array.from({ length: NCELL }, (_, i) => ces(CES_BASE.pref, i));
  const computeTurn = () => { for (let i = 0; i < NCELL; i++) { const d = dims(i); turn[i] = sigmoid(cesT[i] + tc.race[d.r] + tc.sex[d.s] + tc.age[d.a] + tc.edu[d.e]); } };
  type Key = 'race' | 'sex' | 'age' | 'edu';
  const keyOf: Record<Key, (d: ReturnType<typeof dims>) => number> = { race: d => d.r, sex: d => d.s, age: d => d.a, edu: d => d.e };
  for (let it = 0; it < 200; it++) {
    for (const k of ['race', 'sex', 'age', 'edu'] as Key[]) {
      computeTurn();
      const num = new Float64Array(tc[k].length), den = new Float64Array(tc[k].length);
      for (let i = 0; i < NCELL; i++) { const j = keyOf[k](dims(i)); num[j] += pool[i] * turn[i]; den[j] += pool[i]; }
      for (let j = 0; j < num.length; j++) if (den[j] > 0) tc[k][j] += 0.7 * (logit(TURNOUT_TARGETS[k][j]) - logit(num[j] / den[j]));
    }
  }
  computeTurn();
  // 16-17 year-olds: no turnout history; use 18-24 minus a little (first-time voter effect)
  tc.age[0] = tc.age[1] - 0.25;
  turnAgeCoef = tc.age.slice();
  for (let i = 0; i < NCELL; i++) { const d = dims(i); turn[i] = sigmoid(logit(Math.min(Math.max(turn[i], 1e-9), 1 - 1e-9)) + RAKE_ADJ.turn.race[d.r] + RAKE_ADJ.turn.sex[d.s] + RAKE_ADJ.turn.age[d.a] + RAKE_ADJ.turn.edu[d.e]); }
  const pc = { race: new Array(NR).fill(0), sex: [0, 0], age: new Array(NA).fill(0), whiteEdu: new Array(NE).fill(0) };
  const pref = new Float64Array(NCELL);
  const computePref = () => { for (let i = 0; i < NCELL; i++) { const d = dims(i); pref[i] = cesP[i] + pc.race[d.r] + pc.sex[d.s] + pc.age[d.a] + (d.r === 0 ? pc.whiteEdu[d.e] : 0); } };
  type PKey = 'race' | 'sex' | 'age' | 'whiteEdu';
  const pKeyOf: Record<PKey, (d: ReturnType<typeof dims>) => number> = { race: d => d.r, sex: d => d.s, age: d => d.a, whiteEdu: d => (d.r === 0 ? d.e : -1) };
  for (let it = 0; it < 300; it++) {
    for (const k of ['race', 'sex', 'age', 'whiteEdu'] as PKey[]) {
      computePref();
      const n = pc[k].length, num = new Float64Array(n), den = new Float64Array(n);
      for (let i = 0; i < NCELL; i++) { const j = pKeyOf[k](dims(i)); if (j < 0) continue; const v = pool[i] * turn[i]; num[j] += v * sigmoid(pref[i]); den[j] += v; }
      for (let j = 0; j < n; j++) if (den[j] > 0) pc[k][j] += 0.5 * (logit(PREF_TARGETS[k][j]) - logit(num[j] / den[j]));
    }
  }
  pc.age[0] = pc.age[1] + 0.05; // 16-17: like 18-24 (CES has no 16-17 year-olds; ces() uses the 18-24 row)
  computePref();
  for (let i = 0; i < NCELL; i++) { const d = dims(i); pref[i] += RAKE_ADJ.pref.race[d.r] + RAKE_ADJ.pref.sex[d.s] + RAKE_ADJ.pref.age[d.a] + (d.r === 0 ? RAKE_ADJ.pref.whiteEdu[d.e] : 0); }
  // 16-17 year-olds are still in school, so their "less than high school" cell says nothing about them:
  // give them the education-averaged 18-24 turnout and preference of their race and sex, plus the age offsets
  const tLog = Float64Array.from(turn, p => logit(Math.min(Math.max(p, 1e-6), 1 - 1e-6)));
  for (let r = 0; r < NR; r++) for (let s = 0; s < NS; s++) {
    let w = 0, tt = 0, pp = 0;
    for (let e = 0; e < NE; e++) { const j = cellIndex(r, s, 1, e), v = pool[j]; w += v; tt += v * tLog[j]; pp += v * turn[j] * pref[j]; }
    let wt = 0; for (let e = 0; e < NE; e++) { const j = cellIndex(r, s, 1, e); wt += pool[j] * turn[j]; }
    for (let e = 0; e < NE; e++) {
      const i = cellIndex(r, s, 0, e);
      tLog[i] = (w > 0 ? tt / w : tLog[i]) + (tc.age[0] - tc.age[1]);
      pref[i] = (wt > 0 ? pp / wt : pref[i]) + (pc.age[0] - pc.age[1]);
    }
  }
  return { turnLogit: tLog, prefLogit: pref, coefs: { ...tc, ...pc } as any };
}

// ------------------------------------------------------------------------------------------
// Filters & policy scenarios
export type IdPolicy = 'current' | 'photo' | 'dpoc' | 'passport';
export interface Filters {
  race: boolean[]; sex: boolean[]; age: boolean[]; edu: boolean[];
  attrs: Record<string, boolean[]>;
  /** vote-weight multipliers per category (1 = one person one vote); keys: race, sex, age, edu and attribute keys */
  weights: Record<string, number[]>;
  iq: [number, number];
  idPolicy: IdPolicy;
  /** share of people lacking the required ID who obtain it in time to vote (0..1) */
  idAcquire: number;
  fullTurnout: boolean;
  /** sensitivity bound for non-citizen lean/turnout assumptions (not a user filter) */
  noncitSens?: -1 | 1;
}

export function defaultFilters(): Filters {
  const attrs: Record<string, boolean[]> = {};
  for (const a of ATTRS) attrs[a.key] = a.cats.map((_, i) => (a.defaultAllowed ? a.defaultAllowed.includes(i) : true));
  const weights: Record<string, number[]> = { race: new Array(NR).fill(1), sex: [1, 1], age: new Array(NA).fill(1), edu: new Array(NE).fill(1) };
  for (const a of ATTRS) weights[a.key] = a.cats.map(() => 1);
  return {
    race: new Array(NR).fill(true), sex: [true, true], age: [false, true, true, true, true, true], edu: new Array(NE).fill(true),
    attrs, weights, iq: [40, 160], idPolicy: 'current', idAcquire: 0.5, fullTurnout: false,
  };
}

/** states whose current law already requires strict photo ID (so the baseline already reflects it) — NCSL, approx. */
export const STRICT_PHOTO_ID_STATES = new Set(['05', '13', '16', '18', '20', '28', '29', '37', '39', '47', '55', '56']);

// Non-citizen legal-status split [LPR, temporary visa, undocumented] by race x age band (MODELED):
// race-level DHS OHSS / Pew estimates spread over age with DHS / Pew / MPI age profiles, raked to keep each
// race's total split (scripts/census/noncit_split.py). E.g. few undocumented immigrants are 65+.
export const NONCIT_SPLIT = [
  [[0.509, 0.131, 0.359], [0.269, 0.446, 0.285], [0.376, 0.281, 0.343], [0.493, 0.131, 0.376], [0.626, 0.063, 0.311], [0.855, 0.027, 0.119]],
  [[0.552, 0.066, 0.382], [0.356, 0.275, 0.370], [0.446, 0.155, 0.399], [0.534, 0.066, 0.400], [0.651, 0.031, 0.318], [0.869, 0.013, 0.119]],
  [[0.388, 0.038, 0.574], [0.260, 0.164, 0.576], [0.313, 0.089, 0.598], [0.371, 0.037, 0.592], [0.481, 0.018, 0.501], [0.768, 0.009, 0.223]],
  [[0.558, 0.156, 0.286], [0.280, 0.504, 0.216], [0.404, 0.327, 0.269], [0.543, 0.156, 0.301], [0.680, 0.074, 0.246], [0.881, 0.030, 0.089]],
  [[0.445, 0.087, 0.467], [0.261, 0.329, 0.410], [0.342, 0.194, 0.464], [0.428, 0.086, 0.485], [0.551, 0.042, 0.407], [0.813, 0.019, 0.168]],
  [[0.508, 0.064, 0.427], [0.325, 0.265, 0.410], [0.408, 0.149, 0.443], [0.491, 0.064, 0.445], [0.609, 0.030, 0.361], [0.847, 0.013, 0.140]],
];

// Voter-ID lacking model (log-odds effects), calibrated to national targets at start-up.
const ID_RACE = [0, 0.8, 0.45, 0.1, 0.6, 0.3];
const ID_AGE = [0.7, 0.6, 0.2, 0, -0.1, 0.3];
const ID_EDU = [0.8, 0.3, 0, -0.6, -0.9];
export const ID_TARGETS: Record<Exclude<IdPolicy, 'current'>, { lack: number; eduMult: number; label: string }> = {
  photo: { lack: 0.09, eduMult: 1, label: 'Strict photo ID (driver’s license / state ID / passport / military ID)' },
  dpoc: { lack: 0.09, eduMult: 1.2, label: 'Documentary proof of citizenship to register (SAVE-Act style: passport or birth certificate)' },
  passport: { lack: 0.5, eduMult: 1.8, label: 'U.S. passport only' },
};
export function idLackIntercepts(base: BaseModel, states: GeoSet): Record<string, number> {
  const pool = new Float64Array(NCELL);
  for (let g = 0; g < states.count; g++) { const c = states.cells(g); for (let i = 0; i < NCELL; i++) pool[i] += c[i]; }
  const out: Record<string, number> = {};
  for (const [k, t] of Object.entries(ID_TARGETS)) {
    let lo = -10, hi = 10;
    for (let it = 0; it < 60; it++) {
      const mid = (lo + hi) / 2; let num = 0, den = 0;
      for (let i = 0; i < NCELL; i++) {
        const e = i % NE, a = Math.floor(i / NE) % NA, r = Math.floor(i / (NE * NA * NS));
        if (a === 0) continue;
        num += pool[i] * sigmoid(mid + ID_RACE[r] + ID_AGE[a] + ID_EDU[e] * t.eduMult); den += pool[i];
      }
      if (num / den > t.lack) hi = mid; else lo = mid;
    }
    out[k] = (lo + hi) / 2;
  }
  void base;
  return out;
}

// IQ (modeled; the Census does not measure IQ). Latent-threshold model (research/REPORT.md): age-normed
// IQ ~ N(100, 15) correlated 0.55 with a latent schooling propensity whose thresholds are each age band's
// education shares, giving IQ | education, age ~ N(mean, sd) below. Not race-specific. Kept people's mean
// IQ shifts turnout (+0.25 log-odds per SD; GSS, Deary et al.) and D lean (+0.25 per SD net of education
// and income; GSS 2016-2020, Ganzach et al. 2019, Edwards et al. 2024).
const IQP = IQ_TOP.iq.tables_mean_sd_by_rho['0.55'] as Record<string, number[][]>;
const IQ_TABLE = ['16-17', '18-24', '25-34', '35-44', '45-64', '65+'].map(k => IQP[k]);
const IQ_TURN = IQ_TOP.iq.turnout_effect.logodds_per_IQ_SD_net_of_cell_and_income;
const IQ_LEAN = IQ_TOP.iq.lean_effect.D_logodds_per_IQ_SD_net_of_cell_and_income;
function normCdf(x: number) {
  // Abramowitz-Stegun
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
const normPdf = (x: number) => 0.3989423 * Math.exp(-x * x / 2);
export function iqShare(e: number, a: number, lo: number, hi: number) {
  const [mu, sd] = IQ_TABLE[a][e];
  return Math.max(0, normCdf((hi - mu) / sd) - normCdf((lo - mu) / sd));
}
/** share of the cell in [lo, hi], and the kept group's turnout odds ratio and D-lean shift */
export function iqFactors(e: number, a: number, lo: number, hi: number) {
  const [mu, sd] = IQ_TABLE[a][e];
  const zl = (lo - mu) / sd, zh = (hi - mu) / sd;
  const share = Math.max(0, normCdf(zh) - normCdf(zl));
  if (share < 1e-9) return { share: 0, turnoutRatio: 1, lean: 0 };
  const meanZ = (normPdf(zl) - normPdf(zh)) / share; // truncated-normal mean, in cell SDs
  const dSD = (meanZ * sd) / 15; // in population IQ SDs
  return { share, turnoutRatio: Math.exp(IQ_TURN * dSD), lean: IQ_LEAN * dSD };
}

// Top-100 university attendance (modeled; IPEDS completions, research/REPORT.md): share of bachelor's /
// graduate-degree holders by age, times race, sex and state multipliers (renormalised nationally).
const T100 = IQ_TOP.top100;
const T_AGE = ['18-24', '18-24', '25-34', '35-44', '45-64', '65+'];
const T_BA = T_AGE.map(k => (T100.p_top100_given_bachelors_by_age as Record<string, number>)[k]);
const T_GR = T_AGE.map(k => (T100.p_any_top100_degree_given_graduate_by_age as Record<string, number>)[k]);
const T_RACE = Object.values(T100.race_multiplier_vs_resident_average) as number[];
const T_SEX = Object.values(T100.sex_multiplier) as number[];
const T_STATE = T100.state_multiplier as Record<string, number>;
let T_NORM: Float64Array | null = null; // [edu 3/4][age] normalisers
function top100Share(set: GeoSet, r: number, s: number, a: number, e: number, stateFips: string, ctx: ModelCtx) {
  const st = (fips: string) => T_STATE[STATE_ABBR_M[fips]] ?? 1;
  const raw = (rr: number, ss: number, aa: number, ee: number, fips: string) => (ee === 3 ? T_BA[aa] : T_GR[aa]) * T_RACE[rr] * T_SEX[ss] * st(fips);
  if (!T_NORM) {
    T_NORM = new Float64Array(2 * NA).fill(1);
    const S = ctx.states ?? set;
    const num = new Float64Array(2 * NA), den = new Float64Array(2 * NA);
    for (let g = 0; g < S.count; g++) {
      const c = S.cells(g), f = S.meta.ids[g].slice(0, 2);
      for (let rr = 0; rr < NR; rr++) for (let ss = 0; ss < NS; ss++) for (let aa = 0; aa < NA; aa++) for (let ee = 3; ee < 5; ee++) {
        const n = c[cellIndex(rr, ss, aa, ee)], k = (ee - 3) * NA + aa;
        num[k] += n * raw(rr, ss, aa, ee, f); den[k] += n * (ee === 3 ? T_BA[aa] : T_GR[aa]);
      }
    }
    for (let k = 0; k < 2 * NA; k++) if (num[k] > 0) T_NORM[k] = den[k] / num[k];
  }
  return Math.min(0.6, raw(r, s, a, e, stateFips) * T_NORM[(e - 3) * NA + a]);
}

// ------------------------------------------------------------------------------------------
/** Per-geography per-cell multipliers produced by a filter set. */
export interface CellFactors {
  /** people in the cell who may vote, times their vote weight (absolute count) */
  pop: Float32Array;
  /** shift in turnout log-odds of those voters vs. the cell's real-world electorate (attribute mix) */
  todds: Float32Array;
  /** baseline eligible (real-world electorate) count used for calibration */
  basePop: Float32Array;
  /** shift in Democratic log-odds from changing the group mix inside the cell */
  delta: Float32Array;
  /** people allowed to vote (not turnout-weighted) */
  elig: Float32Array;
}

export interface ModelCtx { base: BaseModel; idIntercepts: Record<string, number>; pums?: Pums; states?: GeoSet; xwalk?: Xwalk; jointCache?: { key: string; corr: JointCorr | null; geo: Map<string, { R: number[]; D: number }> }; jointLRU?: { key: string; corr: JointCorr | null; geo: Map<string, { R: number[]; D: number }> }[] }

/** Correlation correction for the active filters (null when nothing needs correcting). */
export function jointFor(f: Filters, ctx: ModelCtx): JointCorr | null {
  if (!ctx.pums) return null;
  const defs = activeAttrs(f).filter(d => ctx.pums!.meta.attrs.includes(d.key));
  const citDefault = f.attrs.citizenship.every((x, i) => x === [true, true, false, false, false][i]) && (f.weights.citizenship ?? []).every(w => w === 1);
  if (defs.length === 0 || (defs.length === 1 && defs[0].key === 'citizenship' && citDefault)) return null;
  const key = JSON.stringify([defs.map(d => [d.key, f.attrs[d.key], f.weights[d.key]]), f.fullTurnout, f.noncitSens ?? 0]);
  if (ctx.jointCache?.key === key) return ctx.jointCache.corr;
  // a few recent scenarios stay cached (the app re-runs the non-citizen sensitivity bounds alongside the main one)
  const hit = ctx.jointLRU?.find(e => e.key === key);
  if (hit) { ctx.jointCache = hit; return hit.corr; }
  const corr = jointCorrection(ctx.pums, {
    defs, allowed: d => f.attrs[d.key], weight: d => f.weights[d.key], lean: leanFor(f), rho: rhoFor(f), full: f.fullTurnout, noncitSplit: NONCIT_SPLIT,
    acs: ctx.states ? stateMarginals(ctx.states, defs, f, ctx) : undefined,
  });
  ctx.jointCache = { key, corr, geo: new Map() };
  ctx.jointLRU = [ctx.jointCache, ...(ctx.jointLRU ?? [])].slice(0, 4);
  return corr;
}

export function catShares(def: AttrDef, meta: AttrMeta | undefined, set: GeoSet, g: number, r: number, s: number, a: number, e: number, ctx: ModelCtx, f: Filters, stateFips: string, out: Float64Array): boolean {
  const K = def.cats.length;
  out.fill(0, 0, K);
  switch (def.key) {
    case 'citizenship': {
      const ct = set.citizenshipTable(g), ci = cellIndex(r, s, a, e) * 3;
      out[0] = ct[ci]; out[1] = ct[ci + 1];
      const x = ct[ci + 2], sp = NONCIT_SPLIT[r][a];
      // the state's undocumented intensity (Pew 2023 state estimates), as an odds multiplier
      const k = (NONCIT_STATE.undocOddsMultiplier as Record<string, number>)[stateFips] ?? 1;
      const o = (sp[2] / (1 - sp[2])) * k, u = o / (1 + o), sc = (1 - u) / (1 - sp[2]);
      out[2] = x * sp[0] * sc; out[3] = x * sp[1] * sc; out[4] = x * u;
      return true;
    }
    case 'felony': {
      // shares of the cell's adult citizens barred by a felony conviction under current state law
      const st = (FELONY.states as Record<string, { inc: number[]; sup: number[]; post: number[] }>)[stateFips];
      if (!st || a === 0) { out[0] = 1; return true; }
      const i = cellIndex(r, s, a, e), id = set.meta.ids[g];
      // people in prison / jail are counted where the facility is
      const where = id.length === 2 ? 1 : (FELONY.corr as Record<string, number>)[id] ?? 0;
      let inc = 0;
      if (where > 0 && st.inc[i] > 0) {
        const ct = set.citizenshipTable(g), cz = set.cells(g)[i] * (ct[3 * i] + ct[3 * i + 1]);
        inc = cz > 0 ? Math.min(0.9, (st.inc[i] * where) / cz) : 0;
      }
      let sup = st.sup[i], post = st.post[i];
      const tot = inc + sup + post;
      if (tot > 0.95) { const k = 0.95 / tot; inc *= k; sup *= k; post *= k; }
      out[0] = 1 - inc - sup - post; out[1] = post; out[2] = sup; out[3] = inc;
      return true;
    }
    case 'voterId': {
      if (f.idPolicy === 'current') return false;
      if (f.idPolicy === 'photo' && STRICT_PHOTO_ID_STATES.has(stateFips)) return false;
      const t = ID_TARGETS[f.idPolicy];
      const lack = sigmoid(ctx.idIntercepts[f.idPolicy] + ID_RACE[r] + ID_AGE[a] + ID_EDU[e] * t.eduMult);
      out[0] = 1 - lack; out[1] = lack;
      return true;
    }
    case 'top100': {
      if (e >= 3) { const p = top100Share(set, r, s, a, e, stateFips, ctx); out[0] = p; out[1] = 1 - p; } else out[2] = 1;
      return true;
    }
    case 'field': {
      if (e < 3) { out[5] = 1; return true; }
      const v = set.attr(g, meta!); for (let k = 0; k < 5; k++) out[k] = v[k];
      return true;
    }
    case 'hispOrigin': {
      if (r !== 2) { out[7] = 1; return true; }
      const v = set.attr(g, meta!); for (let k = 0; k < 7; k++) out[k] = v[k];
      return true;
    }
    case 'asianOrigin': {
      if (r !== 3) { out[7] = 1; return true; }
      const v = set.attr(g, meta!); for (let k = 0; k < 7; k++) out[k] = v[k];
      return true;
    }
  }
  if (!meta) return false; // survey-only attributes: handled entirely by the microdata (joint.ts)
  const m = meta;
  const ci = m.cond === 'a' ? a : m.cond === 'sa' ? s * NA + a : m.cond === 'ra' ? r * NA + a : 0;
  const v = set.attr(g, m);
  for (let k = 0; k < K; k++) out[k] = v[ci * m.K + k];
  return true;
}

/** One-attribute factors (as computeFactors applies them) for every state x cell, from the state ACS tables. */
function stateMarginals(set: GeoSet, defs: AttrDef[], f: Filters, ctx: ModelCtx) {
  const N = 57 * NCELL;
  const F = defs.map(() => Array.from({ length: NM }, () => new Float64Array(N).fill(1))), D = defs.map(() => new Float64Array(N));
  const metas = defs.map(d => set.meta.attrs.find(m => m.key === d.key));
  const leans = defs.map(leanFor(f)), rhos = defs.map(rhoFor(f)), sh = new Float64Array(16);
  for (let g = 0; g < set.count; g++) {
    const fips = set.meta.ids[g].slice(0, 2), so = +fips * NCELL;
    for (let r = 0; r < NR; r++) for (let s = 0; s < NS; s++) for (let a = 0; a < NA; a++) for (let e = 0; e < NE; e++) {
      const i = cellIndex(r, s, a, e);
      defs.forEach((d, j) => {
        if (d.key === 'citizenship' || !catShares(d, metas[j], set, g, r, s, a, e, ctx, f, fips, sh)) return;
        const m = attrMeasures(d, sh, f.attrs[d.key], f.weights[d.key], leans[j], rhos[j], f.fullTurnout);
        if (m.bas[0] <= 0) return;
        for (let q = 0; q < NM; q++) F[j][q][so + i] = m.bas[q] > 0 ? m.sel[q] / m.bas[q] : 1;
        D[j][so + i] = m.dS - m.dB;
      });
    }
  }
  return { F, D };
}

/** Selected and baseline amounts of one attribute in one cell, per measure (see joint.ts NM), and mean leans. */
function attrMeasures(d: AttrDef, sh: Float64Array, allowed: boolean[], wt: number[] | undefined, lean: number[], rho: number[], full: boolean) {
  const sel = [0, 0, 0], bas = [0, 0, 0];
  let ls = 0, lb = 0;
  for (let k = 0; k < d.cats.length; k++) {
    const p = sh[k];
    if (!p) continue;
    const r = full ? 1 : rho[k], w = wt ? wt[k] : 1;
    if (allowed[k]) { sel[0] += p * r * w; sel[1] += p * w; sel[2] += p; ls += p * r * w * lean[k]; }
    if (d.baseline ? d.baseline.includes(k) : true) { bas[0] += p * r; bas[1] += p; bas[2] += p; lb += p * r * lean[k]; }
  }
  return { sel, bas, dS: sel[0] > 0 ? ls / sel[0] : 0, dB: bas[0] > 0 ? lb / bas[0] : 0 };
}

/** Is the attribute filter (or policy) changing anything? */
export function activeAttrs(f: Filters): AttrDef[] {
  return ATTRS.filter(d => {
    if (d.key === 'citizenship' || d.key === 'felony') return true; // always needed: they define the eligible base
    if (d.key === 'voterId') return f.idPolicy !== 'current';
    return f.attrs[d.key].some(x => !x) || (f.weights[d.key] ?? []).some(w => w !== 1);
  });
}

export function computeFactors(set: GeoSet, g: number, f: Filters, ctx: ModelCtx, out?: CellFactors): CellFactors {
  const res = out ?? { pop: new Float32Array(NCELL), todds: new Float32Array(NCELL), basePop: new Float32Array(NCELL), delta: new Float32Array(NCELL), elig: new Float32Array(NCELL) };
  const cells = set.cells(g);
  const stateFips = set.meta.ids[g].slice(0, 2);
  const act = activeAttrs(f);
  const metas = act.map(d => set.meta.attrs.find(m => m.key === d.key));
  const sh = new Float64Array(16);
  const iqActive = f.iq[0] > 40 || f.iq[1] < 160;
  const full = f.fullTurnout;
  const W = f.weights;
  const corr = jointFor(f, ctx);
  const cOff = (+stateFips) * NCELL;
  let adj = corr ? ctx.jointCache!.geo.get(set.meta.ids[g]) : undefined;
  if (corr && !adj) { adj = geoAdjust(corr, ctx.xwalk, set.meta.ids[g]); ctx.jointCache!.geo.set(set.meta.ids[g], adj); }
  const leans = act.map(leanFor(f)), rhos = act.map(rhoFor(f));
  // people lacking the ID count with weight idAcquire (the share who get one in time)
  const allowedOf = act.map(d => (d.key === 'voterId' ? [true, f.idAcquire > 0] : f.attrs[d.key]));
  const wtOf = act.map(d => (d.key === 'voterId' ? [1, f.idAcquire] : W[d.key]));
  for (let r = 0; r < NR; r++) for (let s = 0; s < NS; s++) for (let a = 0; a < NA; a++) for (let e = 0; e < NE; e++) {
    const i = cellIndex(r, s, a, e);
    const n = cells[i];
    // m1: head-count x vote weight, m2: head-count; tr: turnout odds ratio of the selected vs baseline mix
    let m1 = 1, m2 = 1, tr = 1, delta = 0, baseMult = 0, felBase = 1;
    const coreOk = f.race[r] && f.sex[s] && f.age[a] && f.edu[e];
    const coreW = W.race[r] * W.sex[s] * W.age[a] * W.edu[e];
    for (let j = 0; j < act.length; j++) {
      const d = act[j];
      if (!catShares(d, metas[j], set, g, r, s, a, e, ctx, f, stateFips, sh)) continue;
      const m = attrMeasures(d, sh, allowedOf[j], wtOf[j], leans[j], rhos[j], full);
      if (d.key === 'citizenship') {
        baseMult = (a === 0 ? 0 : m.bas[2]) * felBase; // real-world electorate: adult citizens...
        m1 *= m.sel[1]; m2 *= m.sel[2];
      } else if (d.key === 'felony') {
        felBase = m.bas[2]; baseMult *= m.bas[2]; // ...not barred by a felony conviction
        m1 *= m.sel[1]; m2 *= m.sel[2];
      } else {
        if (m.bas[2] <= 0) continue;
        m1 *= m.sel[1] / m.bas[1]; m2 *= m.sel[2] / m.bas[2];
      }
      if (m.sel[1] > 0 && m.bas[1] > 0 && m.bas[0] > 0) tr *= (m.sel[0] / m.sel[1]) / (m.bas[0] / m.bas[1]);
      if (m.sel[0] > 0) delta += m.dS - m.dB;
    }
    if (corr) {
      // state x cell joint structure, times the place's own survey-trait mix (its PUMAs vs. its state)
      const R = adj!.R;
      m1 *= corr.C[1][cOff + i] * R[1]; m2 *= corr.C[2][cOff + i] * R[2];
      const c1 = corr.C[1][cOff + i] * R[1];
      if (c1 > 0) tr *= (corr.C[0][cOff + i] * R[0]) / c1;
      delta += corr.D[cOff + i] + adj!.D;
    }
    if (iqActive) {
      const q = iqFactors(e, a, f.iq[0], f.iq[1]);
      m1 *= q.share; m2 *= q.share;
      if (!full) tr *= q.turnoutRatio;
      delta += q.lean;
    }
    res.basePop[i] = n * baseMult;
    res.pop[i] = coreOk ? n * m1 * coreW : 0;
    res.todds[i] = full || !(tr > 0) ? 0 : Math.log(tr);
    res.delta[i] = delta;
    res.elig[i] = coreOk ? n * m2 : 0;
  }
  return res;
}
