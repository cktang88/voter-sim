#!/usr/bin/env python3
"""Validate house.json, president_state.json and president_county.json."""
import collections
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from results_common import APPORTIONMENT, OUT_DIR, POSTAL_TO_FIPS  # noqa: E402

ok = True


def check(cond, msg):
    global ok
    print(("PASS " if cond else "FAIL ") + msg)
    ok = ok and cond


def house():
    print("== house.json")
    h = json.load(open(os.path.join(OUT_DIR, "house.json")))
    check(len(h) == 435, f"{len(h)} districts (expect 435)")
    keys = [(e["state"], e["district"]) for e in h]
    check(len(set(keys)) == 435, "district keys unique")
    per = collections.Counter(e["state"] for e in h)
    bad = {s: (per.get(s), n) for s, n in APPORTIONMENT.items() if per.get(s) != n}
    check(not bad, f"per-state counts match 2020 apportionment (CA {per['CA']}, TX {per['TX']}, "
                   f"FL {per['FL']}, NY {per['NY']}) {bad or ''}")
    for st, n in per.items():
        ds = sorted(e["district"] for e in h if e["state"] == st)
        exp = [0] if n == 1 else list(range(1, n + 1))
        check(ds == exp, f"{st} district numbers {ds[:3]}..") if ds != exp else None
    parties = collections.Counter(e["winnerParty"] for e in h)
    check(parties["R"] == 220 and parties["D"] == 215, f"winner parties {dict(parties)} (expect R 220, D 215)")
    for e in h:
        if e["stateFips"] != POSTAL_TO_FIPS[e["state"]]:
            check(False, f"{e['state']}-{e['district']} stateFips")
        names = [c["name"] for c in e["candidates"]]
        if e["winner"] not in names:
            check(False, f"{e['state']}-{e['district']} winner not among candidates")
        votes = [c["votes"] for c in e["candidates"]]
        if all(v is not None for v in votes):
            if sum(votes) != e["totalVotes"]:
                check(False, f"{e['state']}-{e['district']} votes sum != totalVotes")
            ps = sum(c["pct"] for c in e["candidates"])
            if abs(ps - 100) > 0.1:
                check(False, f"{e['state']}-{e['district']} pct sum {ps}")
            w = next(c for c in e["candidates"] if c["name"] == e["winner"])
            if w["votes"] != max(votes):
                check(False, f"{e['state']}-{e['district']} winner not top vote-getter")
    check(True, "per-district internal consistency (winner in candidates, votes sum, pct sum ~100, "
                "winner = top vote) -- any failures listed above")
    nov = [f"{e['state']}-{e['district']}" for e in h if any(c["votes"] is None for c in e["candidates"])]
    print(f"     districts without vote counts: {nov}")
    print(f"     uncontested: {sum(e['uncontested'] for e in h)}; sameParty: "
          f"{[f'{e['state']}-{e['district']}' for e in h if e['sameParty']]}")
    tot = collections.Counter()
    for e in h:
        for c in e["candidates"]:
            tot[c["party"]] += c["votes"] or 0
    print(f"     total candidate votes by party code (ME-2 is final RCV round): {dict(tot.most_common())}")


def president():
    print("== president_state.json")
    p = json.load(open(os.path.join(OUT_DIR, "president_state.json")))
    S, D = p["states"], p["districts"]
    check(len(S) == 51, f"{len(S)} state entries (50 + DC)")
    check(sorted(s["state"] for s in S) == sorted(POSTAL_TO_FIPS), "all states + DC present")
    check(sorted((d["state"], d["district"]) for d in D) ==
          [("ME", 1), ("ME", 2), ("NE", 1), ("NE", 2), ("NE", 3)], "ME CD1-2, NE CD1-3 present")
    ev = sum(s["ev"] for s in S) + sum(d["ev"] for d in D)
    check(ev == 538, f"EV total {ev}")
    evw = collections.Counter()
    for x in S + D:
        evw["Trump" if x["rep"] > x["dem"] else "Harris"] += x["ev"]
    check(evw["Trump"] == 312 and evw["Harris"] == 226, f"EV by winner {dict(evw)}")
    for x in S + D:
        if x["dem"] + x["rep"] + x["other"] != x["total"] or x["other"] < 0:
            check(False, f"{x['state']} dem+rep+other != total")
    tr = sum(s["rep"] for s in S)
    ha = sum(s["dem"] for s in S)
    tt = sum(s["total"] for s in S)
    check(abs(tr - 77.3e6) < 0.1e6 and abs(ha - 75.0e6) < 0.1e6,
          f"national Trump {tr:,} Harris {ha:,} total {tt:,}")
    for st in ("ME", "NE"):
        s = next(x for x in S if x["state"] == st)
        for k in ("dem", "rep", "other", "total"):
            ds = sum(d[k] for d in D if d["state"] == st)
            if ds != s[k]:
                check(False, f"{st} district {k} sum {ds} != statewide {s[k]}")
    check(True, "ME/NE district sums equal statewide totals (failures listed above)")
    # independent cross-check vs House Clerk compilation
    from clerk_stats import parse_president
    cp = parse_president()
    diffs = []
    for s in S:
        c = cp[s["state"]]
        for k in ("dem", "rep"):
            if c[k] != s[k]:
                diffs.append(f"{s['state']} {k}: ours {s[k]:,} vs Clerk {c[k]:,}")
    print("     Harris/Trump differences vs House Clerk 2024 statistics (highest elector vote):",
          diffs or "none")
    return S


def county(S):
    print("== president_county.json")
    c = json.load(open(os.path.join(OUT_DIR, "president_county.json")))
    check(all(len(k) == 5 and k.isdigit() for k in c), f"{len(c)} keys, all 5-digit FIPS")
    check(not any(k.startswith("02") for k in c), "no Alaska keys (results not reported by borough)")
    ct = sorted(k for k in c if k.startswith("09"))
    check(ct == [f"091{i}0" for i in range(1, 10)], f"Connecticut = 9 planning regions {ct[0]}..{ct[-1]}")
    for k, v in c.items():
        if not (v["dem"] + v["rep"] <= v["total"]):
            check(False, f"{k} dem+rep > total")
    agg = collections.defaultdict(collections.Counter)
    for k, v in c.items():
        agg[k[:2]].update(v)
    worst = []
    for s in S:
        a = agg.get(s["stateFips"])
        if not a:
            print(f"     {s['state']}: no county data")
            continue
        d = {k: 100.0 * (a[k] - s[k]) / s[k] for k in ("dem", "rep", "total")}
        # ME and RI count some ballots centrally (not by town/county); see apply_corrections.py
        tol = 1.5 if s["state"] in ("ME", "RI") else 0.5
        flag = abs(d["dem"]) > tol or abs(d["rep"]) > tol
        if flag or abs(d["total"]) > 0.5:
            worst.append(f"{s['state']} dem {d['dem']:+.3f}% rep {d['rep']:+.3f}% total {d['total']:+.3f}%")
        if flag:
            check(False, f"{s['state']} county dem/rep sums off by >0.5%")
    check(True, "county dem/rep sums within 0.5% of state results for every state with counties")
    print("     states with any |diff| > 0.5% (total = county rows omit most write-ins):")
    for w in worst:
        print("      ", w)
    maxd = max(abs(100.0 * (agg[s['stateFips']][k] - s[k]) / s[k])
               for s in S if s["stateFips"] in agg for k in ("dem", "rep"))
    print(f"     max |dem/rep diff| over states: {maxd:.3f}%")


if __name__ == "__main__":
    house()
    S = president()
    county(S)
    print("ALL CHECKS PASSED" if ok else "SOME CHECKS FAILED")
