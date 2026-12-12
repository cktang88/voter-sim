#!/usr/bin/env python3
"""Build data/elections/president_state.json: 2024 presidential results by state
(50 + DC) plus Maine and Nebraska congressional districts.

Sources
  * States: FEC "Official 2024 Presidential General Election Results"
    (2024presgeresults.xlsx, Jan 16 2025; popular vote from state election
    offices, electoral votes from the certificates of vote).
  * ME/NE districts: Wikipedia "2024 United States presidential election in
    Maine" / "...in Nebraska", "By congressional district" tables (their sums
    are checked against the FEC statewide totals).
  * Cross-check: Wikipedia "2024 United States presidential election",
    "Results by state" table (states and ME/NE district rows).

other = total - dem - rep (third parties, write-ins and, for Nevada, the
"None of these candidates" line, which the FEC includes in the total).
"ev" for ME and NE in "states" is the 2 at-large electors only.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from results_common import (NAME_TO_POSTAL, OUT_DIR, POSTAL_TO_FIPS, RAW_DIR,  # noqa: E402
                            fetch, strip_tags, wiki)
from xlsx_read import read_xlsx  # noqa: E402

FEC_URL = "https://www.fec.gov/documents/5645/2024presgeresults.xlsx"
FEC_FILE = os.path.join(RAW_DIR, "2024presgeresults.xlsx")

# Electoral votes awarded by district (certificates of vote): ME-1 Harris,
# ME-2 Trump, NE-1 Trump, NE-2 Harris, NE-3 Trump.
DISTRICT_EV_WINNER = {("ME", 1): "dem", ("ME", 2): "rep", ("NE", 1): "rep",
                      ("NE", 2): "dem", ("NE", 3): "rep"}


# Virginia: the FEC sheet (Harris 2,333,778 / Trump 2,074,097 / total 4,503,288)
# disagrees with both the House Clerk's official-source compilation (Mar 2025)
# and Wikipedia, which agree with each other and with Virginia's certified
# canvass.  Use the Clerk figures (total = sum of all Clerk lines).
OVERRIDES = {
    "VA": {"dem": 2335395, "rep": 2075085, "total": 4505941,
           "notes": "FEC sheet has Harris 2,333,778 / Trump 2,074,097 / total 4,503,288; using "
                    "the House Clerk 2024 election statistics (= Wikipedia, certified canvass)."},
}


def num(s):
    s = strip_tags(s).replace(",", "").replace("−", "-").strip()
    return int(s) if re.fullmatch(r"-?\d+", s) else None


def table_rows(t):
    t = re.sub(r"data-mw='[^']*'", "", t)
    return [[strip_tags(c) for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", r, re.S)]
            for r in re.findall(r"<tr[^>]*>(.*?)</tr>", t, re.S)]


def district_results(state_name, st):
    s = open(wiki("2024_United_States_presidential_election_in_" + state_name), encoding="utf-8").read()
    i = s.find('id="By_congressional_district"')
    j = s.find("<table", i)
    rows = table_rows(s[j: s.find("</table>", j)])
    hdr = rows[0]
    first, second = hdr[1], hdr[2]  # candidate order differs between ME and NE
    out = []
    for r in rows[2:]:
        m = re.match(r"(\d)(st|nd|rd)", r[0])
        if not m:
            continue
        a, b, oth = num(r[1]), num(r[3]), num(r[5])
        vals = {first: a, second: b}
        dem, rep = vals["Harris"], vals["Trump"]
        out.append({"state": st, "district": int(m.group(1)), "ev": 1, "dem": dem, "rep": rep,
                    "other": oth, "total": dem + rep + oth})
    return out


def wiki_state_table():
    s = open(wiki("2024_United_States_presidential_election"), encoding="utf-8").read()
    i = s.find('id="Results_by_state"')
    for m in re.finditer(r"<table.*?</table>", s[i:i + 600000], re.S):
        rows = table_rows(m.group(0))
        if len(rows) > 50:
            res = {}
            for r in rows:
                if len(r) < 20:
                    continue
                name = re.sub(r"\s*[†\*]+$", "", r[0]).strip()
                res[name] = {"rep": num(r[1]), "dem": num(r[4]), "total": num(r[-1])}
            return res
    raise RuntimeError("results table not found")


def main():
    fetch(FEC_URL, FEC_FILE)
    sheet = read_xlsx(FEC_FILE)["OFFICIAL 2024 PRES GE RESULTS"]
    hdr = sheet[0]
    states, problems = [], []
    for r in sheet[1:]:
        if not r or r[0] not in POSTAL_TO_FIPS:
            continue
        d = dict(zip(hdr, r))
        st = d["STATE"]
        dem, rep, tot = d["HARRIS"], d["TRUMP"], d["TOTAL VOTES"]
        ev_total = d["ELECTORAL VOTES"]
        other = tot - dem - rep
        cand_sum = sum(v for k, v in d.items() if k not in ("STATE", "ELECTORAL VOTES",
                       "ELECTORAL VOTE: TRUMP (R)", "ELECTORAL VOTE: HARRIS (D)", "TOTAL VOTES")
                       and isinstance(v, (int, float)))
        if cand_sum != tot:
            problems.append(f"{st}: FEC candidate columns sum {cand_sum} != total {tot}")
        ev = 2 if st in ("ME", "NE") else ev_total
        winner = "rep" if rep > dem else "dem"
        evr = d["ELECTORAL VOTE: TRUMP (R)"] or 0
        evd = d["ELECTORAL VOTE: HARRIS (D)"] or 0
        if st not in ("ME", "NE") and (evr if winner == "rep" else evd) != ev_total:
            problems.append(f"{st}: EV allocation does not follow popular-vote winner")
        if st in OVERRIDES:
            o = OVERRIDES[st]
            dem, rep, tot = o["dem"], o["rep"], o["total"]
            other = tot - dem - rep
        entry = {"state": st, "stateFips": POSTAL_TO_FIPS[st], "ev": ev, "dem": dem, "rep": rep,
                 "other": other, "total": tot}
        if st in OVERRIDES:
            entry["notes"] = OVERRIDES[st]["notes"]
        if st == "NV":
            entry["notes"] = (f"other includes {d['NONE OF THESE CANDIDATES']:,} 'None of these "
                              "candidates' votes (counted in the FEC total).")
        states.append(entry)
        states[-1]["_evr"], states[-1]["_evd"] = evr, evd
    districts = district_results("Maine", "ME") + district_results("Nebraska", "NE")
    for dd in districts:
        w = DISTRICT_EV_WINNER[(dd["state"], dd["district"])]
        actual = "dem" if dd["dem"] > dd["rep"] else "rep"
        if w != actual:
            problems.append(f"{dd['state']}-{dd['district']}: district EV winner mismatch")
    # district sums vs FEC statewide
    for st in ("ME", "NE"):
        s = next(x for x in states if x["state"] == st)
        for k in ("dem", "rep", "other", "total"):
            ds = sum(x[k] for x in districts if x["state"] == st)
            if ds != s[k]:
                problems.append(f"{st}: district {k} sum {ds} != FEC {s[k]}")
        evr = s["_evr"] - (2 if s["rep"] > s["dem"] else 0)
        evd = s["_evd"] - (2 if s["dem"] > s["rep"] else 0)
        dr = sum(1 for x in districts if x["state"] == st and x["rep"] > x["dem"])
        ddm = sum(1 for x in districts if x["state"] == st and x["dem"] > x["rep"])
        if (evr, evd) != (dr, ddm):
            problems.append(f"{st}: FEC district EVs R{evr}/D{evd} vs computed R{dr}/D{ddm}")
    # cross-check vs Wikipedia national table
    wt = wiki_state_table()
    inv = {v: k for k, v in NAME_TO_POSTAL.items()}
    for s in states:
        name = "D.C." if s["state"] == "DC" else inv[s["state"]]
        w = wt.get(name)
        if not w:
            problems.append(f"{s['state']}: not in Wikipedia table")
            continue
        for k in ("dem", "rep", "total"):
            if w[k] != s[k]:
                problems.append(f"{s['state']}: {k} FEC {s[k]} vs Wikipedia {w[k]}")
    for dd in districts:
        cands = [k for k in wt if k.startswith(f"{dd['state']}-{dd['district']}")]
        if not cands:
            problems.append(f"{dd['state']}-{dd['district']}: no Wikipedia national-table row")
            continue
        w = wt[cands[0]]
        for k in ("dem", "rep", "total"):
            if w[k] != dd[k]:
                problems.append(f"{dd['state']}-{dd['district']}: {k} {dd[k]} vs Wikipedia national table {w[k]} ({cands[0]})")
    for s in states:
        s.pop("_evr")
        s.pop("_evd")
    states.sort(key=lambda x: x["stateFips"])
    out = {"year": 2024,
           "source": "States: FEC Official 2024 Presidential General Election Results "
                     "(2024presgeresults.xlsx, 2025-01-16). ME/NE districts: Wikipedia state "
                     "pages (sums equal FEC statewide totals).",
           "states": states, "districts": districts}
    with open(os.path.join(OUT_DIR, "president_state.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1)
        f.write("\n")
    print(f"wrote {len(states)} states, {len(districts)} districts")
    for p in problems:
        print("CHECK:", p)


if __name__ == "__main__":
    main()
