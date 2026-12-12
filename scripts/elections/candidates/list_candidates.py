#!/usr/bin/env python3
"""Enumerate the candidates that need attributes.

For each race: the top Democrat, the top Republican, and the top other-party
candidate (independent / minor party) when there is no Democrat or that
candidate outpolled the top Democrat.  In same-party House races (top-two
systems) both finalists are included.  "Others"/write-ins are skipped.

Writes JSON list of dicts to argv[1]:
  key, office, state, dist, year, name, party, winner, role
"""
import json, os, sys

ROOT = os.path.join(os.path.dirname(__file__), "..", "..", "..")
EL = os.path.join(ROOT, "data", "elections")
SKIP = {"O", "W"}


def load(n):
    with open(os.path.join(EL, n)) as f:
        return json.load(f)


def pick(cands):
    real = [c for c in cands if c["party"] not in SKIP and c.get("name")
            and not c["name"].lower().startswith(("others", "write-in", "write in"))]
    real.sort(key=lambda c: -(c.get("votes") or 0) if c.get("votes") is not None else -(c.get("pct") or 0))
    out = []
    d = next((c for c in real if c["party"] == "D"), None)
    r = next((c for c in real if c["party"] == "R"), None)
    i = next((c for c in real if c["party"] not in ("D", "R")), None)
    if d:
        out.append((d, "D"))
    if r:
        out.append((r, "R"))
    if i and (d is None or (i.get("votes") or 0) > (d.get("votes") or 0)):
        out.append((i, "I"))
    # same-party finalists (e.g. CA/WA top-two): include the runner-up too
    if real and len(real) >= 2:
        top2 = real[:2]
        if top2[0]["party"] == top2[1]["party"]:
            for c in top2:
                if all(c is not o for o, _ in out):
                    out.append((c, "same-party finalist"))
    return out


def main():
    rows = []

    def add(office, st, dist, year, race):
        for c, role in pick(race["candidates"]):
            key = f"{office}|{st}|{dist}|{year}|{c['name']}"
            rows.append(dict(key=key, office=office, state=st, dist=dist, year=year,
                             name=c["name"], party=c["party"], winner=(c["name"] == race.get("winner")),
                             role=role, special=race.get("special", False)))

    for r in load("senate.json"):
        add("senate", r["state"], str(r["class"]), r["year"], r)
    for r in load("governors.json"):
        add("governor", r["state"], "-", r["year"], r)
    for r in load("house.json"):
        add("house", r["state"], str(r["district"]), r["year"], r)
    rows.append(dict(key="president|US|-|2024|Kamala Harris", office="president", state="US", dist="-",
                     year=2024, name="Kamala Harris", party="D", winner=False, role="D", special=False))
    rows.append(dict(key="president|US|-|2024|Donald Trump", office="president", state="US", dist="-",
                     year=2024, name="Donald Trump", party="R", winner=True, role="R", special=False))
    keys = [x["key"] for x in rows]
    assert len(keys) == len(set(keys)), "duplicate keys"
    with open(sys.argv[1], "w") as f:
        json.dump(rows, f, indent=0)
    from collections import Counter
    print(len(rows), Counter(x["office"] for x in rows), Counter(x["role"] for x in rows))


if __name__ == "__main__":
    main()
