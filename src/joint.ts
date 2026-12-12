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

export interface PumsMeta { n: number; columns: { name: string; type: string; offset: number }[]; attrs: string[]; K: Record<string, number> }
export interface Pums { n: number; st: Uint8Array; cell: Uint16Array; w: Float32Array; a: Record<string, Uint8Array>; meta: PumsMeta }

export function decodePums(meta: PumsMeta, buf: ArrayBuffer): Pums {
  const col = (name: string) => meta.columns.find(c => c.name === name)!;
  const n = meta.n;
  const a: Record<string, Uint8Array> = {};
  for (const k of meta.attrs) a[k] = new Uint8Array(buf, col(k).offset, n);
  return { n, meta, st: new Uint8Array(buf, col('st').offset, n), cell: new Uint16Array(buf, col('cell').offset, n), w: new Float32Array(buf, col('w').offset, n), a };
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

/** Per-attribute lookup tables for one filter state: indexed [race * 16 + code]. */
interface Tab { s: Float64Array; b: Float64Array; ls: Float64Array; lb: Float64Array; s1: Float64Array; b1: Float64Array }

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
   * (which condition only on age / sex / race): pass-rate F, shift D and head-count pass-rate F1, indexed
   * [attribute][state * NCELL + cell]. The microdata replaces them with cell-specific values.
   */
  acs?: { F: Float64Array[]; D: Float64Array[]; F1: Float64Array[] };
}

/** Correction per [state 0..56][cell]: multiply population by C, add D to the D log-odds. */
export interface JointCorr { C: Float32Array; D: Float32Array; /** same as C for head-counts (no turnout or vote weights) */ C1: Float32Array }

const KAPPA = 30; // records' worth of shrinkage toward the national cell value

export function jointCorrection(p: Pums, inp: JointInput): JointCorr {
  const J = inp.defs.length;
  const tabs: Tab[] = inp.defs.map(d => {
    const z = () => new Float64Array(NRSA * 16);
    const t: Tab = { s: z(), b: z(), ls: z(), lb: z(), s1: z(), b1: z() };
    const al = inp.allowed(d), wt = inp.weight(d), le = inp.lean(d), rh = inp.rho(d);
    for (let r = 0; r < NRSA; r++) for (let code = 0; code < 16; code++) {
      if (code >= (p.meta.K[d.key] ?? d.cats.length)) continue;
      let s = 0, b = 0, ls = 0, lb = 0, s1 = 0, b1 = 0;
      for (const [k, pk] of codeMix(d.key, code, r, inp.noncitSplit)) {
        if (al[k]) s1 += pk;
        if (d.baseline ? d.baseline.includes(k) : true) b1 += pk;
        const rho = inp.full ? 1 : rh[k];
        const inBase = d.baseline ? d.baseline.includes(k) : true;
        if (al[k]) { const v = pk * rho * (wt ? wt[k] : 1); s += v; ls += v * le[k]; }
        if (inBase) { const v = pk * rho; b += v; lb += v * le[k]; }
      }
      const i = r * 16 + code;
      t.s1[i] = s1; t.b1[i] = b1; t.s[i] = s; t.b[i] = b; t.ls[i] = s > 0 ? ls / s : 0; t.lb[i] = b > 0 ? lb / b : 0;
    }
    return t;
  });
  // sums per group: [0] = joint S, [1] = joint B, [2] = S*Ls, [3] = B*Lb, then per attribute (s, b, s*ls, b*lb), [last] = count
  const NG = 57 * NCELL, width = 4 + 4 * J + 2;
  const acc = new Float64Array(NG * width);
  const nat = new Float64Array(NCELL * width);
  const w1 = 2 + 2 * J; // head-count version: joint S1, B1, then per attribute s1, b1
  const acc1 = new Float64Array(NG * w1), nat1 = new Float64Array(NCELL * w1);
  const codes = inp.defs.map(d => p.a[d.key]);
  for (let i = 0; i < p.n; i++) {
    const c = p.cell[i], w = p.w[i], r = rsaOfCell(c);
    let S = 1, B = 1, LS = 0, LB = 0, S1 = 1, B1 = 1;
    const o = (p.st[i] * NCELL + c) * width, on = c * width;
    const o1 = (p.st[i] * NCELL + c) * w1, on1 = c * w1;
    for (let j = 0; j < J; j++) {
      const t = tabs[j], ix = r * 16 + codes[j][i];
      const s = t.s[ix], b = t.b[ix];
      S *= s; B *= b; LS += t.ls[ix]; LB += t.lb[ix];
      S1 *= t.s1[ix]; B1 *= t.b1[ix];
      acc1[o1 + 2 + 2 * j] += w * t.s1[ix]; acc1[o1 + 3 + 2 * j] += w * t.b1[ix];
      nat1[on1 + 2 + 2 * j] += w * t.s1[ix]; nat1[on1 + 3 + 2 * j] += w * t.b1[ix];
      const q = 4 + 4 * j;
      acc[o + q] += w * s; acc[o + q + 1] += w * b; acc[o + q + 2] += w * s * t.ls[ix]; acc[o + q + 3] += w * b * t.lb[ix];
      nat[on + q] += w * s; nat[on + q + 1] += w * b; nat[on + q + 2] += w * s * t.ls[ix]; nat[on + q + 3] += w * b * t.lb[ix];
    }
    acc[o] += w * S; acc[o + 1] += w * B; acc[o + 2] += w * S * LS; acc[o + 3] += w * B * LB;
    nat[on] += w * S; nat[on + 1] += w * B; nat[on + 2] += w * S * LS; nat[on + 3] += w * B * LB;
    acc1[o1] += w * S1; acc1[o1 + 1] += w * B1; nat1[on1] += w * S1; nat1[on1 + 1] += w * B1;
    acc[o + width - 2] += w; nat[on + width - 2] += w;
    acc[o + width - 1] += 1; nat[on + width - 1] += 1;
  }
  const corr = (a: Float64Array, o: number): [number, number] => {
    // joint pass-rate / product of marginal pass-rates, and joint shift minus summed marginal shifts
    const W = a[o + width - 2];
    if (W <= 0 || a[o + 1] <= 0) return [1, 0];
    const Fj = a[o] / a[o + 1];
    let prod = 1, dsum = 0;
    for (let j = 0; j < J; j++) {
      const q = o + 4 + 4 * j;
      if (a[q + 1] <= 0) return [1, 0];
      prod *= a[q] / a[q + 1];
      dsum += (a[q] > 0 ? a[q + 2] / a[q] : 0) - a[q + 3] / a[q + 1];
    }
    if (prod <= 0) return [1, 0];
    const dj = (a[o] > 0 ? a[o + 2] / a[o] : 0) - a[o + 3] / a[o + 1];
    return [Fj / prod, a[o] > 0 ? dj - dsum : 0];
  };
  const corr1 = (a: Float64Array, o: number) => {
    if (a[o + 1] <= 0) return 1;
    let prod = 1;
    for (let j = 0; j < J; j++) { if (a[o + 3 + 2 * j] <= 0) return 1; prod *= a[o + 2 + 2 * j] / a[o + 3 + 2 * j]; }
    return prod > 0 ? a[o] / a[o + 1] / prod : 1;
  };
  const C1 = new Float32Array(NG).fill(1), natC1 = new Float64Array(NCELL);
  for (let c = 0; c < NCELL; c++) natC1[c] = corr1(nat1, c * w1);
  const C = new Float32Array(NG).fill(1), D = new Float32Array(NG);
  const natC = new Float64Array(NCELL), natD = new Float64Array(NCELL);
  for (let c = 0; c < NCELL; c++) [natC[c], natD[c]] = corr(nat, c * width);
  for (let s = 0; s < 57; s++) for (let c = 0; c < NCELL; c++) {
    const g = s * NCELL + c, o = g * width, cnt = acc[o + width - 1];
    const [cs, ds] = cnt > 0 ? corr(acc, o) : [1, 0];
    C[g] = (cnt * cs + KAPPA * natC[c]) / (cnt + KAPPA);
    D[g] = (cnt * ds + KAPPA * natD[c]) / (cnt + KAPPA);
    C1[g] = (cnt * (cnt > 0 ? corr1(acc1, g * w1) : 1) + KAPPA * natC1[c]) / (cnt + KAPPA);
  }
  // 2) the geography tables give each attribute's distribution by age (sometimes sex / race) only, not
  //    by education: replace those one-attribute factors with the microdata's cell-specific ones.
  if (inp.acs) {
    const { F, D: AD, F1 } = inp.acs;
    for (let j = 0; j < J; j++) {
      if (inp.defs[j].key === 'citizenship') continue; // already cell-specific (raked to CVAP by age x education)
      const q = 4 + 4 * j, q1 = 2 + 2 * j;
      // national reference: PUMS national vs. population-weighted ACS state factors
      const aF = new Float64Array(NCELL), aD = new Float64Array(NCELL), aF1 = new Float64Array(NCELL), aw = new Float64Array(NCELL);
      for (let s = 0; s < 57; s++) for (let c = 0; c < NCELL; c++) {
        const g = s * NCELL + c, W = acc[g * width + width - 2];
        if (W <= 0) continue;
        aF[c] += W * F[j][g]; aD[c] += W * AD[j][g]; aF1[c] += W * F1[j][g]; aw[c] += W;
      }
      const ratio = (a: Float64Array, o: number, qq: number) => (a[o + qq + 1] > 0 ? a[o + qq] / a[o + qq + 1] : 1);
      const shift = (o: number) => (acc[o + q] > 0 ? acc[o + q + 2] / acc[o + q] : 0) - (acc[o + q + 1] > 0 ? acc[o + q + 3] / acc[o + q + 1] : 0);
      const natM = new Float64Array(NCELL), natMD = new Float64Array(NCELL), natM1 = new Float64Array(NCELL);
      for (let c = 0; c < NCELL; c++) {
        const o = c * width, o1 = c * w1;
        if (aw[c] <= 0) { natM[c] = 1; natM1[c] = 1; continue; }
        const f = aF[c] / aw[c], f1 = aF1[c] / aw[c];
        natM[c] = f > 0 ? ratio(nat, o, q) / f : 1;
        natM1[c] = f1 > 0 ? ratio(nat1, o1, q1) / f1 : 1;
        natMD[c] = ((nat[o + q] > 0 ? nat[o + q + 2] / nat[o + q] : 0) - (nat[o + q + 1] > 0 ? nat[o + q + 3] / nat[o + q + 1] : 0)) - aD[c] / aw[c];
      }
      for (let s = 0; s < 57; s++) for (let c = 0; c < NCELL; c++) {
        const g = s * NCELL + c, o = g * width, o1 = g * w1, cnt = acc[o + width - 1];
        let m = natM[c], md = natMD[c], m1 = natM1[c];
        if (cnt > 0) {
          const ms = F[j][g] > 0 ? ratio(acc, o, q) / F[j][g] : 1, m1s = F1[j][g] > 0 ? ratio(acc1, o1, q1) / F1[j][g] : 1;
          m = (cnt * ms + KAPPA * m) / (cnt + KAPPA);
          m1 = (cnt * m1s + KAPPA * m1) / (cnt + KAPPA);
          md = (cnt * (shift(o) - AD[j][g]) + KAPPA * md) / (cnt + KAPPA);
        }
        C[g] *= m; C1[g] *= m1; D[g] += md;
      }
    }
  }
  return { C, D, C1 };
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
