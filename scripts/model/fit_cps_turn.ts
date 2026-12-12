// State x race turnout offsets from the CPS November 2024 supplement (src/cps_turn_adj.json).
//
// The CES state x race turnout offsets rest on few respondents per state; the CPS asks ~100,000 citizens. CPS
// turnout is self-reported and over-reporting differs by race, so only its STATE PATTERN is used: each state's
// CPS gap (race r vs white non-Hispanic, log-odds) minus the CPS national gap, added to the model's national
// gap (which is raked to validated-vote studies). The model's own state gap is then moved toward that target
// by the precision weight  w = tau^2 / (tau^2 + se^2)  (tau = 0.3 log-odds: how far the survey-based state
// gaps may plausibly be off; se from the CPS margins of error). Native American / other: no CPS row, no change.
// Iterated because each state's contest calibration re-levels turnout.
// usage: npx tsx scripts/model/fit_cps_turn.ts   (then re-run rake_national.ts and fit_ei.ts)
import { readFileSync, writeFileSync } from 'node:fs';
import { GeoSet, NCELL, NR, NS, NA, NE } from '../../src/data';
import { fitBaseModel, idLackIntercepts } from '../../src/model';
import { buildContests, Engine } from '../../src/elections';
import type { GeoKind } from '../../src/elections';
import TBR from '../../data/elections/turnout_by_race.json';

const TAU = 0.3;
const load = (n: string) => new GeoSet(JSON.parse(readFileSync(`public/data/${n}.json`, 'utf8')), new Float32Array(readFileSync(`public/data/${n}.bin`).buffer.slice(0)));
const sets = { states: load('states'), cds: load('cds'), counties: load('counties') } as Record<GeoKind, GeoSet>;
const CPS = JSON.parse(readFileSync('data/research/cps/state_race_turnout_2024.json', 'utf8')).states as Record<string, Record<string, [number, number, number]>>;
const lg = (p: number) => Math.log(p / (1 - p));
let adj: Record<string, number[]> = {};
writeFileSync('src/cps_turn_adj.json', JSON.stringify({}));

function modelRates() {
  // fresh module state is not needed: elections.ts reads the offsets through a setter
  const base = fitBaseModel(sets.states);
  const ctx: any = { base, idIntercepts: idLackIntercepts(base, sets.states) };
  const contests = buildContests(sets).filter(c => c.office === 'president' && c.geo === 'states' && c.year === 2024);
  const engine = new Engine(sets, ctx, contests);
  const res: Record<string, { v: number[]; n: number[]; tauR: number[]; observed: boolean }> = {};
  for (const c of engine.contests) {
    const f = engine.baseline(c.geo, c.geoIndex), { v } = engine.cellVotes(c, f, false);
    const V = new Array(NR).fill(0), N = new Array(NR).fill(0);
    for (let i = 0; i < NCELL; i++) { const r = Math.floor(i / (NE * NA * NS)); V[r] += v[i]; N[r] += f.basePop[i]; }
    res[c.geoId] = { v: V, n: N, tauR: c.tauR, observed: !!(TBR.states as any)[c.geoId] };
  }
  return res;
}

import { setCpsTurnAdj, observedGroups } from '../../src/elections';
const targets: Record<string, number[]> = {};
for (let it = 0; it < 5; it++) {
  setCpsTurnAdj(adj);
  const m = modelRates();
  // national model gaps (validated) and CPS national gaps
  const tot = { v: new Array(NR).fill(0), n: new Array(NR).fill(0) };
  for (const s of Object.values(m)) for (let r = 0; r < NR; r++) { tot.v[r] += s.v[r]; tot.n[r] += s.n[r]; }
  const gap = (v: number[], n: number[], r: number) => lg(v[r] / n[r]) - lg(v[0] / n[0]);
  const us = CPS.US;
  let worst = 0, worstAt = "";
  const next: Record<string, number[]> = {};
  for (const [fips, s] of Object.entries(m)) {
    const c = CPS[fips], o = (adj[fips] ?? new Array(NR).fill(0)).slice();
    // voter-file states: the 2024 contest already matches the observed Black share of voters
    if (s.observed && it === 4 && c) for (const r of [1, 2, 3]) if (c[r] && us[r] && r === 1) {
      const p = c[r][0] / 100, pw = c[0][0] / 100;
      console.log('check', fips, r, 'voter file gap', gap(s.v, s.n, r).toFixed(2), 'CPS-based', (lg(p) - lg(pw) - (lg(us[r][0] / 100) - lg(us[0][0] / 100)) + gap(tot.v, tot.n, r)).toFixed(2), '+/-', (1.645 * Math.sqrt((c[r][1] / 164.5 / (p * (1 - p))) ** 2 + (c[0][1] / 164.5 / (pw * (1 - pw))) ** 2)).toFixed(2));
    }
    // (the groups observedGroups() pins): carry those races' turnout shifts relative to white to the state's
    // other contests; the races not pinned get the CPS treatment
    const og = s.observed ? observedGroups(fips) : [0, 0, 0, 0, 0, 0];
    if (s.observed) for (let r = 1; r < NR; r++) if (og[r] > 0) o[r] += s.tauR[r] - s.tauR[0];
    if (!c || !c[0]) { next[fips] = o; continue; }
    for (const r of [1, 2, 3]) {
      if (!c[r] || !us[r] || og[r] > 0) continue; // pinned by the voter file
      const p = c[r][0] / 100, pw = c[0][0] / 100;
      if (p <= 0.02 || p >= 0.99) continue;
      const se2 = (c[r][1] / 164.5 / (p * (1 - p))) ** 2 + (c[0][1] / 164.5 / (pw * (1 - pw))) ** 2;
      const cpsGap = lg(p) - lg(pw) - (lg(us[r][0] / 100) - lg(us[0][0] / 100)) + gap(tot.v, tot.n, r);
      const now = gap(s.v, s.n, r);
      if (!isFinite(now) || !isFinite(cpsGap)) continue;
      // first pass (no offsets): the model's own gap is the prior; move it toward the CPS target by w
      const tg = (targets[fips] ??= new Array(NR).fill(NaN));
      if (it === 0) { const w = TAU * TAU / (TAU * TAU + se2); tg[r] = now + w * (cpsGap - now); if (fips === '28' || fips === '13') console.log(fips, r, 'model', now.toFixed(2), 'cps', cpsGap.toFixed(2), 'w', w.toFixed(2), 'rates', (s.v[r] / s.n[r]).toFixed(3), (s.v[0] / s.n[0]).toFixed(3), 'cps raw', c[r], c[0]); }
      const target = tg[r];
      if (!isFinite(target)) continue;
      o[r] += target - now;
      if (Math.abs(target - now) > worst) { worst = Math.abs(target - now); worstAt = fips + ":" + r + " now " + now.toFixed(2) + " target " + target.toFixed(2); }
    }
    next[fips] = o.map(x => +x.toFixed(4));
  }
  adj = next;
  console.log('iter', it, 'largest change', worst.toFixed(3), worstAt, 'GA', adj['13'], 'TX', adj['48'], 'CA', adj['06'], 'MS', adj['28']);
}
writeFileSync('src/cps_turn_adj.json', JSON.stringify({ note: 'State x race turnout offsets (log-odds, added to every contest in the state) from CPS Nov 2024 Table 4b, scripts/model/fit_cps_turn.ts', tau: TAU, states: adj }, null, 0));
