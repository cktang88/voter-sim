// Group election winners by something other than party: ideology, gender, race, generation, …
// Politician attributes come from data/elections/candidates.json (built by scripts/elections/candidates/*:
// congress-legislators, Voteview DW-NOMINATE, Wikipedia infoboxes, categories and member lists).
import candData from '../data/elections/candidates.json';
import extraData from '../data/elections/candidates_extra.json';
import type { Contest, ContestResult } from './elections';

export interface Pol {
  gender: 'M' | 'F' | null; birthYear: number | null; race: string | null; incumbent: boolean | null;
  veteran: boolean | null; nominate: number | null; caucuses: string[]; trumpEndorsed: boolean | null;
  priorOffice: string | null; src: string;
  // scripts/elections/candidates/enrich.py
  religion?: string | null; congressYears?: number; lawDegree?: boolean; receipts?: number; selfFunded?: number;
  lgbtq?: boolean; objector2021?: boolean | null;
}
const CANDS: Record<string, Pol> = {};
for (const [k, v] of Object.entries(candData as unknown as Record<string, Pol>)) CANDS[k] = { ...v, ...((extraData as Record<string, Partial<Pol>>)[k] ?? {}) };

export interface Cat { key: string; label: string; color: string; short?: string }
export interface Grouping {
  id: string; label: string; help: string; cats: Cat[];
  /** r: the race's result (simulated, or real when grouping the actual winners) for groupings about the race itself */
  of: (p: Pol | null, side: 'D' | 'R', c: Contest, r: { share: number; flipped: boolean }) => string;
}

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
  {
    id: 'religion', label: 'Religion',
    help: 'Pew Research Center, “Faith on the Hill” (Jan. 2025): religious affiliation of every member of the 119th Congress, from CQ Roll Call’s survey of members. Only people seated in January 2025 are covered, so governors, challengers and newer members show as “No data”.',
    cats: [
      { key: 'Protestant', label: 'Protestant', color: C[0] }, { key: 'Catholic', label: 'Catholic', color: C[1] }, { key: 'Jewish', label: 'Jewish', color: C[2] },
      { key: 'Latter-day Saint', label: 'Latter-day Saint', short: 'LDS', color: C[3] }, { key: 'other', label: 'Orthodox, Muslim, Hindu, Buddhist, other', short: 'Other faith', color: C[4] },
      { key: 'Unaffiliated / none', label: 'Unaffiliated / none', short: 'None', color: C[5] }, { key: "Didn't say", label: 'Didn’t say', color: '#a8a49b' },
    ],
    of: p => { const x = p?.religion; if (!x) return '?'; return ['Protestant', 'Catholic', 'Jewish', 'Latter-day Saint', 'Unaffiliated / none', "Didn't say"].includes(x) ? x : 'other'; },
  },
  {
    id: 'seniority', label: 'Years in Congress',
    help: 'Years served in the U.S. House or Senate before this race’s election day, from the congress-legislators term records. “Not in Congress before” covers governors, state officials and challengers who never served.',
    cats: [
      { key: '0', label: 'Not in Congress before', short: 'Never served', color: SEQ[0] }, { key: '1', label: 'Under 4 years', short: '< 4 yrs', color: SEQ[1] },
      { key: '2', label: '4–10 years', color: SEQ[2] }, { key: '3', label: '10–20 years', color: SEQ[3] }, { key: '4', label: '20+ years', color: SEQ[4] },
    ],
    of: p => { if (!p) return '?'; const y = p.congressYears ?? 0; return y <= 0 ? '0' : y < 4 ? '1' : y < 10 ? '2' : y < 20 ? '3' : '4'; },
  },
  {
    id: 'law', label: 'Lawyer (law degree)',
    help: 'A law degree (J.D., LL.B. or a law school) in the education fields of the person’s Wikipedia infobox. People without a Wikipedia article, or whose infobox lists no education, show as “No data”.',
    cats: [{ key: 'y', label: 'Law degree', color: C[2] }, { key: 'n', label: 'No law degree', color: C[0] }],
    of: p => (p?.lawDegree == null ? '?' : p.lawDegree ? 'y' : 'n'),
  },
  {
    id: 'money', label: 'Campaign money raised',
    help: 'Total receipts of the candidate’s campaign committee in the race’s two-year cycle (FEC all-candidates summary files for 2022, 2024 and 2026). Senators raise over six years, so this undercounts them; outside money (super PACs, parties) is not included. Governors are not in FEC data, and presidential candidates are left out because FEC’s 2024 summary files link only a $29k committee to Trump’s candidate ID.',
    cats: [
      { key: '0', label: 'Under $1M', color: SEQ[0] }, { key: '1', label: '$1–5M', color: SEQ[1] }, { key: '2', label: '$5–20M', color: SEQ[2] },
      { key: '3', label: '$20–50M', color: SEQ[3] }, { key: '4', label: '$50M+', color: SEQ[4] },
    ],
    of: p => { const x = p?.receipts; if (x == null) return '?'; return x < 1e6 ? '0' : x < 5e6 ? '1' : x < 2e7 ? '2' : x < 5e7 ? '3' : '4'; },
  },
  {
    id: 'outraised', label: 'Outraised the opponent?',
    help: 'Did the winner’s campaign raise more than the other side’s (FEC receipts, same cycle)? Federal races only; outside spending not included.',
    cats: [{ key: 'y', label: 'Raised more', color: C[0] }, { key: 'n', label: 'Was outraised', color: C[1] }],
    of: (p, side, c) => {
      const o = CANDS[keyOf(c, side === 'D' ? c.rName : c.dName)];
      if (p?.receipts == null || o?.receipts == null) return '?';
      return p.receipts >= o.receipts ? 'y' : 'n';
    },
  },
  {
    id: 'selffund', label: 'Self-funded',
    help: 'At least $1 million, or a quarter of the campaign’s money, came from the candidate’s own contributions and loans (FEC).',
    cats: [{ key: 'y', label: 'Self-funded ($1M+ or 25%+)', short: 'Self-funded', color: C[3] }, { key: 'n', label: 'Mostly others’ money', short: 'Not self-funded', color: C[0] }],
    of: p => { if (p?.receipts == null) return '?'; const s = p.selfFunded ?? 0; return s >= 1e6 || (p.receipts > 0 && s / p.receipts >= 0.25) ? 'y' : 'n'; },
  },
  {
    id: 'lgbtq', label: 'LGBTQ',
    help: 'Listed in Wikipedia’s “List of LGBTQ members of the United States Congress” (openly LGBTQ members, current and former). Candidates who never served in Congress are not covered and count as not listed.',
    cats: [{ key: 'y', label: 'Openly LGBTQ member', short: 'LGBTQ', color: C[4] }, { key: 'n', label: 'Not listed', color: '#d9d4c7' }],
    of: p => (p ? (p.lgbtq ? 'y' : 'n') : '?'),
  },
  {
    id: 'jan6', label: '2020 election certification vote',
    help: 'Members of Congress on Jan. 6–7, 2021: did they vote to sustain the objection to Arizona’s or Pennsylvania’s electoral votes? (147 did: House roll calls 10 and 11, Senate votes 1 and 2 of the 117th Congress.) Everyone else then in Congress voted to count them.',
    cats: [{ key: 'y', label: 'Objected to certifying', short: 'Objected', color: '#ad2620' }, { key: 'n', label: 'Voted to certify', short: 'Certified', color: C[0] }, { key: 'x', label: 'Not in Congress then', short: 'Not in Congress', color: '#d9d4c7' }],
    of: p => (p == null ? '?' : p.objector2021 == null ? 'x' : p.objector2021 ? 'y' : 'n'),
  },
  {
    id: 'margin', label: 'Winning margin',
    help: 'How safely the winner wins in this scenario (two-party margin). With no filters this is the real margin.',
    cats: [
      { key: '0', label: 'Toss-up (under 5 pts)', short: '< 5 pts', color: '#f2a600' }, { key: '1', label: 'Competitive (5–10 pts)', short: '5–10 pts', color: '#7fcab6' },
      { key: '2', label: 'Comfortable (10–20 pts)', short: '10–20 pts', color: '#2f9c83' }, { key: '3', label: 'Safe (20+ pts)', short: '20+ pts', color: '#073b32' },
    ],
    of: (_p, _s, _c, r) => { const m = Math.abs(200 * r.share - 100); return !isFinite(m) ? '?' : m < 5 ? '0' : m < 10 ? '1' : m < 20 ? '2' : '3'; },
  },
  {
    id: 'flip', label: 'Seat changes party?',
    help: 'Does the scenario’s winner come from the other side than the real winner?',
    cats: [{ key: 'y', label: 'Changes party', color: '#6a4ce2' }, { key: 'n', label: 'Same party as in reality', short: 'Same party', color: '#d9d4c7' }],
    of: (_p, _s, _c, r) => (r.flipped ? 'y' : 'n'),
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
  const k = g.of(polOf(r.c, side), side, r.c, actual ? { share: r.actualShare, flipped: false } : { share: r.dShare, flipped: !!r.flipped });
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
  if (p.religion) bits.push(p.religion);
  if (p.congressYears) bits.push(`${Math.round(p.congressYears)} yrs in Congress`);
  if (p.lawDegree) bits.push('lawyer');
  if (p.receipts != null) bits.push(`raised $${p.receipts >= 1e6 ? (p.receipts / 1e6).toFixed(1) + 'M' : Math.round(p.receipts / 1e3) + 'k'}`);
  if (p.lgbtq) bits.push('LGBTQ');
  if (p.objector2021) bits.push('objected to 2020 certification');
  return bits.join(' · ') || 'no biographical data';
}
