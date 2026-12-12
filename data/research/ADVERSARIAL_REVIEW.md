# Adversarial methodological review of the voter simulator

Scope: `src/model.ts`, `src/joint.ts`, `src/elections.ts`, `src/about.ts`, `src/main.ts` (UI text and aggregation), `scripts/census/build_census.py`, `scripts/census/build_pums.py`, `scripts/model/fit_partials.ts`, and `data/research/ces2024_params.json` used as an external check.
The attribute-independence problem, already fixed with the PUMS joint correction, is out of scope.

The probe scripts are in `/tmp/claude-0/s/670789969014/scratchpad/review/` (`p1.ts` to `p7.ts`, using `common.ts`). Run them with `npx --prefix /home/user/voter-sim tsx pN.ts`. All numbers below come from those probes unless marked as a published figure. Published figures are approximate and should be checked against the cited source before being quoted.

Severity ranking: **High** = changes headline outcomes (EV, Senate, House control, many flips) or gives clearly impossible numbers for a whole class of scenarios. **Medium** = biases a family of scenarios or a policy question, or the app text overstates what the model does. **Low** = edge cases, cosmetic, or second-order.

---

## H1. Local calibration: a single partisan shift per place with hand-set race damping. Removing the group that absorbed the shift gives absurd results

**Code:** `elections.ts:168-195` (`calibrate`: one `delta` per contest), `elections.ts:205` and `:402` (`P + damp[race]*delta`), `model.ts:149` (`RACE_SHIFT_DAMP = [1, .35, .7, .6, .8, .8]`).

Each place's whole deviation from the national model is one logit shift `delta`. It is applied at full strength to white voters and at fixed fractions to every other group. That assumes local partisan deviation is (a) one-dimensional and (b) always carried by white voters, in a fixed ratio that is the same in Vermont and in the Mississippi Delta. Both are false, and the error matters most exactly when a filter removes the group that really drives the local deviation.

Probe evidence (`p1.ts`, `p2.ts`):

| Place | Actual D (2-party) | delta | Model's white D share | Model's Black/Native D share | "White only" result |
|---|---|---|---|---|---|
| Holmes Co., MS (77% Black electorate) | 81.3 | +0.95 | **59%** | Black 88% | **58.6% D (a D win)** |
| Greene Co., AL | 78.0 | +0.44 | 49% | Black 86% | 49.1% D |
| Oglala Lakota Co., SD | 86.3 | +2.81 | **93%** | Native 85% | **93.0% D** |
| Apache Co., AZ (Navajo) | 59.6 | +0.96 | 63% | Native 57% | 62.9% D |
| McKinley Co., NM | 62.7 | +1.11 | 68% | Native 60% | 68.5% D |
| Miami-Dade, FL | 44.2 | -0.67 | 30% | Hisp 39% | 30.4% D |

White voters in Black Belt counties and on the edges of reservations vote overwhelmingly Republican. Racially polarized voting in the Deep South is around 90/10. The model instead hands the county's Democratic lean to its white residents, because the damping vector makes white voters the "shock absorber." The same mechanism makes Southern Black voters *less* Democratic than Northern ones, which reverses the real pattern:

- Statewide, the model gives Black voters 78% D in MS, 79% in AL and LA, and 82% in GA, against 85-87% in NY, MD and MA. 2024 exit polls and AP VoteCast put Southern Black voters at about 87-90%+ D. For GA, the exit poll had Black voters at about 88-11 and white voters at about 27-72.
- The model has GA white voters at 33% D (published figure about 27%) and MS white voters at 19% (about 13-15%).
- A naive Goodman regression across counties (`p5.ts`) gives MS white ≈ 0% and Black ≈ 98%, and AL white ≈ 0% and Black ≈ 103%. That is out of bounds as usual, but it shows how far the data are from the model's 18-20% white / 79-80% Black split.
- The about-page claim "Black voters are strongly Democratic in both [MS and VT]" (`about.ts:37`) is contradicted by the model itself: MS Black voters come out at 78% against 85%+ for Black voters in the North.

Sensitivity (`p6.ts`): changing only `RACE_SHIFT_DAMP[Black]` from 0.35 to 0.05 and `[Hispanic]` from 0.7 to 0.5 has these effects:
- "White only" moves from 166 to 188 D electoral votes (DE and IL change winner), plus a TX Senate seat, a governorship and House seats.
- "Nonwhite only" changes 11 House winners.

So one unvalidated constant moves tens of electoral votes.

**Fix (needs data):**
1. **State level:** replace the damping vector with race-specific state shifts, `δ_{s,r}`. Estimate them from state × race crosstabs: AP VoteCast 2024 covers all 50 states, CES 2024 validated voters have state identifiers (pool with partial pooling toward region), and exit polls cover about 20 states. Then solve one residual `delta` per contest, applied evenly or by a damping vector that is *estimated*, not hand-set.
2. **County and CD level:** use ecological inference across counties within a state, constrained to the state race-specific shares. Options are hierarchical RxC EI (Rosen-Jiang-King-Tanner; implemented in `eiPack` and `PyEI`) or at least a bounded two-group (white vs non-white) EI.
3. **Turnout by race:** in GA, NC, SC, LA, AL and FL the voter file records race, and the secretaries of state publish turnout by race. Use those to calibrate race-specific turnout shifts in those states.
4. **Guardrails until then:** clamp derived group shares to plausible bands (for example, white D share in a county ≤ state white share + k·SD). Show a warning when a filter removes more than X% of a place's electorate and the remaining group's implied share falls outside its state band.

## H2. The preference model is additive in race + sex + age + education. The missing race × sex and race × age interactions decide "Men only", "Women only" and youth scenarios

**Code:** `model.ts:138-147` and `:184` (`pref = race + sex + age + whiteEdu*EDU_SLOPE_BY_RACE[r]`).

The gender gap and the age gradient are forced to be the same in logit for every race. Post-calibration national crosstabs (`p1.ts`), compared with approximate 2024 exit poll / VoteCast figures:

| Group | Model D % | Published D % (approx.) |
|---|---|---|
| Black men | 80.5 | ~78-79 |
| Black women | 85.6 | ~92-93 |
| Black gender gap | 5 pts | ~14 pts |
| Hispanic men | 46.4 | ~44 |
| Hispanic women | 55.4 | ~61 |
| Hispanic gender gap | 9 pts | ~17 pts |

The age gradient is also wrong-signed for non-white voters:
- The model makes young Black voters (18-24) the most Democratic Black group: 88% D, against 80% for ages 45-64 and 85% for 65+.
- Young Hispanic voters come out at 60% D, against 45% for ages 45-64.
- In 2024, young Black and Hispanic men were among the *least* Democratic parts of those groups (Catalist "What Happened 2024", VoteCast).

Sensitivity (`p6.ts`): I added modest centred interactions (Black ±0.55 logit by sex and -0.35/+0.35 for young/old; Hispanic ±0.35 and ∓0.15) and recalibrated:
- "Men only" falls from **177 to 120 D electoral votes** (CO, IL and NY change winner), with 28 contest winners different.
- "Women only" rises from 319 to 360 D electoral votes, with 10 winners different.
- "Under 35 only" changes 5 winners.

The education slopes damped by race (`EDU_SLOPE_BY_RACE = [1, .15, .35, .45, .6, .6]`) are also hand-set. The 2024 Hispanic education gap was large (non-college Hispanic voters moved R), so 0.35 is probably too small.

**Fix (data already in the repo):**
- Fit the base preference model on CES 2024 validated voters with all two-way interactions of race, sex, age and education. `data/research/ces2024_params.json` already uses those as cell controls; its `grid_A` gives model-based cell probabilities. Equivalent, simpler option: MRP-style cell estimates shrunk toward the additive model.
- Then rake the 300 cell-level logits to the published national margins (Pew validated, VoteCast) so the interactions come from the survey and the margins stay anchored. Do the same for turnout.
- At minimum, add race × sex and race × age (young vs old) terms with targets from the VoteCast national crosstabs.

## H3. Turnout model: CPS self-reported gaps, one national shape, one logit shift per place, the same shape for presidential and midterm or off-year races

**Code:** `model.ts:131-137` (CPS targets), `model.ts:166-181` (fit), `elections.ts:173-180` (uniform `tau`).

Problems:

1. **Incoherent sources.** Turnout targets are CPS self-reported rates, but preference targets are "Pew validated / Catalist / VoteCast" vote shares. Over-reporting in CPS differs by group (it is larger among educated and Black respondents; Ansolabehere & Hersh 2012; Ansolabehere, Fraga & Schaffner 2022). As a result:
   - The modeled national 2024 electorate is 68.6% white, 11.9% Hispanic and 43.1% college graduates.
   - Pew's validated 2024 electorate is about 71% white and about 10% Hispanic, with a lower college share.
   - The pre-calibration national D share then misses, and every place's `delta` absorbs that bias (see M5).
2. **One turnout shape for all cycles.** Every Senate 2022/2026 and governor 2023/2025/2026 contest reuses the 2024 presidential turnout shape with one logit shift. In the 8 battleground 2022 Senate races, the model's electorate is 7.7% ages 18-24 and 30.7% 65+, against 9.0% and 28.7% for the 2024 presidential race in the same states (`p7.ts`). With CPS 2022 at roughly 23% turnout for 18-24 and 66% for 65+, the real logit age gap is about 1.8, against the model's 1.1. Youth and minority shares in midterm and off-year electorates (NJ/VA 2025: `tau` ≈ -0.65) are therefore overstated. Filters on age or race in those contests are biased.
3. **Same `tau` for every race in a place.** Calibration matches only the total vote count. Race-specific local turnout (low Hispanic turnout in the Rio Grande Valley, Black turnout swings in GA and NC) is ignored, even though six Southern states publish it.

**Fix:** use validated turnout (CES 2024 validated with `turnout_ratio_main`, already in the repo; Catalist), and add cycle-specific turnout models (CES 2022 / CPS 2022 for midterms, with a separate off-year factor). Calibrate race-specific turnout where voter files carry race (GA, NC, SC, LA, AL, FL). Elsewhere, use L2 or Catalist modeled turnout by race, or at least rake to CPS state × race turnout (published for states with enough sample).

## H4. The head-to-head collapse drops same-side votes and distorts the partisan target in jungle and RCV contests (Medium-High)

**Code:** `elections.ts:64-69` (`D = [top(D)]`, `R = [top(R)]`), and `actualD`/`actualR` used as the calibration target at `:182`.

In multi-candidate contests, only the top candidate on each side counts toward the target share. Same-side votes are thrown away *and* treated as non-turnout. Examples:

| Contest | Modeled D share | D-side bloc share | Votes dropped |
|---|---|---|---|
| LA Senate 2022 | 22.5% (Chambers 18.1 vs Kennedy 62.3) | ~33% | Mixon's 13.4% and others; 19% of votes |
| AK Governor 2026 | 64.7% (51.2 vs 27.9) | 51.2% (D) vs 48.8% (R bloc) | Bronson and Taylor; 20.8% |
| UT Governor 2024 | R side lacks Lyman's 13.6% | | |
| LA-1, LA-3, LA-5, LA-6 (2024 House) | | | 7-12% each |

The AK governor race, a near-coin-flip on bloc terms, becomes a safe-D baseline that no realistic filter can flip, and LA becomes artificially R.

**Fix:** calibrate `delta` to **bloc** shares (sum of all D-aligned candidates vs all R-aligned candidates). Keep the head-to-head names only for display. For RCV contests (AK, ME), use final-round tallies. Treat other-party votes as votes for a third bloc that is held fixed. Do not treat them as non-voters.

---

## M1. Attribute turnout `rho` is multiplied onto population while baseline turnout is logistic: no ceiling, and propensities compound

**Code:** `model.ts:424-441` (`w = sh*rho`, `mult *= sS/sB`), `elections.ts:217` (`p*t`).

The effective turnout of a filtered group is `(rho_k / mean rho) × sigmoid(T + tau)`. That is linear in probability, so:
- It exceeds 100%. Probe `p3.ts`: "veteran + homeowner + married + same home + $200k+" gives a cell turnout of **1.26** (MN white 18-24 graduate-degree; base 0.83). "Cuban only" gives 1.12.
- Low-propensity stacks compound multiplicatively. "Poor + under $25k + uninsured + renter + recent mover" gives a 19% overall turnout. Ratios that hold at 30% baseline turnout are applied unchanged at 90%, which ignores the compression near the ceiling.
- The partials are backfitted on log rho (`fit_partials.ts:14`), and are therefore additive in log rho. But the ratios came from turnout *rates*, and the logit model is separate, so three scales are mixed.

**Fix:** put attribute turnout effects in the logit: `t_ik = sigmoid(T_i + tau + γ_k + c_i)`. Solve the per-cell offset `c_i` so that the cell's baseline mean turnout is unchanged. `γ` comes from CES `turnout_main` (log-odds, already estimated). The PUMS backfit works the same way in logit.

## M2. Backfitted partial effects are only as good as their hand-set targets, and the targets are unvalidated

**Code:** `model.ts:18-21` (claimed provenance), `model.ts:48-122` (hand-set `lean` and `rho`), `joint.ts:199-246`, `fit_partials.ts`.

The backfit is a deterministic projection. It finds additive partials that reproduce the hand-set within-cell marginal gaps, given the PUMS joint distribution. It is identified only if:
1. the hand-set numbers really are within-cell gaps (same race × sex × age × education, and same place);
2. the true model is additive in logit with no interactions;
3. gaps measured among voters equal gaps measured among adult citizens, which is what the fit uses (`joint.ts:202`).

Condition 1 is doubtful. The comment cites "Pew, Catalist, CES", but these are round hand-picked numbers. Against the repo's own CES 2024 single-attribute, within-cell-and-state estimates (`lean_single`, centred):

| Attribute | Hand-set gap | CES within-cell gap |
|---|---|---|
| Income, under $25k vs $200k+ | +0.30 logit (low income more D) | ≈ -0.03 (flat to U-shaped; $200k+ at +0.17 is as D as under $25k at +0.14) |
| Never married vs married | 0.55 | ~0.78 |
| Veteran | -0.45 | ~-0.63 |
| Renter vs owner | 0.40 | ~0.39 (agrees) |

The backfit then gives artefacts, such as a U-shaped partial income lean (`[0.25, 0.23, 0.19, 0.18, 0.18, 0.21, 0.27]`) and an uninsured lean of -0.08 that was 0 on its own. The table in `about.ts:48-50` presents these as findings.

There are no standard errors, so the app cannot say that these effects are noise-dominated.

**Fix:**
- Use the CES `lean_single` (cell + state controls, single attribute) as the backfit targets. They match the definition the backfit assumes. Alternatively, fit leans directly by imputing CES attributes onto PUMS.
- Use `turnout_single` in logit (M1) for turnout.
- Propagate SEs: draw coefficients and run the simulation N times to show flip probabilities.
- Keep hand-set values only for attributes CES lacks (Hispanic and Asian origin, field of degree), and flag them in the UI.

## M3. National group targets are not reproduced after calibration (the base fit ignores the calibration step)

**Code:** `model.ts:182-197` (preference fitted on the uncalibrated national pool × base turnout).

After per-state calibration, national presidential crosstabs (`p1.ts`) are white 42.7 (target 44), Black 83.4 (85), Hispanic 51.2 (52) and Asian 61.4 (60). The first three sit 1-1.6 points low. This happens because the base electorate (CPS composition, H3) implies a national D share above the actual 49.3%, and the state deltas drag everyone down. The "fitted to published group figures" claim is therefore not true of the final model, and the bias then interacts with H1.

**Fix:** alternate the two steps. Fit the base coefficients, calibrate every state, compute the national post-calibration crosstabs, adjust the base coefficients by the gap, and repeat until the post-calibration margins match the targets. This is ordinary post-stratification raking.

## M4. PUMS subsample and shrinkage: state "correlation structure" is mostly national, and some results are within sampling noise

**Code:** `build_pums.py:108-117` (keeps about 554k of about 3.3M records), `joint.ts:64` (`KAPPA = 30`, shrink toward national).

Probe `p4.ts`:
- Median records per adult state × cell: **9**. 74% of nonempty state-cells have fewer than 30 records, so `κ = 30` puts most of the weight on the *national* cell value. The about-page sentence "Counties and districts keep their own local Census distributions, with the state's correlation structure layered on top" (`about.ts:47`) mostly means national structure.
- Split-half reliability (two halves of the subsample, contests in `states` and `cds`):

| Scenario | RMS difference | Max difference | Winners that differ between halves |
|---|---|---|---|
| Income $150k+ | 0.33 pts | 0.97 | 7 |
| Renters only | 0.51 pts | 1.52 | 9 |
| Married homeowners | 0.23 pts | 0.92 | 3 |
| Veterans only | 0.81 pts | 2.06 | 12 |

  The full-sample SE is about half of these figures. Close-race flips under attribute filters are partly PUMS noise.
- The ratio estimators `Fj/∏F_j` and `dj − Σd_j` (`joint.ts:117-132`) are biased in small cells. They are not clipped, so one heavy-weight record can produce extreme `C`.

**Fix:**
- Use all PUMS records, aggregated offline into sufficient statistics: for each state × cell, joint counts over the active-attribute combinations, or pairwise tables followed by IPF for higher orders.
- Shrink to the Census **division** before the nation.
- Use **PUMA** geography with a PUMA-to-county/CD crosswalk (MCDC Geocorr 2022) so counties and CDs get sub-state structure.
- Clip `C` to [0.5, 2] and cap `|D|`.

## M5. "100% turnout" and "if only X could vote" are compositional counterfactuals, but the UI presents them as election outcomes

**Code:** `elections.ts:217` (`fullTurnout ? p`), `model.ts:425` (`rho = 1`).

Under full turnout, every non-voter is assumed to vote exactly like the *voters* of the same cell in the same place, and to pick one of the two major candidates. Validated studies (Pew 2024; CES) show non-voters are less partisan, more third-party or undecided, and in 2024 more Trump-leaning within groups, not only through composition. In the model, non-voters' R lean arises only through composition (PV moves 49.3 to 48.5).

For exclusion filters, the remaining groups' turnout is held fixed. Real exclusions change mobilization, candidates and issue positions. The about page acknowledges that candidates are held fixed (`about.ts:69`), but nothing on the scoreboard does.

**Fix:**
- Add a non-voter preference offset estimated from CES validated non-voters: their vote intention within cell minus voters' intention within cell.
- Allow a third or no-vote share for non-voters.
- Label the scoreboard "compositional counterfactual."

## M6. Voter-ID scenarios: deterministic disenfranchisement, a hand-set lacking model, and no behavioural response

**Code:** `model.ts:239-267`, `model.ts:326-332`, `model.ts:421` (`allowed = [true, false]`).

Everyone modeled as lacking ID is removed outright, which cuts 5.2M two-party votes under strict photo ID (152.3M to 147.1M). The quasi-experimental literature finds near-zero turnout effects for strict ID laws (Cantoni & Pons 2021, *QJE*; Highton 2017 review). The race, age and education log-odds for lacking ID (`ID_RACE`, `ID_AGE`, `ID_EDU`) are invented, and the "lacking ID" lean of +0.1 is an assumption. The about page calls the result an "upper bound," but the scoreboard shows it as a result.

**Fix:**
- Model compliance: a share `π` of people lacking ID obtain one, calibrated so that photo-ID turnout effects fall in the 0-2 point range found by Cantoni & Pons.
- Estimate ID possession from survey microdata. CES has a voter-ID possession item in some years; the Brennan Center 2024 survey has demographic tables.

## M7. Non-citizen and legal-status scenarios rest entirely on assumptions, and inherit citizens' local shifts

**Code:** `model.ts:40` (`lean [0, .1, .15, .15, .2]`, `rho [1, .86, .7, .55, .5]`), `NONCIT_SPLIT` (race × age only).

Non-citizens are assumed to vote like same-cell citizens in the same place. That includes the place's `delta`, so recent Venezuelan or Cuban arrivals in Miami-Dade inherit Cuban-American citizens' shift. On top of that come an arbitrary +0.15/+0.2 lean and a turnout ratio of 0.5-0.7. "All non-citizens vote" (+6.7M votes, +0.2 points D) is therefore an assumption result, not an estimate. The legal-status split ignores state (the undocumented share differs hugely between TX/CA and MN/MA) and country of origin.

**Fix:**
- Use state-level estimates of the undocumented population (Pew 2022 state estimates; MPI by state and country of origin).
- Use Pew National Survey of Latinos / Asian American Survey partisanship for non-citizens as the lean source.
- Show a sensitivity band (lean ±0.3, rho ±0.2).

## M8. UI and about-page text claims more than the model does

| Location | Claim | Reality |
|---|---|---|
| `main.ts:474` | "Votes cast use each group's real turnout rate in its own state" | A national logit shape plus one place shift. No group-specific local turnout (H3). |
| `main.ts:736` | Legend "Real 2024 electorate" | The *modeled* baseline electorate. It is also used for Senate 2022/2026 and governor contests, where it is not 2024. |
| `about.ts:37` | Polarization example (MS vs VT) | The model makes MS Black voters less Democratic than VT/MA Black voters (H1). |
| `about.ts:36`, `model.ts:20` | Fitted to Pew/Catalist/VoteCast; leans are "conditional effects from 2024 validated-voter studies" | Targets are hand-set round numbers, and are not reproduced after calibration (M2, M3). |
| `about.ts:39` | "every one of the ~3,700 races reproduces its real result exactly" | True for shares. Vote totals are clipped in 6 counties where two-party votes exceed 97% of modeled eligible adults (Loving TX 2.93×, Kenedy TX 1.87×, …; `elections.ts:173`). |
| `about.ts:47` | State correlation structure applied | Mostly national (M4). |
| `about.ts:48-50` partial table | Partial-effect gaps presented as findings | Artefacts of hand-set targets (M2). |

**Fix:** reword these. Show modeled-vs-published group shares as an explicit validation table (national and state, using VoteCast).

---

## L1. IQ and top-100 university (brief; another agent is working on these)

- **IQ:** modeled as normal within education (`model.ts:270-282`), with no partisan or turnout effect within cell. "IQ 115+" (55.4% D, 344 EV) is therefore just an education reweighting dressed up as an IQ result. The 16-17 mean of 100 and SD of 15 differ from the adult SD of 12, so lowering the voting age changes the IQ composition by construction.
- **Top-100 university:** flat shares of 14% (bachelor's) and 24% (graduate) for every state, race and age, with a +0.35 within-cell lean, give "Top-100 only" at 501 EV D. The state share of elite graduates varies severalfold (MA/DC vs MS), and the lean is unsourced.

## L2. Aggregation issues

- ME/NE at-large and district electoral votes are calibrated on two different geography sets (`states` vs `cds`). Under a filter, the statewide result is not the aggregate of the districts, and the two can disagree in direction. Fix: compute the statewide result as the sum of district cell votes, then calibrate both jointly.
- The Senate and governor "Votes" popular-vote line (`main.ts:460`) sums 2022, 2024 and 2026 electorates. It is a meaningless mixed-year total and should be removed or split by year.
- The composition panel pools cells across states. A group's "how it votes" line mixes compositional change across states with within-state change (a Simpson's-paradox risk when filters change the state mix, for example Hispanic "how they vote" shifts toward TX/FL when a filter removes CA residents). Fix: show the within-state change (fixed-state-weights decomposition) alongside.
- 29 House contests are fixed (uncontested or same-party). They are counted in seat totals even under filters, such as "Black only", that would plainly change who runs.

## L3. Small-geography noise and numerical guards

- County cells come from ACS 5-year data with large MOEs. Tiny counties (Loving, Kenedy, Kalawao) have fractional 360-cell tables, and `0.97 × eligible` clipping hides the inconsistency. There is no MOE propagation or minimum-population warning.
- Neither `delta` (±12) nor `tau` (±8) ever hit their bounds. The county `delta` 1-99% range is -2.53 to +1.36.
- `householder_remap` (`build_census.py:375-384`) assumes 16-17 year-olds live with householders aged 35-64 and splits 18-24 year-olds 50/50 between own and parental households. PUMS replaces this at cell level only through the national-to-state ratio, so county-level youth income and tenure shares are synthetic.
- Race construction (`build_census.py:191-212`) removes Hispanics from race-alone tables using fixed national fractions (4% of Black, 30% of AIAN, 10% of NHPI). These are badly wrong in NM (AIAN), NYC/FL (Afro-Latino) and HI. Fix: use B03002 (Hispanic by race) per geography for the totals before applying age shares.
- 16-17 year-olds get 18-24 turnout minus 0.25 logit and preference +0.05 (`model.ts:180, 195`). These are pure assumptions, and young-voter preference is itself wrong-signed for non-white voters (H2).
- B05003 race iterations for Black and others are race-alone *including* Hispanics, while the cells are non-Hispanic. Hispanic Black non-citizens are therefore counted in both groups' citizenship shares (`build_census.py:217-236`). This is small except in NYC and Miami.

---

## Suggested order of work

1. Calibrate to bloc shares and RCV final rounds (H4). This is a code-only fix.
2. Move the turnout attribute effects into the logit (M1). Code only.
3. Refit the base turnout and preference models on CES 2024 validated data with race × sex, race × age and race × education interactions. Rake to the margins after calibration (H2, M3, part of H3).
4. Replace `RACE_SHIFT_DAMP` with race-specific state shifts from VoteCast/CES, plus county EI and voter-file race turnout in the six Southern states (H1, H3).
5. Add cycle-specific turnout models for midterm and off-year contests (H3).
6. Replace the backfit targets with CES `lean_single`/`turnout_single`, and add uncertainty draws (M2).
7. Use the full PUMS with division shrinkage and PUMA crosswalks (M4).
8. Fix the UI text (M8) and add a validation table.
