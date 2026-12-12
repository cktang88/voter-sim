// Headless engine check: baseline must reproduce actual results; print a few scenarios.
import { readFileSync } from 'node:fs';
import { GeoSet } from '../../src/data';
import { fitBaseModel, idLackIntercepts, defaultFilters, computeFactors } from '../../src/model';
import type { Filters } from '../../src/model';
import { buildContests, Engine, simulate } from '../../src/elections';
import { decodePums } from '../../src/joint';
import type { GeoKind } from '../../src/elections';

const load = (n: string) => new GeoSet(JSON.parse(readFileSync(`public/data/${n}.json`, 'utf8')), new Float32Array(readFileSync(`public/data/${n}.bin`).buffer.slice(0)));
const t0 = Date.now();
const sets = { states: load('states'), cds: load('cds'), counties: load('counties') } as Record<GeoKind, GeoSet>;
const base = fitBaseModel(sets.states);
console.log('coefs', JSON.stringify(base.coefs, (_, v) => typeof v === 'number' ? +v.toFixed(2) : v));
const pb = readFileSync('public/data/pums.bin');
const ctx: any = { base, idIntercepts: idLackIntercepts(base, sets.states), pums: decodePums(JSON.parse(readFileSync('public/data/pums.json', 'utf8')), pb.buffer.slice(pb.byteOffset, pb.byteOffset + pb.byteLength)), states: sets.states, xwalk: JSON.parse(readFileSync('public/data/xwalk.json', 'utf8')) };
const county = JSON.parse(readFileSync('data/elections/president_county.json', 'utf8'));
const contests = buildContests(sets, county);
const engine = new Engine(sets, ctx, contests);
console.log('contests', contests.length, 'init ms', Date.now() - t0);

function summary(name: string, f: Filters) {
  const t = Date.now();
  const res = simulate(engine, f);
  let ev = { D: 0, R: 0 }, sen = { D: 0, R: 0 }, gov = { D: 0, R: 0 }, house = { D: 0, R: 0 }, pv = { d: 0, r: 0 }, maxErr = 0, flips: string[] = [];
  for (const r of res.values()) {
    const c = r.c;
    if (r.winner && c.office === 'president') { ev[r.winner] += c.ev!; if (c.geo === 'states') { pv.d += r.d; pv.r += r.r; } }
    if (r.winner && c.office === 'senate') sen[r.winner]++;
    if (r.winner && c.office === 'governor') gov[r.winner]++;
    if (r.winner && c.office === 'house') house[r.winner]++;
    if (!c.fixed && isFinite(r.dShare)) maxErr = Math.max(maxErr, Math.abs(r.dShare - r.actualShare));
    if (r.flipped && c.office !== 'presCounty') flips.push(c.label.replace(/^(\w+).*— /, '$1 '));
  }
  console.log(`\n## ${name} (${Date.now() - t} ms)\n EV D${ev.D}-R${ev.R}  PV D ${(100 * pv.d / (pv.d + pv.r)).toFixed(1)}%  votes ${((pv.d + pv.r) / 1e6).toFixed(1)}M  Senate D${sen.D}-R${sen.R}  House D${house.D}-R${house.R}  Gov D${gov.D}-R${gov.R}  maxShareDiffVsActual ${(100 * maxErr).toFixed(2)}pts`);
  console.log(' flips:', flips.length, flips.slice(0, 25).join(', '));
}
const F = defaultFilters;
summary('Baseline (should equal reality)', F());
summary('Men only', { ...F(), sex: [true, false] });
summary('Women only', { ...F(), sex: [false, true] });
summary('College grads only', { ...F(), edu: [false, false, false, true, true] });
summary('No college degree only', { ...F(), edu: [true, true, true, false, false] });
summary('White only', { ...F(), race: [true, false, false, false, false, false] });
summary('Voting age 16', { ...F(), age: [true, true, true, true, true, true] });
summary('65+ only', { ...F(), age: [false, false, false, false, false, true] });
summary('100% turnout', { ...F(), fullTurnout: true });
const ff = F(); ff.attrs.citizenship = [true, true, true, false, false]; summary('Green-card holders can vote', ff);
const fa = F(); fa.attrs.citizenship = [true, true, true, true, true]; summary('All non-citizens can vote', fa);
summary('All non-citizens vote, R-leaning bound', { ...fa, noncitSens: -1 });
summary('All non-citizens vote, D-leaning bound', { ...fa, noncitSens: 1 });
const fx1 = F(); fx1.attrs.felony = [true, true, false, false]; summary('Felony: restore rights after sentence', fx1);
const fx2 = F(); fx2.attrs.felony = [true, true, true, false]; summary('Felony: restore all but prison', fx2);
const fx3 = F(); fx3.attrs.felony = [true, true, true, true]; summary('Felony: everyone incl. prison', fx3);
{
  // eligible counts: barred by felony law, nationally and in Florida / Tennessee
  let all = 0, base = 0; const st: Record<string, [number, number]> = {};
  for (let g = 0; g < sets.states.count; g++) {
    const fb = engine.baseline('states', g), fo = computeFactors(sets.states, g, fx3, ctx);
    let a = 0, b = 0; for (let i = 0; i < fb.basePop.length; i++) { a += fo.elig[i]; b += fb.basePop[i]; }
    all += a; base += b; st[sets.states.meta.ids[g]] = [a, b];
  }
  const fmt = (x: [number, number]) => `${((x[0] - x[1]) / 1e3).toFixed(0)}k barred (${(100 * (x[0] - x[1]) / x[0]).toFixed(2)}%)`;
  console.log(`
felony: US ${((all - base) / 1e6).toFixed(2)}M barred of ${(all / 1e6).toFixed(1)}M adult citizens; FL ${fmt(st['12'])}; TN ${fmt(st['47'])}; CA ${fmt(st['06'])}; ME ${fmt(st['23'])}`);
}
summary('Strict photo ID', { ...F(), idPolicy: 'photo' });
summary('SAVE Act (DPOC)', { ...F(), idPolicy: 'dpoc' });
summary('Passport only', { ...F(), idPolicy: 'passport' });
const fv = F(); fv.attrs.veteran = [true, false]; summary('Veterans only', fv);
const fh = F(); fh.attrs.homeowner = [true, false]; summary('Homeowners only', fh);
summary('IQ 115+', { ...F(), iq: [115, 160] });
const ft = F(); ft.attrs.top100 = [true, false, false]; summary('Top-100 university grads only', ft);
const fm = F(); fm.attrs.marital = [false, true, false, false]; summary('Married only', fm);

// --- vote weights
const fw = F(); fw.weights.edu = [1, 1, 1, 2, 2]; summary("College grads' votes count 2x", fw);
const fz = F(); fz.weights.sex = [1, 0]; summary('Weight 0 for women (must equal Men only)', fz);
const fv3 = F(); fv3.weights.veteran = [3, 1]; summary("Veterans' votes count 3x", fv3);
{
  // equivalence: weight 0 == excluded, for a core dim and an attribute
  const a = simulate(engine, { ...F(), sex: [true, false] }), b = simulate(engine, fz);
  const fa2 = F(); fa2.attrs.homeowner = [true, false]; const fb2 = F(); fb2.weights.homeowner = [1, 0];
  const c2 = simulate(engine, fa2), d2 = simulate(engine, fb2);
  let m = 0; for (const [k, r] of a) m = Math.max(m, Math.abs(r.dShare - b.get(k)!.dShare), Math.abs(c2.get(k)!.dShare - d2.get(k)!.dShare));
  console.log('\nweight-0 vs excluded max share diff:', m.toExponential(2), m < 1e-6 ? 'PASS' : 'FAIL');
}

// --- correlation correction: compare the joint (microdata) model with the old independent one
{
  const pums = ctx.pums;
  const scen: [string, (f: Filters) => void][] = [
    ['Exclude people in poverty AND under $25k AND renters', f => { f.attrs.poverty = [false, true]; f.attrs.income = [false, true, true, true, true, true, true]; f.attrs.homeowner = [true, false]; }],
    ['Graduate degree + $150k+ only', f => { f.edu = [false, false, false, false, true]; f.attrs.income = [false, false, false, false, false, true, true]; }],
    ['All non-citizens vote + Spanish (limited English) excluded', f => { f.attrs.citizenship = [true, true, true, true, true]; f.attrs.language = [true, true, false, true, true]; }],
    ['Married homeowners only', f => { f.attrs.marital = [false, true, false, false]; f.attrs.homeowner = [true, false]; }],
  ];
  for (const [name, mod] of scen) {
    const f = F(); mod(f);
    ctx.pums = undefined; ctx.jointCache = undefined; ctx.jointLRU = undefined;
    summary('INDEPENDENT: ' + name, f);
    ctx.pums = pums; ctx.jointCache = undefined; ctx.jointLRU = undefined;
    summary('JOINT: ' + name, f);
  }
}
