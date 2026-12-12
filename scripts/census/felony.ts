// Felony disenfranchisement by state x cell (race x sex x age x education), for src/felony.json.
//
// Counts by state and status come from the Sentencing Project's Locked Out 2024 (Tables 2-6: all, Black,
// Latino, men, women; prison, parole, felony probation, jail, post-sentence). They are spread over each state's
// adult-citizen Census cells by iterative proportional fitting to:
//   race      Black and Latino counts from the report; the rest split by the state's other races, using the ACS
//             race mix of the state's correctional population (incarcerated) or population x relative risk
//   sex x age incarcerated: ACS 2020-24 correctional population of the state by sex x age, scaled to the
//             report's men / women; supervision and post-sentence: the report's men / women x a national
//             age profile (BJS probation/parole and post-sentence life-table populations; MODELED)
//   education incarcerated: ACS correctional population 25+ of the state; others: national profile (MODELED)
// starting from the state's adult citizens in each cell (so the joint structure follows the population).
// Output: per state, post-sentence and supervision RATES (share of the cell's adult citizens), and incarcerated
// COUNTS (placed into counties / districts in the app by where correctional facilities are, corr_geo.json).
// usage: npx tsx scripts/census/felony.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { GeoSet, NCELL, NR, NS, NA, NE, cellIndex } from '../../src/data';

const load = (n: string) => new GeoSet(JSON.parse(readFileSync(`public/data/${n}.json`, 'utf8')), new Float32Array(readFileSync(`public/data/${n}.bin`).buffer.slice(0)));
const states = load('states');
const LO = JSON.parse(readFileSync('data/research/felony/locked_out_2024.json', 'utf8'));
const ACS = JSON.parse(readFileSync('data/research/felony/acs_corr_state.json', 'utf8')).states;
const GEO = JSON.parse(readFileSync('data/research/felony/corr_geo.json', 'utf8'));

// national profiles over adult age bands 18-24, 25-34, 35-44, 45-64, 65+ and education <HS, HS, some college, BA, grad
const AGE = {
  sup: [0.13, 0.33, 0.26, 0.24, 0.04], // probation & parole (BJS Probation and Parole in the U.S.; age of supervised adults)
  post: [0.02, 0.14, 0.22, 0.45, 0.17], // completed sentences (older: Shannon et al. 2017 life-table population)
};
const EDU = {
  sup: [0.29, 0.43, 0.22, 0.05, 0.01],
  post: [0.24, 0.42, 0.24, 0.08, 0.02],
};
// relative rates of the non-Black, non-Latino races (white, Asian, Native, other) for the community statuses
const RISK_OTHER = [1, 0, 0, 0.25, 2.5, 1.2];

type Status = 'inc' | 'sup' | 'post';
const out: { note: string; states: Record<string, { inc: number[]; sup: number[]; post: number[] }>; corr: Record<string, number> } = {
  note: 'scripts/census/felony.ts: Locked Out 2024 x ACS correctional profiles x Census cells. sup/post: share of adult citizens; inc: people (state total per cell)',
  states: {}, corr: {},
};
const adultIdx = (i: number) => Math.floor(i / NE) % NA; // 0 = 16-17

for (let g = 0; g < states.count; g++) {
  const fips = states.meta.ids[g];
  const all = LO.all[fips];
  if (!all) { continue; } // DC, Maine, Vermont: no restrictions (DC & ME/VT have no rows or zeros)
  const cells = states.cells(g), ct = states.citizenshipTable(g);
  const C = new Float64Array(NCELL);
  for (let i = 0; i < NCELL; i++) C[i] = adultIdx(i) === 0 ? 0 : cells[i] * (ct[3 * i] + ct[3 * i + 1]);
  const acs = ACS[fips];
  const res: Record<Status, number[]> = { inc: [], sup: [], post: [] };
  for (const st of ['inc', 'sup', 'post'] as Status[]) {
    const col = (row: number[]) => (st === 'inc' ? row[0] + row[3] : st === 'sup' ? row[1] + row[2] : row[4]);
    const tot = col(all);
    if (tot <= 0) { res[st] = new Array(NCELL).fill(0); continue; }
    const black = col(LO.black[fips]), lat = col(LO.latino[fips]);
    const men = col(LO.men[fips]), women = col(LO.women[fips]);
    // race targets: white, Black, Hispanic, Asian, Native, other
    const rest = Math.max(0, tot - black - lat);
    const restW = [0, 3, 4, 5].map(r => {
      if (st === 'inc' && acs) return acs.race[r];
      let p = 0;
      for (let i = 0; i < NCELL; i++) if (Math.floor(i / (NE * NA * NS)) === r) p += C[i];
      return p * RISK_OTHER[r];
    });
    const rw = restW.reduce((a, b) => a + b, 0) || 1;
    const raceT = [rest * restW[0] / rw, black, lat, rest * restW[1] / rw, rest * restW[2] / rw, rest * restW[3] / rw];
    // sex x age targets
    const sexT = [men, women], sT = men + women || 1;
    const saT: number[][] = [0, 1].map(s => {
      const prof = st === 'inc' && acs ? (s === 0 ? acs.ageM : acs.ageF) : AGE[st as 'sup' | 'post'];
      const ps = prof.reduce((a: number, b: number) => a + b, 0) || 1;
      return prof.map((x: number) => (tot * sexT[s] / sT) * x / ps);
    });
    // education targets
    let edu: number[];
    if (st === 'inc' && acs) { const e = acs.edu, es = e.reduce((a: number, b: number) => a + b, 0) || 1; edu = [e[0] / es, e[1] / es, e[2] / es, 0.8 * e[3] / es, 0.2 * e[3] / es]; }
    else edu = EDU[st as 'sup' | 'post'];
    const eduT = edu.map(x => x * tot);
    // IPF
    const X = Float64Array.from(C);
    for (let it = 0; it < 60; it++) {
      const fit = (key: (r: number, s: number, a: number, e: number) => number, T: number[]) => {
        const sum = new Array(T.length).fill(0);
        for (let r = 0; r < NR; r++) for (let s = 0; s < NS; s++) for (let a = 1; a < NA; a++) for (let e = 0; e < NE; e++) sum[key(r, s, a, e)] += X[cellIndex(r, s, a, e)];
        for (let r = 0; r < NR; r++) for (let s = 0; s < NS; s++) for (let a = 1; a < NA; a++) for (let e = 0; e < NE; e++) {
          const k = key(r, s, a, e), i = cellIndex(r, s, a, e);
          X[i] = sum[k] > 0 ? X[i] * T[k] / sum[k] : 0;
        }
      };
      fit(r => r, raceT);
      fit((_, s, a) => s * 5 + (a - 1), [...saT[0], ...saT[1]]);
      fit((_, __, ___, e) => e, eduT);
      // nobody can be in more than 90% of a cell
      for (let i = 0; i < NCELL; i++) if (X[i] > 0.9 * C[i]) X[i] = 0.9 * C[i];
    }
    res[st] = Array.from(X, (x, i) => (st === 'inc' ? Math.round(x * 10) / 10 : C[i] > 0 ? +(x / C[i]).toPrecision(4) : 0));
  }
  out.states[fips] = res;
  const sum = (a: number[], f?: (i: number) => boolean) => a.reduce((t, x, i) => t + (f && !f(i) ? 0 : x), 0);
  const inc = sum(res.inc), sup = res.sup.reduce((t, x, i) => t + x * C[i], 0), post = res.post.reduce((t, x, i) => t + x * C[i], 0);
  const blackInc = sum(res.inc, i => Math.floor(i / (NE * NA * NS)) === 1);
  if (['12', '13', '47', '06', '48'].includes(fips)) console.log(fips, 'inc', inc.toFixed(0), 'black', blackInc.toFixed(0), 'sup', sup.toFixed(0), 'post', post.toFixed(0), 'vs report', all);
}
// share of each state's correctional population in each county / district
for (const kind of ['counties', 'cds'] as const) for (const [id, n] of Object.entries(GEO[kind] as Record<string, number>)) {
  const s = GEO.states[id.slice(0, 2)];
  if (s > 0 && n > 0) out.corr[id] = +(n / s).toPrecision(4);
}
writeFileSync('src/felony.json', JSON.stringify(out));
console.log('states', Object.keys(out.states).length, 'geos', Object.keys(out.corr).length);
