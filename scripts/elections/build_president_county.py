#!/usr/bin/env python3
"""Build data/elections/president_county.json: 2024 presidential results by
county, keyed by 5-digit FIPS in the Census 2024 county geography.

Source: tonmcg/US_County_Level_Election_Results_08-24,
  2024_US_County_Level_Presidential_Results.csv
Geography reference: Census 2024 Gazetteer counties file.

Geography handling (see report printed at the end):
  * Connecticut: the source already reports the 9 planning regions
    (09110-09190), matching the 2024 Census geography -> kept as is.
  * Alaska: the source reports State House districts under pseudo-FIPS
    02001-02040 (some collide with real borough codes, e.g. 02020 = Anchorage),
    and those rows contain only Trump+Harris votes. Alaska does not report
    presidential results by borough -> all Alaska rows are omitted.
  * District of Columbia: the source reports 8 wards under pseudo-FIPS
    11001-11008 -> summed into the single county-equivalent 11001.
  * Oregon: source county rows are ~1% short of the certified totals ->
    replaced with Wikipedia's county table (sums verified).
  * Kalawao County, HI (15005) has no row (its votes are reported with Maui,
    15009) -> absent from the output.
"""
import csv
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from results_common import OUT_DIR, RAW_DIR, fetch  # noqa: E402

SRC_URL = ("https://raw.githubusercontent.com/tonmcg/US_County_Level_Election_Results_08-24/"
           "master/2024_US_County_Level_Presidential_Results.csv")
SRC = os.path.join(RAW_DIR, "county2024.csv")
GAZ_URL = ("https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/"
           "2024_Gaz_counties_national.zip")
GAZ_ZIP = os.path.join(RAW_DIR, "gaz2024.zip")


def load_gazetteer():
    import io
    import zipfile
    fetch(GAZ_URL, GAZ_ZIP)
    z = zipfile.ZipFile(GAZ_ZIP)
    name = [n for n in z.namelist() if n.endswith(".txt")][0]
    rows = csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8"), delimiter="\t")
    out = {}
    for r in rows:
        r = {k.strip(): (v or "").strip() for k, v in r.items()}
        if r["USPS"] == "PR":
            continue
        out[r["GEOID"]] = (r["USPS"], r["NAME"])
    return out


# States whose source county rows are incomplete (sum of county Harris/Trump
# votes is short of the certified statewide totals): replace them with the
# "By county" table of the Wikipedia state page, whose totals are checked to
# equal the statewide results in president_state.json.
WIKI_REPLACE = {"OR": "Oregon"}


def wiki_counties(st, state_name, gaz):
    import re
    from results_common import strip_tags, wiki
    s = open(wiki("2024_United_States_presidential_election_in_" + state_name), encoding="utf-8").read()
    s = re.sub(r"data-mw='[^']*'", "", s)
    i = s.find('id="By_county"')
    j = s.find("<table", i)
    t = s[j: s.find("</table>", j)]
    rows = [[strip_tags(c) for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", r, re.S)]
            for r in re.findall(r"<tr[^>]*>(.*?)</tr>", t, re.S)]
    hdr = rows[0]
    assert "Harris" in hdr[1] and "Trump" in hdr[2], hdr
    byname = {v[1].replace(" County", ""): k for k, v in gaz.items() if v[0] == st}
    out = {}
    for r in rows[2:]:
        if r[0] == "Totals":
            continue
        n = lambda x: int(x.replace(",", ""))
        out[byname[r[0]]] = {"dem": n(r[1]), "rep": n(r[3]), "total": n(r[-1])}
    assert len(out) == len(byname), (len(out), len(byname))
    return out


def main():
    fetch(SRC_URL, SRC)
    gaz = load_gazetteer()
    out, report = {}, []
    dc = {"dem": 0, "rep": 0, "total": 0}
    dropped_ak = 0
    for r in csv.DictReader(open(SRC, encoding="utf-8")):
        f = r["county_fips"].zfill(5)
        vals = {"dem": int(r["votes_dem"]), "rep": int(r["votes_gop"]), "total": int(r["total_votes"])}
        if f.startswith("02"):
            dropped_ak += 1
            continue
        if f.startswith("11"):
            for k in dc:
                dc[k] += vals[k]
            continue
        if f in out:
            raise ValueError(f"duplicate FIPS {f}")
        out[f] = vals
    out["11001"] = dc
    pres = json.load(open(os.path.join(OUT_DIR, "president_state.json")))
    for st, name in WIKI_REPLACE.items():
        repl = wiki_counties(st, name, gaz)
        sv = next(x for x in pres["states"] if x["state"] == st)
        for k in ("dem", "rep", "total"):
            tot = sum(v[k] for v in repl.values())
            if tot != sv[k]:
                raise ValueError(f"{st} Wikipedia county {k} sum {tot} != state {sv[k]}")
        fips = [f for f in out if gaz.get(f, ("",))[0] == st]
        for f in fips:
            del out[f]
        out.update(repl)
        report.append(f"{st}: source county rows were incomplete (Harris/Trump ~1% short of "
                      f"certified totals); replaced all {len(repl)} counties with Wikipedia "
                      f"'By county' table (sums equal statewide totals exactly).")
    report.append(f"Alaska: dropped {dropped_ak} State House district rows (pseudo-FIPS 02001-02040).")
    report.append("DC: 8 ward rows summed into 11001.")
    extra = sorted(set(out) - set(gaz))
    missing = sorted(k for k in set(gaz) - set(out))
    if extra:
        report.append(f"FIPS in output but not in 2024 gazetteer: {extra}")
    miss_non_ak = [(k, gaz[k][1]) for k in missing if not k.startswith("02")]
    report.append(f"2024 counties without results: {len(missing)} "
                  f"({sum(k.startswith('02') for k in missing)} Alaska boroughs/census areas, "
                  f"others: {miss_non_ak})")
    out = dict(sorted(out.items()))
    with open(os.path.join(OUT_DIR, "president_county.json"), "w", encoding="utf-8") as fh:
        json.dump(out, fh, separators=(",", ":"))
        fh.write("\n")
    print(f"wrote {len(out)} counties")
    for line in report:
        print("NOTE:", line)


if __name__ == "__main__":
    main()
