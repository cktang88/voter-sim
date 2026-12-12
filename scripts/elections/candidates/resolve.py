#!/usr/bin/env python3
"""Link each candidate to (a) a Wikipedia article title and (b) a bioguide id
(congress-legislators) when the person has served in Congress.

Usage: python3 -I resolve.py cands.json out.json
Wikipedia titles come from the links on the race's own Wikipedia page (the
page the race results were scraped from), matched by name inside the race's
section; members of Congress are additionally matched against
congress-legislators by name + state.
"""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa
import yaml

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from races import STATES  # noqa

ELECTION_DAY = {2022: "2022-11-08", 2023: "2023-11-07", 2024: "2024-11-05", 2025: "2025-11-04", 2026: "2026-11-03"}


def race_page(c):
    st = STATES[c["state"]][0]
    if c["office"] == "senate":
        sp = "special " if c["special"] else ""
        return f"{c['year']} United States Senate {sp}election in {st}"
    if c["office"] == "governor":
        return f"{c['year']} {st} gubernatorial election"
    if c["office"] == "house":
        return None  # handled separately (singular/plural)
    return None


def find_race_file(title):
    for d in RACE_DIRS + [WIKI_DIR]:
        p = os.path.join(d, fname(title))
        if os.path.exists(p):
            return p
    return fetch_wiki(title)


def house_page(c):
    st = STATES[c["state"]][0]
    for t in (f"2024 United States House of Representatives elections in {st}",
              f"2024 United States House of Representatives election in {st}"):
        for d in RACE_DIRS + [WIKI_DIR]:
            p = os.path.join(d, fname(t))
            if os.path.exists(p):
                return p
    for t in (f"2024 United States House of Representatives elections in {st}",
              f"2024 United States House of Representatives election in {st}"):
        p = fetch_wiki(t)
        if p:
            return p
    return None


_pages = {}


def page_html(p):
    if p not in _pages:
        with open(p, encoding="utf-8", errors="replace") as f:
            _pages[p] = f.read()
    return _pages[p]


def section_bounds(htm, district):
    """Return (start, end) of the 'District N' section, or whole page."""
    m = re.search(r'id="District_%d"' % int(district), htm)
    if not m:
        return 0, len(htm)
    n = re.search(r'id="District_\d+"', htm[m.end():])
    # sections may also end at a top-level h2 (e.g. "Notes")
    end = m.end() + n.start() if n else len(htm)
    return m.start(), end


BAD_TITLE = re.compile(r"(election|Party|party|district|Congress|caucus|Caucus|United States|primary|"
                       r"House of Representatives|Senate|Legislature|County|University|College|^\d)")


def match_links(htm, lo, hi, name):
    nk = name_key(name)
    ln = last_name(name)
    found = {}
    reds = set()
    for pos, title, text, red in anchors(htm[lo:hi]):
        if BAD_TITLE.search(title.split(" (")[0]):
            continue
        tk = name_key(text) if text else None
        ok = False
        if text and (text == name or tk == nk):
            ok = True
        elif tk and nk and tk[1] == nk[1] and tk[0][:1] == nk[0][:1] and len(name_tokens(text)) <= 4:
            # nickname / initial variants (e.g. "Dan Sullivan" vs "Dan S. Sullivan")
            ok = True
        if not ok:
            continue
        if red:
            reds.add(title.replace(" (page does not exist)", ""))
        else:
            found[title] = found.get(title, 0) + 1
    return found, reds


def load_legislators():
    out = []
    for f in ("legislators-current.yaml", "legislators-historical.yaml"):
        with open(os.path.join(DL_DIR, f)) as fh:
            for p in yaml.safe_load(fh):
                if not p.get("terms") or p["terms"][-1]["end"] < "2015-01-01":
                    continue
                out.append(p)
    return out


def leg_keys(p):
    n = p["name"]
    ks = set()
    firsts = [n.get("first"), n.get("nickname")]
    if n.get("middle") and n.get("first", "").endswith("."):
        firsts.append(n["middle"])
    for f in firsts:
        if f:
            k = name_key(f + " " + n["last"])
            if k:
                ks.add(k)
    if n.get("official_full"):
        k = name_key(n["official_full"])
        if k:
            ks.add(k)
    return ks


def main():
    cands = json.load(open(sys.argv[1]))
    legs = load_legislators()
    leg_by_wiki = {p["id"].get("wikipedia"): p for p in legs if p["id"].get("wikipedia")}
    res = {}
    for c in cands:
        r = dict(wiki=None, bioguide=None, how=[], red=False)
        name = c["name"]
        if c["office"] == "president":
            r["wiki"] = name
            r["how"].append("hard")
        else:
            p = house_page(c) if c["office"] == "house" else find_race_file(race_page(c))
            if not p:
                r["how"].append("no-race-page")
            else:
                htm = page_html(p)
                lo, hi = section_bounds(htm, c["dist"]) if c["office"] == "house" else (0, len(htm))
                found, reds = match_links(htm, lo, hi, name)
                if found:
                    # most-linked title wins
                    r["wiki"] = max(found.items(), key=lambda kv: kv[1])[0]
                    r["how"].append("race-page-link")
                    if len(found) > 1:
                        r["alts"] = sorted(found)
                elif reds:
                    r["red"] = True
                    r["how"].append("redlink")
        # congress-legislators: name + state, served before election day
        eday = ELECTION_DAY[c["year"]]
        nk = name_key(name)
        hits = []
        for p in legs:
            if nk not in leg_keys(p):
                continue
            if not any(t["state"] == c["state"] for t in p["terms"]):
                continue
            hits.append(p)
        if r["wiki"] and r["wiki"] in leg_by_wiki:
            lp = leg_by_wiki[r["wiki"]]
            r["bioguide"] = lp["id"]["bioguide"]
            r["how"].append("leg-by-wiki")
        if not r["bioguide"] and len(hits) == 1:
            r["bioguide"] = hits[0]["id"]["bioguide"]
            r["how"].append("leg-by-name")
            if not r["wiki"]:
                r["wiki"] = hits[0]["id"].get("wikipedia")
                r["how"].append("wiki-from-leg")
            elif hits[0]["id"].get("wikipedia") and hits[0]["id"]["wikipedia"] != r["wiki"]:
                # race page linked a redirect/variant; congress-legislators has the canonical title
                r["how"].append("wiki-replaced:" + r["wiki"])
                r["wiki"] = hits[0]["id"]["wikipedia"]
        elif len(hits) > 1 and not r["bioguide"]:
            r["how"].append("leg-ambiguous:" + ",".join(h["id"]["bioguide"] for h in hits))
        res[c["key"]] = r
    json.dump(res, open(sys.argv[2], "w"), indent=1)
    from collections import Counter
    print("wiki:", sum(1 for v in res.values() if v["wiki"]), "bioguide:", sum(1 for v in res.values() if v["bioguide"]),
          "red:", sum(1 for v in res.values() if v["red"]), "of", len(res))
    print(Counter(h.split(":")[0] for v in res.values() for h in v["how"]))


if __name__ == "__main__":
    main()
