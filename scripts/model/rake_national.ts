// Solve post-calibration raking offsets (src/rake_adj.json). Alternates: fit the base model, calibrate every
// state's 2024 presidential result, measure the national turnout and two-party D share by race, sex, age and
// (white) education among the calibrated electorate, and move the base coefficients by the remaining gap.
// usage: npx tsx scripts/model/rake_national.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { GeoSet, NCELL, NR, NS, NA, NE } from '../../src/data';
import { fitBaseModel, idLackIntercepts, defaultFilters, RAKE_ADJ, PREF_TARGETS, TURNOUT_TARGETS } from '../../src/model';
import { buildContests, Engine } from '../../src/elections';
import type { GeoKind } from '../../src/elections';

const load = (n: string) => new GeoSet(JSON.parse(readFileSync(`public/data/${n}.json`, 'utf8')), new Float32Array(readFileSync(`public/data/${n}.bin`).buffer.slice(0)));
const sets = { states: load('states'), cds: load('cds'), counties: load('counties') } as Record<GeoKind, GeoSet>;
const logit = (p: number) => Math.log(p / (1 - p));
const dims = (i: number) => ({ e: i % NE, a: Math.floor(i / NE) % NA, s: Math.floor(i / (NE * NA)) % NS, r: Math.floor(i / (NE * NA * NS)) });
for (const k of Object.keys(RAKE_ADJ.pref)) (RAKE_ADJ.pref as any)[k].fill(0);
for (const k of Object.keys(RAKE_ADJ.turn)) (RAKE_ADJ.turn as any)[k].fill(0);
const keysP = { race: (d: any) => d.r, sex: (d: any) => d.s, age: (d: any) => d.a, whiteEdu: (d: any) => (d.r === 0 ? d.e : -1) };
const keysT = { race: (d: any) => d.r, sex: (d: any) => d.s, age: (d: any) => d.a, edu: (d: any) => d.e };
for (let it = 0; it < 12; it++) {
  const base = fitBaseModel(sets.states);
  const ctx: any = { base, idIntercepts: idLackIntercepts(base, sets.states) };
  const engine = new Engine(sets, ctx, buildContests(sets).filter(c => c.office === 'president' && c.geo === 'states'));
  const P: Record<string, { d: Float64Array; v: Float64Array }> = {}, T: Record<string, { v: Float64Array; e: Float64Array }> = {};
  for (const [k, f] of Object.entries(keysP)) P[k] = { d: new Float64Array(8), v: new Float64Array(8) };
  for (const [k] of Object.entries(keysT)) T[k] = { v: new Float64Array(8), e: new Float64Array(8) };
  for (const c of engine.contests) {
    const f = engine.baseline(c.geo, c.geoIndex), { v, d } = engine.cellVotes(c, f, false);
    for (let i = 0; i < NCELL; i++) {
      if (f.basePop[i] <= 0) continue;
      const dd = dims(i);
      for (const [k, fn] of Object.entries(keysP)) { const j = fn(dd); if (j >= 0) { P[k].d[j] += d[i]; P[k].v[j] += v[i]; } }
      for (const [k, fn] of Object.entries(keysT)) { const j = fn(dd); T[k].v[j] += v[i]; T[k].e[j] += f.basePop[i]; }
    }
  }
  let worst = 0;
  const rep: string[] = [];
  for (const k of Object.keys(keysP) as (keyof typeof keysP)[]) {
    const tg = PREF_TARGETS[k];
    for (let j = 0; j < tg.length; j++) {
      if (P[k].v[j] <= 0) continue;
      const got = P[k].d[j] / P[k].v[j], gap = logit(tg[j]) - logit(got);
      worst = Math.max(worst, Math.abs(tg[j] - got));
      (RAKE_ADJ.pref as any)[k][j] += 0.8 * gap;
      if (it === 0 || it === 11) rep.push(`pref.${k}[${j}] ${(100 * got).toFixed(1)}→${(100 * tg[j]).toFixed(0)}`);
    }
  }
  // turnout: match the *relative* group pattern (calibration fixes each state's total vote)
  let worstT = 0;
  for (const k of Object.keys(keysT) as (keyof typeof keysT)[]) {
    const tg = TURNOUT_TARGETS[k];
    const totV = T[k].v.reduce((a, b) => a + b, 0), totE = T[k].e.reduce((a, b) => a + b, 0);
    const tgAvg = tg.reduce((s, x, j) => s + x * T[k].e[j], 0) / totE, scale = (totV / totE) / tgAvg;
    for (let j = 0; j < tg.length; j++) {
      if (T[k].e[j] <= 0 || (k === 'age' && j === 0)) continue;
      const got = T[k].v[j] / T[k].e[j], want = Math.min(0.98, tg[j] * scale), gap = logit(want) - logit(got);
      worstT = Math.max(worstT, Math.abs(want - got));
      (RAKE_ADJ.turn as any)[k][j] += 0.8 * gap;
      if (it === 0 || it === 11) rep.push(`turn.${k}[${j}] ${(100 * got).toFixed(1)}→${(100 * want).toFixed(1)}`);
    }
  }
  console.log(`iter ${it}: worst pref gap ${(100 * worst).toFixed(2)} pts, worst relative-turnout gap ${(100 * worstT).toFixed(2)} pts`);
  if (rep.length) console.log('  ' + rep.join('  '));
}
// level shifts are not identified (each state's calibration absorbs them): move age and sex levels into race
for (const k of ['age', 'sex'] as const) {
  const v = (RAKE_ADJ.pref as any)[k] as number[], xs = k === 'age' ? v.slice(1) : v, m = xs.reduce((a, b) => a + b, 0) / xs.length;
  for (let j = 0; j < v.length; j++) v[j] -= m;
  RAKE_ADJ.pref.race = RAKE_ADJ.pref.race.map(x => x + m);
}
// 16-17 year-olds (no vote record) follow 18-24
RAKE_ADJ.pref.age[0] = RAKE_ADJ.pref.age[1]; RAKE_ADJ.turn.age[0] = RAKE_ADJ.turn.age[1];
const round = (o: any) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === 'number' ? +v.toFixed(4) : v)));
writeFileSync('src/rake_adj.json', JSON.stringify(round(RAKE_ADJ), null, 1));
void defaultFilters;
