# Audit: house.json, president_state.json, president_county.json (2024)

Audit date: 2026-12-12. Scripts: `/tmp/claude-0/s/670789969014/scratchpad/audit2/`. The data files were not edited.

## Sources used

| Key | Source | URL | Notes |
|---|---|---|---|
| MIT-P | MEDSL U.S. President 1976–2024 by state (v10) | https://dataverse.harvard.edu/dataset.xhtml?persistentId=doi:10.7910/DVN/42MVDX | Downloaded and used. |
| MIT-H, MIT-C | MEDSL U.S. House 1976–2024; County Presidential Returns 2000–2024 | doi:10.7910/DVN/IG0UN2 and doi:10.7910/DVN/VOQCHQ | **Not downloaded.** Dataverse requires a guestbook form (name, email, institution), and I did not fill it in. |
| MIT-PCT | MEDSL 2024 official precinct returns, summed to House district and to county | https://github.com/MEDSL/2024-elections-official | Used in place of MIT-H and MIT-C. Known defects: exact 2x double-counting in CT, DE, OK and RI (House) and DE, OK and RI (president); about half the votes missing in LA; incomplete or duplicated in IN, NJ, NY, ME, MO and parts of CA. Wherever this source disagreed with the file, a third source settled it. |
| WIKI | Wikipedia "2024 U.S. House elections in <state>" (50 pages) and "2024 presidential election in <state>" (20 pages), raw wikitext | https://en.wikipedia.org/wiki/2024_United_States_House_of_Representatives_elections_in_New_York (and the other state pages) | Election-box results and county tables. |
| NJ-SOS | NJ Division of Elections, official 2024 general results (House and President) | https://www.nj.gov/state/elections/assets/pdf/election-results/2024/2024-official-general-results-us-house.pdf | |
| NE-SOS | Nebraska SOS 2024 General Canvass Book | https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20General%20Canvass%20Book.pdf | |
| DB | The Downballot, 2024 presidential results by congressional district | https://docs.google.com/spreadsheets/d/1eZfaFI-c-PFOoKx1-zZA2MP0_dxRq_LVK0re3BOQqy0 (gid 1491069057), linked from https://www.the-downballot.com/p/the-downballots-calculations-of-presidential | |

Sites that blocked automated requests (HTTP 403), so I used other sources: elections.ny.gov and maine.gov/sos. The first Wikipedia API call was rate-limited; after that, slow `action=raw` fetches worked.

## Discrepancies found (above 0.3 pts or 1% of votes, after a tie-break)

| File | Item | File value | Independent value | Δ | Status |
|---|---|---|---|---|---|
| president_county | **23005 Cumberland, ME** | D 133,281 / R 60,950 | D 127,971 / R 59,964 (WIKI and MIT-PCT agree exactly) | +5,310 D / +986 R; margin +1.05 pt | **Error.** The county file's ME sum equals the statewide total only because ballots not assigned to any town (probably overseas/military ballots counted centrally) were put into Cumberland. |
| president_county | **44007 Providence, RI** | D 151,508 / R 112,558 | D 150,102 / R 112,443 (WIKI; MIT-PCT ÷2 gives the same) | +1,406 D / +115 R; margin +0.41 pt | **Error.** Same pattern: RI statewide ballots not tied to a town were put into Providence. |
| president_county | `total` field vs state file | e.g. WY 266,353; ND 365,059; IL 5,592,368 | state file: 269,048; 368,155; 5,633,310 | 0.1–1.0% low in 35 states | **Definitional.** County totals leave out write-ins/scattered votes, so vote shares come out slightly high (WY margin −0.46 pt, ND −0.31 pt when computed from the totals). D and R counts sum exactly to the state file everywhere except MA (+27 D, +5 R) and NH (+8 D, +55 R). |
| house | **NY-21** | Stefanik 215,996 / Collins 132,447 | WIKI (cites NYS BOE certified results) 216,513 / 131,930; MIT-PCT 216,609 / 131,960 | 517 votes moved from R to D (same sum); margin −0.30 pt | **Probable error** (or an error in the Clerk's report). I could not check the NY SOS (403). |
| house | ME-2 | Golden 197,151 / Theriault 194,445 (final RCV round) | WIKI shows the same numbers; MIT-PCT first round 194,215 / 193,604 (incomplete) | — | Values are correct, but the method is inconsistent: **AK uses the first round and ME-2 uses the final round.** |
| president_state | VA | D 2,335,395 / R 2,075,085 | MIT-P 2,333,778 / 2,074,097; WIKI matches the file | MIT is +0.07% low | The file is right; the MIT figures are out of date. |
| president_state | `total` vs MIT-P totalvotes | HI, ID, MA, ME, NY, VT, WY lower | MIT adds undervotes/overvotes/void | up to 0.49 pt (ID) if MIT's denominator is used | Not an error: the totals are defined differently. PA total 7,058,732 includes 24,526 write-ins that PA DOS (7,034,206) leaves out. |

No other differences above the thresholds held up once a tie-breaking source was applied. All MIT-PCT differences in CT, DE, OK and RI were exactly 2.00x (MEDSL double-counting). The LA, IN, NJ, NY-19/20/22/25, MO-Jackson, IN-Monroe and similar differences turned out to be MEDSL being incomplete or duplicated; WIKI or the state SOS matches the file exactly in every one of those cases.

Minor or cosmetic issues:
- TX-7/10/12/19/28/29/31/33–36: WIKI is 0.1–0.9% lower than the file. MIT-PCT matches the file exactly, so WIKI is probably using an older canvass.
- NY-3/NY-4: differences of 1–33 votes.
- NY-23: three different values (file 246,969/128,397; WIKI 247,599/128,651; MIT 250,889/130,102). The margin differs by less than 0.1 pt.
- Names: ID-2 "Idaho Law - Carta Sierra" should be "Carta Sierra" (ballot nickname "Idaho Lorax"). TN-9 "Wendell Wells" appears as `WENDELL "WELLS" BLANKENSHIP` in MIT-PCT and "William Wells" on WIKI; the votes (3,708) agree.
- County 41017 Deschutes, OR: file = WIKI (the OR county data was built from WIKI, so this is not an independent check). MIT-PCT gives D 67,928 / R 55,430, a margin difference of 0.63 pt. Unresolved, because the OR SOS official abstract could not be found.

## Checks performed

1. **States (51):** Harris/Trump vs MIT-P. D and R match exactly in 49 states. VA: the file is correct (matches WIKI; MIT is stale). MD: 2-vote difference, and WIKI matches the file. Each state's dem+rep+other equals its total. EV: states sum to 533, plus 5 for the ME/NE districts = 538 (anything that reads only the states list gets 533).
2. **ME/NE districts (5):** D and R match DB exactly for all 5. NE-1/2/3 match NE-SOS exactly for D, R and other (other = Oliver + West + Stein + write-ins). Totals differ from DB only by write-ins (DB leaves them out). District sums equal the statewide totals.
3. **House (435):**
   - Winners: 220 R / 215 D, which matches the real outcome. Every winner is the top vote-getter and `winnerParty` matches the candidate's party. Every winner was confirmed against WIKI, MIT-PCT or NJ-SOS.
   - Vote counts against WIKI: 1,028 candidate counts match exactly, 33 are close (TX/NY above), 1 is missing on WIKI, and FL-20 is not on WIKI.
   - Check set of all 68 races with margin under 10 pts plus 150 random districts (218 total): every district agrees with at least one independent source (WIKI exact for 208, MIT-PCT within 1% for 194, never both failing).
   - NJ: all 12 districts, every candidate, match NJ-SOS exactly.
   - AK first round matches MIT-PCT exactly.
4. **County file (3,113 FIPS):**
   - Coverage: AK left out (as documented); CT uses the 2022 planning-region FIPS (09110–09190); SD uses 46102 for Oglala Lakota. Any join to data keyed on the old CT county FIPS will fail.
   - Internal: no negative values and no cases of D+R greater than total.
   - Against MIT-PCT: 3,103 counties compared. In the 41 states where MIT-PCT's county sums are within 0.2% of the official totals (2,583 counties), 20 are flagged, all small, and every one matches WIKI exactly.
   - Random sample of 200 counties from those states: 187 exact on D and R, 199 within tolerance.
   - WIKI county tables for 20 states (1,320 counties, including every state where MIT-PCT is unreliable): 1,315 exact. Cumberland ME and Providence RI are the only real differences.
   - D/R swap test: no swapped counties.
5. **Structural:**
   - Write-ins: kept as party "W" ("Write-ins/scattering" or named write-ins) and included in totalVotes, but only where the Clerk reported them (30 states; none in CA, GA, PA, NJ and others). Write-in share is therefore not comparable across states.
   - NY: blank/void ballots go in `excludedBallots`, not in the total.
   - Fusion (NY/CT): `ballotLines` sum to the candidate totals everywhere. NY-10, NY-16, CT-2 and CT-4 have no ballotLines, which is fine because no candidate there had a second ballot line.
   - RCV: AK uses the first round (the note gives the final 51.2/48.8); ME-2 uses the final round, so the two are inconsistent.
   - Uncontested seats: FL-20 and OK-3 have `votes: null` and `totalVotes: null`, so code must handle nulls. 20 seats are flagged uncontested. 100% shares (KY-5, MS-3, PA-3, TX-1/9/11/13/20) carry no partisan information.
   - Louisiana: the November jungle election is handled correctly. All 6 winners got more than 50% (LA-6 Fields 50.78%), so there were no runoffs. There are several D and R candidates per district (e.g. LA-2 has 3 R), so anything computing a "D vote" must decide between the top candidate and the party sum.
   - Same-party top two (CA-12/16/20/34, WA-4/9, LA-4) is flagged correctly.

## Verdicts

- **house.json: PASS with one probable error.** All 435 winners and parties are correct, and vote counts match independent sources almost everywhere. NY-21 has a 517-vote shift from R to D (0.30 pt). Fix that, the AK/ME-2 RCV inconsistency, and two cosmetic names.
- **president_state.json: PASS.** All states and all 5 ME/NE districts are verified. No errors.
- **president_county.json: PASS with 2 misassignments.** Cumberland ME (+6.3k votes, +1.05 pt D margin) and Providence RI (+1.5k votes, +0.41 pt) contain statewide ballots that belong to no town. Also, `total` leaves out write-ins, so it is not on the same basis as the state file.
