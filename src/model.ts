// The voter model: who is in the population (Census cells + attribute shares), how likely each
// group is to vote and how it leans, and the filters / policy scenarios that change who may vote.
import { NR, NS, NA, NE, NCELL, cellIndex } from './data';
import type { GeoSet, AttrMeta } from './data';
import { jointCorrection } from './joint';
import type { Pums, JointCorr } from './joint';
import PARTIALS from './partials.json';

/** Mutually adjusted (partial) effects fitted on Census microdata — see src/joint.ts fitPartials. */
const PART = PARTIALS as Record<string, { lean: number[]; rho: number[] }>;
export const leanOf = (d: AttrDef) => PART[d.key]?.lean ?? d.lean;
export const rhoOf = (d: AttrDef) => PART[d.key]?.rho ?? d.rho;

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
    key: 'voterId', label: 'Voter ID requirement', group: 'Who is eligible',
    cats: ['Has the required ID / document', 'Lacks it'], lean: [0, 0.1], rho: [1, 0.55], modeled: true,
    source: 'MODELED. Share of voting-age citizens lacking each document: strict photo ID ≈9%, documentary proof of citizenship ≈9% (Brennan Center 2024 “Citizens Without Proof”), valid passport ≈50% lack one (State Dept. passport counts). Higher among Black, Hispanic, young, elderly and less-educated citizens. States that already require strict photo ID are not double-counted.',
  },
  {
    key: 'income', label: 'Household income', group: 'Economics',
    cats: ['Under $25k', '$25–50k', '$50–75k', '$75–100k', '$100–150k', '$150–200k', '$200k+'],
    lean: [0.25, 0.1, 0, -0.05, -0.1, -0.1, -0.05], rho: [0.72, 0.86, 0.96, 1.03, 1.08, 1.12, 1.15],
    source: 'ACS B19037 (household income by age of householder), applied to people by age; 16–24 year-olds partly assigned their parents’ household income.',
  },
  {
    key: 'poverty', label: 'Poverty status', group: 'Economics', cats: ['Below poverty line', 'At or above poverty line'],
    lean: [0.25, 0], rho: [0.72, 1.03], source: 'ACS B17001 (by sex and age).',
  },
  {
    key: 'occupation', label: 'Work & occupation', group: 'Economics',
    cats: ['Management / professional / science / arts', 'Service', 'Sales & office', 'Construction / natural resources / maintenance', 'Production / transportation', 'Active-duty military', 'Unemployed', 'Not in labor force (retired, student, homemaker…)'],
    lean: [0.15, 0.1, 0, -0.45, -0.25, -0.4, 0.2, 0], rho: [1.08, 0.88, 1, 0.86, 0.86, 0.6, 0.78, 1.0],
    source: 'ACS B23001 (employment by sex & age) × C24010 (occupation by sex).',
  },
  {
    key: 'homeowner', label: 'Homeowner or renter', group: 'Economics', cats: ['Owns home', 'Rents'],
    lean: [-0.15, 0.25], rho: [1.1, 0.8], source: 'ACS B25007 (tenure by age of householder), applied to people by age.',
  },
  {
    key: 'insurance', label: 'Health insurance', group: 'Economics', cats: ['Insured', 'Uninsured'],
    lean: [0, 0], rho: [1.02, 0.7], source: 'ACS B27001 (by sex and age).',
  },
  {
    key: 'veteran', label: 'Veteran status', group: 'Life & family', cats: ['Veteran', 'Not a veteran'],
    lean: [-0.45, 0], rho: [1.12, 1], source: 'ACS B21001 (by sex and age).',
  },
  {
    key: 'marital', label: 'Marital status', group: 'Life & family', cats: ['Never married', 'Married', 'Divorced / separated', 'Widowed'],
    lean: [0.3, -0.25, 0.1, 0.05], rho: [0.88, 1.08, 0.95, 1], source: 'ACS B12002 (by sex and age).',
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
    lean: [0.35, -0.05, 0], rho: [1.1, 1, 1], modeled: true,
    source: "MODELED — the Census does not ask where you went to school. Assumes ≈14% of bachelor's holders and ≈24% of graduate-degree holders attended a top-100 (U.S. News national) university, based on degree-completion counts (IPEDS).",
  },
];

export const ATTR_BY_KEY = Object.fromEntries(ATTRS.map(a => [a.key, a]));

// ------------------------------------------------------------------------------------------
// Base national model: logistic turnout and logistic Democratic two-party preference with
// race, sex, age, education and a white x college interaction. Coefficients are fitted at
// start-up so the nation-wide electorate reproduces these published group figures.
export const TURNOUT_TARGETS = {
  // CPS Nov 2024 Voting & Registration supplement (self-reported, share of citizens), approx.
  race: [0.70, 0.60, 0.51, 0.56, 0.55, 0.58],
  sex: [0.63, 0.67],
  age: [0.40, 0.49, 0.57, 0.62, 0.69, 0.74],
  edu: [0.38, 0.54, 0.65, 0.77, 0.83],
};
export const PREF_TARGETS = {
  // two-party Democratic share among 2024 voters (Pew validated voters / Catalist / AP VoteCast blend), approx.
  race: [0.44, 0.85, 0.52, 0.60, 0.43, 0.52],
  sex: [0.44, 0.53],
  age: [0.56, 0.55, 0.52, 0.50, 0.44, 0.49],
  /** education among WHITE voters; other groups get a damped version of the same gradient (EDU_SLOPE_BY_RACE) */
  whiteEdu: [0.31, 0.30, 0.37, 0.52, 0.60],
};
/** education's partisan effect is much smaller among non-white voters (Pew/Catalist 2020–24); white voters get the full effect plus the white x college term */
export const EDU_SLOPE_BY_RACE = [1, 0.15, 0.35, 0.45, 0.6, 0.6];
/** how much of a place's local partisan shift applies to each race (racially polarized regions) */
export const RACE_SHIFT_DAMP = [1.0, 0.35, 0.7, 0.6, 0.8, 0.8];

export interface BaseModel { turnLogit: Float64Array; prefLogit: Float64Array; coefs: Record<string, number[]> }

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
  const computeTurn = () => { for (let i = 0; i < NCELL; i++) { const d = dims(i); turn[i] = sigmoid(tc.race[d.r] + tc.sex[d.s] + tc.age[d.a] + tc.edu[d.e]); } };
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
  computeTurn();
  const pc = { race: new Array(NR).fill(0), sex: [0, 0], age: new Array(NA).fill(0), whiteEdu: new Array(NE).fill(0) };
  const pref = new Float64Array(NCELL);
  const computePref = () => { for (let i = 0; i < NCELL; i++) { const d = dims(i); pref[i] = pc.race[d.r] + pc.sex[d.s] + pc.age[d.a] + (pc.whiteEdu[d.e] - pc.whiteEdu[1]) * EDU_SLOPE_BY_RACE[d.r]; } };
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
  pc.age[0] = pc.age[1] + 0.05;
  computePref();
  return { turnLogit: Float64Array.from(turn, p => logit(Math.min(Math.max(p, 1e-6), 1 - 1e-6))), prefLogit: pref, coefs: { ...tc, ...pc } as any };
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
  fullTurnout: boolean;
}

export function defaultFilters(): Filters {
  const attrs: Record<string, boolean[]> = {};
  for (const a of ATTRS) attrs[a.key] = a.cats.map((_, i) => (a.defaultAllowed ? a.defaultAllowed.includes(i) : true));
  const weights: Record<string, number[]> = { race: new Array(NR).fill(1), sex: [1, 1], age: new Array(NA).fill(1), edu: new Array(NE).fill(1) };
  for (const a of ATTRS) weights[a.key] = a.cats.map(() => 1);
  return {
    race: new Array(NR).fill(true), sex: [true, true], age: [false, true, true, true, true, true], edu: new Array(NE).fill(true),
    attrs, weights, iq: [40, 160], idPolicy: 'current', fullTurnout: false,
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

// IQ (modeled): normal within education level; IQ is not measured by the Census.
const IQ_MEAN = [87, 95, 100, 107, 113];
const IQ_SD = 12;
function normCdf(x: number) {
  // Abramowitz-Stegun
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
export function iqShare(e: number, a: number, lo: number, hi: number) {
  const mu = a === 0 ? 100 : IQ_MEAN[e], sd = a === 0 ? 15 : IQ_SD;
  return Math.max(0, normCdf((hi - mu) / sd) - normCdf((lo - mu) / sd));
}

// ------------------------------------------------------------------------------------------
/** Per-geography per-cell multipliers produced by a filter set. */
export interface CellFactors {
  /** people in the cell who may vote, weighted by relative turnout propensity (absolute count) */
  pop: Float32Array;
  /** baseline eligible (real-world electorate) count used for calibration */
  basePop: Float32Array;
  /** shift in Democratic log-odds from changing the group mix inside the cell */
  delta: Float32Array;
  /** people allowed to vote (not turnout-weighted) */
  elig: Float32Array;
}

export interface ModelCtx { base: BaseModel; idIntercepts: Record<string, number>; pums?: Pums; states?: GeoSet; jointCache?: { key: string; corr: JointCorr | null } }

/** Correlation correction for the active filters (null when nothing needs correcting). */
export function jointFor(f: Filters, ctx: ModelCtx): JointCorr | null {
  if (!ctx.pums) return null;
  const defs = activeAttrs(f).filter(d => ctx.pums!.meta.attrs.includes(d.key));
  const citDefault = f.attrs.citizenship.every((x, i) => x === [true, true, false, false, false][i]) && (f.weights.citizenship ?? []).every(w => w === 1);
  if (defs.length === 0 || (defs.length === 1 && defs[0].key === 'citizenship' && citDefault)) return null;
  const key = JSON.stringify([defs.map(d => [d.key, f.attrs[d.key], f.weights[d.key]]), f.fullTurnout]);
  if (ctx.jointCache?.key === key) return ctx.jointCache.corr;
  const corr = jointCorrection(ctx.pums, {
    defs, allowed: d => f.attrs[d.key], weight: d => f.weights[d.key], lean: leanOf, rho: rhoOf, full: f.fullTurnout, noncitSplit: NONCIT_SPLIT,
    acs: ctx.states ? stateMarginals(ctx.states, defs, f, ctx) : undefined,
  });
  ctx.jointCache = { key, corr };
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
      out[2] = x * sp[0]; out[3] = x * sp[1]; out[4] = x * sp[2];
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
      if (e === 3) { out[0] = 0.14; out[1] = 0.86; } else if (e === 4) { out[0] = 0.24; out[1] = 0.76; } else out[2] = 1;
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
  const m = meta!;
  const ci = m.cond === 'a' ? a : m.cond === 'sa' ? s * NA + a : m.cond === 'ra' ? r * NA + a : 0;
  const v = set.attr(g, m);
  for (let k = 0; k < K; k++) out[k] = v[ci * m.K + k];
  return true;
}

/** One-attribute factors (as computeFactors applies them) for every state x cell, from the state ACS tables. */
function stateMarginals(set: GeoSet, defs: AttrDef[], f: Filters, ctx: ModelCtx) {
  const J = defs.length, N = 57 * NCELL;
  const F = defs.map(() => new Float64Array(N).fill(1)), D = defs.map(() => new Float64Array(N)), F1 = defs.map(() => new Float64Array(N).fill(1));
  const metas = defs.map(d => set.meta.attrs.find(m => m.key === d.key));
  const leans = defs.map(leanOf), rhos = defs.map(rhoOf), sh = new Float64Array(16);
  for (let g = 0; g < set.count; g++) {
    const fips = set.meta.ids[g].slice(0, 2), so = +fips * NCELL;
    for (let r = 0; r < NR; r++) for (let s = 0; s < NS; s++) for (let a = 0; a < NA; a++) for (let e = 0; e < NE; e++) {
      const i = cellIndex(r, s, a, e);
      for (let j = 0; j < J; j++) {
        const d = defs[j];
        if (d.key === 'citizenship' || !catShares(d, metas[j], set, g, r, s, a, e, ctx, f, fips, sh)) continue;
        const allowed = f.attrs[d.key], wt = f.weights[d.key];
        let sS = 0, sB = 0, dS = 0, dB = 0, s1 = 0, b1 = 0;
        for (let k = 0; k < d.cats.length; k++) {
          const w = sh[k] * (f.fullTurnout ? 1 : rhos[j][k]);
          sB += w; dB += w * leans[j][k]; b1 += sh[k];
          if (allowed[k]) { const v = w * (wt ? wt[k] : 1); sS += v; dS += v * leans[j][k]; s1 += sh[k]; }
        }
        if (sB <= 0) continue;
        F[j][so + i] = sS / sB; F1[j][so + i] = b1 > 0 ? s1 / b1 : 1;
        D[j][so + i] = (sS > 0 ? dS / sS : 0) - dB / sB;
      }
    }
  }
  return { F, D, F1 };
}

/** Is the attribute filter (or policy) changing anything? */
export function activeAttrs(f: Filters): AttrDef[] {
  return ATTRS.filter(d => {
    if (d.key === 'citizenship') return true; // always needed: defines the eligible base
    if (d.key === 'voterId') return f.idPolicy !== 'current';
    return f.attrs[d.key].some(x => !x) || (f.weights[d.key] ?? []).some(w => w !== 1);
  });
}

export function computeFactors(set: GeoSet, g: number, f: Filters, ctx: ModelCtx, out?: CellFactors): CellFactors {
  const res = out ?? { pop: new Float32Array(NCELL), basePop: new Float32Array(NCELL), delta: new Float32Array(NCELL), elig: new Float32Array(NCELL) };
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
  const leans = act.map(leanOf), rhos = act.map(rhoOf);
  for (let r = 0; r < NR; r++) for (let s = 0; s < NS; s++) for (let a = 0; a < NA; a++) for (let e = 0; e < NE; e++) {
    const i = cellIndex(r, s, a, e);
    const n = cells[i];
    let mult = 1, delta = 0, baseMult = 0, mult1 = 1;
    const coreOk = f.race[r] && f.sex[s] && f.age[a] && f.edu[e];
    const coreW = W.race[r] * W.sex[s] * W.age[a] * W.edu[e];
    for (let j = 0; j < act.length; j++) {
      const d = act[j];
      if (!catShares(d, metas[j], set, g, r, s, a, e, ctx, f, stateFips, sh)) continue;
      const allowed = d.key === 'voterId' ? [true, false] : f.attrs[d.key];
      const wt = d.key === 'voterId' ? undefined : W[d.key];
      let sS = 0, sB = 0, dS = 0, dB = 0, popB = 0, s1 = 0, b1 = 0;
      for (let k = 0; k < d.cats.length; k++) {
        const rho = full ? 1 : rhos[j][k];
        const w = sh[k] * rho;
        const inBase = d.baseline ? d.baseline.includes(k) : true;
        if (inBase) { sB += w; dB += w * leans[j][k]; popB += sh[k] * (full ? 1 : rho); }
        if (allowed[k]) { const v = w * (wt ? wt[k] : 1); sS += v; dS += v * leans[j][k]; s1 += sh[k]; }
        if (inBase) b1 += sh[k];
      }
      if (d.key === 'citizenship') {
        // absolute: share of the cell's residents who may vote (turnout-weighted)
        baseMult = a === 0 ? 0 : popB;
        mult *= sS; mult1 *= s1;
        if (sS > 0 && sB > 0) delta += dS / sS - dB / sB; else if (sS > 0) delta += dS / sS;
      } else {
        if (sB <= 0) continue;
        mult *= sS / sB; mult1 *= b1 > 0 ? s1 / b1 : 0;
        if (sS > 0) delta += dS / sS - dB / sB;
      }
    }
    if (corr) { mult *= corr.C[cOff + i]; delta += corr.D[cOff + i]; mult1 *= corr.C1[cOff + i]; }
    if (iqActive) { const q = iqShare(e, a, f.iq[0], f.iq[1]); mult *= q; mult1 *= q; }
    res.basePop[i] = n * baseMult;
    res.pop[i] = coreOk ? n * mult * coreW : 0;
    res.delta[i] = delta;
    res.elig[i] = coreOk ? n * mult1 : 0;
  }
  return res;
}
