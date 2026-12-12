#!/usr/bin/env python3
"""Parse the Sentencing Project's "Locked Out 2024" state tables (Uggen, Larson, Shannon, Stewart & Hauf,
Oct. 2024: Tables 2-6: all / Black / Latino / men / women disenfranchised by status) from the report's text
(pdftotext -layout), and write data/research/felony/locked_out_2024.json:
  {table: {stateFips: [prison, parole, felony probation, jail, post-sentence]}}
usage: python3 -I scripts/census/felony_tables.py <lo.txt> <out.json>
"""
import json, re, sys

FIPS = {"Alabama": "01", "Alaska": "02", "Arizona": "04", "Arkansas": "05", "California": "06", "Colorado": "08", "Connecticut": "09",
        "Delaware": "10", "District of Columbia": "11", "Florida": "12", "Georgia": "13", "Hawaii": "15", "Idaho": "16", "Illinois": "17",
        "Indiana": "18", "Iowa": "19", "Kansas": "20", "Kentucky": "21", "Louisiana": "22", "Maine": "23", "Maryland": "24",
        "Massachusetts": "25", "Michigan": "26", "Minnesota": "27", "Mississippi": "28", "Missouri": "29", "Montana": "30",
        "Nebraska": "31", "Nevada": "32", "New Hampshire": "33", "New Jersey": "34", "New Mexico": "35", "New York": "36",
        "North Carolina": "37", "North Dakota": "38", "Ohio": "39", "Oklahoma": "40", "Oregon": "41", "Pennsylvania": "42",
        "Rhode Island": "44", "South Carolina": "45", "South Dakota": "46", "Tennessee": "47", "Texas": "48", "Utah": "49",
        "Vermont": "50", "Virginia": "51", "Washington": "53", "West Virginia": "54", "Wisconsin": "55", "Wyoming": "56"}
COLS = ["prison", "parole", "probation", "jail", "post"]
lines = open(sys.argv[1]).read().split("\n")
out = {}
for tno, key in [(2, "all"), (3, "black"), (4, "latino"), (5, "men"), (6, "women")]:
    start = next(i for i, l in enumerate(lines) if f"Table {tno}. Estimates" in l)
    hdr = next(i for i in range(start, start + 8) if "Prison" in lines[i])
    h = lines[hdr]
    # column centres from the header row (numbers are right-aligned under each heading)
    names = ["Prison", "Parole", "Fel. Prob.", "Jail", "Post"]
    ends = [h.index(n) + len(n) for n in names]
    tot_end = h.index("Total") + len("Total")
    res = {}
    for l in lines[hdr + 1: hdr + 80]:
        m = re.match(r"^([A-Z][A-Za-z .]+?)\s{2,}", l)
        if not m:
            continue
        st = m.group(1).strip()
        if st == "Total":
            break
        if st not in FIPS:
            continue
        nums = [(mm.end(), int(mm.group().replace(",", ""))) for mm in re.finditer(r"\d[\d,]*(?:\.\d+)?", l[m.end():]) if "." not in mm.group()]
        nums = [(e + m.end(), v) for e, v in nums]
        row = [0] * 5
        for e, v in nums:
            if e > tot_end + 3:
                break  # total, eligible population, %
            k = min(range(5), key=lambda j: abs(ends[j] - e))
            row[k] = v
        # the row total lands nearest the "Post" column too: post-sentence = total - the other columns
        tot = [v for e, v in nums if abs(e - tot_end) <= 4]
        if tot:
            row[4] = max(0, tot[0] - sum(row[:4]))  # (rounding in the report can leave -1)
        if row[4] < 0:
            print("bad row", key, st, row)
        res[FIPS[st]] = row
    out[key] = res
    print(key, len(res), [sum(r[j] for r in res.values()) for j in range(5)])
out["source"] = "The Sentencing Project, Locked Out 2024: Four Million Denied Voting Rights Due to a Felony Conviction (Oct. 2024), Tables 2-6"
out["columns"] = COLS
json.dump(out, open(sys.argv[2], "w"), indent=0)
