// Group election winners by something other than party: ideology, gender, race, generation, …
// Politician attributes come from data/elections/candidates.json (built by scripts/elections/candidates/*:
// congress-legislators, Voteview DW-NOMINATE, Wikipedia infoboxes, categories and member lists).
import candData from '../data/elections/candidates.json';
import type { Contest, ContestResult } from './elections';

export interface Pol {
  gender: 'M' | 'F' | null; birthYear: number | null; race: string | null; incumbent: boolean | null;
  veteran: boolean | null; nominate: number | null; caucuses: string[]; trumpEndorsed: boolean | null;
  priorOffice: string | null; src: string;
}
const CANDS = candData as unknown as Record<string, Pol>;

export interface Cat { key: string; label: string; color: string; short?: string }
export interface Grouping { id: string; label: string; help: string; cats: Cat[]; of: (p: Pol | null, side: 'D' | 'R', c: Contest) => string }

export const UNKNOWN: Cat = { key: '?', label: 'No data', color: '#d4d2cc' };
// Categorical slots (validated: CVD ΔE ≥ 12.6, normal ≥ 20.5). Party blue/red are kept out so a
// grouped map is never mistaken for a party map, except where the grouping *is* left–right.
const C = ['#00b894', '#f47230', '#6a4ce2', '#f2a600', '#ee7fac', '#008a17'];
// Left–right ramp for ordered ideology scales, grey midpoint.
const LR = ['#0f2f66', '#4a7dcc', '#a9c1e8', '#b8b2c4', '#eb948a', '#d9534a', '#6e1410'];
const SEQ = ['#cfe9e2', '#7fcab6', '#2f9c83', '#16695a', '#073b32'];

const yes = (b: boolean | null) => (b === null ? '?' : b ? 'y' : 'n');

export const GROUPINGS: Grouping[] = [
  { id: 'party', label: 'Party', help: '', cats: [], of: () => '?' },
  {
    id: 'ideology', label: 'Ideology (DW-NOMINATE)',
    help: 'First-dimension DW-NOMINATE score from Voteview: a left–right position estimated from every roll-call vote the person cast in Congress (−1 most liberal, +1 most conservative). Only people who have served in Congress have a score; governors, new members and most challengers show as “No data”. Note the score measures voting behaviour relative to the chamber, not stated views.',
    cats: [
      { key: 'fl', label: 'Far left (< −0.5)', short: 'Far left', color: LR[0] }, { key: 'l', label: 'Liberal (−0.5 to −0.3)', short: 'Liberal', color: LR[1] },
      { key: 'cl', label: 'Center-left (−0.3 to 0)', short: 'Center-left', color: LR[2] }, { key: 'cr', label: 'Center-right (0 to 0.3)', short: 'Center-right', color: LR[4] },
      { key: 'c', label: 'Conservative (0.3 to 0.55)', short: 'Conservative', color: LR[5] }, { key: 'hr', label: 'Hard right (> 0.55)', short: 'Hard right', color: LR[6] },
    ],
    of: p => { const n = p?.nominate; if (n == null) return '?'; return n < -0.5 ? 'fl' : n < -0.3 ? 'l' : n < 0 ? 'cl' : n < 0.3 ? 'cr' : n <= 0.55 ? 'c' : 'hr'; },
  },
  {
    id: 'gender', label: 'Gender', help: 'From congress-legislators (members of Congress) or the Wikipedia article.',
    cats: [{ key: 'F', label: 'Women', color: C[2] }, { key: 'M', label: 'Men', color: C[0] }],
    of: p => p?.gender ?? '?',
  },
  {
    id: 'race', label: 'Race / ethnicity',
    help: 'Members of Congress are coded from the House/Senate lists of Black, Hispanic, Asian/Pacific Islander and Native American members; anyone on none of those lists is coded White (absence, not self-identification). Others: only explicit Wikipedia identity categories, otherwise “No data”. People on two lists are Multiracial/Other. The Hispanic list includes partial ancestry (e.g. Brian Mast, Scott Perry).',
    cats: [
      { key: 'White', label: 'White', color: C[0] }, { key: 'Black', label: 'Black', color: C[1] }, { key: 'Hispanic', label: 'Hispanic', color: C[2] },
      { key: 'Asian', label: 'Asian / Pac. Isl.', color: C[3] }, { key: 'Native American', label: 'Native American', color: C[4] }, { key: 'Multiracial/Other', label: 'Multiracial / other', short: 'Multiracial', color: C[5] },
    ],
    of: p => p?.race ?? '?',
  },
  {
    id: 'generation', label: 'Generation', help: 'By birth year (Pew definitions).',
    cats: [
      { key: 'si', label: 'Silent (≤1945)', short: 'Silent', color: SEQ[4] }, { key: 'bb', label: 'Boomer (1946–64)', short: 'Boomer', color: SEQ[3] },
      { key: 'x', label: 'Gen X (1965–80)', short: 'Gen X', color: SEQ[2] }, { key: 'm', label: 'Millennial (1981–96)', short: 'Millennial', color: SEQ[1] }, { key: 'z', label: 'Gen Z (1997+)', short: 'Gen Z', color: SEQ[0] },
    ],
    of: p => { const y = p?.birthYear; if (y == null) return '?'; return y <= 1945 ? 'si' : y <= 1964 ? 'bb' : y <= 1980 ? 'x' : y <= 1996 ? 'm' : 'z'; },
  },
  {
    id: 'incumbent', label: 'Incumbency', help: 'Did this person hold this exact seat going into the race? Members who ran in a redrawn district (e.g. Lucy McBath, GA-6) count as challengers.',
    cats: [{ key: 'y', label: 'Incumbent', color: C[0] }, { key: 'n', label: 'Challenger / open seat', short: 'Challenger', color: C[1] }],
    of: p => yes(p?.incumbent ?? null),
  },
  {
    id: 'veteran', label: 'Military veteran', help: 'Wikipedia infobox military-service block or service categories (includes foreign service, e.g. Mehmet Oz).',
    cats: [{ key: 'y', label: 'Veteran', color: C[0] }, { key: 'n', label: 'Not a veteran', color: C[1] }],
    of: p => yes(p?.veteran ?? null),
  },
  {
    id: 'prior', label: 'Previous elected office', help: 'Highest elected office held before this race. Appointed posts (cabinet, press secretary) are not counted.',
    cats: [
      { key: 'Congress', label: 'Congress', color: C[0] }, { key: 'Statewide', label: 'Statewide office', color: C[1] }, { key: 'State legislature', label: 'State legislature', short: 'State legislature', color: C[2] },
      { key: 'Local', label: 'Local office', color: C[3] }, { key: 'None', label: 'Never elected before', short: 'Never elected', color: C[4] },
    ],
    of: p => p?.priorOffice ?? '?',
  },
  {
    id: 'caucus', label: 'House caucus',
    help: 'Ideological caucus membership from current Wikipedia member lists (plus former-member lists for the Freedom Caucus, Problem Solvers and the Squad). People in several caucuses are shown under the most distinctive one: Squad/Progressive, Blue Dog, Problem Solvers and New Democrat on the left; Freedom Caucus, Problem Solvers, Main Street and Republican Study Committee on the right. Few senators, governors or challengers belong to any, so this is mainly for the House.',
    cats: [
      { key: 'prog', label: 'Progressive / Squad', short: 'Progressive', color: LR[0] }, { key: 'nd', label: 'New Democrat', color: LR[1] }, { key: 'bd', label: 'Blue Dog', color: LR[2] },
      { key: 'ps', label: 'Problem Solvers', short: 'Prob. Solvers', color: LR[3] }, { key: 'ms', label: 'Main Street', color: LR[4] }, { key: 'rsc', label: 'Republican Study Cmte.', short: 'Rep. Study Cmte.', color: LR[5] },
      { key: 'fc', label: 'Freedom Caucus', short: 'Freedom', color: LR[6] }, { key: 'none', label: 'No caucus', color: '#f1efe9' },
    ],
    of: (p, side) => {
      if (!p) return '?';
      const has = (s: string) => p.caucuses.includes(s);
      if (side === 'D') return has('Squad') || has('Progressive Caucus') ? 'prog' : has('Blue Dog') ? 'bd' : has('Problem Solvers') ? 'ps' : has('New Democrat') ? 'nd' : 'none';
      return has('Freedom Caucus') ? 'fc' : has('Problem Solvers') ? 'ps' : has('Main Street') ? 'ms' : has('Republican Study Committee') ? 'rsc' : 'none';
    },
  },
  {
    id: 'trump', label: 'Trump endorsement', help: 'Republicans only. From Wikipedia’s list of candidates endorsed by Donald Trump and the endorsements box on each race page. That list is incomplete for 2024 House races, so House Republicans not on it show as “No data” rather than “not endorsed”. On the presidential map, Trump’s own wins count as Trump-endorsed.',
    cats: [{ key: 'y', label: 'Trump-endorsed Republican', short: 'Trump-endorsed', color: '#ad2620' }, { key: 'n', label: 'Other Republican', color: '#eb948a' }, { key: 'nr', label: 'Not a Republican', color: '#b8b2c4' }],
    of: (p, side, c) => {
      if (c.office === 'president') return side === 'R' ? 'y' : 'nr';
      if (side !== 'R' || c.rLabel !== 'R') return 'nr';
      return yes(p?.trumpEndorsed ?? null);
    },
  },
];
export const GROUP_BY_ID = new Map(GROUPINGS.map(g => [g.id, g]));

function keyOf(c: Contest, name: string): string {
  if (c.office === 'president' || c.office === 'presCounty') return `president|US|-|2024|${name}`;
  const dist = c.office === 'house' ? String(+c.geoId.slice(2)) : c.office === 'senate' ? String(c.seatClass ?? '-') : '-';
  return `${c.office}|${c.state}|${dist}|${c.year}|${name}`;
}
export function polOf(c: Contest, side: 'D' | 'R'): Pol | null {
  return CANDS[keyOf(c, side === 'D' ? c.dName : c.rName)] ?? null;
}
export function catOf(g: Grouping, r: ContestResult, actual = false): Cat {
  const side = (actual ? r.c.actualWinner : r.winner) as 'D' | 'R' | null;
  if (!side) return UNKNOWN;
  const k = g.of(polOf(r.c, side), side, r.c);
  return g.cats.find(x => x.key === k) ?? UNKNOWN;
}

const GEN = (y: number) => (y <= 1945 ? 'Silent' : y <= 1964 ? 'Boomer' : y <= 1980 ? 'Gen X' : y <= 1996 ? 'Millennial' : 'Gen Z');
/** One compact line describing a candidate, for race cards and tooltips. */
export function polLine(p: Pol | null): string {
  if (!p) return 'no biographical data';
  const bits: string[] = [];
  if (p.gender) bits.push(p.gender === 'F' ? 'woman' : 'man');
  if (p.race) bits.push(p.race);
  if (p.birthYear) bits.push(`b. ${p.birthYear} (${GEN(p.birthYear)})`);
  if (p.incumbent) bits.push('incumbent');
  if (p.veteran) bits.push('veteran');
  if (p.nominate != null) bits.push(`NOMINATE ${p.nominate >= 0 ? '+' : ''}${p.nominate.toFixed(2)}`);
  if (p.caucuses.length) bits.push(p.caucuses.join(', '));
  if (p.trumpEndorsed) bits.push('Trump-endorsed');
  return bits.join(' · ') || 'no biographical data';
}
