#!/usr/bin/env python3
"""Print the coverage table (markdown) for candidates.json.
Usage: python3 coverage.py cands.json candidates.json"""
import json, sys
from collections import Counter

cands = {c["key"]: c for c in json.load(open(sys.argv[1]))}
data = json.load(open(sys.argv[2]))
FIELDS = ["gender", "birthYear", "race", "incumbent", "veteran", "nominate", "caucuses", "trumpEndorsed", "priorOffice"]

print("| Office | Group | N | " + " | ".join(FIELDS) + " |")
print("|---|---|---:|" + "---:|" * len(FIELDS))
for office in ["president", "senate", "governor", "house"]:
    for grp, test in (("winners", True), ("losers", False)):
        keys = [k for k in data if cands[k]["office"] == office and cands[k]["winner"] == test]
        if not keys:
            continue
        cells = []
        for f in FIELDS:
            if f == "caucuses":
                n = sum(1 for k in keys if data[k]["caucuses"])
                cells.append(f"{n} (≥1)")
            elif f == "trumpEndorsed":
                reps = [k for k in keys if cands[k]["party"] == "R"]
                n = sum(1 for k in reps if data[k][f] is not None)
                cells.append(f"{n}/{len(reps)} R")
            else:
                cells.append(str(sum(1 for k in keys if data[k][f] is not None)))
        print(f"| {office} | {grp} | {len(keys)} | " + " | ".join(cells) + " |")

print()
print("Value distributions (all candidates):")
print()
for f in ["gender", "race", "incumbent", "veteran", "trumpEndorsed", "priorOffice"]:
    c = Counter(repr(v[f]) for v in data.values())
    print(f"- {f}: " + ", ".join(f"{k} {n}" for k, n in c.most_common()))
c = Counter(x for v in data.values() for x in v["caucuses"])
print("- caucuses: " + ", ".join(f"{k} {n}" for k, n in c.most_common()))
