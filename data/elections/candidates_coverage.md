# candidates.json — coverage and method

Built 2026-12-12 by `scripts/elections/candidates/` (stdlib Python + PyYAML):

1. `list_candidates.py OUT` lists the people needed. For each race in senate/governors/house.json it takes the top D, the top R, and the top other-party candidate when there is no D or that candidate outpolled the top D (for example King, Sanders, Osborn, McMullin, Bodnar). In same-party top-two House races it also takes both finalists, and it adds Harris and Trump. "Others" and write-ins are skipped. That gives **1,150 keys**.
2. `resolve.py` links each name to a Wikipedia article and, where one exists, a bioguide ID. The article link comes from the link on the race's own Wikipedia page (from the district section for the House). The bioguide comes from congress-legislators, either through its `wikipedia` ID or by first+last name (nicknames included) plus state. When the two disagree, the congress-legislators title wins (14 redirects/variants).
3. `fetch_pages.py` caches the 747 candidate articles. The caucus, minority-member and Trump-endorsement list pages are fetched once into the `lists/` folder of the scratch directory.
4. `build.py cands.json resolved.json data/elections/candidates.json` assembles the fields. `coverage.py` prints the table below.

Key format: `office|ST|district-or-class-or-'-'|year|name`. Names are exactly as they appear in the race file. The two presidential keys use state `US`: `president|US|-|2024|Kamala Harris` and `president|US|-|2024|Donald Trump`.

## Coverage (non-null counts)

| Office | Group | N | gender | birthYear | race | incumbent | veteran | nominate | caucuses | trumpEndorsed | priorOffice |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| president | winners | 1 | 1 | 1 | 0 | 1 | 1 | 0 | 0 (≥1) | 0/1 R | 0 |
| president | losers | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 0 (≥1) | 0/0 R | 1 |
| senate | winners | 100 | 100 | 100 | 92 | 100 | 100 | 89 | 13 (≥1) | 44/44 R | 100 |
| senate | losers | 103 | 67 | 67 | 31 | 103 | 67 | 15 | 2 (≥1) | 57/57 R | 66 |
| governor | winners | 50 | 50 | 50 | 17 | 50 | 50 | 12 | 3 (≥1) | 20/20 R | 50 |
| governor | losers | 51 | 41 | 38 | 13 | 51 | 41 | 6 | 3 (≥1) | 30/30 R | 41 |
| house | winners | 435 | 435 | 435 | 435 | 435 | 435 | 435 | 367 (≥1) | 84/220 R | 435 |
| house | losers | 409 | 69 | 63 | 24 | 409 | 71 | 14 | 6 (≥1) | 13/201 R | 68 |

Value distributions (all candidates):

- gender: 'M' 540, None 386, 'F' 224
- race: None 537, 'White' 415, 'Black' 90, 'Hispanic' 64, 'Asian' 24, 'Multiracial/Other' 10, 'Native American' 10
- incumbent: False 678, True 472
- veteran: False 631, None 384, True 135
- trumpEndorsed: None 902, True 198, False 50
- priorOffice: 'Congress' 508, None 389, 'State legislature' 96, 'None' 90, 'Statewide' 47, 'Local' 20
- caucuses: Republican Study Committee 149, New Democrat 110, Progressive Caucus 91, Main Street 85, Problem Solvers 72, Freedom Caucus 48, Blue Dog 11, Squad 7

There are 769 people linked to a Wikipedia article: 508 House, 168 Senate, 91 governor and 2 president. Three of those links were rejected as namesakes, leaving 766. There are 572 with a bioguide ID (they have served in Congress at some point up to Dec 2026). Most of the remaining 381 people without an article are House losers whose race-page entry is unlinked or a red link. All of their fields are null except `incumbent=false`, `caucuses=[]` and, for Republicans, `trumpEndorsed`.

## Sources and rules per field

| Field | Source and rule |
|---|---|
| gender | Taken from congress-legislators `bio.gender`. Otherwise it comes from the pronouns in the subject's Wikipedia article body: she/her vs he/his, requiring a count of at least 5 and more than 2× the other, or at least 2 when the other is 0. If that is inconclusive, the value is null (Mike Erickson OR-6, Carmela Conroy WA-5). |
| birthYear | The order of sources is congress-legislators birthday, then Voteview `born`, then the Wikipedia infobox `bday`, then the "Born" row, then the "NNNN births" category. |
| race | **Members of Congress**: membership of the Wikipedia lists of African-American representatives and senators, Hispanic and Latino Americans in Congress, Asian Americans and Pacific Islanders in Congress, and Native Americans in Congress. Only the first person link of each row counts. This is combined with identity categories on the person's article. A person who has served in Congress and is on none of these lists is set to **"White" by exclusion**; `src` says so. **Everyone else** gets a value only from identity categories (for example "African-American state legislators in X", "Hispanic and Latino American politicians", "Native American politicians"). "… of X descent" categories are ignored. When there is no category, the value is null; it is never guessed. Two or more groups give "Multiracial/Other". Native Hawaiian and Arab/Palestinian/Lebanese/Iranian-American identity categories also give "Multiracial/Other". |
| incumbent | House: a congress-legislators `rep` term for the same state and district that covers election day. Senate: a `sen` term for the same state and class that covers election day; appointees count. Governor: an infobox "Governor of <State>" term that covers election day. Candidates with no article are set to false. President: both are false. |
| veteran | Set to true when the Wikipedia infobox has a military-service block (Branch/service, Years of service, Battles/wars) or the article has a service category (for example "United States Army officers", "… National Guard personnel", "… veterans"). Set to false when the article exists and has neither. Null when there is no article. |
| nominate | Voteview `HSall_members.csv` `nominate_dim1` from the person's latest House or Senate row with a score, joined on bioguide. For 2024 House winners this is mostly the 119th Congress. Senators elected in 2026 who are new to Congress have none. |
| caucuses | First person link per row in the member sections of these Wikipedia pages: Freedom Caucus (current and former), Congressional Progressive Caucus, The Squad (current and former), Blue Dog Coalition, New Democrat Coalition, Problem Solvers Caucus (current and former), Main Street Caucus, and Republican Study Committee. Only applied to people who have served in Congress. |
| trumpEndorsed | Republicans only. Set to true if the person appears in the matching year and office section of Wikipedia's *List of political endorsements by Donald Trump*, or in a Trump link inside their "Endorsements" box on the race page. **Senate and governor**: absence from that list gives false. **House 2024**: that list has only 49 House rows and the race-page boxes are incomplete, so absence gives **null**, not false. |
| priorOffice | Congress if any congress-legislators term started before election day. Otherwise the highest-ranked infobox office whose term started before election day, ranked Congress > Statewide > State legislature > Local. Appointed federal posts (cabinet, U.S. Attorney, ambassador, White House staff) and non-governmental posts are not counted. "None" means the person has an article and no elected office was found. Null means there is no article, or the only offices on record were taken after the race. Undated category evidence is used only when the infobox lists no offices at all (1 case: Will Boyd). |

## Judgment calls and known gaps

- **"White by exclusion"** (415 people, all of whom have served in Congress) is inferred from absence from comprehensive Wikipedia lists, not from self-identification. People of Middle-Eastern descent with no identity category (for example Darrell Issa) therefore come out "White". Drop the `exclusion` rows if you need strictly positive evidence; `src` contains the phrase "race=White by exclusion".
- The Wikipedia Hispanic list includes people with partial ancestry who are listed there. Examples are Brian Mast, Scott Perry, John Garamendi, John E. Sununu and Alex Mooney; each is coded "Hispanic" as documented.
- "Multiracial/Other" covers people documented in two groups: Harris, Byron Donalds (×2), Wes Moore, Kevin Lincoln, Maxwell Frost, Adriano Espaillat, Ritchie Torres, Bobby Scott and Marilyn Strickland. You may prefer a primary group, for example by CBC membership.
- Trump has race null, because he never served in Congress and his article has no identity category. His priorOffice is also null, because the presidency has no category in the schema. Harris's priorOffice is "Congress"; her vice presidency is not a schema category.
- **Redistricted incumbents** are false under the strict "held THIS seat" rule. Barry Moore AL-1 (sitting for AL-2), Lauren Boebert CO-4 (CO-3), Lucy McBath GA-6 (GA-7) and Rich McCormick GA-7 (GA-6) were all sitting members on election day.
- Caucus pages mostly list *current* (119th, plus members-elect) membership. Blue Dog, New Dem, CPC, RSC and Main Street keep no former-member list, so members who left Congress in Jan 2025 (2024 retirees or losers) may be missing a caucus they belonged to in the 118th. The Problem Solvers and Freedom Caucus "former" sections are included without dates.
- The senate and governor `trumpEndorsed=false` values depend on the completeness of the Wikipedia list (50 false values). Mehmet Oz is coded veteran=true for his Turkish Army service, as the infobox records it.
- There are three namesake links that were rejected because the article was not tied to the race's state: Gerald Malloy VT-Sen 2024 (the article is the SC legislator), Kari Lerner FL-19, and David Robinson II SC-2. These fields are null.
- Some Wikipedia pages were rate-limited (HTTP 429) during fetching. All 747 eventually fetched; nothing was skipped.
