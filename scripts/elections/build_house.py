#!/usr/bin/env python3
"""Build data/elections/house.json: 2024 U.S. House general election results
for the 435 districts of the 119th Congress.

Sources
  * Votes (primary): Office of the Clerk, U.S. House, "Statistics of the
    Presidential and Congressional Election of November 5, 2024" (compiled
    from official state sources, published March 10, 2025) -- see clerk_stats.py.
  * Cross-check: Wikipedia "2024 United States House of Representatives
    elections" (per-district candidates, percentages and winner check marks;
    also the ranked-choice final round for Alaska).

pct = candidate votes / (all candidate votes incl. write-ins/scattering),
blank/void/over/under votes and RCV "continuing/exhausted" ballots excluded.
"""
import difflib
import json
import os
import re
import sys
import unicodedata

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from results_common import (NAME_TO_POSTAL, OUT_DIR, POSTAL_TO_FIPS,  # noqa: E402
                            party_code, strip_tags, wiki)
from clerk_stats import parse_house  # noqa: E402

MAIN = "2024_United_States_House_of_Representatives_elections"

# District-specific notes, verified by hand against the sources.
MANUAL_NOTES = {
    ("AK", 0): "Alaska uses a top-four primary and ranked-choice general. Votes are first-round "
               "(Clerk). Begich led the first round and won the instant runoff "
               "(Wikipedia final round: Begich 51.2%, Peltola 48.8%).",
    ("ME", 2): "Ranked-choice voting: an instant-runoff tabulation was run. Votes/pct are the "
               "final RCV round as reported by the Clerk (391,596 continuing ballots; 11,340 "
               "exhausted ballots excluded). First-round counts are not in this file.",
    ("FL", 20): "Unopposed; under Florida law unopposed candidates are not printed on the "
                "ballot, so no votes were tabulated.",
    ("OK", 3): "Unopposed; under Oklahoma law unopposed candidates are not printed on the "
               "ballot, so no votes were tabulated.",
}


def norm(name):
    n = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    n = re.sub(r"\(.*?\)|\".*?\"", " ", n)
    n = re.sub(r"[^a-z ]", " ", n)
    return [t for t in n.split() if t not in ("jr", "sr", "ii", "iii", "iv")]


def same_person(a, b):
    ta, tb = norm(a), norm(b)
    if not ta or not tb:
        return False
    if ta[-1] == tb[-1]:
        return True
    if difflib.SequenceMatcher(None, ta[-1], tb[-1]).ratio() >= 0.8:
        return True
    # compound / reordered names: any shared token longer than 3 letters
    return bool({t for t in ta if len(t) > 3} & {t for t in tb if len(t) > 3})


def match_score(a, b):
    """0 if a and b are not plausibly the same person, else a similarity score."""
    if not same_person(a, b):
        return 0.0
    ta, tb = norm(a), norm(b)
    sc = difflib.SequenceMatcher(None, " ".join(ta), " ".join(tb)).ratio()
    if ta[-1] == tb[-1]:
        sc += 1.0
    if ta[0] == tb[0] or ta[0][0] == tb[0][0]:
        sc += 1.0
    return sc


def best_match(name, pool):
    scored = sorted(((match_score(name, x["name"]), i) for i, x in enumerate(pool)), reverse=True)
    if not scored or scored[0][0] < 1.5:
        return None
    return pool[scored[0][1]]


def parse_main():
    """Per-district rows from the national Wikipedia page."""
    s = open(wiki(MAIN), encoding="utf-8").read()
    body = s[s.find('id="Alabama"'): s.find('id="See_also"')]
    pat = re.compile(r'<th[^>]*>\s*<span data-sort-value="([^"]+?)\xa0!"')
    ms = list(pat.finditer(body))
    res = {}
    for a, b in zip(ms, ms[1:] + [None]):
        key = a.group(1)
        m = re.match(r"(.+?)(\d\d|AL)$", key)
        sname, dnum = m.group(1), m.group(2)
        if sname not in NAME_TO_POSTAL or sname == "District of Columbia":
            continue  # territories / DC delegate
        st = NAME_TO_POSTAL[sname]
        dist = 0 if dnum == "AL" else int(dnum)
        chunk = body[a.end(): b.start() if b else len(body)]
        tr_end = chunk.find("</tr>")
        cell = chunk[chunk.rfind("<td", 0, tr_end): tr_end]  # last cell of first row
        lis = re.findall(r"<li[^>]*>(.*?)</li>", cell, re.S) or [cell]
        rounds = [[]]
        for li in lis:
            txt = strip_tags(li).replace("▌", "").strip()
            txt = re.sub(r"^Others\s+", "", txt)
            if txt.endswith(":"):
                if rounds[-1]:
                    rounds.append([])
                continue
            check = "Green_check" in li or "Orange_check" in li
            mm = re.match(r"^(.*?)\s*\(([^)]*)\)\s*([0-9.]+)?%?\s*(.*)$", txt)
            if not mm:
                raise ValueError(f"unparsed candidate {key}: {txt!r}")
            name, party, pct, _ = mm.groups()
            rounds[-1].append({"name": name.strip(), "partyName": party.strip(),
                               "pct": float(pct) if pct else None, "check": check})
        res[(st, dist)] = rounds
    return res


def main():
    clerk = parse_house()
    wikirows = parse_main()
    problems, out = [], []
    assert set(clerk) == set(wikirows), set(clerk) ^ set(wikirows)
    for key in sorted(clerk, key=lambda k: (POSTAL_TO_FIPS[k[0]], k[1])):
        st, dist = key
        c = clerk[key]
        rounds = wikirows[key]
        notes = []
        cands = [dict(x) for x in c["cands"]]
        if c["scatter"]:
            cands.append({"name": "Write-ins/scattering", "partyName": "Write-in", "party": "W",
                          "votes": c["scatter"]})
        unopp_no_ballot = "unopposed-not-on-ballot" in c["flags"]
        total = None if unopp_no_ballot else sum(x["votes"] for x in cands)
        for x in cands:
            if unopp_no_ballot:
                x["pct"] = 100.0 if len(cands) == 1 else None
            else:
                x["pct"] = round(100.0 * x["votes"] / total, 2) if total else None
        cands.sort(key=lambda x: (x["name"] == "Write-ins/scattering", -(x["votes"] or 0)))
        cands = [{"name": x["name"], "party": x["party"], "partyName": x["partyName"],
                  "pct": x["pct"], "votes": x["votes"],
                  **({"ballotLines": x["lines"]} if x.get("lines") else {})} for x in cands]
        named = [x for x in cands if x["name"] != "Write-ins/scattering"]
        on_ballot = [x for x in named if x["party"] != "W"]
        top = named[0]
        # --- winner: Clerk top vote-getter, verified against Wikipedia check mark
        final = rounds[-1]
        wk = [x for x in final if x["check"]]
        if len(wk) != 1:
            problems.append(f"{st}-{dist}: Wikipedia shows {len(wk)} winners")
        elif best_match(wk[0]["name"], named) is not top:
            problems.append(f"{st}-{dist}: Clerk top '{top['name']}' != Wikipedia winner '{wk[0]['name']}'")
        if wk:
            wk_party = party_code(wk[0]["partyName"])
            if wk_party != top["party"]:
                problems.append(f"{st}-{dist}: winner party Clerk {top['party']} ({top['partyName']}) "
                                f"vs Wikipedia {wk[0]['partyName']}")
        # --- percent cross-check against Wikipedia first round
        for w in rounds[0]:
            mc = [m for m in [best_match(w["name"], named)] if m is not None]
            if not mc:
                problems.append(f"{st}-{dist}: Wikipedia candidate '{w['name']}' ({w['partyName']}, "
                                f"{w['pct']}%) not in Clerk results")
                continue
            if w["pct"] is not None and mc[0]["pct"] is not None and key != ("ME", 2):
                d = abs(w["pct"] - mc[0]["pct"])
                if d > 1.0:
                    problems.append(f"{st}-{dist}: pct differs for {mc[0]['name']}: Clerk "
                                    f"{mc[0]['pct']} vs Wikipedia {w['pct']}")
        for x in on_ballot:
            if best_match(x["name"], rounds[0]) is None and (x["pct"] or 0) >= 1.0:
                problems.append(f"{st}-{dist}: Clerk candidate '{x['name']}' ({x['pct']}%) "
                                f"missing from Wikipedia national table")
        uncontested = len(on_ballot) == 1
        same_party = len(on_ballot) >= 2 and on_ballot[0]["party"] == on_ballot[1]["party"]
        if uncontested and not unopp_no_ballot:
            notes.append("Only one candidate on the general-election ballot"
                         + (" (other votes are write-ins)." if len(cands) > 1 else "."))
        if same_party:
            notes.append("Top two candidates are of the same party "
                         f"({on_ballot[0]['partyName']}).")
        if any(x.get("ballotLines") for x in cands):
            notes.append("Fusion voting: candidate votes are summed across ballot lines "
                         "(see ballotLines).")
        if st == "LA":
            notes.append("Louisiana Nov 5 open (jungle) election; the winner exceeded 50%, "
                         "so no December runoff.")
            if top["pct"] is None or top["pct"] <= 50:
                problems.append(f"{st}-{dist}: LA winner <= 50% (runoff needed?)")
        if key in MANUAL_NOTES:
            notes.append(MANUAL_NOTES[key])
        out.append({
            "state": st, "stateFips": POSTAL_TO_FIPS[st], "district": dist, "year": 2024,
            "candidates": cands,
            "winner": top["name"], "winnerParty": top["party"],
            "uncontested": uncontested, "sameParty": same_party,
            "totalVotes": total,
            **({"excludedBallots": c["excluded"]} if c["excluded"] else {}),
            "notes": " ".join(notes),
        })
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "house.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print(f"wrote {len(out)} districts to {os.path.join(OUT_DIR, 'house.json')}")
    for p in problems:
        print("CHECK:", p)


if __name__ == "__main__":
    main()
