# Audit: senate.json and governors.json

Audit date: 2026-12-12. Read-only audit; the data files were not changed.
Scripts are in `/tmp/claude-0/s/670789969014/scratchpad/audit1/` (`check_structure.py`, `cmp_fec2022.py`, `cmp_mit2024.py`, `cmp_wpnat.py`, plus `verified.log`).

## Verdicts

| File | Verdict |
|---|---|
| senate.json | **PASS.** The seat and year structure is correct. All 67 races from 2022 and 2024 match certified FEC/MIT numbers. Every 2026 race checked against an official state source matches exactly. No vote-count errors were found. There are two definitional caveats: Alaska 2022 first-choice counts, and how D-aligned independents are coded. |
| governors.json | **PASS.** The latest-election year is correct for all 50 states. Every race checked against an official source matches exactly on votes. One official percentage differs by more than 0.3 pp (Vermont 2026), but this is only because Vermont uses a different denominator. |

## 1. Structure

- Senate: there are 100 records with exactly one record per (state, class). Class 1 seats are all from 2024 (33). Class 2 seats are all from 2026 (33). Class 3 seats are from 2022 (32), with 2026 specials in OH and FL (2). The internal `pct` values equal votes/totalVotes to within ±0.02, and `totalVotes` equals the sum of the candidates in every record.
- I checked for other vacancies that could change which election is most recent, using the 270toWin seat map (`map_d3.seats` on https://www.270towin.com/2026-senate-election/) and the national Wikipedia page https://en.wikipedia.org/wiki/2026_United_States_Senate_elections:
  - OK class 2: Mullin resigned 2026-03-23 and Armstrong was appointed.
  - SC class 2: Lindsey Graham died 2026-07-11 and Darline Graham was appointed.
  - NE class 2 had a 2024 special and OK class 2 had a 2022 special.
  - All of these are class 2 seats, so the regular 2026 election already supersedes them. The file is correct.
  - No class 1 or class 3 seat had a 2026 special other than OH and FL.
  - The CA 2022 and 2024 "unexpired term" specials are correctly excluded in favour of the full-term races.
- Klobuchar (MN class 1) and Blackburn (TN class 1) won governorships in 2026 but have not resigned yet, so the 2024 election is still the most recent. This is correct.
  - The MN note says the special election will be in "Nov 2027". **I could not verify this and doubt it.** Minnesota normally holds Senate vacancy specials at the next state general election, which would be Nov 2028. This affects the `notes` field only.
- Governors: there are 50 records. 36 are from 2026, including NH and VT, which have 2-year terms. 9 are from 2024 (DE IN MO MT NC ND UT WA WV). 3 are from 2023 (KY LA MS) and 2 from 2025 (NJ VA). All years are correct.

## 2. Discrepancies (> 0.3 pp or > 1% votes)

| Race | Field | File | Other source | Diff | Assessment |
|---|---|---|---|---|---|
| AK Sen 2022 | Chesbro (D) | 27,145 / 10.37% | 28,233 / 10.73% (RCV round 1) | −3.85% votes, −0.36 pp | Definitional, not an error. The file matches FEC's GE column ("official 1st Choice General Vote Summary"). FEC's RCV round-1 column and MIT use the tabulator counts. Both appear in FEC: https://www.fec.gov/resources/cms-content/documents/federalelections2022.xlsx (sheet 7, cols P vs Y). MIT: doi:10.7910/DVN/PEJ5QU |
| AK Sen 2022 | Kelley (R) | 7,557 / 2.89% | 8,575 / 3.26% (RCV round 1) | −11.9% votes, −0.37 pp | Same as above. The total is 261,705 in the summary versus 263,027 in round 1. The note in the file should say which count is used. |
| VT Gov 2026 | Scott (R) / Janoo (D) pct | 52.43 / 45.83 | 52.02 / 45.47 (VT SOS winner listing) | +0.41 / +0.36 pp | Votes match exactly (162,048 / 141,631). VT's official percentages divide by a denominator about 2.4k larger, which appears to include blank and spoiled ballots. The file uses valid votes, as every other record does, so this is consistent. https://outside.vermont.gov/dept/sos/Elections_Division/election_info_resources/elections_results_data/2026_general_election_winner_listing.pdf |

Some apparent differences turned out not to be errors once examined:
- MIT `totalvotes` includes undervotes, overvotes and void ballots, which inflated the differences for MA/NY/VT/WY/ME 2024 and IA 2022 by 0.5–2.6 pp. After I excluded those rows, every race matched within 0.2 pp.
- MIT's MO 2022 row is flagged `unofficial=True`. The FEC certified numbers match the file exactly.

There are differences below the threshold that I note but do not treat as errors:
- The national Wikipedia summary pages give MO-Gov-24 59.2 (file 59.14), ND-Gov-24 68.4 (file 68.26), UT-Gov-24 Lyman 13.4 (file 13.57), WA-Gov-24 55.7 (file 55.51) and NH-Gov-26 Warmington 47.1 (file 46.97).
- WA was checked against the official count and is exact. NH, MO, ND and UT could not be checked against an official source (see section 5).
- IN Sen 2022 differs from FEC by about 300 votes in total (<0.05%).

## 3. Sources checked and results

| Scope | Source | Result |
|---|---|---|
| All 34 Senate races from 2022, including the GA runoff and CT/NY fusion | FEC *Federal Elections 2022* xlsx (link above) | Exact, apart from IN being off by <0.05%. The GA file uses the Dec 6 runoff (1,820,633 / 1,721,244), and the first-round figures in the note match FEC. The CT/NY fusion sub-lines in the notes match FEC. |
| All 33 Senate races from 2024 (and 2022 again) | MIT Election Lab U.S. Senate 1976–2024, https://dataverse.harvard.edu/api/access/datafile/13887039 | All within 0.2% after excluding undervote/overvote rows. |
| NC Sen 2026, NC Gov 2024 | https://s3.amazonaws.com/dl.ncsbe.gov/ENRS/2026_11_03/results_pct_20261103.zip , .../2024_11_05/results_pct_20241105.zip | Exact |
| MN Sen 2026, MN Gov 2026 | https://electionresultsfiles.sos.mn.gov/20261103/ussenate.txt , /governor.txt | Exact |
| AK Sen 2026, AK Gov 2026 | https://www.elections.alaska.gov/enr/26GENR/results/ElectionSummaryReportRPT.pdf | Exact. Both winners got more than 50% of first choices, so no RCV rounds were needed. |
| AL Sen 2026, AL Gov 2026 | https://www.sos.alabama.gov/sites/default/files/election-data/2026-11/2026GeneralElectionPrecinctResults.zip | Exact |
| CO Sen 2026, CO Gov 2026 | https://www.sos.state.co.us/pubs/elections/Results/2026/2026GeneralCandidateResults.xlsx | Exact. One cosmetic difference: the file has "Erik Mulder" where the official name is "Eric Mulder". |
| KY Sen 2026 / KY Gov 2023 | https://elect.ky.gov/results/2020-2029/Documents/2026%20General%20Certification%20of%20Vote%20Totals%20Final.pdf ; .../Certification%20of%20Election%20Results%20for%202023%20General%20Election%20Final.pdf | Exact |
| NJ Sen 2026 / NJ Gov 2025 | https://www.nj.gov/state/elections/assets/pdf/election-results/2026/2026-official-general-results-us-senate.pdf ; .../2025/2025-official-general-results-governor.pdf | Exact |
| CA Gov 2026 | https://elections.cdn.sos.ca.gov/statewide-elections/2026-general/sov/20-gov.pdf | Exact |
| WA Gov 2024 | https://results.vote.wa.gov/results/20241105/export/20241105_allstate.csv | Exact |
| VT Gov 2026 | VT SOS winner listing (link above) | Votes exact; see the percentage note in section 2. |
| All 35 Senate races from 2026 and all 36 governor races from 2026 (percentages) | National Wikipedia summary pages: [2026 Senate](https://en.wikipedia.org/wiki/2026_United_States_Senate_elections), [2026 gubernatorial](https://en.wikipedia.org/wiki/2026_United_States_gubernatorial_elections); [2023](https://en.wikipedia.org/wiki/2023_United_States_gubernatorial_elections), [2024](https://en.wikipedia.org/wiki/2024_United_States_gubernatorial_elections) and [2025](https://en.wikipedia.org/wiki/2025_United_States_gubernatorial_elections) for older governors | Every named candidate is within 0.06 pp, except NH-Gov-26 at 0.13 pp. These pages have the same provenance as the scraped pages, so this check only catches transcription errors. |

Official coverage: all 67 Senate races from 2022 and 2024. For 2026, 7 of the 35 Senate races (AK AL CO KY MN NC NJ). For governors, 10 of 50 (AK AL CA CO MN VT for 2026, KY23, NC24, WA24, NJ25).

## 4. Structural and coding observations (not numeric errors)

- **Fusion (NY/CT)**: candidates are merged across party lines, with the per-line breakdown in `notes`. This was verified against FEC and MIT. The Others for NY Gov 2026 Blakeman includes a "Vote Affordable" line.
- **Ranked choice (AK/ME)**: the first-choice counts are stored. Only AK 2022 needed RCV rounds, and the final round is in the notes (136,330 / 117,534, matching FEC round 3). The ME races from 2024 and 2026 and the AK races from 2026 were all decided with a first-round majority.
- **Georgia**: the 2022 runoff is used (correct). No runoff was needed in 2026.
- **Louisiana jungle primaries**: LA Sen 2022 and Gov 2023 store multiple candidates from each party. Each winner had a majority, so there was no runoff (correct). For LA Sen 2026 the file shows a normal D vs R general, which is consistent with LA's 2026 switch to closed congressional primaries.
- **Mississippi 2026 Senate**: Colom won with 49.36%, a plurality. The SOS lists a "2026 General Election Runoff" page, but the site blocked automated access. The national summary shows no Senate runoff. I could not verify this officially.
- **Party-coding hazard for downstream code**: some D-aligned candidates are coded `I` with no Democrat on the ballot, or with a weak Democrat also running.
  - These are NE 2024 and 2026 (Osborn), UT 2022 (McMullin), ID 2026 (Achilles), SD 2026 (Bengs), MT 2026 (Bodnar, with Bankhead (D) at 12.25%), plus King (ME) and Sanders (VT).
  - Any metric that only counts `party=='D'` will give D ≈ 0 in these states.
  - The file has no field marking the "main D-aligned or R-aligned candidate". Only `caucus` exists, and it describes the winner.
- UT Gov 2024: Lyman's write-in is coded `R` alongside Cox (R). An R-share calculation that sums all R candidates would count both.
- Minor party labels differ from other sources. For example, IL 2026 Harrington is "AC" in the file and "Independent" on the national page, and AK Kreiss-Tomkins is "DEM/NON" officially and "D" in the file. Neither changes the D or R share.

## 5. Sources that refused automated requests or could not be used

I did not try to get around any of these.

- Refused automated access: Ballotpedia (202 bot challenge), AP News (403), and the FEC 2024 congressional results (403).
- State sites that returned 403 or a bot wall: NH, TX, MI, WI, AZ, NY, ME, TN, VA, RI, PA (Incapsula), MO ENR, and MS (Cloudflare block).
- Not usable for other reasons:
  - GA: the Enhanced Voting API works for 2024, but I could not find the identifier it uses for the 2026 election.
  - FL: the 2026 general has not been posted on results.elections.myflorida.com.
  - UT 2024: the API returned no contest data.
  - IA, OH, SD: their pages were JavaScript-only or had no 2026 file link.
- As a result, 28 Senate races from 2026 (including the OH and FL specials) and 40 governor races were cross-checked only against the national Wikipedia summaries.
