import { ATTRS } from './model';
import PARTIALS from './partials.json';

const P = PARTIALS as Record<string, { lean: number[]; rho: number[]; rawLean: number[]; rawRho: number[] }>;
const gap = (v: number[], a: number, b: number) => { const x = (v[a] - v[b]) * 50; return (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(0); };
// a few illustrative rows: [attribute, category, reference category]
const ROWS: [string, number, number][] = [['income', 0, 4], ['poverty', 0, 1], ['homeowner', 1, 0], ['marital', 0, 1], ['insurance', 1, 0], ['veteran', 0, 1], ['language', 2, 0], ['hispOrigin', 2, 0]];
const partialTable = () => `<table class="tbl"><tr><th>Group (vs. reference)</th><th>Gap on its own (approx.)</th><th>Holding the others fixed</th></tr>${ROWS.map(([k, a, b]) => {
  const d = ATTRS.find(x => x.key === k)!, q = P[k];
  return q ? `<tr><td>${d.cats[a]} <span style="color:var(--ink-3)">vs ${d.cats[b]}</span></td><td>${gap(q.rawLean, a, b)} pts</td><td>${gap(q.lean, a, b)} pts</td></tr>` : '';
}).join('')}</table>`;

export const ABOUT_HTML = () => `
<h2>How this simulator works</h2>
<p>Each scenario answers: <i>"If only these people could vote, and they voted the way people like them actually vote where they live, who would have won the most recent race for every office?"</i></p>

<h3>1. Who lives where (U.S. Census Bureau)</h3>
<ul>
<li><b>States and congressional districts:</b> American Community Survey (ACS) 2025 1-year estimates, 119th-Congress district lines. <b>Counties:</b> ACS 2020–2024 5-year estimates (the latest that covers every county, with Connecticut's planning regions).</li>
<li>Every place is split into 360 cells: race/ethnicity (6) × sex (2) × age (6, incl. 16–17) × education (5). The Census publishes race×age, age×education and race×education tables but not the full 3-way table, so the joint table is estimated by <b>iterative proportional fitting</b> to all three.</li>
<li>Citizenship comes from B05003 (by race, sex, age). It is then raked so each place's adult citizens match the Census's published <b>citizen voting-age population</b> by age (B29001) and by education (B29002). Checked against those tables: statewide education mix within 0.2 points, district-level within 0.8 points.</li>
<li>Sixteen further characteristics come from Census tables crossed by sex and/or age: income (B19037), poverty (B17001), employment & occupation (B23001, C24010), veteran status (B21001), marital status (B12002), disability (B18101), health insurance (B27001), language (B16004), homeownership (B25007), internet (B28005), recent moves (B07001), Hispanic origin (B03001), Asian origin (B02015) and college major (C15010). Within a cell they are assumed independent of each other.</li>
<li>When small groups are suppressed in a district's 1-year tables, the state's ratio is used.</li>
</ul>

<h3>2. Who actually voted and how (the election results)</h3>
<ul>
<li><b>President:</b> 2024, by state (FEC official), Maine/Nebraska districts, and county (official county returns; Alaska does not report by borough).</li>
<li><b>Senate:</b> the most recent election for each of the 100 seats — 2026 (class 2 + Ohio and Florida specials), 2024 (class 1), 2022 (rest of class 3; Georgia's runoff).</li>
<li><b>Governors:</b> the most recent election in each state (2023–2026).</li>
<li><b>House:</b> the 2024 election on the 119th-Congress map (House Clerk official statistics). Several states redrew their maps for 2026, and the Census has not yet published demographics for those new districts, so the 2024 races on the current published lines keep demographics and results consistent.</li>
</ul>

<h3>3. The voter model</h3>
<ul>
<li><b>Who votes and how, by group:</b> turnout and Democratic-vs-Republican preference for each race × sex × age × education cell come from the <b>Cooperative Election Study (CES) 2024</b>, ~31,600 voters whose 2024 vote was validated against voter files. The models include every two-way interaction (race×sex, race×age, race×education, sex×age, sex×education, age×education), so e.g. Black men (≈74% D) and Black women (≈88% D) differ, and young Hispanic men lean Republican. Their main effects are then raked to published national figures (Pew validated voters, Catalist, AP VoteCast; turnout levels from validated-vote studies rather than self-reports). That raking is done <i>after</i> every state is calibrated to its real result (fit, calibrate, compare, adjust, repeated until stable), so the national group margins hold in the final model: relative turnout by race, sex, age and education matches exactly, and vote shares land within 1.5 points. They can't all match: the published race and age/sex crosstabs disagree with the actual 49.3% result, and with each other, by about that much.</li>
<li><b>State × race differences:</b> the CES also gives each state its own race-specific offsets, shrunk toward the national value when a state has few respondents of that race. White Mississippians therefore start far more Republican than white New Yorkers, and Southern Black voters more Democratic.</li>
<li><b>Calibration:</b> for every race in every place, two numbers are solved: a turnout shift so the modeled electorate casts the real number of votes, and a local partisan shift so it reproduces the real result exactly.</li>
<li><b>Who carries the local shift (ecological inference):</b> a county that votes differently from its state does so because some of its groups do. How that difference is shared among races was fitted on all 3,088 counties of the 2024 presidential race: local swings are modeled as a common swing that each race feels to a fitted degree, plus race-specific local variation. The two are identified by how county results vary with racial makeup (a random-effects ecological-inference model, Student-t errors). The fit says white and Hispanic voters carry most of the common swing (loadings 0.59 and 0.66 log-odds), while Black and Native voters vary locally on their own (0.50 and 1.30), and a group that is a small part of a county's voters barely moves (its local share is mostly unknown, so it keeps its state-level preference). Each contest's shift is then the posterior mean under that model, scaled to hit the real result exactly. Checks: Starr County, TX Hispanics 42% D (real ≈42%); Miami-Dade Hispanics 37%; Holmes County, MS Black voters 97%; Oglala Lakota County, SD Native voters 95%.</li>
<li><b>Midterm and off-year races</b> (2022, 2023, 2025, 2026) use a steeper age gradient in turnout (older electorates), per the CPS 2022 supplement.</li>
<li><b>Maine and Nebraska</b> award electoral votes by district; their statewide result is the sum of their districts, so the two can never disagree.</li>
<li><b>16- and 17-year-olds</b> (if you lower the voting age) are still in school, so they get the education-averaged turnout and preference of 18–24-year-olds of their race and sex, not those of high-school dropouts.</li>
<li><b>Multi-candidate races</b> are calibrated to party blocs (all Democrats + allied independents vs. all Republicans), e.g. Louisiana's jungle primary and Alaska's ranked-choice races, falling back to the top two only where bloc totals contradict the real winner. Uncontested and same-party races are held fixed.</li>
<li><b>Turnout tilts</b> of traits (veterans vote more, movers less…) act on the odds of voting inside the turnout model, so stacked high-turnout filters can't exceed 100%.</li>
<li><b>Vote weights</b> (the ⚖ button on each filter) multiply how much each group's votes count: 2× counts each of those people's votes twice, 0× is the same as excluding them. Weights stack across filters.</li>
<li>With no filters, every one of the ~3,700 races reproduces its real two-party result. (In six tiny counties the real vote count exceeds 97% of the Census's adult citizens; there the turnout is capped and only the margin is exact.)</li>
</ul>

<h3>4. Correlated traits: how double counting is avoided</h3>
<p>Traits travel together. Graduate-degree holders are older and richer; people in poverty mostly also have low incomes, rent, and are more often uninsured; non-citizens are younger, poorer and more likely to speak Spanish at home. Multiplying separate percentages ("30% of this group rent × 12% are poor") would treat those as independent and get stacked filters badly wrong. The simulator handles this in three layers:</p>
<ol>
<li><b>Race × sex × age × education are one joint table</b> (360 cells per place), fitted by iterative proportional fitting to the Census's three-way cross-tables, never multiplied from separate margins. Citizenship is estimated for each of those cells and raked to the Census's citizen counts by age and by education.</li>
<li><b>Every other Census trait is counted jointly from person records.</b> The app carries an 818,000-person weighted sample of the ACS 2024 Public Use Microdata (PUMS; at least 22% of records, and at least 260 for every one of the 2,462 Public Use Microdata Areas), each record with all its traits and its PUMA. Every time a filter changes, it re-counts, for each state and each of the 360 cells, the share of real people who pass <i>all</i> active filters together (turnout-weighted) and how their lean differs. That replaces two shortcuts: (a) the geography tables give income, poverty, renting etc. only by age, not by education or race, so the microdata substitutes the cell-specific distribution (e.g. far more graduate-degree holders earn $150k+ than the age-only tables imply); (b) overlap between stacked filters is measured, not assumed away. Small state × cell groups are shrunk toward their Census division and then the nation (30 records' worth at each step). Counties and districts keep their own local Census distributions (each has its own ACS tables), with the state's correlation structure layered on top.</li>
<li><b>Partisan leans are partial effects.</b> Survey gaps such as "renters vote more Democratic than owners" partly reflect income, age and marital status. Those single-trait gaps are converted into mutually adjusted effects by backfitting on the microdata, so that the combined effects reproduce every single-trait gap without counting shared parts twice (same for turnout). Some examples, in two-party margin points within otherwise-identical race/sex/age/education cells:</li>
</ol>
${partialTable()}
<p><b>Why it matters, three checks</b> (whole U.S., 2024 presidential electorate):</p>
<ul>
<li>Excluding people in poverty <i>and</i> under $25k <i>and</i> renters: independent multiplication leaves 76M voters; counting real overlapping people leaves 102M.</li>
<li>Graduate degree <i>and</i> household income $150k+: 7M voters if income were independent of education; 14M counting jointly.</li>
<li>Married homeowners only: 55M independent vs 70M joint.</li>
</ul>
<p><b>Non-Census traits</b> (religion, born-again, worship attendance, guns, union, LGBT, urban/rural, parenthood, military family, following politics, Fox News) are attached by <b>statistical matching</b>: each Census person record borrows all of them together from one randomly drawn CES respondent with the same race, sex, age, education, income, marital status, renting, veteran status and region (falling back to coarser matches for rare combinations). Because they come from one real person, born-again ↔ weekly worship ↔ gun ownership stay correlated, and their partial effects are fitted on the matched records like the Census traits. </p>
<p><b>Local variation of the survey traits.</b> The matching classes also include settlement density (people per square mile of the respondent's own county vs. the record's PUMA), so rural records borrow rural respondents' religion, guns and community type. Every county and district is then linked to the PUMAs it overlaps (2020 Census tract populations and the Census tract-to-PUMA and tract-to-district relationship files), and gets its PUMAs' deviation from the state's cell-specific rate, standardized for demographic mix and shrunk toward the state (40 records' worth). Examples, share of adults: gun owners 8% in Manhattan vs 40% in Borden County, TX (Texas average 22%); “rural” 3% in Manhattan, 64% in Borden County.</p>
<p>Still assumed independent within a race×sex×age×education cell: IQ, top-100 university attendance and voter-ID possession (modeled, not in the microdata), and attributes are assumed to have the same correlation structure within a state as statewide. The legal-status split of non-citizens varies by race, age and state, not by income or language.</p>

<h3>5. Modeled (not measured) inputs — treat with care</h3>
<ul>
<li><b>Legal status of non-citizens</b> (green card / temporary visa / undocumented): the ACS only asks citizen vs non-citizen. The split follows DHS and Pew estimates by race, spread over age with DHS/Pew/MPI age profiles (few undocumented immigrants are 65+), and is scaled by state with Pew's 2023 state estimates of the unauthorized population (e.g. a larger undocumented share of non-citizens in Nevada, Maryland and Florida, a smaller one in California, New York, Montana and Vermont). Non-citizen turnout and partisanship are assumptions, so whenever non-citizens may vote the scoreboard also shows the range of seats under a 0.3 log-odds more Republican or more Democratic lean with higher turnout.</li>
<li><b>Voter ID:</b> shares lacking strict photo ID (~9%), proof of citizenship (~9%, Brennan Center 2024) and passports (~50%), higher among Black, Hispanic, young, elderly and less-educated citizens. A slider sets how many of them get an ID in time (default 50%); studies of real ID laws find small turnout effects (Cantoni & Pons 2021).</li>
<li><b>IQ</b> (not a Census item): a latent-threshold model in which age-normed IQ correlates 0.55 with schooling (Strenze 2007; WAIS norms), so IQ given education varies by age cohort; not modeled by race. Higher IQ within a cell raises turnout (+0.25 log-odds per SD; GSS, Deary et al.) and Democratic lean (+0.25 per SD in 2016–2024; GSS, Ganzach et al. 2019, Edwards et al. 2024; earlier cycles showed ~0).</li>
<li><b>Top-100 university</b>: IPEDS degree counts (top-100 schools confer 20–25% of bachelor's degrees), by age, race, sex and an assumed state pattern; its lean and turnout effects are assumptions.</li>
<li>Census-trait leans and turnout tilts come from CES 2024 within-cell estimates; heritage, language, major, mobility and internet leans are approximate.</li>
</ul>

<h3>6. What this model still gets wrong (from an adversarial review)</h3>
<ul>
<li>It is <b>compositional, not causal</b>: removing or adding voters assumes the rest vote as they did and that newcomers vote like similar people already voting. Candidates, campaigns and turnout drives would change in reality, and non-voters are assumed to split like voters of their group and place.</li>
<li>Ecological inference is an inference: the split of a county's lean among its races is a model estimate, not observed (no county publishes vote by race). Turnout is shifted equally for every race in a place, though turnout gaps by race differ locally (e.g. in states whose voter files record race).</li>
<li>How traits go together (e.g. income with renting) is measured per state, not per county; survey traits' local levels come from PUMAs about 100,000 people in size, so a small county shares its PUMA's mix.</li>
<li>The microdata is a sample: a rare combination of filters in a small state rests on few real records and borrows from its region.</li>
<li>Senate and governor races come from different years (2022–2026), so their scoreboards show seats changing party rather than a summed vote.</li>
</ul>

<h3>7. Grouping winners by politician traits</h3>
<p>“Group winners by” re-tallies the same simulated winners by a trait of the person who wins each race: ideology (Voteview DW-NOMINATE), gender, race/ethnicity, generation, incumbency, military service, previous office, House caucus, or Trump endorsement. Filters change <i>which</i> candidate wins; the grouping only changes how the winners are counted and coloured. Each race is still modeled as its top Democratic-side candidate against its top Republican-side candidate, so a different primary winner is never simulated.</p>
<p>The traits (1,150 candidates) come from congress-legislators, Voteview and Wikipedia. Winners are almost fully covered; about half of House losers have no Wikipedia article, so a flip to an obscure challenger often shows as “No data”. DW-NOMINATE exists only for people who have voted in Congress. Race for members of Congress is coded White when the person is on none of the official minority-member lists, which is an inference from absence. The Trump-endorsement list is incomplete for 2024 House races, so those are left blank rather than marked “not endorsed”.</p>
<h3>8. Other limits</h3>
<ul>
<li>It is a two-candidate model: third-party votes are left out, and candidates and campaigns are held fixed. Changing the electorate in real life would change who runs and what they say.</li>
<li>Uncontested races and races between two members of the same party can't flip, so their winners are held fixed.</li>
<li>ACS estimates have sampling error, especially for small groups in small places.</li>
</ul>
<p style="color:#8a91a0;font-size:12px">Data built by scripts in <code>scripts/census</code> and <code>scripts/elections</code>. Results are a model, not a forecast.</p>
`;
