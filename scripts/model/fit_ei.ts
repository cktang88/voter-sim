// Ecological inference for local partisan shifts (replaces hand-set race damping).
//
// Each place's departure from its state's race-specific model is shared among races by a fitted prior:
//   delta[c][r] = lambda[r] * u[c] + e[c][r],   u ~ N(0,1),  e[c][r] ~ N(0, sigma[r]^2)
// (a common local swing every group feels to a different degree, plus group-specific local noise).
// Linearizing the two-party D share, the county's observed gap g[c] = sum_r a[c][r] delta[c][r] with
// a[c][r] = (race r's share of the county's votes) x (mean p(1-p) of race r's voters). So
//   Var(g[c]) = (a.lambda)^2 + sum_r a_r^2 sigma_r^2 + nugget^2
// and lambda, sigma are identified by how gaps vary with racial composition across ~3,100 counties
// (Student-t likelihood, 5 d.f., for robustness; loadings kept >= 0; weak log-normal priors). The posterior mean of delta[c][r] given g[c] is
// proportional to  k[r] = lambda[r] (a.lambda) + sigma[r]^2 a[r],  which the engine then scales to hit
// each contest exactly.
// usage: npx tsx scripts/model/fit_ei.ts   (writes src/ei_params.json)
import { readFileSync, writeFileSync } from 'node:fs';
import { GeoSet, NCELL, NR, NS, NA, NE } from '../../src/data';
import { fitBaseModel, idLackIntercepts, sigmoid } from '../../src/model';
import { buildContests, Engine } from '../../src/elections';
import type { GeoKind } from '../../src/elections';

const load = (n: string) => new GeoSet(JSON.parse(readFileSync(`public/data/${n}.json`, 'utf8')), new Float32Array(readFileSync(`public/data/${n}.bin`).buffer.slice(0)));
const sets = { states: load('states'), cds: load('cds'), counties: load('counties') } as Record<GeoKind, GeoSet>;
const base = fitBaseModel(sets.states);
const ctx: any = { base, idIntercepts: idLackIntercepts(base, sets.states) };
const county = JSON.parse(readFileSync('data/elections/president_county.json', 'utf8'));
const contests = buildContests(sets, county).filter(c => c.office === 'presCounty');
const engine = new Engine(sets, ctx, contests);

const rows: { a: number[]; g: number }[] = [];
for (const c of engine.contests) {
  if (c.actualTotal < 500) continue;
  const f = engine.baseline(c.geo, c.geoIndex), { T, P } = engine.surfaces(c);
  const a = new Array(NR).fill(0);
  let v = 0, d = 0;
  for (let i = 0; i < NCELL; i++) {
    if (f.basePop[i] <= 0) continue;
    const w = f.basePop[i] * sigmoid(T[i] + c.tau), p = sigmoid(P[i]);
    v += w; d += w * p; a[Math.floor(i / (NE * NA * NS))] += w * p * (1 - p);
  }
  rows.push({ a: a.map(x => x / v), g: c.actualD / (c.actualD + c.actualR) - d / v });
}
console.log('counties', rows.length);

// params: lambda[6], log sigma[6], log nugget
const NU = 5;
function nll(th: number[]) {
  const lam = th.slice(0, NR).map(Math.exp), sig2 = th.slice(NR, 2 * NR).map(x => Math.exp(2 * x)), nug = Math.exp(2 * th[2 * NR]);
  let s = 0;
  for (const { a, g } of rows) {
    let al = 0, q = nug;
    for (let r = 0; r < NR; r++) { al += a[r] * lam[r]; q += a[r] * a[r] * sig2[r]; }
    const V = al * al + q;
    s += 0.5 * Math.log(V) + ((NU + 1) / 2) * Math.log(1 + (g * g) / (NU * V));
  }
  // weak priors (log-normal around 0.3 logit, sd 1.5 on the log scale) keep thinly-identified groups sane
  for (let k = 0; k < 2 * NR; k++) s += (th[k] - Math.log(0.3)) ** 2 / (2 * 1.5 * 1.5);
  return s;
}
// Nelder-Mead
function nm(f: (x: number[]) => number, x0: number[], step = 0.3, iters = 6000) {
  const n = x0.length;
  let S = [x0, ...x0.map((_, i) => x0.map((v, j) => (i === j ? v + step : v)))].map(x => ({ x, f: f(x) }));
  for (let it = 0; it < iters; it++) {
    S.sort((p, q) => p.f - q.f);
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += S[i].x[j] / n;
    const w = S[n], lin = (t: number) => c.map((v, j) => v + t * (w.x[j] - v));
    const xr = lin(-1), fr = f(xr);
    if (fr < S[0].f) { const xe = lin(-2), fe = f(xe); S[n] = fe < fr ? { x: xe, f: fe } : { x: xr, f: fr }; }
    else if (fr < S[n - 1].f) S[n] = { x: xr, f: fr };
    else {
      const xc = lin(fr < w.f ? -0.5 : 0.5), fc = f(xc);
      if (fc < Math.min(fr, w.f)) S[n] = { x: xc, f: fc };
      else S = S.map((p, i) => (i === 0 ? p : { x: p.x.map((v, j) => S[0].x[j] + 0.5 * (v - S[0].x[j])), f: 0 })).map((p, i) => (i === 0 ? p : { x: p.x, f: f(p.x) }));
    }
  }
  S.sort((p, q) => p.f - q.f);
  return S[0];
}
let best = nm(nll, [Math.log(0.5), Math.log(0.2), Math.log(0.3), Math.log(0.3), Math.log(0.3), Math.log(0.3), Math.log(0.4), Math.log(0.3), Math.log(0.4), Math.log(0.4), Math.log(0.6), Math.log(0.4), Math.log(0.01)]);
for (let k = 0; k < 3; k++) best = nm(nll, best.x, 0.1);
const lambda = best.x.slice(0, NR).map(v => +Math.exp(v).toFixed(4)), sigma = best.x.slice(NR, 2 * NR).map(v => +Math.exp(v).toFixed(4)), nugget = +Math.exp(best.x[2 * NR]).toFixed(4);
console.log('nll', best.f.toFixed(1), { lambda, sigma, nugget });
writeFileSync('src/ei_params.json', JSON.stringify({ note: 'Fitted by scripts/model/fit_ei.ts on 2024 presidential county results', races: ['White', 'Black', 'Hispanic', 'Asian', 'Native American', 'Other'], lambda, sigma, nugget, counties: rows.length }, null, 1));
