# Who Votes? — U.S. electorate simulator

Change **who is allowed to vote** — by race, sex, age, education, citizenship/legal status, income, occupation, veteran status, marital status, language, Hispanic/Asian origin, college major, top-100-university attendance, IQ (modeled) and more — plus **vote-weight sliders** (count any group's votes 0×–3×) and policy scenarios (voter ID, SAVE-Act proof of citizenship, passport-only, non-citizen voting, voting age 16, 100% turnout). The app re-runs the most recent race for **President (2024), every Senate seat (2022–2026), every House seat (2024, 119th-Congress map), every governorship (2023–2026)** and every county's presidential vote, live, on a zoomable map.

```bash
npm install
npm run dev
```

## How it works (short version)
1. **Census (ACS)** — `scripts/census/`: ACS 2025 1-year (states, congressional districts) and 2020–24 5-year (counties) summary files → 360 race×sex×age×education cells per place (iterative proportional fitting), citizenship raked to published CVAP by age and education, and 16 extra attribute tables. Output: `public/data/*.bin|json`.
2. **Election results** — `scripts/elections/`: FEC / House Clerk official statistics / state-level results pages → `data/elections/*.json`. Independent audits: `data/elections/audit_*.md`.
3. **Model** — `src/model.ts`, `src/elections.ts`: national turnout and vote-preference model by group, then each race in each place is calibrated (turnout shift + partisan shift) so that with no filters it reproduces the real result exactly. Filters remove people and re-weight group leans.

Full methodology and caveats are in the app under **Method & sources**. Modeled (non-Census) inputs are marked in the UI.

## Rebuilding data
```bash
scripts/census/fetch_acs.sh /tmp/acs
python3 scripts/census/build_census.py /tmp/acs public/data
python3 scripts/census/crosscheck_cvap.py /tmp/acs/1y      # compares against published CVAP tables
npx tsx scripts/test/sim.ts                                 # baseline must reproduce every actual result
```
