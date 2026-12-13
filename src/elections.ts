// Contests (each "last race" per seat), per-place calibration and simulation.
import senateData from '../data/elections/senate.json';
import govData from '../data/elections/governors.json';
import houseData from '../data/elections/house.json';
import presState from '../data/elections/president_state.json';
import { NCELL, NR, NS, NA, NE, ABBR_FIPS } from './data';
import type { GeoSet } from './data';
import { computeFactors, defaultFilters, sigmoid, STATE_RACE_PREF, STATE_RACE_PREF_SD, STATE_RACE_TURN, turnAgeCoef } from './model';
import EI from './ei_params.json';
import CPS_TURN from './cps_turn_adj.json';
/** state x race turnout offsets from the CPS (fit_cps_turn.ts); settable so the fitting script can iterate */
let CPS_ADJ = ((CPS_TURN as any).states ?? {}) as Record<string, number[]>;
/**
 * Which races' turnout the voter files pin down, by state. White / Black / everyone else where race is recorded
 * for nearly every voter (SC, AL, LA: under 0.5% unknown); only the Black share in North Carolina, where 7% of
 * voters' race is unknown and Hispanic / Asian voters are under-recorded (they'd otherwise show implausibly low
 * turnout; against the CPS, Black turnout gaps agree within its margin of error and Hispanic ones don't).
 */
export function observedGroups(fips: string): number[] {
  const unknown = ((TURNOUT_BY_RACE as any).unknownShare?.[fips] ?? 0) as number;
  return unknown > 0.02 ? [0, 1, 0, 0, 0, 0] : [0, 1, 2, 2, 2, 2];
}
export function setCpsTurnAdj(a: Record<string, number[]>) { CPS_ADJ = a; }
import TURNOUT_BY_RACE from '../data/elections/turnout_by_race.json';
import type { CellFactors, Filters, ModelCtx } from './model';

export type Office = 'president' | 'senate' | 'governor' | 'house' | 'presCounty';
export type GeoKind = 'states' | 'cds' | 'counties';
export type Party = 'D' | 'R';

interface Cand { name: string; party: string; votes?: number | null; pct: number; caucus?: string }
interface RawRace { state: string; stateFips?: string; year: number; candidates: Cand[]; winner: string; winnerParty: string; caucus?: string; uncontested?: boolean; sameParty?: boolean; totalVotes?: number; notes?: string; class?: number; special?: boolean; district?: number }

export interface Contest {
  id: string;
  office: Office;
  geo: GeoKind;
  geoId: string;
  geoIndex: number;
  state: string; // USPS
  label: string;
  year: number;
  ev?: number;
  seatClass?: number;
  dName: string; rName: string;
  dLabel: string; rLabel: string; // party labels, e.g. "D", "I (D-side)"
  actualD: number; actualR: number; actualTotal: number;
  actualWinner: Party;
  /** winner cannot change in a two-sided simulation (uncontested / same-party race) */
  fixed: boolean;
  fixedReason?: string;
  winnerName: string;
  notes?: string;
  // calibration
  tau: number; delta: number;
  /** turnout shift per race (all equal to tau unless the state publishes turnout by race) */
  tauR: number[];
  /** how this place's partisan shift is shared among races (ecological inference; see fit_ei.ts) */
  k: number[];
  /** posterior SD (log-odds) of each race's local preference under the EI model: how uncertain the split is */
  eiSd: number[];
}

const isDside = (c: Cand) => c.party === 'D' || c.party === 'DFL' || c.caucus === 'D';

/** Collapse a multi-candidate race to the two sides the simulator models. */
function sides(r: RawRace): { dName: string; rName: string; dLabel: string; rLabel: string; d: number; rr: number; total: number; fixed: boolean; why?: string } {
  const cands = r.candidates.filter(c => c.name !== 'Others');
  const val = (c: Cand) => (c.votes ?? null) !== null ? (c.votes as number) : c.pct;
  const total = r.totalVotes ?? cands.reduce((s, c) => s + val(c), 0);
  const indAlign = (c: Cand) => c.party === 'I' && r.caucus === 'D' && r.winner === c.name;
  let D = cands.filter(c => isDside(c) || indAlign(c));
  let R = cands.filter(c => c.party === 'R');
  let dLabel = 'D', rLabel = 'R';
  const nonR = cands.filter(c => c.party !== 'R').sort((a, b) => val(b) - val(a));
  const bestD = D.length ? Math.max(...D.map(val)) : 0;
  if (nonR.length && !D.includes(nonR[0]) && val(nonR[0]) > bestD && R.length) {
    // an independent led the non-Republican field (e.g. Osborn NE, McMullin UT, Bodnar MT): independent + any Democrats form the anti-R side
    D = [nonR[0], ...D];
    dLabel = `${nonR[0].party} (anti-R side)`;
  } else if (D.some(c => c.party !== 'D')) dLabel = D[0].party === 'I' ? 'I (caucuses D)' : D[0].party;
  if (R.length === 0) {
    const nonD = cands.filter(c => !D.includes(c)).sort((a, b) => val(b) - val(a));
    if (nonD.length) { R = [nonD[0]]; rLabel = `${nonD[0].party} (anti-D side)`; }
  }
  // Each side's votes = its whole party bloc (e.g. all Democrats vs all Republicans in Louisiana's jungle
  // primary or Alaska's ranked-choice race), so same-side vote splitting doesn't distort the calibrated
  // margin. If bloc totals would contradict the real winner (a plurality won thanks to a split), fall
  // back to the head-to-head between each side's leading candidate.
  const top = (xs: Cand[]) => xs.slice().sort((a, b) => val(b) - val(a))[0];
  const sum = (xs: Cand[]) => xs.reduce((s, c) => s + val(c), 0);
  let d = sum(D), rr = sum(R);
  const winnerD = D.some(c => c.name === r.winner), winnerR = R.some(c => c.name === r.winner);
  if ((winnerD && d < rr) || (winnerR && rr < d)) { d = D.length ? val(top(D)) : 0; rr = R.length ? val(top(R)) : 0; }
  let fixed = false, why: string | undefined;
  if (r.uncontested || D.length === 0 || R.length === 0 || d === 0 || rr === 0) { fixed = true; why = 'Uncontested by one side — winner held fixed'; }
  if (r.sameParty) { fixed = true; why = 'Both finalists from the same party — winner held fixed'; }
  const hasVotes = cands.some(c => (c.votes ?? null) !== null && (c.votes as number) > 0);
  void total;
  return { dName: top(D)?.name ?? '—', rName: top(R)?.name ?? '—', dLabel, rLabel, d, rr, total: hasVotes ? d + rr : 0, fixed, why };
}

export function buildContests(sets: Record<GeoKind, GeoSet>, countyResults?: Record<string, { dem: number; rep: number; total: number }>): Contest[] {
  const out: Contest[] = [];
  const mk = (office: Office, geo: GeoKind, geoId: string, r: RawRace, extra: Partial<Contest>) => {
    const idx = sets[geo].index.get(geoId);
    if (idx === undefined) { console.warn('no geography for', office, geoId); return; }
    const sd = sides(r);
    const wp: Party = r.caucus === 'D' || r.winnerParty === 'D' ? 'D' : r.winnerParty === 'R' ? 'R' : (sd.d >= sd.rr ? 'D' : 'R');
    out.push({
      id: `${office}-${geoId}${extra.seatClass ? '-' + extra.seatClass : ''}`, office, geo, geoId, geoIndex: idx, state: r.state,
      label: '', year: r.year, dName: sd.dName, rName: sd.rName, dLabel: sd.dLabel, rLabel: sd.rLabel,
      actualD: sd.d, actualR: sd.rr, actualTotal: sd.total, actualWinner: wp, fixed: sd.fixed, fixedReason: sd.why,
      winnerName: r.winner, notes: r.notes, tau: 0, delta: 0, tauR: [0, 0, 0, 0, 0, 0], k: [1, 1, 1, 1, 1, 1], eiSd: [0, 0, 0, 0, 0, 0], ...extra,
    });
  };
  for (const s of presState.states as any[]) {
    mk('president', 'states', s.stateFips, {
      state: s.state, year: 2024, winner: s.dem > s.rep ? 'Kamala Harris' : 'Donald Trump', winnerParty: s.dem > s.rep ? 'D' : 'R', totalVotes: s.total,
      candidates: [{ name: 'Kamala Harris', party: 'D', votes: s.dem, pct: 0 }, { name: 'Donald Trump', party: 'R', votes: s.rep, pct: 0 }],
    }, { ev: s.ev, label: `President — ${s.state}` });
  }
  for (const s of presState.districts as any[]) {
    const id = ABBR_FIPS[s.state] + String(s.district).padStart(2, '0');
    mk('president', 'cds', id, {
      state: s.state, year: 2024, winner: s.dem > s.rep ? 'Kamala Harris' : 'Donald Trump', winnerParty: s.dem > s.rep ? 'D' : 'R', totalVotes: s.total,
      candidates: [{ name: 'Kamala Harris', party: 'D', votes: s.dem, pct: 0 }, { name: 'Donald Trump', party: 'R', votes: s.rep, pct: 0 }],
    }, { ev: s.ev, label: `President — ${s.state}-${s.district}` });
  }
  for (const r of senateData as RawRace[]) mk('senate', 'states', ABBR_FIPS[r.state], r, { seatClass: r.class, label: `Senate — ${r.state} (class ${r.class}${r.special ? ', special' : ''})` });
  for (const r of govData as RawRace[]) mk('governor', 'states', ABBR_FIPS[r.state], r, { label: `Governor — ${r.state}` });
  for (const r of houseData as RawRace[]) {
    const id = ABBR_FIPS[r.state] + String(r.district).padStart(2, '0');
    mk('house', 'cds', id, r, { label: `House — ${r.state}-${r.district === 0 ? 'AL' : r.district}` });
  }
  if (countyResults) {
    for (const [fips, v] of Object.entries(countyResults)) {
      const st = Object.entries(ABBR_FIPS).find(([, f]) => f === fips.slice(0, 2))?.[0] ?? '';
      mk('presCounty', 'counties', fips, {
        state: st, year: 2024, winner: v.dem > v.rep ? 'Kamala Harris' : 'Donald Trump', winnerParty: v.dem > v.rep ? 'D' : 'R', totalVotes: v.total,
        candidates: [{ name: 'Kamala Harris', party: 'D', votes: v.dem, pct: 0 }, { name: 'Donald Trump', party: 'R', votes: v.rep, pct: 0 }],
      }, { label: 'President (county)' });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------
/** Shared per-geography baseline factors (real-world electorate), cached. */
export class Engine {
  readonly sets: Record<GeoKind, GeoSet>;
  readonly ctx: ModelCtx;
  contests: Contest[];
  private baseFactors = new Map<string, CellFactors>();
  private dampByCell = new Float32Array(NCELL);
  /** voters by race in the 2024 general election, from state voter files that record race (see scripts/elections/turnout_by_race.py) */
  private raceTurnout(c: Contest): { g: number[]; n: number[] } | null {
    if (c.year !== 2024) return null;
    type O = { g: number[]; n: number[] };
    const T = TURNOUT_BY_RACE as unknown as { counties: Record<string, O>; states: Record<string, O> };
    const o = c.geo === 'counties' ? T.counties[c.geoId] : c.geo === 'states' ? T.states[c.geoId] : undefined;
    if (!o) return null;
    const g = observedGroups(c.geoId.slice(0, 2)), n = [0, 0, 0];
    o.n.forEach((x, j) => { n[g[Math.min(j, 2)]] += x; }); // file groups are numbered white 0, Black 1, then the rest
    return { g, n: n.slice(0, Math.max(...g) + 1) };
  }
  constructor(sets: Record<GeoKind, GeoSet>, ctx: ModelCtx, contests: Contest[]) {
    this.sets = sets; this.ctx = ctx; this.contests = contests;
    for (let i = 0; i < NCELL; i++) this.dampByCell[i] = Math.floor(i / (NE * NA * NS)); // race of cell
    const def = defaultFilters();
    for (const c of contests) {
      const key = c.geo + c.geoIndex;
      if (!this.baseFactors.has(key)) this.baseFactors.set(key, computeFactors(sets[c.geo], c.geoIndex, def, ctx));
      this.calibrate(c, this.baseFactors.get(key)!);
    }
  }

  /** add (and calibrate) more contests later, e.g. counties once their data has loaded */
  addContests(list: Contest[]) {
    for (const c of list) this.calibrate(c, this.baseline(c.geo, c.geoIndex));
    this.contests = this.contests.concat(list);
  }

  /** per-cell simulated votes and Democratic votes for one contest */
  cellVotes(c: Contest, f: CellFactors, fullTurnout: boolean) {
    const { T, P } = this.surfaces(c), damp = this.dampByCell;
    const v = new Float64Array(NCELL), d = new Float64Array(NCELL);
    for (let i = 0; i < NCELL; i++) {
      const p = f.pop[i];
      if (p <= 0) continue;
      v[i] = p * (fullTurnout ? 1 : sigmoid(T[i] + c.tauR[damp[i]] + f.todds[i]));
      d[i] = v[i] * sigmoid(P[i] + c.k[damp[i]] * c.delta + f.delta[i]);
    }
    return { v, d };
  }

  baseline(geo: GeoKind, g: number) {
    const key = geo + g;
    let f = this.baseFactors.get(key);
    if (!f) { f = computeFactors(this.sets[geo], g, defaultFilters(), this.ctx); this.baseFactors.set(key, f); }
    return f;
  }

  /**
   * The contest's own base surfaces: national cell model + the state's race-specific offsets (CES 2024;
   * turnout offsets at half strength because voter-file matching is noisier for minority respondents),
   * and for midterm / off-year races a steeper age gradient in turnout (CPS 2022: the 18-24 vs 65+
   * turnout gap is ~1.6x the presidential-year gap in log-odds).
   */
  private baseSurfaces = new Map<string, { T: Float64Array; P: Float64Array }>();
  surfaces(c: Contest) {
    const key = c.geoId.slice(0, 2) + (c.year % 4 === 0 ? 'p' : 'm');
    let b = this.baseSurfaces.get(key);
    if (!b) {
      const T0 = this.ctx.base.turnLogit, P0 = this.ctx.base.prefLogit;
      const sp = STATE_RACE_PREF[c.geoId.slice(0, 2)] ?? new Array(NR).fill(0), stt = STATE_RACE_TURN[c.geoId.slice(0, 2)] ?? new Array(NR).fill(0);
      const mid = c.year % 4 !== 0;
      const cps = CPS_ADJ[c.geoId.slice(0, 2)] ?? [];
      const T = new Float64Array(NCELL), P = new Float64Array(NCELL);
      for (let i = 0; i < NCELL; i++) {
        const r = Math.floor(i / (NE * NA * NS)), a = Math.floor(i / NE) % NA;
        T[i] = T0[i] + 0.5 * stt[r] + (cps[r] ?? 0) + (mid ? 0.6 * (turnAgeCoef[a] - turnAgeCoef[4]) : 0);
        P[i] = P0[i] + sp[r];
      }
      b = { T, P };
      this.baseSurfaces.set(key, b);
    }
    return b;
  }

  private calibrate(c: Contest, f: CellFactors) {
    const { T, P } = this.surfaces(c);
    // 1) turnout shift so the modeled electorate casts the actual number of two-party votes
    let eligible = 0;
    for (let i = 0; i < NCELL; i++) eligible += f.basePop[i];
    const target = c.actualTotal > 0 ? Math.min(c.actualTotal, 0.97 * eligible) : 0.6 * eligible;
    let lo = -8, hi = 8;
    for (let it = 0; it < 50; it++) {
      const mid = (lo + hi) / 2; let v = 0;
      for (let i = 0; i < NCELL; i++) if (f.basePop[i] > 0) v += f.basePop[i] * sigmoid(T[i] + mid);
      if (v > target) hi = mid; else lo = mid;
    }
    c.tau = (lo + hi) / 2;
    c.tauR = new Array(NR).fill(c.tau);
    // 1b) where the state publishes who voted by race (voter files that record race), use it: each race's
    //     turnout shift is solved so the modeled electorate has the observed racial make-up
    const obs = this.raceTurnout(c);
    if (obs) {
      // groups of races the file reports together (Louisiana: white / Black / other)
      const tot = obs.n.reduce((p, q) => p + q, 0);
      for (let j = 0; j < obs.n.length; j++) {
        let lo3 = c.tau - 3, hi3 = c.tau + 3;
        const want = target * (obs.n[j] / Math.max(tot, 1));
        for (let it = 0; it < 50; it++) {
          const mid = (lo3 + hi3) / 2; let v = 0;
          for (let i = 0; i < NCELL; i++) if (obs.g[this.dampByCell[i]] === j && f.basePop[i] > 0) v += f.basePop[i] * sigmoid(T[i] + mid);
          if (v > want) hi3 = mid; else lo3 = mid;
        }
        for (let r = 0; r < NR; r++) if (obs.g[r] === j) c.tauR[r] = (lo3 + hi3) / 2;
      }
    }
    // 2) how a local partisan shift is shared among races: posterior mean under the fitted EI prior,
    //    k_r = lambda_r (a.lambda) + sigma_r^2 a_r, with a_r = race r's share of votes x mean p(1-p)
    const a = new Array(NR).fill(0);
    let vt = 0;
    for (let i = 0; i < NCELL; i++) {
      if (f.basePop[i] <= 0) continue;
      const w = f.basePop[i] * sigmoid(T[i] + c.tauR[this.dampByCell[i]]), p = sigmoid(P[i]);
      vt += w; a[this.dampByCell[i]] += w * p * (1 - p);
    }
    let al = 0;
    for (let r = 0; r < NR; r++) { a[r] /= Math.max(vt, 1e-9); al += a[r] * EI.lambda[r]; }
    const k = a.map((ar, r) => EI.lambda[r] * al + EI.sigma[r] * EI.sigma[r] * ar);
    const km = Math.max(...k, 1e-9);
    // posterior variance of race r's local deviation given the observed result: prior variance minus what the
    // county's result reveals, Var = lambda_r^2 + sigma_r^2 - (Sigma a)_r^2 / (a' Sigma a + nugget^2)
    const V = a.reduce((t, ar, r) => t + ar * k[r], 0) + Math.max(EI.nugget, 0.005) ** 2;
    //  plus the survey's own uncertainty about how each race votes in this state (posterior SD of the CES
    //  state x race offset), which no local result can correct
    const ps = STATE_RACE_PREF_SD[c.geoId.slice(0, 2)] ?? new Array(NR).fill(0.3);
    c.eiSd = k.map((kr, r) => Math.sqrt(Math.max(0, EI.lambda[r] ** 2 + EI.sigma[r] ** 2 - (kr * kr) / V) + ps[r] ** 2));
    c.k = k.map(x => x / km);
    // 3) partisan shift so the modeled two-party Democratic share matches the actual result
    const share = c.actualD / Math.max(c.actualD + c.actualR, 1e-9);
    const tgt = Math.min(Math.max(share, 0.005), 0.995);
    lo = -40; hi = 40;
    for (let it = 0; it < 50; it++) {
      const mid = (lo + hi) / 2; let v = 0, d = 0;
      for (let i = 0; i < NCELL; i++) {
        if (f.basePop[i] <= 0) continue;
        const w = f.basePop[i] * sigmoid(T[i] + c.tauR[this.dampByCell[i]]);
        v += w; d += w * sigmoid(P[i] + c.k[this.dampByCell[i]] * mid);
      }
      if (d / v > tgt) hi = mid; else lo = mid;
    }
    c.delta = (lo + hi) / 2;
  }

  /** Votes for one contest given filter factors for its geography. */
  private turnCache = new Map<string, Float32Array>();
  private prefCache = new Map<string, Float32Array>();
  private contestArrays(c: Contest) {
    let t = this.turnCache.get(c.id), p = this.prefCache.get(c.id);
    if (!t || !p) {
      const { T, P } = this.surfaces(c), damp = this.dampByCell;
      t = new Float32Array(NCELL); p = new Float32Array(NCELL);
      for (let i = 0; i < NCELL; i++) { t[i] = T[i] + c.tauR[damp[i]]; p[i] = P[i] + c.k[damp[i]] * c.delta; }
      this.turnCache.set(c.id, t); this.prefCache.set(c.id, p);
    }
    return { t, p };
  }

  votes(c: Contest, f: CellFactors, fullTurnout: boolean) {
    const { t, p: pl } = this.contestArrays(c);
    let d = 0, v = 0;
    for (let i = 0; i < NCELL; i++) {
      const p = f.pop[i];
      if (p <= 0) continue;
      const w = fullTurnout ? p : p / (1 + Math.exp(-(t[i] + f.todds[i])));
      v += w; d += w / (1 + Math.exp(-(pl[i] + f.delta[i])));
    }
    return { d, r: v - d, total: v };
  }
}

/** One CES 2024 policy question (src/issues.json, from scripts/research/ces_issues.py): log-odds of support by cell
 *  among Harris voters (D) and Trump voters (R), plus state x race offsets for each. */
export interface Issue {
  id: string; col: string; topic: string; label: string; question: string;
  cellsD: number[]; cellsR: number[]; stateD: Record<string, number[]>; stateR: Record<string, number[]>;
  nD: number; nR: number; cesVoters: number; cesHarris: number; cesTrump: number;
}
export interface IssueResult { yes: number; total: number; yesD: number; d: number }

/**
 * How this contest's simulated electorate would vote on a policy question: every cell's voters split by
 * their modeled presidential vote, each side supporting the policy at its own CES rate for that cell and
 * state. Cells for 16-17-year-olds use the 18-24 rates.
 */
export function issueVotes(engine: Engine, c: Contest, f: CellFactors, fullTurnout: boolean, iss: Issue): IssueResult {
  const { v, d } = engine.cellVotes(c, f, fullTurnout);
  const st = c.geoId.slice(0, 2), zero = new Array(NR).fill(0);
  const oD = iss.stateD[st] ?? zero, oR = iss.stateR[st] ?? zero;
  let yes = 0, total = 0, yesD = 0, dd = 0;
  for (let i = 0; i < NCELL; i++) {
    if (v[i] <= 0) continue;
    const r = Math.floor(i / (NE * NA * NS)), s = Math.floor(i / (NE * NA)) % NS, a = Math.floor(i / NE) % NA, e = i % NE;
    const j = ((r * 2 + s) * 5 + Math.max(a - 1, 0)) * 5 + e;
    const sD = sigmoid(iss.cellsD[j] + oD[r]), sR = sigmoid(iss.cellsR[j] + oR[r]);
    total += v[i]; dd += d[i];
    yes += d[i] * sD + (v[i] - d[i]) * sR;
    yesD += d[i] * sD;
  }
  return { yes, total, yesD, d: dd };
}

export interface ContestResult { c: Contest; d: number; r: number; total: number; winner: Party | null; dShare: number; actualShare: number; flipped: boolean; elig: number; adults: number }

export function simulate(engine: Engine, filters: Filters, onlyGeo?: GeoKind[], cache = new Map<string, CellFactors>()): Map<string, ContestResult> {
  const res = new Map<string, ContestResult>();
  for (const c of engine.contests) {
    if (onlyGeo && !onlyGeo.includes(c.geo)) continue;
    const key = c.geo + c.geoIndex;
    let f = cache.get(key);
    if (!f) { f = computeFactors(engine.sets[c.geo], c.geoIndex, filters, engine.ctx); cache.set(key, f); }
    const v = engine.votes(c, f, filters.fullTurnout);
    let elig = 0, adults = 0;
    const cells = engine.sets[c.geo].cells(c.geoIndex);
    for (let i = 0; i < NCELL; i++) { elig += f.elig[i]; if (Math.floor(i / NE) % NA > 0) adults += cells[i]; }
    const actualShare = c.actualD / Math.max(c.actualD + c.actualR, 1e-9);
    let winner: Party | null = v.total > 0 ? (v.d >= v.r ? 'D' : 'R') : null;
    if (c.fixed) winner = c.actualWinner;
    const dShare = v.total > 0 ? v.d / v.total : NaN;
    res.set(c.id, { c, ...v, winner, dShare, actualShare, flipped: winner !== null && winner !== c.actualWinner, elig, adults });
  }
  // Maine and Nebraska: the statewide (at-large) presidential result is the sum of the districts, so the
  // two never disagree under a filter (their real district votes add up exactly to the state totals)
  for (const st of ['23', '31']) {
    const sr = res.get(`president-${st}`);
    const ds = [...res.values()].filter(r => r.c.office === 'president' && r.c.geo === 'cds' && r.c.geoId.startsWith(st));
    if (!sr || !ds.length) continue;
    const d = ds.reduce((x, r) => x + r.d, 0), r = ds.reduce((x, q) => x + q.r, 0), total = d + r;
    const winner: Party | null = total > 0 ? (d >= r ? 'D' : 'R') : null;
    res.set(sr.c.id, { ...sr, d, r, total, winner, dShare: total > 0 ? d / total : NaN, flipped: winner !== null && winner !== sr.c.actualWinner });
  }
  return res;
}

export const _dims = { NR, NS, NA, NE };
