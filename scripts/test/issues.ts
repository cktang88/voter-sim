// Issue-referendum check: national support under the real electorate, and the abortion items against the
// 2024 state abortion-rights ballot measures (share voting Yes; official canvasses).
import { readFileSync } from 'node:fs';
import { GeoSet } from '../../src/data';
import { fitBaseModel, idLackIntercepts, defaultFilters, computeFactors } from '../../src/model';
import { buildContests, Engine, issueVotes } from '../../src/elections';
import type { Issue, GeoKind } from '../../src/elections';
import { decodePums } from '../../src/joint';

const load = (n: string) => new GeoSet(JSON.parse(readFileSync(`public/data/${n}.json`, 'utf8')), new Float32Array(readFileSync(`public/data/${n}.bin`).buffer.slice(0)));
const sets = { states: load('states'), cds: load('cds'), counties: load('counties') } as Record<GeoKind, GeoSet>;
const base = fitBaseModel(sets.states);
const pb = readFileSync('public/data/pums.bin');
const ctx: any = { base, idIntercepts: idLackIntercepts(base, sets.states), pums: decodePums(JSON.parse(readFileSync('public/data/pums.json', 'utf8')), pb.buffer.slice(pb.byteOffset, pb.byteOffset + pb.byteLength)), states: sets.states, xwalk: JSON.parse(readFileSync('public/data/xwalk.json', 'utf8')) };
const engine = new Engine(sets, ctx, buildContests(sets).filter(c => c.office === 'president' && c.geo === 'states'));
const ISSUES = JSON.parse(readFileSync('src/issues.json', 'utf8')).issues as Issue[];
const BALLOT: Record<string, [string, number]> = {
  '04': ['AZ Prop 139', 61.6], '08': ['CO Amendment 79', 61.9], '12': ['FL Amendment 4', 57.2], '24': ['MD Question 1', 76.1],
  '29': ['MO Amendment 3', 51.6], '30': ['MT CI-128', 57.8], '31': ['NE Initiative 439', 49.0], '32': ['NV Question 6', 64.4], '46': ['SD Amendment G', 41.4],
};
const def = defaultFilters();
const fac = new Map(engine.contests.map(c => [c.id, computeFactors(sets.states, c.geoIndex, def, ctx)]));
const run = (iss: Issue) => {
  const by: Record<string, number> = {}; let y = 0, t = 0, yd = 0, d = 0;
  for (const c of engine.contests) { const r = issueVotes(engine, c, fac.get(c.id)!, false, iss); by[c.geoId] = r.yes / r.total; y += r.yes; t += r.total; yd += r.yesD; d += r.d; }
  return { nat: y / t, by, harris: yd / d, trump: (y - yd) / (t - d), pass: Object.values(by).filter(v => v > 0.5).length };
};
console.log('issue              model US  CES voters  Harris  Trump  states >50%');
for (const iss of ISSUES) {
  const r = run(iss);
  console.log(`${iss.id.padEnd(18)} ${(100 * r.nat).toFixed(1).padStart(6)}   ${(100 * iss.cesVoters).toFixed(1).padStart(6)}    ${(100 * r.harris).toFixed(1)}   ${(100 * r.trump).toFixed(1)}   ${r.pass}`);
}
for (const id of ['abortion_choice', 'abortion_bill', 'abortion_expand']) {
  const r = run(ISSUES.find(i => i.id === id)!);
  const rows = Object.entries(BALLOT).map(([f, [n, v]]) => [n, v, 100 * r.by[f]] as const);
  const err = rows.map(([, v, m]) => m - v), mean = err.reduce((a, b) => a + b, 0) / err.length;
  const sd = Math.sqrt(err.reduce((a, b) => a + (b - mean) ** 2, 0) / err.length);
  const xs = rows.map(r => r[1]), ys = rows.map(r => r[2]), mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
  const cor = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / Math.sqrt(xs.reduce((a, x) => a + (x - mx) ** 2, 0) * ys.reduce((a, y) => a + (y - my) ** 2, 0));
  console.log(`\n${id}: mean (model - ballot) ${mean.toFixed(1)} pts, SD ${sd.toFixed(1)}, correlation ${cor.toFixed(2)}`);
  for (const [n, v, m] of rows) console.log(`  ${n.padEnd(20)} ballot ${v.toFixed(1)}  model ${m.toFixed(1)}`);
}
