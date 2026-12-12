"""Parse the House Clerk's "Statistics of the Presidential and Congressional
Election of November 5, 2024" (official-source compilation, published
March 10, 2025) for U.S. Representative results.

PDF: https://history.house.gov/Institution/Election-Statistics/2024election/
(served as a PDF from that URL).  Converted with `pdftotext -layout`.
"""
import os
import re
import subprocess

from results_common import RAW_DIR, NAME_TO_POSTAL, fetch

CLERK_URL = "https://history.house.gov/Institution/Election-Statistics/2024election/"
CLERK_PDF = os.path.join(RAW_DIR, "clerk_stats_2024.pdf")
CLERK_TXT = os.path.join(RAW_DIR, "clerk_stats_2024.txt")

FUSION_LABELS = {"Conservative", "Working Families", "Common Sense", "Common Sense Suffolk",
                 "Independent"}
SCATTER_LABELS = {"Write-in", "Scattering", "All Others", "Other Write-ins", "Miscellaneous"}
EXCLUDE_LABELS = {"Blank", "Blanks", "Blank Votes", "Void", "Over Votes", "Under Votes",
                  "Continuing Ballots", "Exhausted Ballots"}

NAME_SUFFIXES = {"Jr.", "Sr.", "Jr", "Sr", "II", "III", "IV"}

UPPER_STATES = {n.upper(): p for n, p in NAME_TO_POSTAL.items()}


def clerk_party_code(p):
    """Map a Clerk party label to a short code.  Multi-party nominations
    ("Republican, Libertarian") use the first-listed party."""
    p = p.split(",")[0].strip()
    if p.startswith("Write-in"):
        return "W"
    if p == "Republican":
        return "R"
    if p in ("Democrat", "Democratic", "Democratic-Farmer-Labor", "Democratic-Nonpartisan League"):
        return "D"
    if p.startswith("Libertarian"):
        return "L"
    if p in ("Green", "Pacific Green"):
        return "G"
    if p in ("Independent", "Unaffiliated", "No Party", "No Party Affiliation", "No Political Party",
             "No Party Preference", "Nonpartisan", "Unenrolled Independent"):
        return "I"
    if p in ("Constitution", "American Constitution", "U.S. Taxpayers"):
        return "C"
    return "O"


def load_text():
    if not os.path.exists(CLERK_TXT):
        fetch(CLERK_URL, CLERK_PDF)
        subprocess.run(["pdftotext", "-layout", CLERK_PDF, CLERK_TXT], check=True)
    return open(CLERK_TXT, encoding="utf-8").read()


def parse_house():
    """Return {(postal, district): {"cands":[...], "scatter":int, "excluded":{label:votes},
    "flags":[...]}}"""
    lines = load_text().split("\n")
    res = {}
    state = None
    insec = False
    cur = None
    for raw in lines:
        s = raw.strip()
        if not s:
            continue
        hdr = re.sub(r"—Continued$", "", s)
        if hdr in UPPER_STATES:
            state = UPPER_STATES[hdr]
            if hdr == s:
                insec = False
                cur = None
            continue
        if hdr in ("DISTRICT OF COLUMBIA", "AMERICAN SAMOA", "GUAM", "PUERTO RICO",
                   "NORTHERN MARIANA ISLANDS", "VIRGIN ISLANDS"):
            state = None
            insec = False
            continue
        if s.startswith("FOR UNITED STATES REPRESENTATIVE"):
            insec = state is not None and state != "DC"
            continue
        if s.startswith(("FOR PRESIDENTIAL", "FOR UNITED STATES SENATOR", "Recapitulation",
                         "FOR DELEGATE", "FOR RESIDENT")):
            insec = False
            continue
        if not insec:
            continue
        if s == "AT LARGE":
            cur = res.setdefault((state, 0), {"cands": [], "scatter": 0, "excluded": {}, "flags": []})
            continue
        m = re.match(r"^(?:(\d+)\.\s+)?(.*?)\s*\.{3,}\s*(.*)$", s)
        if not m:
            if re.fullmatch(r"\d+|\(\d+\)", s):
                continue  # page numbers / footnote markers
            raise ValueError(f"unparsed Clerk line in {state}: {s!r}")
        dnum, body, val = m.groups()
        if dnum:
            key = (state, int(dnum))
            if key in res:
                raise ValueError(f"duplicate district {key}")
            cur = res[key] = {"cands": [], "scatter": 0, "excluded": {}, "flags": []}
        if cur is None:
            raise ValueError(f"line outside district in {state}: {s!r}")
        votes = None
        if re.fullmatch(r"[\d,]+", val):
            votes = int(val.replace(",", ""))
        elif val == "(1)":
            cur["flags"].append("unopposed-not-on-ballot")
        else:
            raise ValueError(f"bad vote value {state}: {s!r}")
        if "," not in body or all(x.strip() in FUSION_LABELS for x in body.split(",")):
            if body in EXCLUDE_LABELS:
                cur["excluded"][body] = cur["excluded"].get(body, 0) + votes
            elif body in SCATTER_LABELS:
                cur["scatter"] += votes
            elif all(x.strip() in FUSION_LABELS for x in body.split(",")):
                if not cur["cands"]:
                    raise ValueError(f"fusion line without candidate {state}: {s!r}")
                c = cur["cands"][-1]
                c["lines"].append({"party": body, "votes": votes})
                c["votes"] += votes
            else:
                raise ValueError(f"unknown label {state}: {s!r}")
            continue
        parts = [x.strip() for x in body.split(",")]
        i = 1
        while i < len(parts) - 1 and parts[i] in NAME_SUFFIXES:
            i += 1
        name, party = ", ".join(parts[:i]), ", ".join(parts[i:])
        name = name.replace("“", '"').replace("”", '"')
        cur["cands"].append({"name": name, "partyName": party, "party": clerk_party_code(party),
                             "votes": votes if votes is not None else None,
                             "lines": [{"party": party, "votes": votes}]})
    for v in res.values():
        for c in v["cands"]:
            if len(c["lines"]) == 1:
                c.pop("lines")
            if c["votes"] is None:
                c.pop("lines", None)
    return res


if __name__ == "__main__":
    r = parse_house()
    print(len(r))
    import collections
    print(collections.Counter(k[0] for k in r))


PRES_EXCLUDE = {"Blank", "Blanks", "Blank Votes", "Void", "Over Votes", "Under Votes", "Total"}
PRES_REP = {"Republican", "Conservative (Republican Party Candidate)"}
PRES_DEM = {"Democratic", "Working Families (Democratic Party Candidate)"}


def parse_president():
    """Highest vote for presidential electors by state, from the Clerk document:
    {postal: {"rep":..., "dem":..., "total":..., "lines": {label: votes}}}.
    total excludes blank/void/over/under lines."""
    lines = load_text().split("\n")
    res, state, insec = {}, None, False
    for raw in lines:
        s = raw.strip()
        if not s:
            continue
        hdr = re.sub(r"—Continued$", "", s)
        if hdr in UPPER_STATES or hdr == "DISTRICT OF COLUMBIA":
            state = UPPER_STATES.get(hdr, "DC")
            continue
        if s.startswith("FOR PRESIDENTIAL ELECTORS"):
            insec = True
            continue
        if s.startswith(("FOR UNITED STATES", "Recapitulation", "FOR DELEGATE", "FOR RESIDENT")):
            insec = False
            continue
        if not insec:
            continue
        m = re.match(r"^(.*?)\s*\.{3,}\s*([\d,]+)$", s)
        if not m:
            continue
        label, v = m.group(1), int(m.group(2).replace(",", ""))
        e = res.setdefault(state, {"rep": 0, "dem": 0, "total": 0, "lines": {}})
        e["lines"][label] = e["lines"].get(label, 0) + v
        if label in PRES_EXCLUDE:
            continue
        e["total"] += v
        if label in PRES_REP:
            e["rep"] += v
        elif label in PRES_DEM:
            e["dem"] += v
    return res
