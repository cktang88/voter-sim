#!/usr/bin/env python3
"""Corrections from the independent audit (data/elections/audit_house_pres.md). Idempotent."""
import json, sys
D = sys.argv[1] if len(sys.argv) > 1 else "data/elections"

cty = json.load(open(f"{D}/president_county.json"))
# Statewide central-count ballots (e.g. UOCAVA) had been folded into the largest county; use town/precinct sums.
for fips, dem, rep in [("23005", 127971, 59964), ("44007", 150102, 112443)]:
    c = cty[fips]
    if c["dem"] != dem:
        c["total"] -= (c["dem"] - dem) + (c["rep"] - rep)
        c["dem"], c["rep"] = dem, rep
json.dump(cty, open(f"{D}/president_county.json", "w"), separators=(",", ":"))

house = json.load(open(f"{D}/house.json"))
for h in house:
    if h["state"] == "NY" and h["district"] == 21:
        # NY State Board of Elections certified results (as cited by Wikipedia); the Clerk's report shifts 517 votes R->D.
        for c in h["candidates"]:
            if c["name"].startswith("Elise") and c["votes"] != 216513:
                c["votes"] = 216513
            elif c["party"] == "D" and c["votes"] != 131930:
                c["votes"] = 131930
        tot = sum(c["votes"] for c in h["candidates"] if c["votes"])
        h["totalVotes"] = tot
        for c in h["candidates"]:
            if c["votes"]:
                c["pct"] = round(100 * c["votes"] / tot, 2)
        if "NYSBOE" not in h.get("notes", ""):
            h["notes"] = (h.get("notes", "") + " Votes corrected to NYSBOE certified results (audit).").strip()
    for c in h["candidates"]:
        if c["name"] == "Idaho Law - Carta Sierra":
            c["name"] = "Carta Sierra"
            if h.get("winner") == "Idaho Law - Carta Sierra":
                h["winner"] = "Carta Sierra"
json.dump(house, open(f"{D}/house.json", "w"), indent=1)
print("corrections applied")
