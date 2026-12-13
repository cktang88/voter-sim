import './style.css';
import * as d3 from 'd3';
import * as topojson from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import { loadGeoSet, loadPumsRaw, RACES, SEXES, AGES, EDUS, NR, NS, NA, NE, NCELL, STATE_ABBR, cellIndex } from './data';
import type { GeoSet } from './data';
import { ATTRS, defaultFilters, fitBaseModel, idLackIntercepts, computeFactors, catShares, ID_TARGETS, STRICT_PHOTO_ID_STATES, iqShare } from './model';
import type { Filters, ModelCtx, AttrDef, CellFactors } from './model';
import { buildContests, Engine, simulate, issueVotes } from './elections';
import { decodePums } from './joint';
import type { Contest, ContestResult, GeoKind, Issue, IssueResult } from './elections';
import { PRESETS } from './presets';
import { ABOUT_HTML } from './about';
import { GROUPINGS, GROUP_BY_ID, UNKNOWN, catOf, polOf, polLine } from './groups';
import type { Grouping } from './groups';

type View = 'president' | 'senate' | 'house' | 'governor' | 'presCounty' | 'issue';
type Sel = { kind: 'nation' } | { kind: 'state'; fips: string } | { kind: 'cd'; id: string } | { kind: 'county'; id: string };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = d3.format(',.0f');
const fmtM = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e8 ? 0 : 1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : fmt(v));
const pct = (v: number, d = 1) => (isFinite(v) ? `${(100 * v).toFixed(d)}%` : "—");
const marginStr = (dShare: number) => {
  if (!isFinite(dShare)) return 'no voters';
  const m = (dShare - 0.5) * 200;
  return m >= 0 ? `D+${m.toFixed(1)}` : `R+${(-m).toFixed(1)}`;
};

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Small ⓘ button; its text appears in the shared popover on hover, focus or tap. */
const info = (text: string, label = 'About this') => `<button class="info" type="button" aria-label="${esc(label)}" data-tip="${esc(text)}">i</button>`;
function initPopovers() {
  const pop = $('pop');
  let pinned: HTMLElement | null = null;
  const show = (b: HTMLElement) => {
    pop.innerHTML = esc(b.dataset.tip!).replace(/^(Source|Modeled|MODELED)( —|:)?/, '<b>$1</b>$2');
    pop.classList.add('show');
    const r = b.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    let x = Math.min(window.innerWidth - pw - 8, Math.max(8, r.left + r.width / 2 - pw / 2));
    let y = r.bottom + 8;
    if (y + ph > window.innerHeight - 8) y = r.top - ph - 8;
    pop.style.left = `${x}px`; pop.style.top = `${Math.max(8, y)}px`;
  };
  const hide = () => { pop.classList.remove('show'); pinned?.classList.remove('on'); pinned = null; };
  const tipOf = (t: EventTarget | null) => (t as HTMLElement | null)?.closest?.<HTMLElement>('.info[data-tip]') ?? null;
  document.addEventListener('mouseover', ev => { const b = tipOf(ev.target); if (b) show(b); else if (!pinned) pop.classList.remove('show'); });
  document.addEventListener('focusin', ev => { const b = tipOf(ev.target); if (b) show(b); });
  document.addEventListener('focusout', ev => { if (tipOf(ev.target) && !pinned) pop.classList.remove('show'); });
  document.addEventListener('click', ev => {
    const b = tipOf(ev.target);
    if (!b) { if (pinned) hide(); return; }
    ev.preventDefault(); ev.stopPropagation(); // don't toggle the <details> it sits in
    if (pinned === b) { hide(); return; }
    pinned?.classList.remove('on'); pinned = b; b.classList.add('on'); show(b);
  }, true);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') hide(); });
  document.addEventListener('scroll', hide, true);
}

const state = {
  filters: defaultFilters(),
  view: 'president' as View,
  colorMode: 'margin' as 'margin' | 'shift' | 'eligible',
  group: 'party',
  sel: { kind: 'nation' } as Sel,
  results: new Map<string, ContestResult>(),
  factorCache: new Map<string, CellFactors>(),
  /** D seats / electoral votes under the low and high non-citizen assumptions, when non-citizens may vote */
  bands: null as Record<string, [number, number]> | null,
  /** issue-referendum view: which CES question, mapped by state or county; results keyed by contest id */
  issue: 'abortion_choice',
  issueGeo: 'states' as 'states' | 'counties',
  issueRes: new Map<string, IssueResult & { base: number }>(),
};
let ISSUES: Issue[] | null = null;
const issueBase = new Map<string, number>(); // issue id + contest id -> support under today's electorate
async function ensureIssues() {
  if (!ISSUES) ISSUES = ((await import('./issues.json')).default as unknown as { issues: Issue[] }).issues;
  const sel = $<HTMLSelectElement>('issue-sel');
  if (!sel.options.length) {
    const topics = [...new Set(ISSUES.map(i => i.topic))];
    sel.innerHTML = topics.map(t => `<optgroup label="${esc(t)}">${ISSUES!.filter(i => i.topic === t).map(i => `<option value="${i.id}">${esc(i.label)}</option>`).join('')}</optgroup>`).join('');
  }
  if (!ISSUES.some(i => i.id === state.issue)) state.issue = ISSUES[0].id;
  sel.value = state.issue;
}
const curIssue = () => ISSUES?.find(i => i.id === state.issue) ?? null;
/** Support for the selected question in every presidential contest computed so far (states; counties when shown). */
function computeIssues() {
  state.issueRes = new Map();
  const iss = curIssue();
  if (state.view !== 'issue' || !iss) return;
  for (const r of state.results.values()) {
    const c = r.c;
    if (!((c.office === 'president' && c.geo === 'states') || c.office === 'presCounty')) continue;
    const f = state.factorCache.get(c.geo + c.geoIndex) ?? computeFactors(sets[c.geo], c.geoIndex, state.filters, ctx);
    const v = issueVotes(engine, c, f, state.filters.fullTurnout, iss);
    const bk = iss.id + c.id;
    let base = issueBase.get(bk);
    if (base === undefined) { const b = issueVotes(engine, c, engine.baseline(c.geo, c.geoIndex), false, iss); base = b.yes / Math.max(b.total, 1e-9); issueBase.set(bk, base); }
    state.issueRes.set(c.id, { ...v, base });
  }
}

let sets: Record<GeoKind, GeoSet>;
let ctx: ModelCtx;
let engine: Engine;
let countiesReady = false;
const byGeo = new Map<string, Contest[]>(); // "states:06" -> contests

// ------------------------------------------------------------------------------- boot
async function boot() {
  const pumsP = loadPumsRaw();
  const xwalkP = fetch(import.meta.env.BASE_URL + 'data/xwalk.json').then(r => r.json());
  const [states, cds, topo] = await Promise.all([
    loadGeoSet('states'), loadGeoSet('cds'),
    fetch(import.meta.env.BASE_URL + 'data/us.topo.json').then(r => r.json() as Promise<Topology>),
  ]);
  const placeholder = { ...states, count: 0, index: new Map() } as unknown as GeoSet;
  sets = { states, cds, counties: placeholder };
  const base = fitBaseModel(states);
  ctx = { base, idIntercepts: idLackIntercepts(base, states) };
  engine = new Engine(sets, ctx, buildContests(sets));
  indexContests();
  const [pm, pb] = await pumsP;
  ctx.pums = decodePums(pm, pb);
  ctx.xwalk = await xwalkP;
  ctx.states = states;
  readHash();
  initPopovers();
  buildFilters();
  buildTabs();
  buildPresets();
  initMap(topo);
  if (state.view === 'issue') await ensureIssues();
  $('loading').classList.add('hidden');
  run();
  // counties load in the background
  const [counties, countyResults] = await Promise.all([loadGeoSet('counties'), import('../data/elections/president_county.json').then(m => m.default as any)]);
  sets.counties = counties;
  const all = buildContests(sets, countyResults).filter(c => c.office === 'presCounty');
  engine.addContests(all);
  indexContests();
  countiesReady = true;
  if (state.view === 'presCounty' || state.sel.kind === 'county' || (state.view === 'issue' && state.issueGeo === 'counties')) run();
}

function indexContests() {
  byGeo.clear();
  for (const c of engine.contests) {
    const k = `${c.geo}:${c.geoId}`;
    if (!byGeo.has(k)) byGeo.set(k, []);
    byGeo.get(k)!.push(c);
  }
}

// ------------------------------------------------------------------------------- run
let timer: number | undefined;
function schedule() {
  window.clearTimeout(timer);
  document.body.classList.add('busy-cursor');
  timer = window.setTimeout(run, 60);
}

let bandTimer: number | undefined;
/** Re-run with non-citizens leaning 0.3 logit more R / more D and voting more, to show how much rests on those assumptions. */
function runBands() {
  const out: Record<string, [number, number]> = {};
  for (const sens of [-1, 1] as const) {
    const rs = simulate(engine, { ...state.filters, noncitSens: sens }, ['states', 'cds']);
    const t: Record<string, number> = { president: 0, senate: 0, house: 0, governor: 0 };
    for (const r of rs.values()) if (r.winner === 'D' && r.c.office in t) t[r.c.office] += r.c.office === 'president' ? r.c.ev! : 1;
    for (const [k, v] of Object.entries(t)) out[k] = out[k] ? [Math.min(out[k][0], v), Math.max(out[k][1], v)] : [v, v];
  }
  state.bands = out;
  renderScoreboard();
}

function run() {
  const geos: GeoKind[] = ['states', 'cds'];
  if (countiesReady && (state.view === 'presCounty' || state.sel.kind === 'county' || (state.view === 'issue' && state.issueGeo === 'counties'))) geos.push('counties');
  state.factorCache = new Map();
  state.results = simulate(engine, state.filters, geos, state.factorCache);
  state.bands = null;
  window.clearTimeout(bandTimer);
  if (state.filters.attrs.citizenship.slice(2).some(Boolean)) bandTimer = window.setTimeout(runBands, 250);
  computeIssues();
  writeHash();
  renderScoreboard();
  colorMap();
  renderDetail();
  renderAnalysis();
  refreshFilterBadges();
}

// ------------------------------------------------------------------------------- filters UI
function nationalShares(def: AttrDef): number[] {
  const K = def.cats.length, tot = new Float64Array(K), sh = new Float64Array(16);
  const s = sets.states;
  const metas = s.meta.attrs.find(m => m.key === def.key);
  const f = { ...defaultFilters(), idPolicy: state.filters.idPolicy === 'current' ? 'photo' : state.filters.idPolicy } as Filters;
  for (let g = 0; g < s.count; g++) {
    const cells = s.cells(g), fips = s.meta.ids[g];
    for (let r = 0; r < NR; r++) for (let x = 0; x < NS; x++) for (let a = 1; a < NA; a++) for (let e = 0; e < NE; e++) {
      const n = cells[cellIndex(r, x, a, e)];
      if (!catShares(def, metas, s, g, r, x, a, e, ctx, f, fips.slice(0, 2), sh)) continue;
      for (let k = 0; k < K; k++) tot[k] += n * sh[k];
    }
  }
  const sum = tot.reduce((a, b) => a + b, 0);
  return Array.from(tot, v => v / sum);
}

function coreShares(dim: 'race' | 'sex' | 'age' | 'edu'): number[] {
  const n = { race: NR, sex: NS, age: NA, edu: NE }[dim];
  const tot = new Float64Array(n), s = sets.states;
  for (let g = 0; g < s.count; g++) {
    const cells = s.cells(g);
    for (let i = 0; i < NCELL; i++) {
      const e = i % NE, a = Math.floor(i / NE) % NA, x = Math.floor(i / (NE * NA)) % NS, r = Math.floor(i / (NE * NA * NS));
      if (a === 0 && dim !== 'age') continue;
      tot[{ race: r, sex: x, age: a, edu: e }[dim]] += cells[i];
    }
  }
  const sum = tot.reduce((p, v) => p + v, 0);
  return Array.from(tot, v => v / sum);
}

const wOf = (id: string) => state.filters.weights[id];
const weighted = (id: string) => (wOf(id) ?? []).some(w => w !== 1);
const fmtW = (w: number) => (w === 0 ? '0×' : `${+w.toFixed(2)}×`);
/** national adult shares of a survey-matched attribute, from the microdata */
function pumsShares(d: AttrDef): number[] {
  const p = ctx.pums!, codes = p.a[d.key], tot = new Float64Array(d.cats.length);
  for (let i = 0; i < p.n; i++) if (Math.floor(p.cell[i] / NE) % NA > 0) tot[codes[i]] += p.w[i];
  const sum = tot.reduce((a, b) => a + b, 0);
  return Array.from(tot, v => v / sum);
}
interface CardSpec { survey?: boolean; id: string; title: string; group: string; cats: string[]; get: () => boolean[]; set: (v: boolean[]) => void; shares?: number[]; source?: string; modeled?: boolean; isDefault: () => boolean; note?: string }

const cards: CardSpec[] = [];
function buildFilters() {
  const root = $('filters');
  root.innerHTML = '';
  const F = () => state.filters;
  const core: CardSpec[] = [
    { id: 'race', title: 'Race / ethnicity', group: 'Core demographics', cats: RACES, get: () => F().race, set: v => (F().race = v), shares: coreShares('race'), source: 'ACS 2025 1-year B01001B–I (race iterations). Hispanics of any race are counted as Hispanic.', isDefault: () => F().race.every(x => x) },
    { id: 'sex', title: 'Sex', group: 'Core demographics', cats: SEXES, get: () => F().sex, set: v => (F().sex = v), shares: coreShares('sex'), source: 'ACS B01001.', isDefault: () => F().sex.every(x => x) },
    { id: 'age', title: 'Age', group: 'Core demographics', cats: AGES.map((a, i) => (i === 0 ? '16–17 (lower the voting age)' : a)), get: () => F().age, set: v => (F().age = v), shares: coreShares('age'), source: 'ACS B01001. Ticking 16–17 lowers the voting age; their turnout and lean are modeled on 18–24 year-olds.', isDefault: () => !F().age[0] && F().age.slice(1).every(x => x) },
    { id: 'edu', title: 'Education', group: 'Core demographics', cats: EDUS, get: () => F().edu, set: v => (F().edu = v), shares: coreShares('edu'), source: 'ACS B15001 (age × education) and C15002B–I (race × education), combined by iterative proportional fitting. 18–24 year-olds still in college count as “some college”.', isDefault: () => F().edu.every(x => x) },
  ];
  for (const c of core) cards.push(c);
  for (const d of ATTRS) {
    if (d.key === 'voterId') continue;
    cards.push({
      id: d.key, title: d.label, group: d.group, cats: d.cats, get: () => F().attrs[d.key], set: v => (F().attrs[d.key] = v),
      shares: d.survey ? pumsShares(d) : nationalShares(d), source: d.source, modeled: d.modeled, survey: d.survey,
      isDefault: () => F().attrs[d.key].every((x, i) => x === (d.defaultAllowed ? d.defaultAllowed.includes(i) : true)),
    });
  }
  const head = document.createElement('div');
  head.className = 'ballot-head';
  head.innerHTML = `<h2>Who can vote? ${info('Untick a group to take away its vote, or open “Vote weights” to make its votes count more or less. The percentage beside each option is that group’s share of U.S. adults (16+ for age). “Modeled” marks data the Census does not collect. Stacked filters are counted jointly from 554,000 Census person records, so overlapping traits (e.g. poverty and renting) are not double counted. See “How it works”.')}</h2>
    <p>Mark the groups allowed to vote.</p><div class="changes" id="changes"></div>`;
  root.appendChild(head);
  head.querySelector('#changes')!.addEventListener('click', ev => {
    const k = (ev.target as HTMLElement).closest<HTMLElement>('[data-reset]')?.dataset.reset;
    if (k) { resetPart(k); schedule(); }
  });
  const groups = ['Core demographics', 'Who is eligible', 'Economics', 'Life & family', 'Heritage & language', 'Education & ability', 'Religion & identity', 'Community & lifestyle', 'Media & news'];
  for (const g of groups) {
    const t = document.createElement('details');
    t.className = 'fgroup';
    t.dataset.group = g;
    t.open = g === 'Core demographics' || g === 'Who is eligible';
    t.innerHTML = `<summary>${g}<span class="gcount" hidden></span></summary>`;
    const body = document.createElement('div');
    body.className = 'fgroup-body';
    if (g === 'Who is eligible') body.appendChild(policyControls());
    for (const c of cards.filter(c => c.group === g)) body.appendChild(cardEl(c));
    if (g === 'Education & ability') body.appendChild(iqCard());
    t.appendChild(body);
    root.appendChild(t);
  }
}

function resetPart(k: string) {
  const d = defaultFilters();
  if (k === 'voterId') { state.filters.idPolicy = d.idPolicy; state.filters.idAcquire = d.idAcquire; }
  else if (k === 'turnout') state.filters.fullTurnout = false;
  else if (k === 'iq') state.filters.iq = d.iq;
  else {
    const c = cards.find(c => c.id === k)!;
    c.set(k in d.attrs ? d.attrs[k].slice() : (d as any)[k].slice());
    state.filters.weights[k] = c.cats.map(() => 1);
  }
}

function cardEl(c: CardSpec): HTMLElement {
  const el = document.createElement('details');
  el.className = 'fcard';
  el.dataset.card = c.id;
  if (['race', 'sex', 'age', 'edu', 'citizenship'].includes(c.id)) el.open = true;
  el.innerHTML = `<summary><span class="caret">▸</span>${c.title}<span class="tagrow">${c.modeled ? '<span class="badge model">modeled</span>' : c.survey ? '<span class="badge model">survey</span>' : ''}<span class="badge act" style="display:none">changed</span><span class="badge wtb" style="display:none">weighted</span>${c.source ? info((c.modeled ? '' : 'Source: ') + c.source, `Source for ${c.title}`) : ''}</span></summary>`;
  const body = document.createElement('div');
  body.className = 'fbody';
  const quick = document.createElement('div');
  quick.className = 'quick';
  quick.innerHTML = `<button data-q="all">All</button><button data-q="none">None</button><button data-q="inv">Invert</button><button data-q="w" class="wbtn" title="Give each group's votes a weight (0× to 3×)">⚖ Vote weights</button>`;
  quick.addEventListener('click', ev => {
    const q = (ev.target as HTMLElement).dataset.q;
    if (!q) return;
    if (q === 'w') { el.classList.toggle('show-w'); return; }
    if (q === 'w1') { state.filters.weights[c.id] = c.cats.map(() => 1); syncCard(el, c); schedule(); return; }
    const cur = c.get();
    c.set(cur.map(v => (q === 'all' ? true : q === 'none' ? false : !v)));
    syncCard(el, c);
    schedule();
  });
  body.appendChild(quick);
  c.cats.forEach((cat, i) => {
    const lab = document.createElement('label');
    lab.className = 'opt';
    lab.innerHTML = `<input type="checkbox" data-i="${i}"> <span>${cat}</span><span class="pct">${c.shares ? pct(c.shares[i]) : ''}</span>`;
    lab.querySelector('input')!.addEventListener('change', ev => {
      const v = c.get().slice();
      v[i] = (ev.target as HTMLInputElement).checked;
      c.set(v);
      schedule();
    });
    body.appendChild(lab);
    const wr = document.createElement('div');
    wr.className = 'wrow';
    wr.innerHTML = `<input type="range" min="0" max="3" step="0.25" data-w="${i}" aria-label="Vote weight for ${cat}"><b></b>`;
    const rng = wr.querySelector('input')!;
    rng.addEventListener('input', () => {
      const w = state.filters.weights[c.id].slice();
      w[i] = +rng.value;
      state.filters.weights[c.id] = w;
      wr.querySelector('b')!.textContent = fmtW(w[i]);
      schedule();
    });
    body.appendChild(wr);
  });
  const wfoot = document.createElement('div');
  wfoot.className = 'wfoot';
  wfoot.innerHTML = `Each person's vote counts this many times (1× = one person, one vote; 0× = vote doesn't count). <button data-q="w1">Reset weights</button>`;
  wfoot.querySelector('button')!.addEventListener('click', () => { state.filters.weights[c.id] = c.cats.map(() => 1); syncCard(el, c); schedule(); });
  body.appendChild(wfoot);
  el.appendChild(body);
  syncCard(el, c);
  return el;
}

function syncCard(el: HTMLElement, c: CardSpec) {
  const v = c.get();
  el.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(inp => (inp.checked = v[+inp.dataset.i!]));
  const w = wOf(c.id);
  el.querySelectorAll<HTMLInputElement>('input[data-w]').forEach(inp => {
    const k = +inp.dataset.w!;
    inp.value = String(w[k]);
    inp.disabled = !v[k];
    inp.nextElementSibling!.textContent = v[k] ? fmtW(w[k]) : 'excluded';
  });
  if (weighted(c.id)) el.classList.add('show-w');
}

function policyControls(): HTMLElement {
  const wrap = document.createElement('div');
  const id = document.createElement('details');
  id.className = 'fcard';
  id.dataset.card = 'voterId';
  id.open = true;
  const opts: [string, string][] = [['current', 'Current law in each state (real world)'], ...Object.entries(ID_TARGETS).map(([k, v]) => [k, v.label] as [string, string])];
  id.innerHTML = `<summary><span class="caret">▸</span>Voter ID law<span class="tagrow"><span class="badge model">modeled</span><span class="badge act" style="display:none">changed</span>${info(`${ATTRS.find(a => a.key === 'voterId')!.source} States that already require photo ID: ${[...STRICT_PHOTO_ID_STATES].map(f => STATE_ABBR[f]).join(', ')}.`, 'Source for voter ID')}</span></summary>
    <div class="fbody"><div class="radio-row">${opts.map(([k, l]) => `<label class="opt"><input type="radio" name="idp" value="${k}"> <span>${l}</span></label>`).join('')}</div>
    <div class="range-row" style="margin-top:8px"><span>Get the ID in time</span><input type="range" id="idacq" min="0" max="1" step="0.05" aria-label="Share of people without the ID who get one in time"><b id="idacqv"></b>${info('Of the people who lack the required document, the share who obtain one before the election. Studies of real voter-ID laws find small or near-zero turnout effects (Cantoni & Pons 2021, QJE; Grimmer et al. 2018), partly because many people get IDs or already would not have voted; 0% is the strict upper bound on the law’s effect. People lacking ID also vote less often to begin with (turnout ×0.55 in the model).', 'About getting an ID')}</div></div>`;
  const acq = id.querySelector<HTMLInputElement>('#idacq')!;
  const syncAcq = () => { acq.value = String(state.filters.idAcquire); id.querySelector('#idacqv')!.textContent = pct(state.filters.idAcquire, 0); };
  (id as any)._sync = syncAcq; syncAcq();
  acq.addEventListener('input', () => { state.filters.idAcquire = +acq.value; syncAcq(); schedule(); });
  id.querySelectorAll<HTMLInputElement>('input[name=idp]').forEach(inp => {
    inp.checked = inp.value === state.filters.idPolicy;
    inp.addEventListener('change', () => { state.filters.idPolicy = inp.value as any; schedule(); });
  });
  wrap.appendChild(id);
  const t = document.createElement('label');
  t.className = 'toggle';
  t.dataset.card = 'turnout';
  t.innerHTML = `<input type="checkbox" id="fullturnout"> <span><b>Everyone eligible votes</b><br>100% turnout, like compulsory voting</span>`;
  const cb = t.querySelector('input')!;
  cb.checked = state.filters.fullTurnout;
  cb.addEventListener('change', () => { state.filters.fullTurnout = cb.checked; schedule(); });
  wrap.appendChild(t);
  return wrap;
}

function iqCard(): HTMLElement {
  const el = document.createElement('details');
  el.className = 'fcard';
  el.dataset.card = 'iq';
  el.innerHTML = `<summary><span class="caret">▸</span>IQ range<span class="tagrow"><span class="badge model">modeled</span><span class="badge act" style="display:none">changed</span>${info('Modeled — the Census does not measure IQ. Age-normed IQ (mean 100, SD 15) is assumed to correlate 0.55 with schooling (Strenze 2007 meta-analysis; WAIS norms), so mean IQ is about 85 / 93 / 100 / 105 / 112 from no diploma to graduate degree, varying by age cohort; 16–17 year-olds use 100 ± 15. Not modeled by race. Within a group, higher IQ means higher turnout (+0.25 log-odds per SD, GSS; Deary et al. 2008) and a more Democratic vote in 2016–2024 (+0.25 per SD net of education and income; GSS, Ganzach et al. 2019, Edwards et al. 2024).', 'How IQ is modeled')}</span></summary>
  <div class="fbody">
    <div class="range-row">Min <input type="range" id="iqmin" min="55" max="145" step="1"><b id="iqminv"></b></div>
    <div class="range-row">Max <input type="range" id="iqmax" min="55" max="145" step="1"><b id="iqmaxv"></b></div>
    <p class="muted" id="iqshare"></p>
  </div>`;
  const mn = el.querySelector<HTMLInputElement>('#iqmin')!, mx = el.querySelector<HTMLInputElement>('#iqmax')!;
  const sync = () => {
    const lo = state.filters.iq[0] <= 40 ? 55 : state.filters.iq[0], hi = state.filters.iq[1] >= 160 ? 145 : state.filters.iq[1];
    mn.value = String(lo); mx.value = String(hi);
    el.querySelector('#iqminv')!.textContent = lo <= 55 ? 'any' : String(lo);
    el.querySelector('#iqmaxv')!.textContent = hi >= 145 ? 'any' : String(hi);
    // share of adults in range
    let tot = 0, inr = 0;
    const s = sets.states;
    for (let g = 0; g < s.count; g++) { const c = s.cells(g); for (let i = 0; i < NCELL; i++) { const a = Math.floor(i / NE) % NA; if (a === 0) continue; tot += c[i]; inr += c[i] * iqShare(i % NE, a, state.filters.iq[0], state.filters.iq[1]); } }
    el.querySelector('#iqshare')!.textContent = `${pct(inr / tot)} of adults fall in this range (model).`;
  };
  const onIn = () => {
    let lo = +mn.value, hi = +mx.value;
    if (lo > hi) [lo, hi] = [hi, lo];
    state.filters.iq = [lo <= 55 ? 40 : lo, hi >= 145 ? 160 : hi];
    sync();
    schedule();
  };
  mn.addEventListener('input', onIn);
  mx.addEventListener('input', onIn);
  (el as any)._sync = sync;
  sync();
  return el;
}

function refreshFilterBadges() {
  for (const c of cards) {
    const el = document.querySelector<HTMLElement>(`[data-card="${c.id}"]`);
    if (!el) continue;
    const active = !c.isDefault();
    el.classList.toggle('active', active);
    const b = el.querySelector<HTMLElement>('.badge.act');
    if (b) b.style.display = active ? '' : 'none';
    const wb = el.querySelector<HTMLElement>('.badge.wtb');
    if (wb) wb.style.display = weighted(c.id) ? '' : 'none';
    el.classList.toggle('active', active || weighted(c.id));
    syncCard(el, c);
  }
  const idEl = document.querySelector<HTMLElement>('[data-card="voterId"]')!;
  idEl.classList.toggle('active', state.filters.idPolicy !== 'current');
  idEl.querySelector<HTMLElement>('.badge.act')!.style.display = state.filters.idPolicy !== 'current' ? '' : 'none';
  idEl.querySelectorAll<HTMLInputElement>('input[name=idp]').forEach(i => (i.checked = i.value === state.filters.idPolicy));
  (idEl as any)._sync?.();
  const ft = document.getElementById('fullturnout') as HTMLInputElement;
  ft.checked = state.filters.fullTurnout;
  document.querySelector('[data-card="turnout"]')!.classList.toggle('active', state.filters.fullTurnout);
  const iq = document.querySelector<HTMLElement>('[data-card="iq"]')!;
  const iqAct = state.filters.iq[0] > 40 || state.filters.iq[1] < 160;
  iq.classList.toggle('active', iqAct);
  iq.querySelector<HTMLElement>('.badge.act')!.style.display = iqAct ? '' : 'none';
  (iq as any)._sync?.();
  // "your changes" strip + per-group counts
  const chips: [string, string, string][] = []; // key, label, group
  for (const c of cards) {
    const v = c.get(), on = v.filter(x => x).length, w = weighted(c.id);
    if (!c.isDefault()) chips.push([c.id, on === 1 ? `${c.title}: ${c.cats[v.indexOf(true)].replace(/ \(.*\)$/, '')} only` : `${c.title}: ${on} of ${c.cats.length}`, c.group]);
    else if (w) chips.push([c.id, `${c.title}: weighted`, c.group]);
  }
  if (state.filters.idPolicy !== 'current') chips.push(['voterId', ID_TARGETS[state.filters.idPolicy as keyof typeof ID_TARGETS]?.label ?? 'Voter ID', 'Who is eligible']);
  if (state.filters.fullTurnout) chips.push(['turnout', '100% turnout', 'Who is eligible']);
  if (iqAct) chips.push(['iq', `IQ ${state.filters.iq[0] <= 40 ? '' : state.filters.iq[0]}–${state.filters.iq[1] >= 160 ? '' : state.filters.iq[1]}`, 'Education & ability']);
  $('changes').innerHTML = chips.length ? chips.map(([k, l]) => `<button class="change" data-reset="${k}" title="Undo this change">${esc(l)}</button>`).join('') : '<span class="none">No changes: everyone who can vote today votes.</span>';
  document.querySelectorAll<HTMLElement>('.fgroup').forEach(g => {
    const n = chips.filter(c => c[2] === g.dataset.group).length, b = g.querySelector<HTMLElement>('.gcount')!;
    b.hidden = !n; b.textContent = `${n || 1} changed`;
  });
}

function buildPresets() {
  const sel = $<HTMLSelectElement>('preset');
  sel.innerHTML = `<option value="">— pick a scenario —</option>` + PRESETS.map((p, i) => `<option value="${i}">${p.name}</option>`).join('');
  sel.addEventListener('change', () => {
    if (sel.value === '') return;
    const f = defaultFilters();
    PRESETS[+sel.value].apply(f);
    state.filters = f;
    run();
  });
  $('reset').addEventListener('click', () => { state.filters = defaultFilters(); sel.value = ''; run(); });
  $('about-btn').addEventListener('click', () => { $('about-content').innerHTML = ABOUT_HTML(); $('about').classList.remove('hidden'); });
  $('about-close').addEventListener('click', () => $('about').classList.add('hidden'));
  $('about').addEventListener('click', e => { if (e.target === $('about')) $('about').classList.add('hidden'); });
}

// ------------------------------------------------------------------------------- hash (shareable scenario)
function writeHash() {
  const def = defaultFilters();
  const diff: any = {};
  const f = state.filters as any;
  for (const k of ['race', 'sex', 'age', 'edu', 'iq', 'idPolicy', 'idAcquire', 'fullTurnout']) if (JSON.stringify(f[k]) !== JSON.stringify((def as any)[k])) diff[k] = f[k];
  const attrs: any = {};
  for (const [k, v] of Object.entries(f.attrs)) if (JSON.stringify(v) !== JSON.stringify(def.attrs[k])) attrs[k] = (v as boolean[]).map(x => (x ? 1 : 0)).join('');
  if (Object.keys(attrs).length) diff.attrs = attrs;
  const wts: any = {};
  for (const [k, v] of Object.entries(f.weights as Record<string, number[]>)) if (v.some(x => x !== 1)) wts[k] = v;
  if (Object.keys(wts).length) diff.weights = wts;
  if (state.group !== 'party') diff.group = state.group;
  if (state.view === 'issue') { diff.issue = state.issue; if (state.issueGeo !== 'states') diff.issueGeo = state.issueGeo; }
  const s = Object.keys(diff).length ? '#' + encodeURIComponent(JSON.stringify(diff)) : ' ';
  try { history.replaceState(null, '', s === ' ' ? location.pathname : s); } catch { /* sandboxed viewer */ }
}
function readHash() {
  if (!location.hash) return;
  try {
    const d = JSON.parse(decodeURIComponent(location.hash.slice(1)));
    const f = defaultFilters() as any;
    for (const k of Object.keys(d)) if (!['attrs', 'weights', 'group', 'issue', 'issueGeo'].includes(k)) f[k] = d[k];
    if (typeof d.issue === 'string') { state.view = 'issue'; state.issue = d.issue; if (d.issueGeo === 'counties') state.issueGeo = 'counties'; }
    if (typeof d.group === 'string' && GROUP_BY_ID.has(d.group)) state.group = d.group;
    for (const [k, v] of Object.entries(d.weights ?? {})) if (f.weights[k] && Array.isArray(v) && (v as number[]).length === f.weights[k].length) f.weights[k] = (v as number[]).map(x => Math.max(0, Math.min(3, +x || 0)));
    for (const [k, v] of Object.entries(d.attrs ?? {})) if (f.attrs[k]) f.attrs[k] = (v as string).split('').map(c => c === '1');
    state.filters = f;
  } catch { /* ignore */ }
}

// ------------------------------------------------------------------------------- scoreboard
interface Tally { flips: number; D: number; R: number; total: number; actD: number; actR: number; pvD: number; pvR: number; actPvD: number; actPvR: number }
function tally(office: 'president' | 'senate' | 'house' | 'governor'): Tally {
  const t: Tally = { flips: 0, D: 0, R: 0, total: 0, actD: 0, actR: 0, pvD: 0, pvR: 0, actPvD: 0, actPvR: 0 };
  for (const r of state.results.values()) {
    if (r.c.office !== office) continue;
    const w = office === 'president' ? r.c.ev! : 1;
    t.total += w;
    if (r.winner === 'D') t.D += w; else if (r.winner === 'R') t.R += w;
    if (r.flipped) t.flips++;
    if (r.c.actualWinner === 'D') t.actD += w; else t.actR += w;
    if (office !== 'president' || r.c.geo === 'states') { t.pvD += r.d; t.pvR += r.r; t.actPvD += r.c.actualD; t.actPvR += r.c.actualR; }
  }
  return t;
}

let realElig = NaN;
function renderEligibility() {
  const rs = [...state.results.values()].filter(r => r.c.office === 'president' && r.c.geo === 'states');
  const elig = d3.sum(rs, r => r.elig), adults = d3.sum(rs, r => r.adults), votes = d3.sum(rs, r => r.total), actual = d3.sum(rs, r => r.c.actualTotal);
  const share = elig / Math.max(adults, 1);
  if (!isFinite(realElig)) {
    // today's rules (adult citizens), from the unfiltered baseline, whatever the page opened with
    let e0 = 0, a0 = 0;
    for (const r of rs) { const f = engine.baseline('states', r.c.geoIndex); for (let i = 0; i < NCELL; i++) e0 += f.basePop[i]; a0 += r.adults; }
    realElig = e0 / Math.max(a0, 1);
  }
  const diff = (share - realElig) * 100;
  $('elig').innerHTML = `<div class="elig-num"><b>${pct(share, 0)}</b><span>of U.S. adults are allowed to vote</span></div>
    <div class="elig-bar" role="img" aria-label="${pct(share, 0)} of adults may vote; today ${pct(realElig, 0)}"><div class="fill" style="width:${100 * Math.min(1, share)}%"></div><div class="today" style="left:${100 * realElig}%"><span>today ${pct(realElig, 0)}</span></div></div>
    <div class="elig-facts"><span><b>${fmtM(elig)}</b> eligible of ${fmtM(adults)} adults</span><span>${Math.abs(diff) < 0.5 ? 'same as today' : `<b>${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(0)} pts</b> vs today`}</span><span><b>${fmtM(votes)}</b> ${weightsActive() ? 'weighted votes' : 'votes cast'} (real ${fmtM(actual)})</span>${info('Eligible = U.S. residents 18+ (16+ if you lower the voting age) who pass every filter. Today’s rules: adult citizens, minus the 4.05M barred by a felony conviction under their state’s law. Votes cast use each group’s modeled turnout (calibrated so every race’s real vote total is reproduced), or 100% if you turn that on; two-party only. This is a compositional what-if: it assumes people vote like others in their group and place, with the same candidates and campaigns. Registration deadlines and purges are not modeled (turnout calibration absorbs them).')}</div>`;
}

const grp = (): Grouping | null => (state.group === 'party' ? null : GROUP_BY_ID.get(state.group) ?? null);
/** Winners of one office, tallied by the selected politician grouping (EV-weighted for president). */
function groupBlock(office: string, total: number) {
  const g = grp()!;
  const sim = new Map<string, number>(), act = new Map<string, number>();
  for (const r of state.results.values()) {
    if (r.c.office !== office) continue;
    const w = office === 'president' ? r.c.ev! : 1;
    const a = catOf(g, r), b = catOf(g, r, true);
    sim.set(a.key, (sim.get(a.key) ?? 0) + w); act.set(b.key, (act.get(b.key) ?? 0) + w);
  }
  const cats = [...g.cats, UNKNOWN].filter(c => sim.get(c.key) || act.get(c.key));
  const bar = cats.map(c => `<div style="width:${(100 * (sim.get(c.key) ?? 0)) / total}%;background:${c.color}" title="${esc(c.label)}: ${sim.get(c.key) ?? 0}"></div>`).join('');
  const rows = cats.map(c => {
    const v = sim.get(c.key) ?? 0, dv = v - (act.get(c.key) ?? 0);
    return `<li title="${esc(c.label)}: ${v} simulated, ${act.get(c.key) ?? 0} in reality"><i style="background:${c.color}"></i><span>${c.short ?? c.label}</span><b>${v}${dv ? `<em> ${dv > 0 ? '+' : '−'}${Math.abs(dv)}</em>` : ''}</b></li>`;
  }).join('');
  return `<div class="gbar">${bar}</div><ul class="glist">${rows}</ul>`;
}

function renderScoreboard() {
  renderEligibility();
  const el = $('scoreboard');
  const specs: [View, string, 'president' | 'senate' | 'house' | 'governor', number, string][] = [
    ['president', 'President', 'president', 270, 'electoral votes'],
    ['senate', 'Senate', 'senate', 51, 'seats (VP breaks 50–50 ties)'],
    ['house', 'House', 'house', 218, 'seats'],
    ['governor', 'Governors', 'governor', 26, 'governorships'],
  ];
  el.innerHTML = specs.map(([view, title, office, need]) => {
    const t = tally(office);
    const dd = t.D - t.actD;
    const winner = t.D >= need ? 'D' : t.R >= need ? 'R' : office === 'senate' && t.D === 50 ? 'tie' : '—';
    const pvShare = t.pvD / Math.max(t.pvD + t.pvR, 1);
    const actPv = t.actPvD / Math.max(t.actPvD + t.actPvR, 1);
    const none = t.total - t.D - t.R;
    return `<div class="score ${state.view === view ? 'sel' : ''}" data-view="${view}">
      <h3>${title}</h3>
      <div class="who">${winner === 'D' ? '<span class="d">Democrats win</span>' : winner === 'R' ? '<span class="r">Republicans win</span>' : winner === 'tie' ? '50–50 tie' : 'No majority'}</div>
      ${grp() ? groupBlock(office, t.total) : `<div class="nums"><b class="d">${t.D}</b><b class="r">${t.R}</b></div>
      <div class="needline">${need} to win</div>
      <div class="bar"><div class="bd" style="width:${(100 * t.D) / t.total}%"></div><div class="bo" style="width:${(100 * none) / t.total}%"></div><div class="br" style="width:${(100 * t.R) / t.total}%"></div><div class="mid"></div></div>`}
      ${state.bands ? (() => { const b = state.bands![office], lo = Math.min(b[0], t.D), hi = Math.max(b[1], t.D); return `<div class="band">D ${lo === hi ? lo : `${lo}–${hi}`} if non-citizens vote differently ${info('Non-citizens have no voting record, so how they would vote is an assumption: by default like citizens of the same race, sex, age, education and place, a little more Democratic, with lower turnout. This range re-runs the scenario with their lean 0.3 log-odds more Republican and more Democratic, each with turnout 0.2 higher.', 'About this range')}</div>`; })() : ''}
      <div class="foot"><span>Actual <span class="d">${t.actD}</span>–<span class="r">${t.actR}</span> ${dd !== 0 ? `<span class="delta ${dd > 0 ? 'dd' : 'rr'}">${dd > 0 ? 'D+' + dd : 'R+' + -dd}</span>` : ''}</span>
      ${office === 'president' || office === 'house' ? `<span title="${office === 'president' ? 'National popular vote' : 'All 2024 House votes summed'}">${office === 'president' ? 'Pop.' : 'Votes'} <b>${marginStr(pvShare)}</b> <span class="need">(real ${marginStr(actPv)})</span></span>` : `<span title="These races were held in different years (2022–2026), so their votes are not summed">Seats changing party <b>${t.flips}</b></span>`}</div>
    </div>`;
  }).join('');
  el.querySelectorAll<HTMLElement>('.score').forEach(s => s.addEventListener('click', () => setView(s.dataset.view as View)));
}

// ------------------------------------------------------------------------------- map
let svg: d3.Selection<SVGSVGElement, unknown, null, undefined>;
let gRoot: d3.Selection<SVGGElement, unknown, null, undefined>;
let pathGen: d3.GeoPath;
let features: Record<'states' | 'counties' | 'cds', any[]> = { states: [], counties: [], cds: [] };
let stateMesh: any;
let zoom: d3.ZoomBehavior<SVGSVGElement, unknown>;
let curK = 1;
let W = 960, H = 600;

function initMap(topo: Topology) {
  const objs = topo.objects as Record<string, GeometryCollection>;
  features.states = (topojson.feature(topo, objs.states) as any).features;
  features.counties = (topojson.feature(topo, objs.counties) as any).features;
  features.cds = (topojson.feature(topo, objs.cds) as any).features.filter((f: any) => !f.properties.id.startsWith('11'));
  stateMesh = topojson.mesh(topo, objs.states, (a, b) => a !== b);
  const host = $('map');
  W = host.clientWidth || 960; H = host.clientHeight || 600;
  const proj = d3.geoAlbersUsa().fitExtent([[10, 10], [W - 10, H - 10]], { type: 'FeatureCollection', features: features.states } as any);
  pathGen = d3.geoPath(proj);
  svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${W} ${H}`);
  gRoot = svg.append('g');
  gRoot.append('g').attr('class', 'layer');
  gRoot.append('path').attr('class', 'state-line');
  zoom = d3.zoom<SVGSVGElement, unknown>().scaleExtent([1, 40]).on('zoom', ev => {
    gRoot.attr('transform', ev.transform.toString());
    curK = ev.transform.k;
    gRoot.selectAll<SVGPathElement, unknown>('path.geo').attr('stroke-width', (state.view === 'presCounty' ? 0.25 : 0.6) / curK);
    gRoot.select('path.state-line').attr('stroke-width', 1.4 / curK);
  });
  svg.call(zoom);
  $('zoom-out').addEventListener('click', () => { svg.transition().duration(600).call(zoom.transform, d3.zoomIdentity); select({ kind: 'nation' }); });
  $<HTMLSelectElement>('color-mode').addEventListener('change', e => { state.colorMode = (e.target as HTMLSelectElement).value as any; colorMap(); });
  const gs = $<HTMLSelectElement>('group-by');
  gs.innerHTML = GROUPINGS.map(g => `<option value="${g.id}">${g.id === 'party' ? 'Party (default)' : g.label}</option>`).join('');
  gs.value = state.group;
  gs.addEventListener('change', () => {
    state.group = gs.value;
    if (state.group !== 'party' && state.colorMode !== 'margin') { state.colorMode = 'margin'; $<HTMLSelectElement>('color-mode').value = 'margin'; }
    writeHash(); renderScoreboard(); colorMap();
  });
  const is = $<HTMLSelectElement>('issue-sel');
  is.addEventListener('change', () => { state.issue = is.value; computeIssues(); writeHash(); colorMap(); renderDetail(); });
  const ig = $<HTMLSelectElement>('issue-geo');
  ig.value = state.issueGeo;
  ig.addEventListener('change', () => {
    state.issueGeo = ig.value as 'states' | 'counties';
    if (state.issueGeo === 'states' && state.sel.kind === 'county') state.sel = { kind: 'state', fips: state.sel.id.slice(0, 2) };
    drawLayer(); run();
  });
  syncMapOpts();
  drawLayer();
}

/** The issue view swaps "Group winners by" for the issue picker. */
function syncMapOpts() {
  const iss = state.view === 'issue';
  $('group-wrap').classList.toggle('hidden', iss);
  $('issue-wrap').classList.toggle('hidden', !iss);
  $('issuegeo-wrap').classList.toggle('hidden', !iss);
  const cm = $<HTMLSelectElement>('color-mode');
  cm.options[0].text = iss ? 'Simulated result' : 'Simulated winner';
  cm.options[1].text = iss ? 'Change vs. today’s voters' : 'Shift vs. actual result';
}

function layerFor(v: View): 'states' | 'counties' | 'cds' {
  return v === 'house' ? 'cds' : v === 'presCounty' ? 'counties' : v === 'issue' ? state.issueGeo : 'states';
}

function drawLayer() {
  const layer = layerFor(state.view);
  const g = gRoot.select<SVGGElement>('g.layer');
  g.selectAll('path').remove();
  g.selectAll('path')
    .data(features[layer])
    .join('path')
    .attr('class', 'geo')
    .attr('d', pathGen as any)
    .attr('stroke-width', (layer === 'counties' ? 0.25 : 0.6) / curK)
    .on('mousemove', (ev, f: any) => showTip(ev, layer, f.properties.id))
    .on('mouseleave', () => ($('tooltip').style.opacity = '0'))
    .on('click', (_ev, f: any) => {
      const id = f.properties.id as string;
      if (layer === 'states') select({ kind: 'state', fips: id });
      else if (layer === 'cds') select({ kind: 'cd', id });
      else select({ kind: 'county', id });
      zoomTo(id.slice(0, 2), layer === 'states' ? null : f);
    });
  gRoot.select('path.state-line').attr('d', layer === 'states' ? null : (pathGen(stateMesh) as any)).attr('stroke-width', 1.4 / curK);
  colorMap();
}

function zoomTo(fips: string, sub: any) {
  const f = sub ?? features.states.find(s => s.properties.id === fips);
  if (!f) return;
  const target = sub ? features.states.find(s => s.properties.id === fips) : f;
  const [[x0, y0], [x1, y1]] = pathGen.bounds(target);
  const k = Math.min(30, 0.85 / Math.max((x1 - x0) / W, (y1 - y0) / H));
  const t = d3.zoomIdentity.translate(W / 2, H / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
  svg.transition().duration(650).call(zoom.transform, t);
}

// Stepped, election-night style buckets (two-party margin in points).
const D_STEPS = ['#c6d7f0', '#8fb0e3', '#4a7dcc', '#1f4e9c', '#0f2f66'];
const R_STEPS = ['#f5c9c4', '#eb948a', '#d9534a', '#ad2620', '#6e1410'];
const M_CUTS = [3, 8, 15, 25]; // tilt < 3 < lean < 8 < likely < 15 < solid < 25 < safe
const M_LABELS = ['<3', '3–8', '8–15', '15–25', '25+'];
const bucket = (x: number, cuts: number[]) => { let k = 0; while (k < cuts.length && x >= cuts[k]) k++; return k; };
const NO_DATA = '#e6e6e6';
const colorMargin = (dShare: number) => {
  if (!isFinite(dShare)) return NO_DATA;
  const m = (dShare - 0.5) * 200;
  return (m >= 0 ? D_STEPS : R_STEPS)[bucket(Math.abs(m), M_CUTS)];
};
const S_CUTS = [1, 3, 6, 12];
const S_LABELS = ['<1', '1–3', '3–6', '6–12', '12+'];
const colorShift = (s: number) => {
  if (!isFinite(s)) return NO_DATA;
  const m = s * 200, k = bucket(Math.abs(m), S_CUTS);
  return k === 0 ? '#f1efe9' : (m >= 0 ? D_STEPS : R_STEPS)[k - 1];
};
const E_CUTS = [0.4, 0.6, 0.75, 0.85, 0.95];
const E_STEPS = ['#fff1d6', '#f7d28c', '#e2a742', '#b97818', '#7d4c08', '#3f2503'];
const E_LABELS = ['<40%', '40–60', '60–75', '75–85', '85–95', '95%+'];
const colorElig = (v: number) => (isFinite(v) ? E_STEPS[bucket(v, E_CUTS)] : NO_DATA);
const SPLIT = '#8a6fb0';
// issue votes: support (teal) vs oppose (orange), stepped by the Yes-minus-No margin like the election map
const Y_STEPS = ['#cdebe4', '#8fd0c1', '#3fa58f', '#1b7262', '#0b453b'];
const N_STEPS = ['#f8dcc2', '#f0b07a', '#dd7a2e', '#a8500f', '#6b3105'];
const colorIssue = (yes: number) => {
  if (!isFinite(yes)) return NO_DATA;
  const m = (yes - 0.5) * 200;
  return (m >= 0 ? Y_STEPS : N_STEPS)[bucket(Math.abs(m), M_CUTS)];
};
const colorIssueShift = (s: number) => {
  if (!isFinite(s)) return NO_DATA;
  const m = s * 100, k = bucket(Math.abs(m), S_CUTS);
  return k === 0 ? '#f1efe9' : (m >= 0 ? Y_STEPS : N_STEPS)[k - 1];
};
const yesOf = (x: IssueResult | undefined) => (x && x.total > 0 ? x.yes / x.total : NaN);

function resultsFor(layer: string, id: string): ContestResult[] {
  const out: ContestResult[] = [];
  const geo: GeoKind = layer as GeoKind;
  const list = byGeo.get(`${geo}:${id}`) ?? [];
  const office = state.view;
  for (const c of list) {
    if (office === 'president' && c.office !== 'president') continue;
    if (office === 'senate' && c.office !== 'senate') continue;
    if (office === 'governor' && c.office !== 'governor') continue;
    if (office === 'house' && c.office !== 'house') continue;
    if (office === 'presCounty' && c.office !== 'presCounty') continue;
    if (office === 'issue' && !(c.office === 'presCounty' || (c.office === 'president' && c.geo === 'states'))) continue;
    const r = state.results.get(c.id);
    if (r) out.push(r);
  }
  return out;
}

function fillFor(layer: string, id: string): string {
  const rs = resultsFor(layer, id);
  if (!rs.length) return '#e4e6eb';
  if (state.colorMode === 'eligible') return colorElig(rs[0].elig / Math.max(rs[0].adults, 1));
  if (state.view === 'issue') {
    const x = state.issueRes.get(rs[0].c.id);
    return state.colorMode === 'shift' ? colorIssueShift(x ? yesOf(x) - x.base : NaN) : colorIssue(yesOf(x));
  }
  if (state.colorMode === 'shift') return colorShift(d3.mean(rs, r => r.dShare - r.actualShare) ?? NaN);
  const g = grp();
  if (g) {
    const cs = rs.map(r => catOf(g, r));
    return cs.every(c => c.key === cs[0].key) ? cs[0].color : stripes(cs[0].color, cs[1].color);
  }
  if (state.view === 'senate' && rs.length === 2) {
    const d = rs.filter(r => r.winner === 'D').length;
    if (d === 1) return SPLIT;
    return colorMargin(d3.mean(rs, r => r.dShare)!);
  }
  const r = rs[0];
  if (r.c.fixed && state.colorMode === 'margin') return r.winner === 'D' ? D_STEPS[2] : R_STEPS[2];
  return colorMargin(r.dShare);
}

/** Two-colour diagonal stripes for a state whose two senators fall in different groups. */
function stripes(a: string, b: string) {
  const id = `st-${a.slice(1)}-${b.slice(1)}`;
  if (svg.select(`#${id}`).empty()) {
    let defs = svg.select<SVGDefsElement>('defs');
    if (defs.empty()) defs = svg.insert('defs', ':first-child');
    const pat = defs.append('pattern').attr('id', id).attr('patternUnits', 'userSpaceOnUse').attr('width', 8).attr('height', 8).attr('patternTransform', 'rotate(45)');
    pat.append('rect').attr('width', 4).attr('height', 8).attr('fill', a);
    pat.append('rect').attr('x', 4).attr('width', 4).attr('height', 8).attr('fill', b);
  }
  return `url(#${id})`;
}

function colorMap() {
  if (!gRoot) return;
  const layer = layerFor(state.view);
  gRoot.selectAll<SVGPathElement, any>('path.geo')
    .attr('fill', f => fillFor(layer, f.properties.id))
    .classed('sel', f => isSelected(layer, f.properties.id));
  renderLegend();
}

function isSelected(layer: string, id: string) {
  const s = state.sel;
  return (s.kind === 'state' && layer === 'states' && s.fips === id) || (s.kind === 'cd' && layer === 'cds' && s.id === id) || (s.kind === 'county' && layer === 'counties' && s.id === id);
}

function renderLegend() {
  const el = $('legend');
  const sw = (c: string, l: string) => `<span class="sw"><i style="background:${c}"></i>${l}</span>`;
  if (state.view === 'issue' && state.colorMode !== 'eligible') {
    const iss = curIssue();
    el.innerHTML = state.colorMode === 'shift'
      ? `<b>Change in support vs. today’s voters, pts</b>${N_STEPS.slice(0, 4).reverse().map((c, k) => sw(c, '−' + S_LABELS[4 - k])).join('')}${sw('#f1efe9', S_LABELS[0])}${Y_STEPS.slice(0, 4).map((c, k) => sw(c, '+' + S_LABELS[k + 1])).join('')}`
      : `<b>${iss ? esc(iss.label) : 'Issue'}: margin, pts</b>${N_STEPS.slice().reverse().map((c, k) => sw(c, 'Oppose ' + M_LABELS[4 - k])).join('')}${Y_STEPS.map((c, k) => sw(c, 'Support ' + M_LABELS[k])).join('')}${info(ISSUE_HELP, 'About issue votes')}`;
    return;
  }
  if (state.colorMode === 'eligible') {
    el.innerHTML = `<b>Share of adults allowed to vote</b>${E_STEPS.map((c, k) => sw(c, E_LABELS[k])).join('')}`;
  } else if (state.colorMode === 'shift') {
    el.innerHTML = `<b>Shift vs. real result, pts</b>${R_STEPS.slice(0, 4).reverse().map((c, k) => sw(c, 'R ' + S_LABELS[4 - k])).join('')}${sw('#f1efe9', S_LABELS[0])}${D_STEPS.slice(0, 4).map((c, k) => sw(c, 'D ' + S_LABELS[k + 1])).join('')}`;
  } else if (grp()) {
    const g = grp()!;
    const seen = new Set<string>();
    for (const r of state.results.values()) if (r.c.office === state.view) seen.add(catOf(g, r).key);
    el.innerHTML = `<b>Winner’s ${g.label.toLowerCase()}</b>${[...g.cats, UNKNOWN].filter(c => seen.has(c.key)).map(c => sw(c.color, c.label)).join('')}${state.view === 'senate' ? '<span class="sw"><i style="background:repeating-linear-gradient(45deg,#999 0 3px,#eee 3px 6px)"></i>Stripes: senators differ</span>' : ''}${info(g.help, 'About this grouping')}`;
  } else {
    el.innerHTML = `<b>Winning margin, pts</b>${R_STEPS.slice().reverse().map((c, k) => sw(c, 'R ' + M_LABELS[4 - k])).join('')}${D_STEPS.map((c, k) => sw(c, 'D ' + M_LABELS[k])).join('')}${state.view === 'senate' ? sw(SPLIT, 'Split') : ''}`;
  }
}

function showTip(ev: MouseEvent, layer: string, id: string) {
  const tip = $('tooltip');
  const rs = resultsFor(layer, id);
  const name = nameFor(layer, id);
  let html = `<b>${name}</b>`;
  if (state.view === 'issue') {
    const x = rs[0] ? state.issueRes.get(rs[0].c.id) : undefined, iss = curIssue();
    html += x && iss ? `<div style="margin-top:4px">${esc(iss.label)}<br>Support <b>${pct(yesOf(x))}</b> · today’s voters ${pct(x.base)}<br><span style="opacity:.7">Harris voters ${pct(x.yesD / Math.max(x.d, 1e-9), 0)} · Trump voters ${pct((x.yes - x.yesD) / Math.max(x.total - x.d, 1e-9), 0)} · ${fmtM(x.total)} voters</span></div>`
      : `<div style="opacity:.7">${layer === 'counties' && !countiesReady ? 'County data loading…' : 'No result for this area.'}</div>`;
    tip.innerHTML = html;
    const box = $('map').getBoundingClientRect();
    tip.style.left = `${Math.min(ev.clientX - box.left + 14, box.width - 290)}px`;
    tip.style.top = `${ev.clientY - box.top + 50}px`;
    tip.style.opacity = '1';
    return;
  }
  for (const r of rs) {
    html += `<div style="margin-top:4px">${r.c.office === 'senate' ? `Senate ${r.c.year} (class ${r.c.seatClass})` : r.c.office === 'presCounty' ? 'President 2024' : r.c.office === 'president' ? 'President 2024' + (r.c.ev ? ` · ${r.c.ev} EV` : '') : r.c.office === 'governor' ? `Governor ${r.c.year}` : `House ${r.c.year}`}<br>
      <span class="tt-d">${r.c.dName}</span> vs <span class="tt-r">${r.c.rName}</span><br>${grp() && r.winner ? `Winner: <b>${r.winner === 'D' ? r.c.dName : r.c.rName}</b> · ${catOf(grp()!, r).label}<br>` : ''}
      Sim: <b>${marginStr(r.dShare)}</b> · actual ${marginStr(r.actualShare)}${r.flipped ? ' · <b>FLIPS</b>' : ''}${r.c.fixed ? ' · fixed' : ''}<br>
      <span style="opacity:.7">${pct(r.elig / Math.max(r.adults, 1), 0)} of adults may vote · ${fmtM(r.total)} votes</span></div>`;
  }
  if (!rs.length) html += `<div style="opacity:.7">${layer === 'counties' && !countiesReady ? 'County data loading…' : 'No results for this area (e.g. Alaska does not report presidential votes by borough).'}</div>`;
  tip.innerHTML = html;
  const box = $('map').getBoundingClientRect();
  tip.style.left = `${Math.min(ev.clientX - box.left + 14, box.width - 290)}px`;
  tip.style.top = `${ev.clientY - box.top + 50}px`;
  tip.style.opacity = '1';
}

function nameFor(layer: string, id: string) {
  if (layer === 'states') return sets.states.meta.names[sets.states.index.get(id) ?? 0] ?? id;
  if (layer === 'cds') { const st = STATE_ABBR[id.slice(0, 2)]; const n = +id.slice(2); return `${st}-${n === 0 ? 'AL' : n} (congressional district)`; }
  const i = sets.counties.index?.get(id);
  return i !== undefined ? sets.counties.meta.names[i] : id;
}

// ------------------------------------------------------------------------------- views & selection
function buildTabs() {
  const el = $('office-tabs');
  const tabs: [View, string][] = [['president', 'President (states)'], ['presCounty', 'President (counties)'], ['senate', 'Senate'], ['house', 'House districts'], ['governor', 'Governors'], ['issue', 'Issue vote']];
  el.innerHTML = tabs.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('');
  el.querySelectorAll<HTMLButtonElement>('button').forEach(b => b.addEventListener('click', () => setView(b.dataset.v as View)));
  syncTabs();
}
function syncTabs() { $('office-tabs').querySelectorAll<HTMLButtonElement>('button').forEach(b => b.classList.toggle('on', b.dataset.v === state.view)); }
function setView(v: View) {
  state.view = v;
  syncTabs();
  syncMapOpts();
  if (v === 'issue') {
    ensureIssues().then(() => { drawLayer(); run(); renderDetail(); });
    return;
  }
  if (state.sel.kind === 'county' && v !== 'presCounty') state.sel = { kind: 'state', fips: state.sel.id.slice(0, 2) };
  drawLayer();
  if (v === 'presCounty') run(); else { renderScoreboard(); colorMap(); renderDetail(); writeHash(); }
}
function select(s: Sel) {
  state.sel = s;
  if (s.kind === 'county' && !state.results.has('presCounty-' + s.id)) run();
  else { colorMap(); renderDetail(); }
}

// ------------------------------------------------------------------------------- detail panel
function raceCard(r: ContestResult) {
  const c = r.c;
  const title = c.office === 'president' ? `President 2024${c.ev ? ` · ${c.ev} electoral vote${c.ev > 1 ? 's' : ''}` : ''}` : c.office === 'presCounty' ? 'President 2024 (county)' : c.office === 'senate' ? `Senate · ${c.year}${c.seatClass ? ` · class ${c.seatClass}` : ''}` : c.office === 'governor' ? `Governor · ${c.year}` : `House · ${c.year}`;
  const ds = isFinite(r.dShare) ? r.dShare : 0.5;
  return `<div class="race-card">
    <div class="t"><span>${title}</span>${r.flipped ? `<span class="flip" style="background:${r.winner === 'D' ? 'var(--d)' : 'var(--r)'}">Flips ${r.winner}</span>` : ''}</div>
    <div class="names"><span class="d">${c.dName} <small>(${c.dLabel})</small></span><span class="r">${c.rName} <small>(${c.rLabel})</small></span></div>
    <div class="bios"><span>${polLine(polOf(c, 'D'))}</span><span>${polLine(polOf(c, 'R'))}</span></div>
    <div class="bar"><div class="bd" style="width:${100 * ds}%"></div><div class="br" style="width:${100 * (1 - ds)}%"></div><div class="mid"></div></div>
    <div class="t"><span>Simulated <b>${marginStr(r.dShare)}</b> (${fmtM(r.total)} votes)</span><span>Actual ${marginStr(r.actualShare)}</span></div>
    ${c.fixed ? `<div class="fixed">⚠ ${c.fixedReason}</div>` : ''}
  </div>`;
}

function composition(contests: ContestResult[]) {
  // aggregate per-cell simulated votes vs real-world votes
  const sim = new Float64Array(NCELL), simD = new Float64Array(NCELL), base = new Float64Array(NCELL);
  for (const r of contests) {
    const c = r.c;
    const f = state.factorCache.get(c.geo + c.geoIndex) ?? computeFactors(sets[c.geo], c.geoIndex, state.filters, ctx);
    const v = engine.cellVotes(c, f, state.filters.fullTurnout);
    const b = engine.cellVotes(c, engine.baseline(c.geo, c.geoIndex), false);
    for (let i = 0; i < NCELL; i++) { sim[i] += v.v[i]; simD[i] += v.d[i]; base[i] += b.v[i]; }
  }
  const dimsOf = (i: number) => [Math.floor(i / (NE * NA * NS)), Math.floor(i / (NE * NA)) % NS, Math.floor(i / NE) % NA, i % NE];
  const groups: [string, string[], number][] = [['Race / ethnicity', RACES, 0], ['Age', AGES, 2], ['Education', EDUS, 3], ['Sex', SEXES, 1]];
  const totS = sim.reduce((a, b) => a + b, 0), totB = base.reduce((a, b) => a + b, 0);
  const local = contests.length === 1 && contests[0].c.geo !== 'states';
  let html = `<div class="comp"><div class="comp-legend"><span><i style="background:#c4c4c4"></i>Today’s electorate (model)</span><span><i style="background:var(--ink)"></i>Simulated electorate</span><span>Right: how the group votes${local ? ` (± = 90% range for race groups: estimated, not observed) ${info('No county or district reports its vote by race. These race-group margins are estimated by ecological inference (how results vary with racial make-up across all 3,088 counties). The ± is the 90% range of that estimate: wide for groups that are a small part of the local electorate, narrow where one group dominates or the place’s result pins it down.', 'About these estimates')}` : ''}</span></div>`;
  for (const [title, labels, di] of groups) {
    html += `<h4>${title}</h4>`;
    const s = new Float64Array(labels.length), sd = new Float64Array(labels.length), b = new Float64Array(labels.length);
    for (let i = 0; i < NCELL; i++) { const k = dimsOf(i)[di]; s[k] += sim[i]; sd[k] += simD[i]; b[k] += base[i]; }
    const max = Math.max(...Array.from(s, v => v / Math.max(totS, 1)), ...Array.from(b, v => v / Math.max(totB, 1)), 0.01);
    labels.forEach((l, k) => {
      const ss = s[k] / Math.max(totS, 1), bb = b[k] / Math.max(totB, 1);
      if (bb < 0.0005 && ss < 0.0005) return;
      const lean = s[k] > 0 ? sd[k] / s[k] : NaN;
      // one county or district: how a race votes locally is an ecological-inference estimate; show its 90% range
      const one = contests.length === 1 && contests[0].c.geo !== 'states' && di === 0 ? contests[0].c.eiSd[k] : 0;
      const pm = one && isFinite(lean) ? Math.round(200 * lean * (1 - lean) * 1.645 * one) : 0;
      html += `<div class="comp-row"><span title="${l}">${l}</span><div class="bars"><div class="b1" style="width:${(100 * bb) / max}%"></div><div class="b2" style="width:${(100 * ss) / max}%"></div></div><span class="lean" style="color:${lean > 0.5 ? 'var(--d)' : 'var(--r)'}" ${pm ? `title="90% range from the ecological-inference model: no county publishes its vote by race"` : ''}>${isFinite(lean) ? marginStr(lean) : ''}${pm ? `<small> ±${pm}</small>` : ''}</span></div>`;
    });
  }
  return html + '</div>';
}

// ------------------------------------------------------------------------------- Census profile of a place
const profileCache = new Map<string, number[][]>();
function profileOf(set: GeoSet, gs: number[], key: string): number[][] {
  const hit = profileCache.get(key);
  if (hit) return hit;
  const f = defaultFilters();
  const defs = ATTRS.filter(d => d.key !== 'voterId');
  const out = defs.map(d => new Array(d.cats.length).fill(0));
  const sh = new Float64Array(16);
  for (const g of gs) {
    const cells = set.cells(g), fips = set.meta.ids[g].slice(0, 2);
    const metas = defs.map(d => set.meta.attrs.find(m => m.key === d.key));
    for (let r = 0; r < NR; r++) for (let x = 0; x < NS; x++) for (let a = 1; a < NA; a++) for (let e = 0; e < NE; e++) {
      const n = cells[cellIndex(r, x, a, e)];
      if (n <= 0) continue;
      defs.forEach((d, j) => {
        if (!catShares(d, metas[j], set, g, r, x, a, e, ctx, f, fips, sh)) return;
        for (let k = 0; k < d.cats.length; k++) out[j][k] += n * sh[k];
      });
    }
  }
  const norm = out.map(v => { const t = v.reduce((p, q) => p + q, 0); return v.map(q => q / Math.max(t, 1e-9)); });
  profileCache.set(key, norm);
  return norm;
}

function profileHtml(set: GeoSet, gs: number[], key: string) {
  const loc = profileOf(set, gs, key);
  const nat = profileOf(sets.states, d3.range(sets.states.count), 'nation');
  const defs = ATTRS.filter(d => d.key !== 'voterId');
  let html = `<details class="fcard profile"><summary><span class="caret">▸</span>Census profile (adults 18+)<span class="badge">vs U.S.</span></summary><div class="fbody comp">`;
  defs.forEach((d, j) => {
    html += `<h4>${d.label}${d.modeled ? ' <span class="badge model">modeled</span>' : ''}</h4>`;
    const max = Math.max(...loc[j], ...nat[j], 0.01);
    d.cats.forEach((c, k) => {
      if (loc[j][k] < 0.0005 && nat[j][k] < 0.0005) return;
      html += `<div class="comp-row"><span title="${c}">${c}</span><div class="bars"><div class="b1" style="width:${(100 * nat[j][k]) / max}%"></div><div class="b2" style="width:${(100 * loc[j][k]) / max}%"></div></div><span class="lean" style="color:var(--ink-2)">${pct(loc[j][k])}</span></div>`;
    });
  });
  return html + `<div class="comp-legend"><span><i style="background:#c4c4c4"></i>United States</span><span><i style="background:var(--ink)"></i>This place</span></div></div></details>`;
}

function weightsActive() { return Object.values(state.filters.weights).some(v => v.some(x => x !== 1)); }

function statBlock(rs: ContestResult[], actualVotes: number) {
  const elig = d3.sum(rs, r => r.elig), adults = d3.sum(rs, r => r.adults), votes = d3.sum(rs, r => r.total);
  return `<div class="stat-grid">
    <div class="stat"><div class="v">${pct(elig / Math.max(adults, 1), 0)}</div><div class="l">of adults here may vote (${fmtM(elig)} people)</div></div>
    <div class="stat"><div class="v">${fmtM(votes)}</div><div class="l">${weightsActive() ? 'weighted votes' : 'simulated votes cast'} (actual ${fmtM(actualVotes)}, two-party)</div></div>
  </div>`;
}

const ISSUE_HELP = 'Issue votes ask how the people voting in this scenario would answer a 2024 Cooperative Election Study (CES) policy question, as if it were on the ballot. In every place, each group’s simulated voters are split by how the model says they vote for president, and each side supports the policy at the rate CES 2024 validated voters of that race, sex, age, education and state did (fitted separately for Harris and Trump voters). So it inherits everything the election model calibrates, but it is a survey estimate, not a real result: check against the 2024 abortion ballot measures in How it works.';
function issueCard(rs: ContestResult[], scope: 'nation' | 'place') {
  const iss = curIssue();
  if (!iss) return '<div class="race-card"><div class="t"><span>Loading issue data…</span></div></div>';
  const xs = rs.map(r => state.issueRes.get(r.c.id)).filter(Boolean) as (IssueResult & { base: number })[];
  if (!xs.length) return `<div class="race-card"><div class="t"><span>${esc(iss.label)}</span></div><p class="muted">No result for this area.</p></div>`;
  const yes = d3.sum(xs, x => x.yes), tot = d3.sum(xs, x => x.total), yd = d3.sum(xs, x => x.yesD), d = d3.sum(xs, x => x.d);
  // today's support for a sum of places: each place's baseline weighted by its real two-party votes
  const bw = rs.length > 1 ? d3.sum(rs, r => (state.issueRes.get(r.c.id)?.base ?? 0) * r.c.actualTotal) / Math.max(d3.sum(rs, r => r.c.actualTotal), 1) : xs[0].base;
  const y = yes / Math.max(tot, 1e-9), ch = (y - bw) * 100;
  const passes = scope === 'nation' ? [xs.filter(x => x.yes / x.total > 0.5).length, xs.filter(x => x.base > 0.5).length] : null;
  return `<div class="race-card issue-card">
    <div class="t"><span>${esc(iss.topic)} · CES 2024 question</span>${scope === 'place' && (y > 0.5) !== (bw > 0.5) ? `<span class="flip" style="background:${y > 0.5 ? Y_STEPS[3] : N_STEPS[3]}">${y > 0.5 ? 'Now passes' : 'Now fails'}</span>` : ''}</div>
    <p class="q">“${esc(iss.question)}”</p>
    <div class="names"><span style="color:${Y_STEPS[3]}">Support ${pct(y)}</span><span style="color:${N_STEPS[3]}">Oppose ${pct(1 - y)}</span></div>
    <div class="bar"><div style="width:${100 * y}%;background:${Y_STEPS[2]}"></div><div style="width:${100 * (1 - y)}%;background:${N_STEPS[2]}"></div><div class="mid"></div></div>
    <div class="t"><span>Today’s voters: ${pct(bw)}</span><span>${Math.abs(ch) >= 0.05 ? `<b>${ch > 0 ? '+' : '−'}${Math.abs(ch).toFixed(1)} pts</b>` : 'no change'}</span></div>
    <div class="t"><span>Harris voters ${pct(yd / Math.max(d, 1e-9), 0)} support</span><span>Trump voters ${pct((yes - yd) / Math.max(tot - d, 1e-9), 0)}</span></div>
    ${passes ? `<div class="t"><span>Majority support in <b>${passes[0]}</b> of ${xs.length} states</span><span>today ${passes[1]}</span></div>` : ''}
    <div class="note">Survey-based estimate (CES 2024: ${fmt(iss.nD)} Harris and ${fmt(iss.nR)} Trump validated voters answered) ${info(ISSUE_HELP, 'About issue votes')}</div>
  </div>`;
}

function renderDetail() {
  if (state.view === 'issue') {
    const el = $('detail'), s = state.sel;
    const stRes = [...state.results.values()].filter(r => r.c.office === 'president' && r.c.geo === 'states');
    if (s.kind === 'nation' || s.kind === 'cd') {
      el.innerHTML = `<div class="kicker">Issue vote · nationwide</div><h2>United States</h2>${issueCard(stRes, 'nation')}
        <div class="note">Click a state${state.issueGeo === 'counties' ? ' or county' : ''} for its own result. Congressional districts are not shown: presidential results by district, which this mode needs, are only loaded for Maine and Nebraska.</div>
        <h3 class="sec">Who votes in this scenario?</h3>${composition(stRes)}`;
      return;
    }
    const fips = s.kind === 'state' ? s.fips : s.id.slice(0, 2);
    const one = s.kind === 'state' ? state.results.get('president-' + fips) : state.results.get('presCounty-' + s.id);
    el.innerHTML = `<div class="kicker">Issue vote · ${s.kind === 'state' ? 'state' : 'county'}</div><h2>${s.kind === 'state' ? sets.states.meta.names[sets.states.index.get(fips)!] : nameFor('counties', s.id)}</h2>
      ${one ? issueCard([one], 'place') + `<h3 class="sec">Who votes here?</h3>${composition([one])}` : `<p>${countiesReady ? 'No 2024 presidential results for this area.' : 'County data loading…'}</p>`}
      ${s.kind === 'county' ? `<a href="#" id="to-state">← ${sets.states.meta.names[sets.states.index.get(fips)!]}</a>` : ''}`;
    el.querySelector('#to-state')?.addEventListener('click', e => { e.preventDefault(); select({ kind: 'state', fips }); });
    return;
  }
  const el = $('detail');
  const s = state.sel;
  const get = (id: string) => state.results.get(id);
  if (s.kind === 'nation') {
    const pres = [...state.results.values()].filter(r => r.c.office === 'president' && r.c.geo === 'states');
    const t = tally('president');
    el.innerHTML = `<div class="kicker">Nationwide</div><h2>United States</h2>
      ${statBlock(pres, d3.sum(pres, r => r.c.actualTotal))}
      <div class="race-card"><div class="t"><span>Presidential popular vote (2024)</span></div>
        <div class="names"><span class="d">Harris ${pct(t.pvD / (t.pvD + t.pvR))}</span><span class="r">Trump ${pct(t.pvR / (t.pvD + t.pvR))}</span></div>
        <div class="bar"><div class="bd" style="width:${(100 * t.pvD) / (t.pvD + t.pvR)}%"></div><div class="br" style="width:${(100 * t.pvR) / (t.pvD + t.pvR)}%"></div><div class="mid"></div></div>
        <div class="t"><span>Electoral votes: <b class="d">${t.D}</b> – <b class="r">${t.R}</b></span><span>Actual 226–312</span></div></div>
      <div class="note">Click any state, district or county on the map for its own breakdown. Two-party simulation: third-party votes are left out.</div>
      <h3 class="sec">Who votes in this scenario?</h3>${composition(pres)}${profileHtml(sets.states, d3.range(sets.states.count), 'nation')}`;
    return;
  }
  if (s.kind === 'state') {
    const fips = s.fips, ab = STATE_ABBR[fips];
    const list = (byGeo.get(`states:${fips}`) ?? []).map(c => get(c.id)).filter(Boolean) as ContestResult[];
    const pres = list.filter(r => r.c.office === 'president');
    const house = [...state.results.values()].filter(r => r.c.office === 'house' && r.c.geoId.startsWith(fips));
    const hD = house.filter(r => r.winner === 'D').length, hR = house.filter(r => r.winner === 'R').length;
    const hAD = house.filter(r => r.c.actualWinner === 'D').length;
    const cdPres = [...state.results.values()].filter(r => r.c.office === 'president' && r.c.geo === 'cds' && r.c.geoId.startsWith(fips));
    el.innerHTML = `<div class="kicker">State</div><h2>${sets.states.meta.names[sets.states.index.get(fips)!]}</h2>
      ${statBlock(pres, d3.sum(pres, r => r.c.actualTotal))}
      ${[...pres, ...cdPres].map(raceCard).join('')}
      ${list.filter(r => r.c.office === 'senate').sort((a, b) => (a.c.seatClass ?? 0) - (b.c.seatClass ?? 0)).map(raceCard).join('')}
      ${list.filter(r => r.c.office === 'governor').map(raceCard).join('')}
      <div class="race-card"><div class="t"><span>U.S. House delegation (2024 races)</span><span>${house.length} seat${house.length > 1 ? 's' : ''}</span></div>
        <div class="names"><span class="d">D ${hD}</span><span class="r">R ${hR}</span></div>
        <div class="t"><span>Actual D ${hAD} – R ${house.length - hAD}</span><a href="#" id="see-house">see districts →</a></div></div>
      ${STRICT_PHOTO_ID_STATES.has(fips) ? `<div class="note">${ab} already requires strict photo ID, so its real results already reflect that.</div>` : ''}
      <h3 class="sec">Who votes here (presidential electorate)?</h3>${composition(pres)}${profileHtml(sets.states, [sets.states.index.get(fips)!], 's' + fips)}`;
    el.querySelector('#see-house')?.addEventListener('click', e => { e.preventDefault(); setView('house'); zoomTo(fips, null); });
    return;
  }
  if (s.kind === 'cd') {
    const list = (byGeo.get(`cds:${s.id}`) ?? []).map(c => get(c.id)).filter(Boolean) as ContestResult[];
    const h = list.filter(r => r.c.office === 'house');
    el.innerHTML = `<div class="kicker">Congressional district (119th Congress)</div><h2>${nameFor('cds', s.id)}</h2>
      ${statBlock(h, d3.sum(h, r => r.c.actualTotal))}
      ${list.map(raceCard).join('')}
      <a href="#" id="to-state">← ${sets.states.meta.names[sets.states.index.get(s.id.slice(0, 2))!]}</a>
      <h3 class="sec">Who votes here (House electorate)?</h3>${composition(h)}${profileHtml(sets.cds, [sets.cds.index.get(s.id)!], 'c' + s.id)}`;
    el.querySelector('#to-state')?.addEventListener('click', e => { e.preventDefault(); select({ kind: 'state', fips: s.id.slice(0, 2) }); });
    return;
  }
  const r = get('presCounty-' + s.id);
  el.innerHTML = `<div class="kicker">County</div><h2>${nameFor('counties', s.id)}</h2>
    ${r ? statBlock([r], r.c.actualTotal) + raceCard(r) + `<h3 class="sec">Who votes here?</h3>${composition([r])}${profileHtml(sets.counties, [sets.counties.index.get(s.id)!], 'k' + s.id)}` : `<p>${countiesReady ? 'No 2024 presidential results are reported for this area (Alaska reports by state house district, not borough).' : 'County data loading…'}</p>`}
    <a href="#" id="to-state">← ${sets.states.meta.names[sets.states.index.get(s.id.slice(0, 2))!]}</a>`;
  el.querySelector('#to-state')?.addEventListener('click', e => { e.preventDefault(); select({ kind: 'state', fips: s.id.slice(0, 2) }); });
}

// ------------------------------------------------------------------------------- analysis
function renderAnalysis() {
  const el = $('analysis');
  const all = [...state.results.values()].filter(r => r.c.office !== 'presCounty');
  const flips = all.filter(r => r.flipped);
  const short = (r: ContestResult) => {
    const c = r.c;
    if (c.office === 'president') return `Pres ${c.geo === 'cds' ? c.label.split('— ')[1] : c.state}`;
    if (c.office === 'senate') return `Sen ${c.state}${c.seatClass ? '-' + c.seatClass : ''}`;
    if (c.office === 'governor') return `Gov ${c.state}`;
    return c.label.replace('House — ', '');
  };
  const order = { president: 0, senate: 1, governor: 2, house: 3, presCounty: 4 };
  flips.sort((a, b) => order[a.c.office] - order[b.c.office] || short(a).localeCompare(short(b)));
  const chip = (r: ContestResult) => `<span class="chip ${r.winner === 'D' ? 'to-d' : 'to-r'}" data-geo="${r.c.geo}" data-id="${r.c.geoId}" title="${r.c.label}: ${marginStr(r.actualShare)} → ${marginStr(r.dShare)}">${short(r)} → ${r.winner}</span>`;
  // tipping point
  const pres = all.filter(r => r.c.office === 'president').sort((a, b) => b.dShare - a.dShare);
  let cum = 0, tip: ContestResult | undefined;
  for (const r of pres) { cum += r.c.ev!; if (cum >= 270) { tip = r; break; } }
  const close = all.filter(r => !r.c.fixed && isFinite(r.dShare)).sort((a, b) => Math.abs(a.dShare - 0.5) - Math.abs(b.dShare - 0.5)).slice(0, 14);
  const swings = all.filter(r => !r.c.fixed && isFinite(r.dShare)).sort((a, b) => Math.abs(b.dShare - b.actualShare) - Math.abs(a.dShare - a.actualShare)).slice(0, 8);
  el.innerHTML = `
    <div class="panel"><h2>Seats that change hands <small>(${flips.length})</small></h2>
      ${flips.length ? `<div class="flip-list">${flips.map(chip).join('')}</div>` : '<p class="empty">None — every race goes the way it actually did. Try removing a group in the filters.</p>'}
      ${tip ? `<p class="note">Tipping-point state: <b>${tip.c.state}</b> (${marginStr(tip.dShare)}) — the state that delivers the 270th electoral vote when states are ordered by margin.</p>` : ''}
    </div>
    <div class="panel"><h2>Closest races in this scenario</h2>
      <table class="tbl"><tr><th>Race</th><th>Sim</th><th>Actual</th></tr>
      ${close.map(r => `<tr class="click" data-geo="${r.c.geo}" data-id="${r.c.geoId}"><td>${r.c.label}</td><td>${marginStr(r.dShare)}</td><td>${marginStr(r.actualShare)}</td></tr>`).join('')}</table></div>
    <div class="panel"><h2>Biggest swings vs. the real result</h2>
      <table class="tbl"><tr><th>Race</th><th>Actual</th><th>Sim</th><th>Shift</th></tr>
      ${swings.map(r => { const sh = (r.dShare - r.actualShare) * 200; return `<tr class="click" data-geo="${r.c.geo}" data-id="${r.c.geoId}"><td>${r.c.label}</td><td>${marginStr(r.actualShare)}</td><td>${marginStr(r.dShare)}</td><td style="color:${sh > 0 ? 'var(--d)' : 'var(--r)'}">${sh > 0 ? 'D' : 'R'}+${Math.abs(sh).toFixed(1)}</td></tr>`; }).join('')}</table></div>
    <div class="panel"><h2>Votes by office <small>(two-party, all races summed)</small></h2>
      <table class="tbl"><tr><th>Office</th><th>Sim D share</th><th>Actual</th><th>Sim votes</th></tr>
      ${(['president', 'senate', 'house', 'governor'] as const).map(o => { const t = tally(o); return `<tr><td>${{ president: 'President', senate: 'Senate', house: 'House', governor: 'Governor' }[o]}</td><td>${pct(t.pvD / Math.max(t.pvD + t.pvR, 1))}</td><td>${pct(t.actPvD / (t.actPvD + t.actPvR))}</td><td>${fmtM(t.pvD + t.pvR)}</td></tr>`; }).join('')}</table>
      <p class="muted">Senate and governor races span 2022–2026 (latest race for each seat); House is the 2024 election on the current (119th Congress) map, the one the Census publishes district demographics for.</p></div>`;
  el.querySelectorAll<HTMLElement>('[data-geo]').forEach(n => n.addEventListener('click', () => {
    const geo = n.dataset.geo as GeoKind, id = n.dataset.id!;
    if (geo === 'states') { select({ kind: 'state', fips: id }); zoomTo(id, null); }
    else if (geo === 'cds') { setView('house'); select({ kind: 'cd', id }); zoomTo(id.slice(0, 2), null); }
  }));
}

boot().catch(err => {
  console.error(err);
  $('loading').textContent = 'Failed to load data: ' + err;
});
