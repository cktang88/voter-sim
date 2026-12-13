#!/usr/bin/env python3
"""Extra politician attributes for the "Group winners by" menu -> data/elections/candidates_extra.json.

  religion      Pew Research Center, "Faith on the Hill" 2025: religious affiliation of members of the 119th
                Congress (from CQ Roll Call's survey of members). Members of the 119th only.
  congressYears years served in the U.S. House or Senate before the race's election day
                (unitedstates/congress-legislators terms)
  lawDegree     law degree (J.D. / LL.B. / law school) in the Wikipedia infobox's education fields
  receipts      total campaign receipts in the race's two-year FEC cycle (FEC all-candidates file weballYY);
  selfFunded    candidate contributions + loans to their own campaign, same file. Federal races only.
  lgbtq         on Wikipedia's "List of LGBTQ members of the United States Congress"
  objector2021  voted for at least one objection to counting the 2020 electoral votes on Jan. 6-7, 2021
                (House Clerk roll calls 10 & 11, Senate votes 117-1-1 & 2); null if not in Congress then

usage: python3 -I scripts/elections/candidates/enrich.py <cands.json> <resolved.json> <out.json>
(sources in data/research/politicians/ and $CAND_SCRATCH: dl/legislators-*.yaml, wiki/*.html)
"""
import html, json, os, re, sys
import xml.etree.ElementTree as ET
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import DL_DIR, WIKI_DIR, fname  # noqa
import yaml

R = "data/research/politicians"
cands = json.load(open(sys.argv[1]))
resolved = json.load(open(sys.argv[2]))
ELECTION_DAY = {2022: "2022-11-08", 2023: "2023-11-07", 2024: "2024-11-05", 2025: "2025-11-04", 2026: "2026-11-03"}

leg = {}
for f in ("legislators-current.yaml", "legislators-historical.yaml"):
    for p in yaml.safe_load(open(os.path.join(DL_DIR, f))):
        leg[p["id"]["bioguide"]] = p
by_lis = {p["id"].get("lis"): b for b, p in leg.items() if p["id"].get("lis")}

# ---- Pew Faith on the Hill (119th Congress): state, district/"Senator", name, party, status, family
pew = {}
for line in open(f"{R}/faith.txt"):
    m = re.match(r"^([A-Z]{2})\s+(Senator|AL|\d+)\s+(.+?)\s{2,}([RDI])\s+(Continuing|Freshman)\s+(.+?)\s*$", line)
    if m:
        st, d, name, party, _, fam = m.groups()
        pew.setdefault((st, "S" if d == "Senator" else ("1" if d == "AL" else str(int(d)))), []).append((name, fam))
print("pew members", sum(len(v) for v in pew.values()))
FAMILY = [  # Pew family -> grouping category
    ("Catholic", "Catholic"), ("Mormon", "Latter-day Saint"), ("Jewish", "Jewish"), ("Orthodox", "Orthodox Christian"),
    ("Muslim", "Muslim"), ("Hindu", "Hindu"), ("Buddhist", "Buddhist"), ("Unaffiliated", "Unaffiliated / none"),
    ("Humanist", "Unaffiliated / none"), ("Don't know/refused", "Didn't say"), ("Christian Scientist", "Other Christian"),
    ("Unitarian", "Other / Unitarian"),
]


def pew_family(fam):
    for k, v in FAMILY:
        if k.lower() in fam.lower():
            return v
    return "Protestant" if fam else None


def last(name):
    n = re.sub(r",? (Jr\.|Sr\.|III|II|IV)$", "", name.strip())
    return re.sub(r"[^a-z]", "", n.split()[-1].lower())


# ---- FEC all-candidates files
fec = {}
for yy in ("22", "24", "26"):
    for line in open(f"{R}/weball{yy}.txt", encoding="latin-1"):
        f = line.rstrip("\n").split("|")
        cid, name, party, receipts = f[0], f[1], f[4], float(f[5] or 0)
        self_ = float(f[11] or 0) + float(f[12] or 0)
        office, st, dist = cid[0], f[18], f[19]
        fec.setdefault((int("20" + yy), office, st if office != "P" else "US", dist if office == "H" else ""), []).append(
            (name, party, receipts, self_))

# ---- Jan 6, 2021 objections
objectors = set()
for r in ("roll010.xml", "roll011.xml"):
    for rv in ET.parse(f"{R}/{r}").getroot().iter("recorded-vote"):
        if rv.find("vote").text == "Yea":
            objectors.add(rv.find("legislator").get("name-id"))
for s in ("sen00001.xml", "sen00002.xml"):
    for m in ET.parse(f"{R}/{s}").getroot().iter("member"):
        if m.find("vote_cast").text == "Yea":
            objectors.add(by_lis[m.find("lis_member_id").text])
print("objectors", len(objectors))


def in_congress_on(b, day):
    return any(t["start"] <= day <= t["end"] for t in leg.get(b, {}).get("terms", []))


# ---- LGBTQ list: article titles linked from the list's tables
lg = open(f"{R}/lgbtq_members.html", encoding="utf-8", errors="replace").read()
tables = " ".join(re.findall(r'<table class="wikitable.*?</table>', lg, re.S))
lgbt_titles = {html.unescape(t).replace("_", " ") for t in re.findall(r'href="(?:https://en\.wikipedia\.org)?/wiki/([^"#:]+)"', tables)}
lgbt_titles = {re.sub(r"%([0-9A-F]{2})", lambda m: chr(int(m.group(1), 16)), t) for t in lgbt_titles}
print("lgbtq titles", len(lgbt_titles))


def infobox(title):
    if not title:
        return None
    p = os.path.join(WIKI_DIR, fname(title))
    if not os.path.exists(p):
        return None
    t = open(p, encoding="utf-8", errors="replace").read()
    m = re.search(r'<table class="infobox[^"]*".*?</table>', t, re.S)
    if not m:
        return {}
    rows = re.findall(r"<th[^>]*>(.*?)</th>\s*<td[^>]*>(.*?)</td>", m.group(), re.S)
    return {re.sub("<[^>]+>", "", k).strip(): html.unescape(re.sub("<[^>]+>", " ", v)) for k, v in rows}


out, stats = {}, {"religion": 0, "years": 0, "law": 0, "fec": 0}
for c in cands:
    key, r = c["key"], resolved.get(c["key"], {})
    b, wiki = r.get("bioguide"), r.get("wiki")
    day = ELECTION_DAY[c["year"]]
    e = {}
    # religion: only members of the 119th Congress
    if b:
        p = leg.get(b, {})
        t = [x for x in p.get("terms", []) if x["start"] <= "2025-01-10" <= x["end"]]  # seated in the 119th
        if t:
            tt = t[0]
            k = (tt["state"], "S" if tt["type"] == "sen" else str(max(1, tt.get("district", 1))))
            names = pew.get(k, [])
            hit = [fam for nm, fam in names if last(nm) == last(p["name"].get("last", ""))] or ([names[0][1]] if len(names) == 1 else [])
            if hit:
                e["religion"] = pew_family(hit[0]); stats["religion"] += 1
    # years in Congress before election day
    if b:
        yrs = 0.0
        for x in leg.get(b, {}).get("terms", []):
            if x["start"] < day:
                end = min(x["end"], day)
                yrs += (int(end[:4]) - int(x["start"][:4])) + (int(end[5:7]) - int(x["start"][5:7])) / 12
        e["congressYears"] = round(yrs, 1); stats["years"] += 1
    else:
        e["congressYears"] = 0.0
    # law degree
    ib = infobox(wiki)
    if ib is not None:
        ed = " ".join(v for k, v in ib.items() if k in ("Education", "Alma mater"))
        if ed.strip():
            e["lawDegree"] = bool(re.search(r"\bJ\.?\s?D\.?\b|Law School|School of Law|College of Law|Law Center|LL\.?\s?B|LL\.?\s?M|Juris Doctor", ed))
            stats["law"] += e["lawDegree"]
    # FEC
    # Presidential candidates are left out: FEC's 2024 summary files list Trump's linked committee at
    # $29k (the main campaign's money sits in committees not linked to his candidate ID in those files).
    if c["office"] in ("house", "senate"):
        o = {"house": "H", "senate": "S"}[c["office"]]
        k = (c["year"], o, c["state"] if o != "P" else "US", ("00" if c["dist"] in ("0", "AL") else f"{int(c['dist']):02d}") if o == "H" else "")
        cl = last(c["name"])

        def same(fec_name):  # FEC: "SURNAME, GIVEN"; surname may be compound ("VAN DREW", "OCASIO-CORTEZ")
            fs = re.sub(r"[^a-z]", "", fec_name.split(",")[0].lower())
            return bool(cl) and (fs == cl or fs.endswith(cl) or cl.endswith(fs))
        pool = [x for x in fec.get(k, []) if same(x[0])]
        if len(pool) > 1:
            pool = sorted(pool, key=lambda x: -x[2])[:1]
        if pool:
            e["receipts"] = round(pool[0][2]); e["selfFunded"] = round(pool[0][3]); stats["fec"] += 1
    # LGBTQ, Jan 6 objection
    e["lgbtq"] = bool(wiki and wiki in lgbt_titles)
    if b:
        e["objector2021"] = (b in objectors) if in_congress_on(b, "2021-01-06") else None
    out[key] = e
print(len(out), stats, "lgbtq", sum(v["lgbtq"] for v in out.values()), "objectors matched", sum(1 for v in out.values() if v.get("objector2021")))
json.dump(out, open(sys.argv[3], "w"), indent=0, sort_keys=True)
