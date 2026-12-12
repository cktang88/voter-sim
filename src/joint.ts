// Joint attribute structure from Census microdata (ACS 2024 PUMS).
//
// Each Census geography table gives an attribute's distribution only by age (and sometimes sex or race),
// so the per-geography model treats attributes as independent *within* a race x sex x age x education
// cell. In reality they are correlated (poverty, low income, renting and no insurance overlap; graduate
// degrees skew older and richer; non-citizens are poorer and more likely to speak Spanish). Using person
// records that carry every attribute at once, this module measures, for each state x cell, how far the
// joint pass-rate of the active filters is from the product of the one-at-a-time pass-rates, and the
// same for the partisan shift. The per-geography factors are multiplied by that correction, so stacked
// filters are neither double-counted nor treated as unrelated.
import { NR, NS, NA, NE, NCELL } from './data';
import type { AttrDef } from './model';

export interface PumsMeta { n: number; columns: { name: string; type: string; offset: number }[]; attrs: string[]; K: Record<string, number>; matched?: { attrs: string[] } | null }
export interface Pums { n: number; st: Uint8Array; puma: Uint16Array; cell: Uint16Array; w: Float32Array; a: Record<string, Uint8Array>; meta: PumsMeta; survey: Set<string> }

export function decodePums(meta: PumsMeta, buf: ArrayBuffer): Pums {
  const col = (name: string) => meta.columns.find(c => c.name === name)!;
  const n = meta.n;
  const a: Record<string, Uint8Array> = {};
  for (const k of meta.attrs) {
    const c = col(k);
    if (c.type !== 'nibble') { a[k] = new Uint8Array(buf, c.offset, n); continue; }
    const src = new Uint8Array(buf, c.offset, Math.ceil(n / 2)), v = new Uint8Array(n);
    for (let i = 0; i < n; i++) v[i] = (src[i >> 1] >> ((i & 1) * 4)) & 15;
    a[k] = v;
  }
  const pc = col('puma');
  return {
    n, meta, st: new Uint8Array(buf, col('st').offset, n), puma: pc ? new Uint16Array(buf, pc.offset, n) : new Uint16Array(n),
    cell: new Uint16Array(buf, col('cell').offset, n), w: new Float32Array(buf, col('w').offset, n), a, survey: new Set(meta.matched?.attrs ?? []),
  };
}

export const raceOfCell = (c: number) => Math.floor(c / (NE * NA * NS));
/** race x sex x age group of a cell (0..71): what the code mixes depend on */
export const rsaOfCell = (c: number) => Math.floor(c / NE);
const NRSA = NR * NS * NA;

/**
 * How a record's stored code maps onto the simulator's categories: P(category | code, race).
 * Non-citizens (code 2) are split into LPR / temporary / undocumented by race (modeled, as elsewhere);
 * PUMS can't tell "moved within county" from "moved elsewhere in state", so code 1 is split by the
 * national ACS ratio.
 */
export function codeMix(key: string, code: number, rsa: number, noncitSplit: number[][][]): [number, number][] {
  if (key === 'citizenship' && code === 2) { const s = noncitSplit[Math.floor(rsa / (NS * NA))][rsa % NA]; return [[2, s[0]], [3, s[1]], [4, s[2]]]; }
  if (key === 'mobility' && (code === 1 || code === 2)) return [[1, 0.62], [2, 0.38]];
  return [[code, 1]];
}

export interface JointInput {
  defs: AttrDef[];                 // active attributes that exist in the microdata
  allowed: (d: AttrDef) => boolean[];
  weight: (d: AttrDef) => number[] | undefined;
  lean: (d: AttrDef) => number[];
  rho: (d: AttrDef) => number[];
  full: boolean;
  noncitSplit: number[][][];
  /**
   * The per-geography model's one-attribute factors for each state x cell, from the ACS geography tables
   * (which condition only on age / sex / race), per measure (see NM), and shift D; indexed
   * [attribute][state * NCELL + cell]. The microdata replaces them with cell-specific values.
   */
  acs?: { F: Float64Array[][]; D: Float64Array[] };
}

/**
 * Three "measures" of who passes the filters, each selected-over-baseline:
 *   0 = turnout-weighted with vote weights (expected counted votes), 1 = head-count with vote weights,
 *   2 = plain head-count (people allowed to vote).
 * Correction per [state][cell]: C[m] multiplies the measure, D is added to the D log-odds.
 */
export const NM = 3;
export interface JointCorr {
  C: Float32Array[]; D: Float32Array;
  /** per PUMA, survey-trait factor vs. the state's cell-specific rate (indirect standardization), per measure, and lean shift */
  R: Float32Array[]; RD: Float32Array;
}
const KAPPA_PUMA = 40; // records' worth of shrinkage of a PUMA's survey-trait deviation toward its state

const KAPPA = 30; // records' worth of shrinkage: state -> Census division -> nation

/** Census divisions by state FIPS (for shrinkage of thin state x cell groups). */
const DIVISION: Record<number, number> = {};
[[9, 23, 25, 33, 44, 50], [34, 36, 42], [17, 18, 26, 39, 55], [19, 20, 27, 29, 31, 38, 46], [10, 11, 12, 13, 24, 37, 45, 51, 54], [1, 21, 28, 47], [5, 22, 40, 48], [4, 8, 16, 30, 32, 35, 49, 56], [2, 6, 15, 41, 53]]
  .forEach((l, d) => l.forEach(f => (DIVISION[f] = d)));

export function jointCorrection(p: Pums, inp: JointInput): JointCorr {
  const J = inp.defs.length, T = NRSA * 16;
  // per attribute, per (race x sex x age, code): selected & baseline amount for each measure, and mean lean
  const sel = inp.defs.map(() => Array.from({ length: NM }, () => new Float64Array(T)));
  const bas = inp.defs.map(() => Array.from({ length: NM }, () => new Float64Array(T)));
  const ls = inp.defs.map(() => new Float64Array(T)), lb = inp.defs.map(() => new Float64Array(T));
  inp.defs.forEach((d, j) => {
    const al = inp.allowed(d), wt = inp.weight(d), le = inp.lean(d), rh = inp.rho(d);
    for (let r = 0; r < NRSA; r++) for (let code = 0; code < 16; code++) {
      if (code >= (p.meta.K[d.key] ?? d.cats.length)) continue;
      const ix = r * 16 + code;
      let sl = 0, bl = 0;
      for (const [k, pk] of codeMix(d.key, code, r, inp.noncitSplit)) {
        const rho = inp.full ? 1 : rh[k], w = wt ? wt[k] : 1;
        const inBase = d.baseline ? d.baseline.includes(k) : true;
        if (al[k]) { sel[j][0][ix] += pk * rho * w; sel[j][1][ix] += pk * w; sel[j][2][ix] += pk; sl += pk * rho * w * le[k]; }
        if (inBase) { bas[j][0][ix] += pk * rho; bas[j][1][ix] += pk; bas[j][2][ix] += pk; bl += pk * rho * le[k]; }
      }
      ls[j][ix] = sel[j][0][ix] > 0 ? sl / sel[j][0][ix] : 0; lb[j][ix] = bas[j][0][ix] > 0 ? bl / bas[j][0][ix] : 0;
    }
  });
  // accumulator layout per group: joint sel[m], joint bas[m] (2*NM), joint S0*Ls, B0*Lb (2),
  // then per attribute sel[m], bas[m], s0*ls, b0*lb (2*NM+2 each), then weight, count
  const A = 2 * NM + 2, width = A + J * A + 2;
  const NGS = 57 * NCELL;
  const acc = new Float64Array(NGS * width);
  const codes = inp.defs.map(d => p.a[d.key]);
  const S = new Float64Array(NM), B = new Float64Array(NM);
  for (let i = 0; i < p.n; i++) {
    const c = p.cell[i], w = p.w[i], r = rsaOfCell(c) * 16;
    const o = (p.st[i] * NCELL + c) * width;
    S.fill(1); B.fill(1);
    let LS = 0, LB = 0;
    for (let j = 0; j < J; j++) {
      const ix = r + codes[j][i], q = o + A + j * A;
      for (let m = 0; m < NM; m++) {
        const a = sel[j][m][ix], b = bas[j][m][ix];
        S[m] *= a; B[m] *= b;
        acc[q + m] += w * a; acc[q + NM + m] += w * b;
      }
      LS += ls[j][ix]; LB += lb[j][ix];
      acc[q + 2 * NM] += w * sel[j][0][ix] * ls[j][ix]; acc[q + 2 * NM + 1] += w * bas[j][0][ix] * lb[j][ix];
    }
    for (let m = 0; m < NM; m++) { acc[o + m] += w * S[m]; acc[o + NM + m] += w * B[m]; }
    acc[o + 2 * NM] += w * S[0] * LS; acc[o + 2 * NM + 1] += w * B[0] * LB;
    acc[o + width - 2] += w; acc[o + width - 1] += 1;
  }
  // division and nation sums
  const div = new Float64Array(9 * NCELL * width), nat = new Float64Array(NCELL * width);
  for (let st = 0; st < 57; st++) {
    const dv = DIVISION[st];
    if (dv === undefined) continue;
    for (let c = 0; c < NCELL; c++) {
      const o = (st * NCELL + c) * width;
      if (acc[o + width - 1] === 0) continue;
      const od = (dv * NCELL + c) * width, on = c * width;
      for (let k = 0; k < width; k++) { div[od + k] += acc[o + k]; nat[on + k] += acc[o + k]; }
    }
  }
  const rat = (a: Float64Array, o: number) => (a[o + 1] > 0 ? a[o] / a[o + 1] : NaN);
  /** joint/product ratio for each measure, the extra shift, and the one-attribute values (for the ACS swap) */
  const corr = (a: Float64Array, o: number) => {
    const C = new Array(NM).fill(1); let D = 0;
    const marg = inp.defs.map(() => ({ F: new Array(NM).fill(1), D: 0 }));
    if (a[o + width - 2] <= 0) return { C, D, marg, ok: false };
    for (let m = 0; m < NM; m++) {
      let prod = 1;
      for (let j = 0; j < J; j++) {
        const q = o + A + j * A, f = a[q + NM + m] > 0 ? a[q + m] / a[q + NM + m] : 1;
        marg[j].F[m] = f; prod *= f;
      }
      const fj = a[o + NM + m] > 0 ? a[o + m] / a[o + NM + m] : 1;
      C[m] = prod > 0 ? fj / prod : 1;
    }
    let dsum = 0;
    for (let j = 0; j < J; j++) {
      const q = o + A + j * A;
      marg[j].D = (a[q] > 0 ? a[q + 2 * NM] / a[q] : 0) - (a[q + NM] > 0 ? a[q + 2 * NM + 1] / a[q + NM] : 0);
      dsum += marg[j].D;
    }
    D = a[o] > 0 ? (a[o + 2 * NM] / a[o] - (a[o + NM] > 0 ? a[o + 2 * NM + 1] / a[o + NM] : 0)) - dsum : 0;
    return { C, D, marg, ok: true };
  };
  void rat;
  const blend = (x: number, n: number, prior: number) => (n * x + KAPPA * prior) / (n + KAPPA);
  const NP = p.puma.reduce((m, v) => Math.max(m, v), 0) + 1;
  const out: JointCorr = { C: Array.from({ length: NM }, () => new Float32Array(NGS).fill(1)), D: new Float32Array(NGS), R: Array.from({ length: NM }, () => new Float32Array(NP).fill(1)), RD: new Float32Array(NP) };
  // shrunk state x cell one-attribute rates (selected/baseline per measure, mean leans) for every active
  // attribute, and the shrunk joint rate of all of them together (for local dependence, below)
  const sv = inp.defs.map((_, j) => j), isSurvey = inp.defs.map(d => p.survey.has(d.key));
  const JT = Array.from({ length: NM }, () => new Float32Array(NGS).fill(1));
  const svF = sv.map(() => Array.from({ length: NM }, () => new Float32Array(NGS).fill(1)));
  const svL = sv.map(() => [new Float32Array(NGS), new Float32Array(NGS)]);
  const acs = inp.acs;
  // ACS-weighted references at division / nation level for the one-attribute swap
  const acsRef = (lvl: 'div' | 'nat', key: number, c: number, j: number, m: number | 'D') => {
    let num = 0, den = 0;
    for (let st = 0; st < 57; st++) {
      if (DIVISION[st] === undefined || (lvl === 'div' && DIVISION[st] !== key)) continue;
      const g = st * NCELL + c, W = acc[g * width + width - 2];
      if (W <= 0) continue;
      num += W * (m === 'D' ? acs!.D[j][g] : acs!.F[j][m][g]); den += W;
    }
    return den > 0 ? num / den : (m === 'D' ? 0 : 1);
  };
  for (let c = 0; c < NCELL; c++) {
    const n0 = corr(nat, c * width), nCnt = nat[c * width + width - 1];
    const dvs = Array.from({ length: 9 }, (_, d) => ({ r: corr(div, (d * NCELL + c) * width), cnt: div[(d * NCELL + c) * width + width - 1] }));
    // swap factors (microdata one-attribute value / ACS one-attribute value), per level
    const swap = (r: ReturnType<typeof corr>, lvl: 'div' | 'nat' | number, key: number) => {
      const F = new Array(NM).fill(1); let D = 0;
      if (!acs) return { F, D };
      inp.defs.forEach((d, j) => {
        if (d.key === 'citizenship') return; // already cell-specific (raked to CVAP by age x education)
        for (let m = 0; m < NM; m++) {
          const ref = typeof lvl === 'number' ? acs.F[j][m][lvl] : acsRef(lvl, key, c, j, m);
          F[m] *= ref > 0 ? r.marg[j].F[m] / ref : 1;
        }
        D += r.marg[j].D - (typeof lvl === 'number' ? acs.D[j][lvl] : acsRef(lvl, key, c, j, 'D'));
      });
      return { F, D };
    };
    const natSw = swap(n0, 'nat', 0);
    const natTot = { C: n0.C.map((v, m) => v * natSw.F[m]), D: n0.D + natSw.D };
    const divTot = dvs.map((dv, d) => {
      if (!dv.cnt) return natTot;
      const sw = swap(dv.r, 'div', d);
      return { C: dv.r.C.map((v, m) => blend(v * sw.F[m], dv.cnt, natTot.C[m])), D: blend(dv.r.D + sw.D, dv.cnt, natTot.D) };
    });
    void nCnt;
    for (let st = 0; st < 57; st++) {
      const dv = DIVISION[st];
      if (dv === undefined) continue;
      const g = st * NCELL + c, cnt = acc[g * width + width - 1], prior = divTot[dv];
      let C = prior.C, D = prior.D;
      if (cnt > 0) {
        const r = corr(acc, g * width), sw = swap(r, g, 0);
        C = r.C.map((v, m) => blend(v * sw.F[m], cnt, prior.C[m])); D = blend(r.D + sw.D, cnt, prior.D);
      }
      for (let m = 0; m < NM; m++) out.C[m][g] = Math.min(10, Math.max(0.1, C[m]));
      out.D[g] = Math.max(-1.5, Math.min(1.5, D));
      sv.forEach((j, t) => {
        const q = A + j * A, cnt0 = acc[g * width + width - 1];
        const lvl = (a: Float64Array, o: number) => ({ f: Array.from({ length: NM }, (_, m) => (a[o + q + NM + m] > 0 ? a[o + q + m] / a[o + q + NM + m] : NaN)), ls: a[o + q] > 0 ? a[o + q + 2 * NM] / a[o + q] : NaN, lb: a[o + q + NM] > 0 ? a[o + q + 2 * NM + 1] / a[o + q + NM] : NaN });
        const nt = lvl(nat, c * width), dl = lvl(div, (dv * NCELL + c) * width), sl = lvl(acc, g * width);
        const dc = div[(dv * NCELL + c) * width + width - 1];
        const pick = (x: number, n: number, prior: number) => (isFinite(x) ? blend(x, n, prior) : prior);
        for (let m = 0; m < NM; m++) {
          const pn = isFinite(nt.f[m]) ? nt.f[m] : 1, pd = pick(dl.f[m], dc, pn);
          svF[t][m][g] = pick(sl.f[m], cnt0, pd);
        }
        const ln = isFinite(nt.ls) ? nt.ls : 0, bn = isFinite(nt.lb) ? nt.lb : 0;
        svL[t][0][g] = pick(sl.ls, cnt0, pick(dl.ls, dc, ln)); svL[t][1][g] = pick(sl.lb, cnt0, pick(dl.lb, dc, bn));
      });
      {
        const jr = (a: Float64Array, o: number, m: number) => (a[o + NM + m] > 0 ? a[o + m] / a[o + NM + m] : NaN);
        const dc = div[(dv * NCELL + c) * width + width - 1], cnt0 = acc[g * width + width - 1];
        for (let m = 0; m < NM; m++) {
          const n = jr(nat, c * width, m), dd = jr(div, (dv * NCELL + c) * width, m), ss = jr(acc, g * width, m);
          const pn = isFinite(n) ? n : 1, pd = isFinite(dd) ? blend(dd, dc, pn) : pn;
          JT[m][g] = isFinite(ss) ? blend(ss, cnt0, pd) : pd;
        }
      }
    }
  }
  // PUMA deviations, by indirect standardization (observed amount vs. what the state's cell-specific rates
  // predict for the same people), shrunk toward no deviation:
  //  - survey traits' levels (Census traits' local levels come from each place's own ACS tables), and
  //  - with two or more filters, how much more or less they co-occur locally than statewide: the joint
  //    deviation divided by the product of the one-attribute deviations.
  const J0 = inp.defs.length;
  if (isSurvey.some(Boolean) || J0 >= 2) {
    const jo = Array.from({ length: NM }, () => new Float64Array(NP)), je = Array.from({ length: NM }, () => new Float64Array(NP));
    const S1 = new Float64Array(NM), B1 = new Float64Array(NM);
    const obs = sv.map(() => Array.from({ length: NM }, () => new Float64Array(NP))), exp = sv.map(() => Array.from({ length: NM }, () => new Float64Array(NP)));
    const lsO = new Float64Array(NP), lsE = new Float64Array(NP), lsW = new Float64Array(NP), lbO = new Float64Array(NP), lbE = new Float64Array(NP), lbW = new Float64Array(NP);
    const cnt = new Float64Array(NP);
    const scodes = sv.map(j => p.a[inp.defs[j].key]);
    for (let i = 0; i < p.n; i++) {
      const c = p.cell[i];
      if (Math.floor(c / NE) % NA === 0) continue; // adults only
      const pu = p.puma[i], w = p.w[i], g = p.st[i] * NCELL + c, r = rsaOfCell(c) * 16;
      cnt[pu] += 1;
      S1.fill(1); B1.fill(1);
      for (let t = 0; t < sv.length; t++) {
        const ix = r + scodes[t][i];
        for (let m = 0; m < NM; m++) {
          const a = sel[sv[t]][m][ix], b = bas[sv[t]][m][ix];
          obs[t][m][pu] += w * a; exp[t][m][pu] += w * b * svF[t][m][g]; S1[m] *= a; B1[m] *= b;
        }
      }
      for (let m = 0; m < NM; m++) { jo[m][pu] += w * S1[m]; je[m][pu] += w * B1[m] * JT[m][g]; }
      for (let t = 0; t < sv.length; t++) {
        if (!isSurvey[sv[t]]) continue;
        const j = sv[t], ix = r + scodes[t][i], s0 = sel[j][0][ix], b0 = bas[j][0][ix];
        lsO[pu] += w * s0 * ls[j][ix]; lsE[pu] += w * s0 * svL[t][0][g]; lsW[pu] += w * s0;
        lbO[pu] += w * b0 * lb[j][ix]; lbE[pu] += w * b0 * svL[t][1][g]; lbW[pu] += w * b0;
      }
    }
    for (let pu = 0; pu < NP; pu++) {
      const k = cnt[pu] / (cnt[pu] + KAPPA_PUMA);
      for (let m = 0; m < NM; m++) {
        let lr = 0, lm = 0;
        for (let t = 0; t < sv.length; t++) {
          if (!(exp[t][m][pu] > 0)) continue;
          const v = Math.log(Math.max(1e-3, obs[t][m][pu] / exp[t][m][pu]));
          lm += v; if (isSurvey[sv[t]]) lr += v;
        }
        if (J0 >= 2 && je[m][pu] > 0 && jo[m][pu] > 0) lr += Math.log(jo[m][pu] / je[m][pu]) - lm; // local dependence
        out.R[m][pu] = Math.exp(Math.max(-2.3, Math.min(2.3, k * lr)));
      }
      out.RD[pu] = k * ((lsW[pu] > 0 ? (lsO[pu] - lsE[pu]) / lsW[pu] : 0) - (lbW[pu] > 0 ? (lbO[pu] - lbE[pu]) / lbW[pu] : 0));
    }
  }
  return out;
}

/** Population overlap of each geography with the PUMAs (public/data/xwalk.json). */
export interface Xwalk { pumas: string[]; states: Record<string, [number, number][]>; counties: Record<string, [number, number][]>; cds: Record<string, [number, number][]>; countyDensity: Record<string, number> }

/** A geography's survey-trait factor: its PUMAs' deviations, weighted by population overlap. */
export function geoAdjust(corr: JointCorr, xw: Xwalk | undefined, id: string): { R: number[]; D: number } {
  const R = [1, 1, 1];
  if (!xw) return { R, D: 0 };
  const list = id.length === 2 ? xw.states[id] : id.length === 4 ? xw.cds[id] : xw.counties[id];
  if (!list) return { R, D: 0 };
  let D = 0;
  const lr = [0, 0, 0];
  for (const [pu, a] of list) { for (let m = 0; m < NM; m++) lr[m] += a * Math.log(corr.R[m][pu]); D += a * corr.RD[pu]; }
  return { R: lr.map(Math.exp), D };
}

/**
 * Turn each attribute's single-attribute gap ("renters lean D+x vs. otherwise-identical owners") into a
 * partial effect that holds the other attributes fixed, by backfitting on the microdata: the summed
 * partial effects must reproduce every single-attribute within-cell gap. Correlated attributes
 * (income / poverty / renting / no insurance ...) then share their common gap instead of each
 * claiming all of it. Fitted on adult citizens (the baseline electorate).
 */
export function fitPartials(p: Pums, defs: AttrDef[], val: (d: AttrDef) => number[], noncitSplit: number[][][], iters = 40): Record<string, number[]> {
  const sel: number[] = [];
  const cit = p.a.citizenship;
  for (let i = 0; i < p.n; i++) if (Math.floor(p.cell[i] / NE) % NA > 0 && cit[i] < 2) sel.push(i);
  const N = sel.length;
  const J = defs.length;
  const beta = defs.map(d => val(d).slice());
  const target = defs.map(d => val(d));
  // record value of attribute j under coefficients v (handles mixed codes)
  const mix = defs.map(d => { const m: [number, number][][] = []; for (let r = 0; r < NRSA; r++) for (let code = 0; code < 16; code++) m[r * 16 + code] = codeMix(d.key, code, r, noncitSplit); return m; });
  const rv = (j: number, v: number[], i: number) => { let s = 0; for (const [k, pk] of mix[j][rsaOfCell(p.cell[i]) * 16 + p.a[defs[j].key][i]]) s += pk * (v[k] ?? 0); return s; };
  // fixed targets: within-cell centred single-attribute values, averaged over each code
  const cellW = new Float64Array(NCELL);
  for (const i of sel) cellW[p.cell[i]] += p.w[i];
  const tgtGap = defs.map((d, j) => {
    const cm = new Float64Array(NCELL);
    for (const i of sel) cm[p.cell[i]] += p.w[i] * rv(j, target[j], i);
    for (let c = 0; c < NCELL; c++) cm[c] = cellW[c] > 0 ? cm[c] / cellW[c] : 0;
    const g = new Float64Array(16), wsum = new Float64Array(16);
    for (const i of sel) { const code = p.a[d.key][i]; g[code] += p.w[i] * (rv(j, target[j], i) - cm[p.cell[i]]); wsum[code] += p.w[i]; }
    return { g, wsum };
  });
  const cur = new Float64Array(N);
  const comp = defs.map(() => new Float64Array(N));
  for (let j = 0; j < J; j++) for (let n = 0; n < N; n++) { comp[j][n] = rv(j, beta[j], sel[n]); cur[n] += comp[j][n]; }
  for (let it = 0; it < iters; it++) {
    for (let j = 0; j < J; j++) {
      const d = defs[j];
      const cm = new Float64Array(NCELL);
      for (let n = 0; n < N; n++) cm[p.cell[sel[n]]] += p.w[sel[n]] * cur[n];
      for (let c = 0; c < NCELL; c++) cm[c] = cellW[c] > 0 ? cm[c] / cellW[c] : 0;
      const imp = new Float64Array(16);
      for (let n = 0; n < N; n++) { const i = sel[n]; imp[p.a[d.key][i]] += p.w[i] * (cur[n] - cm[p.cell[i]]); }
      const { g, wsum } = tgtGap[j];
      // update each category by the residual of the codes that map onto it
      const upd = new Float64Array(beta[j].length), uw = new Float64Array(beta[j].length);
      for (let code = 0; code < 16; code++) {
        if (wsum[code] <= 0) continue;
        const res = (g[code] - imp[code]) / wsum[code];
        for (const [k, pk] of codeMix(d.key, code, 0, noncitSplit)) { upd[k] += pk * wsum[code] * res; uw[k] += pk * wsum[code]; }
      }
      for (let k = 0; k < beta[j].length; k++) if (uw[k] > 0) beta[j][k] += upd[k] / uw[k];
      for (let n = 0; n < N; n++) { const v = rv(j, beta[j], sel[n]); cur[n] += v - comp[j][n]; comp[j][n] = v; }
    }
  }
  // express relative to the first category that has data, as the inputs are
  return Object.fromEntries(defs.map((d, j) => [d.key, beta[j].map(v => +(v - beta[j][0] + target[j][0]).toFixed(4))]));
}
