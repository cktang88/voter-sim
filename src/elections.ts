// Contests (each "last race" per seat), per-place calibration and simulation.
import senateData from '../data/elections/senate.json';
import govData from '../data/elections/governors.json';
import houseData from '../data/elections/house.json';
import presState from '../data/elections/president_state.json';
import { NCELL, NR, NS, NA, NE, ABBR_FIPS } from './data';
import type { GeoSet } from './data';
import { computeFactors, defaultFilters, RACE_SHIFT_DAMP, sigmoid } from './model';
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
    D = [nonR[0]];
    dLabel = `${nonR[0].party} (anti-R side)`;
  } else if (D.some(c => c.party !== 'D')) dLabel = D[0].party === 'I' ? 'I (caucuses D)' : D[0].party;
  if (R.length === 0) {
    const nonD = cands.filter(c => !D.includes(c)).sort((a, b) => val(b) - val(a));
    if (nonD.length) { R = [nonD[0]]; rLabel = `${nonD[0].party} (anti-D side)`; }
  }
  // head-to-head between the leading candidate on each side (so the real winner is always one of the two)
  const top = (xs: Cand[]) => xs.slice().sort((a, b) => val(b) - val(a))[0];
  if (D.length > 1) D = [top(D)];
  if (R.length > 1) R = [top(R)];
  const sum = (xs: Cand[]) => xs.reduce((s, c) => s + val(c), 0);
  const d = sum(D), rr = sum(R);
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
      winnerName: r.winner, notes: r.notes, tau: 0, delta: 0, ...extra,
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
  constructor(sets: Record<GeoKind, GeoSet>, ctx: ModelCtx, contests: Contest[]) {
    this.sets = sets; this.ctx = ctx; this.contests = contests;
    for (let i = 0; i < NCELL; i++) this.dampByCell[i] = RACE_SHIFT_DAMP[Math.floor(i / (NE * NA * NS))];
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
    const T = this.ctx.base.turnLogit, P = this.ctx.base.prefLogit, damp = this.dampByCell;
    const v = new Float64Array(NCELL), d = new Float64Array(NCELL);
    for (let i = 0; i < NCELL; i++) {
      const p = f.pop[i];
      if (p <= 0) continue;
      v[i] = p * (fullTurnout ? 1 : sigmoid(T[i] + c.tau));
      d[i] = v[i] * sigmoid(P[i] + damp[i] * c.delta + f.delta[i]);
    }
    return { v, d };
  }

  baseline(geo: GeoKind, g: number) {
    const key = geo + g;
    let f = this.baseFactors.get(key);
    if (!f) { f = computeFactors(this.sets[geo], g, defaultFilters(), this.ctx); this.baseFactors.set(key, f); }
    return f;
  }

  private calibrate(c: Contest, f: CellFactors) {
    const T = this.ctx.base.turnLogit, P = this.ctx.base.prefLogit;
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
    // 2) partisan shift so the modeled two-party Democratic share matches the actual result
    const share = c.actualD / Math.max(c.actualD + c.actualR, 1e-9);
    const tgt = Math.min(Math.max(share, 0.005), 0.995);
    lo = -12; hi = 12;
    for (let it = 0; it < 50; it++) {
      const mid = (lo + hi) / 2; let v = 0, d = 0;
      for (let i = 0; i < NCELL; i++) {
        if (f.basePop[i] <= 0) continue;
        const w = f.basePop[i] * sigmoid(T[i] + c.tau);
        v += w; d += w * sigmoid(P[i] + this.dampByCell[i] * mid);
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
      const T = this.ctx.base.turnLogit, P = this.ctx.base.prefLogit, damp = this.dampByCell;
      t = new Float32Array(NCELL); p = new Float32Array(NCELL);
      for (let i = 0; i < NCELL; i++) { t[i] = sigmoid(T[i] + c.tau); p[i] = P[i] + damp[i] * c.delta; }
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
      const w = fullTurnout ? p : p * t[i];
      v += w; d += w / (1 + Math.exp(-(pl[i] + f.delta[i])));
    }
    return { d, r: v - d, total: v };
  }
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
  return res;
}

export const _dims = { NR, NS, NA, NE };
