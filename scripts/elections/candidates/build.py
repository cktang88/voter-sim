#!/usr/bin/env python3
"""Assemble data/elections/candidates.json from the downloaded sources.

Usage: python3 -I build.py cands.json resolved.json OUT.json
Inputs (all under $CAND_SCRATCH, default scratchpad/cand):
  dl/HSall_members.csv, dl/legislators-{current,historical}.yaml,
  wiki/<Title>.html (candidate articles), lists/*.html (caucus, minority
  member and Trump-endorsement list pages).
"""
import csv, html, json, os, re, sys
from collections import defaultdict
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa
import yaml

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from races import STATES  # noqa

LISTS = os.path.join(SCRATCH, "lists")
ELECTION_DAY = {2022: "2022-11-08", 2023: "2023-11-07", 2024: "2024-11-05", 2025: "2025-11-04", 2026: "2026-11-03"}
STATE_NAMES = {v[0]: k for k, v in STATES.items()}
MONTHS = {m: i + 1 for i, m in enumerate("January February March April May June July August September October November December".split())}

# ---------------------------------------------------------------- sources


def load_legislators():
    by_bio = {}
    for f in ("legislators-current.yaml", "legislators-historical.yaml"):
        with open(os.path.join(DL_DIR, f)) as fh:
            for p in yaml.safe_load(fh):
                by_bio[p["id"]["bioguide"]] = p
    return by_bio


def load_voteview():
    """bioguide -> (congress, nominate_dim1, born) of the latest House/Senate row with a score."""
    best = {}
    born = {}
    with open(os.path.join(DL_DIR, "HSall_members.csv"), newline="") as f:
        for row in csv.DictReader(f):
            b = row["bioguide_id"]
            if not b or row["chamber"] not in ("House", "Senate"):
                continue
            if row["born"]:
                born[b] = int(float(row["born"]))
            if row["nominate_dim1"] == "":
                continue
            c = int(row["congress"])
            if b not in best or c > best[b][0]:
                best[b] = (c, float(row["nominate_dim1"]))
    return best, born


_html = {}


def read(path):
    if path not in _html:
        with open(path, encoding="utf-8", errors="replace") as f:
            _html[path] = f.read()
    return _html[path]


def wiki_html(title):
    p = os.path.join(WIKI_DIR, fname(title))
    return read(p) if os.path.exists(p) and os.path.getsize(p) > 1000 else None


def canonical_title(htm):
    m = re.search(r'<link rel="canonical" href="https://en\.wikipedia\.org/wiki/([^"]+)"', htm)
    return title_from_href("/wiki/" + m.group(1)) if m else None


def section(htm, start_ids, end_ids):
    """Concatenate the HTML between each start heading id and the next end heading id."""
    out = []
    for sid in start_ids:
        m = re.search(r'<h[2-5][^>]*id="%s"' % re.escape(sid), htm)
        if not m:
            continue
        rest = htm[m.end():]
        ends = [re.search(r'<h[2-5][^>]*id="%s"' % re.escape(e), rest) for e in end_ids]
        ends = [e.start() for e in ends if e]
        out.append(rest[:min(ends)] if ends else rest)
    return "\n".join(out)


NOT_PERSON = re.compile(r"(congressional district|at-large|United States|Party|election|Caucus|Coalition|Committee|"
                        r"^\d|Congress$|House of Representatives|Senate|Legislature|Americans$|Nation$|^Cherokee|"
                        r"Council|County|Partisan Voting Index|Attorney General|Administrator|Governor|Mayor|Secretary|"
                        r"Lieutenant|Speaker|President of|^List of|^Independent|^Democratic|^Republican|^Libertarian)")


def person_links(fragment):
    """Set of (title, text): the first person-looking link of each table row / list item."""
    out = set()
    for row in re.findall(r"<tr\b.*?</tr>|<li\b.*?</li>", fragment, flags=re.S):
        for _, t, text, red in anchors(row):
            if red or NOT_PERSON.search(t) or t in STATE_NAMES or "," in t.split(" (")[0]:
                continue
            out.add((t, text))
            break
    return out


# membership pages: (file, [start section ids], [end section ids])
CAUCUS_PAGES = {
    "Freedom Caucus": ("Freedom_Caucus", ["Current_members", "Former_members"],
                       ["Affiliate_organizations", "See_also", "Further_reading"]),
    "Progressive Caucus": ("Congressional_Progressive_Caucus", ["Current_members"],
                           ["Affiliate_organizations", "See_also"]),
    "Squad": ("The_Squad_(United_States_Congress)", ["Current_members", "Former_members"],
              ["Suggested_members", "References"]),
    "Blue Dog": ("Blue_Dog_Coalition", ["Current_members"], ["Affiliate_organizations", "See_also"]),
    "New Democrat": ("New_Democrat_Coalition", ["Current_members"], ["Campaign_arm", "See_also"]),
    "Problem Solvers": ("Problem_Solvers_Caucus", ["Current_members"], ["Media_coverage", "See_also"]),
    "Main Street": ("Main_Street_Caucus", ["Current_members"], ["See_also", "References"]),
    "Republican Study Committee": ("Republican_Study_Committee", ["Current_members"], ["Notes", "See_also"]),
}
RACE_PAGES = {
    "Black": [("List_of_African-American_United_States_representatives",
               ["Modern_era,_1971–present", "Representatives-elect"], ["House_delegates_(non-voting_members)", "See_also"]),
              ("List_of_African-American_United_States_senators",
               ["List_of_African-American_U.S._senators", "Senators-elect"], ["Elected_but_not_seated", "List_of_states_represented_by_African_Americans"])],
    "Hispanic": [("List_of_Hispanic_and_Latino_Americans_in_the_United_States_Congress",
                  ["Senate", "House_of_Representatives", "Representatives-elect"],
                  ["Elected_to_the_Senate,_but_not_seated", "Elected_to_the_House_of_Representatives,_but_not_seated", "House_delegates_(non-voting_members)", "See_also"])],
    "Asian": [("List_of_Asian_Americans_and_Pacific_Islands_Americans_in_the_United_States_Congress",
               ["Senate", "House_of_Representatives", "Representatives-elect"],
               ["House_of_Representatives", "Representatives-elect", "House_delegates_(non-voting_members)", "See_also"])],
    "Native American": [("List_of_Native_Americans_in_the_United_States_Congress",
                         ["Senate", "Senators-elect", "House_of_Representatives", "Representatives-elect"],
                         ["Senators-elect", "Histograph", "House_of_Representatives", "Representatives-elect", "Histograph_2", "References"])],
}


def load_memberships(spec):
    out = {}
    for label, entries in spec.items():
        if isinstance(entries, tuple):
            entries = [entries]
        links = set()
        for fn, starts, ends in entries:
            htm = read(os.path.join(LISTS, fn + ".html"))
            frag = section(htm, starts, ends)
            assert frag, (label, fn)
            links |= person_links(frag)
        out[label] = links
    return out


def member_of(links, titles, nkeys):
    for t, text in links:
        if t in titles:
            return True
    return False


# --------------------------------------------------- Trump endorsements

ENDORSE_SECTIONS = {
    ("senate", 2022): "2022_Senate_elections", ("senate", 2024): "2024_Senate_elections",
    ("senate", 2026): "2026_Senate_elections", ("house", 2024): "2024_House_elections",
    ("governor", 2023): "2023_gubernatorial_elections", ("governor", 2024): "2024_gubernatorial_elections",
    ("governor", 2025): "2025_gubernatorial_elections", ("governor", 2026): "2026_gubernatorial_elections",
}


def load_endorsements():
    htm = read(os.path.join(LISTS, "endorse_main.html"))
    ids = re.findall(r'<h[2-5][^>]*id="([^"]+)"', htm)
    out = {}
    for k, sid in ENDORSE_SECTIONS.items():
        i = ids.index(sid)
        frag = section(htm, [sid], [ids[i + 1]])
        rows = []
        for tr in re.findall(r"<tr.*?</tr>", frag, flags=re.S):
            txt = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", tr)))
            txt = re.sub(r"\[\s*\d+\s*\]", " ", txt)
            titles = {t for _, t, _, _ in anchors(tr)}
            rows.append((txt, titles))
        out[k] = rows
    return out


def endorsed(rows, c, titles):
    st_full = STATES[c["state"]][0]
    nk = name_key(c["name"])
    for txt, rtitles in rows:
        if c["office"] == "house":
            code = re.search(r"\b([A-Z]{2})-(\d+|AL)\b", txt)
            if not code or code.group(1) != c["state"]:
                continue
            d = code.group(2)
            d = 0 if d == "AL" else int(d)
            if d != int(c["dist"]) and not (int(c["dist"]) in (0, 1) and d in (0, 1) and c["state"] in AT_LARGE):
                continue
        else:
            if st_full not in txt:
                continue
        if rtitles & titles:
            return True
        toks = set(name_tokens(txt))
        if nk and nk[1] in toks and (nk[0] in toks or any(t in toks for t in titles_first(titles))):
            return True
    return False


AT_LARGE = {"AK", "DE", "ND", "SD", "VT", "WY"}


def titles_first(titles):
    out = []
    for t in titles:
        k = name_key(t)
        if k:
            out.append(k[0])
    return out


def box_endorsement(c, titles):
    """Wikipedia race-page 'Endorsements box' for this candidate: True if it lists
    Donald Trump, False if a box exists without him, None if no box."""
    import resolve
    p = resolve.house_page(c) if c["office"] == "house" else resolve.find_race_file(resolve.race_page(c))
    if not p:
        return None
    htm = read(p)
    lo, hi = resolve.section_bounds(htm, c["dist"]) if c["office"] == "house" else (0, len(htm))
    frag = htm[lo:hi]
    parts = re.split(r'<div class="endorsements-box-title">', frag)
    nk = name_key(c["name"])
    seen = None
    for part in parts[1:]:
        title = html.unescape(re.sub(r"<[^>]+>", "", part.split("</div>", 1)[0])).strip()
        tk = name_key(title)
        if not (title == c["name"] or (tk and nk and tk[1] == nk[1] and tk[0][:1] == nk[0][:1])):
            continue
        body = part.split('class="endorsements-box-title"', 1)[0]
        has = re.search(r'href="(?:https://en\.wikipedia\.org)?/wiki/Donald_Trump"', body) is not None
        seen = bool(seen) or has
    return seen


# --------------------------------------------------------- page parsing

DATE_RE = re.compile(r"(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})")


def infobox(htm):
    i = htm.find('class="infobox')
    if i < 0:
        return None
    j = htm.find("</tbody></table>", i)
    return htm[i:j if j > 0 else i + 60000]


def rows_of(box):
    out = []
    for tr in re.findall(r"<tr.*?</tr>", box, flags=re.S):
        tr = re.sub(r"<style.*?</style>", "", tr, flags=re.S)
        cls = re.findall(r'class="(infobox-[a-z]+)', tr)
        lab = re.search(r'<th[^>]*class="infobox-label"[^>]*>(.*?)</th>', tr, flags=re.S)
        lab = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", lab.group(1)))).strip() if lab else ""
        txt = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", tr))).strip()
        out.append((cls, lab, txt, tr))
    return out


def parse_date(s):
    m = DATE_RE.search(s)
    if m:
        return "%04d-%02d-%02d" % (int(m.group(3)), MONTHS[m.group(1)], int(m.group(2)))
    m = re.search(r"\b(19|20)\d\d\b", s)
    return m.group(0) + "-01-01" if m else None


def offices(box):
    """List of (header, start_iso, end_iso_or_None) from infobox office blocks."""
    out = []
    cur = None
    for cls, lab, txt, _ in rows_of(box):
        if "infobox-header" in cls:
            if txt in ("Personal details", "Military service", "Military career", "Signature", "Education"):
                cur = None
                continue
            cur = [txt, None, None]
            out.append(cur)
        elif cur is not None and "infobox-full" in cls and cur[1] is None:
            if re.search(r"(In office|Assumed office|Assuming office|Acting)", txt):
                if "Assuming office" in txt:
                    cur[1] = "9999-12-31"
                    continue
                parts = re.split(r"\s[–-]\s", txt, maxsplit=1)
                cur[1] = parse_date(parts[0])
                cur[2] = parse_date(parts[1]) if len(parts) > 1 and "present" not in parts[1] else None
                if "Assumed office" in txt or "Incumbent" in txt:
                    cur[2] = None
    return [tuple(o) for o in out if o[1]]


STATE_RX = "|".join(re.escape(s) for s in STATE_NAMES)


def strip_ordinal(h):
    return re.sub(r"^\d+(st|nd|rd|th)\s+", "", h.strip())


def classify_office(h):
    h = strip_ordinal(h)
    if re.search(r"^(President|Vice President) of the United States", h):
        return "Federal executive"
    if re.search(r"(U\.S\. House|United States House|U\.S\. Representative|United States Representative|"
                 r"United States Senator|U\.S\. Senator|Delegate to the U\.S\.)", h) and "elect" not in h:
        return "Congress"
    if re.search(r"^(Governor|Lieutenant Governor|Attorney General|Secretary of State|Treasurer|State Treasurer|"
                 r"Auditor|State Auditor|Comptroller|Controller|Superintendent of Public Instruction|"
                 r"Chief Financial Officer|Commissioner of (Agriculture|Insurance|Labor|Public Lands|the General Land Office)|"
                 r"(Agriculture|Insurance|Labor|Land) Commissioner|State Superintendent|Secretary of the Commonwealth|"
                 r"Commissioner of Agriculture and Industries|Public Advocate of New York|"
                 r"Comptroller of|Auditor of|Chief Justice of the|Associate Justice of the|Justice of the)\b.*(%s)" % STATE_RX, h) \
            and "United States" not in h:
        if re.search(r"(Supreme Court|Court of Appeals)", h) and not re.search(r"Supreme Court of (%s)$|(%s) Supreme Court" % (STATE_RX, STATE_RX), h):
            return None
        return "Statewide"
    if re.search(r"^(%s) (State )?(Superintendent of Public Instruction|Superintendent|Treasurer|Auditor|Comptroller|"
                 r"Secretary of State|Attorney General|Commissioner of Agriculture|Insurance Commissioner)" % STATE_RX, h):
        return "Statewide"
    if re.search(r"(Railroad Commission|Public Service Commission|Corporation Commission|Board of Education of)", h) and \
            re.search(STATE_RX, h) and "district" not in h.lower():
        return "Statewide"
    if re.search(r"(Member of the (%s) (House|Senate|Assembly|State Senate|State Assembly|General Assembly|Legislature|House of Delegates))|"
                 r"(Member of the (%s) (State )?(House of Representatives|Senate|Assembly|House of Delegates|Legislature))|"
                 r"(Speaker of the (%s))|(Leader of the (%s) (House|Senate|Assembly))|"
                 r"(President pro tempore of the (%s) Senate)|(Majority Leader|Minority Leader).*(%s) (House|Senate|Assembly)|"
                 r"Member of the (Nebraska Legislature|Council of the District)|(%s) (State )?(Senator|Representative|Assemblyman|Assemblywoman|Assemblymember|Delegate)"
                 % (STATE_RX, STATE_RX, STATE_RX, STATE_RX, STATE_RX, STATE_RX, STATE_RX), h):
        if "Council of the District" in h:
            return "Local"
        return "State legislature"
    if re.search(r"(Mayor|City Council|Council(member| member)|County|Board of Supervisors|Alder(man|person|woman)|"
                 r"School Board|Board of Education|Sheriff|District Attorney|Selectboard|Select Board|Township|Borough|"
                 r"Parish|Commissioner of .* County|Prosecuting Attorney|Prosecutor|City Attorney|Village|Municipal|"
                 r"Clerk|Assessor|Recorder|Metro Council|Metropolitan Council|City Commission|Town Council|Board of Aldermen|"
                 r"County Executive|Judge of|Board of Directors|Board of Trustees|Water District|Utility District|"
                 r"Community College|Transit|Port of|Police Jury|Selectman|Freeholder|Town Meeting)", h):
        return "Local"
    return None


RANK = {"Congress": 4, "Statewide": 3, "State legislature": 2, "Local": 1}

CAT_OFFICE = [
    (r"^(Members of the United States House|United States senators from|.*United States representatives|.*United States senators|"
     r"Members of the United States Congress)", None),  # handled via legislators/infobox
    (r"^(Governors of|Lieutenant governors of|.* attorneys general|Secretaries of state of|State treasurers of|"
     r"State auditors of|.*state treasurers|.*Attorneys General of)", "Statewide"),
    (r"(Members of the (%s) (House|Senate|Assembly|General Assembly|Legislature|House of Delegates)|"
     r"(%s) state senators|(%s) state (representatives|legislators)|members of the (%s) (Legislature|House|Senate|General Assembly)|"
     r"Nebraska state senators)" % (STATE_RX, STATE_RX, STATE_RX, STATE_RX), "State legislature"),
    (r"^(Mayors of|.*city council members|.*City Council members|County commissioners in|.*county commissioners|"
     r"School board members in|.*Board of Supervisors members|.*county executives|.*County Executives|"
     r".*county officials|.*Alderm[ae]n|.*city councillors|District attorneys in|.*sheriffs)", "Local"),
]


def categories(htm):
    m = re.search(r'<div id="mw-normal-catlinks".*?</ul>', htm, flags=re.S)
    if not m:
        return []
    return [html.unescape(x) for x in re.findall(r'title="Category:([^"]+)"', m.group(0))]


def article_text(htm):
    m = re.search(r'<div id="mw-content-text".*', htm, flags=re.S)
    body = m.group(0) if m else htm
    body = re.split(r'<h2[^>]*id="(References|Notes|External_links|See_also)"', body)[0]
    return text_of(body)


def gender_from_text(txt):
    t = " " + re.sub(r"[^A-Za-z]+", " ", txt).lower() + " "
    she = len(re.findall(r" (she|her|hers|herself) ", t))
    he = len(re.findall(r" (he|him|his|himself) ", t))
    if (she >= 5 and she > 2 * he) or (she >= 2 and he == 0):
        return "F", she, he
    if (he >= 5 and he > 2 * she) or (he >= 2 and she == 0):
        return "M", she, he
    return None, she, he


VET_LABELS = re.compile(r"^(Branch/service|Branch|Service/branch|Years of service|Battles/wars)$")
VET_CATS = re.compile(r"(United States (Army|Navy|Air Force|Marine Corps|Marines|Coast Guard|Space Force)\b|"
                      r"National Guard|Army National Guard|Air National Guard|Army Reserve|Navy Reserve|"
                      r"military personnel|Military personnel|Navy SEALs|Army Rangers|veterans|Green Berets|"
                      r"military officers|Army officers|Navy officers|soldiers|Air Force officers|"
                      r"Marine Corps officers|naval aviators|Military lawyers|Judge Advocate)")
VET_CAT_EXCL = re.compile(r"(brats|Veterans Affairs|veterans' rights|historians|academics|spouses|civilians|"
                          r"Veterans Administration|Department of Veterans|Secretaries of the|Under Secretaries|"
                          r"military writers|Military Academy faculty|Naval Academy faculty|alumni)")


CENT = r"^(\d+(st|nd|rd|th)-century )?"
RACE_CAT_RX = [
    ("Black", CENT + r"(African-American|Black American) (politicians|members|state legislators|mayors|women|men|people|"
                     r"United States senators|city council members|judges|lawyers|military personnel|"
                     r"activists|businesspeople|physicians|academics|candidates|Episcopalians|Methodists|Baptists|"
                     r"Catholics|Christians|Muslims|Jews|police officers|LGBTQ people|.*in politics)"),
    ("Hispanic", CENT + r"(Hispanic and Latino American|Latino American|Mexican-American|Puerto Rican|Cuban-American|"
                        r"Dominican-American|Afro-Latino|Salvadoran-American|Colombian-American|Guatemalan-American|"
                        r"Honduran-American|Venezuelan-American|Peruvian-American|Ecuadorian-American) "
                        r"(politicians|members|state legislators|mayors|women|people|lawyers|judges|activists|"
                        r"businesspeople|military personnel|.*in politics)"),
    ("Asian", CENT + r"(Asian-American|Asian American|Indian-American|Korean-American|Chinese-American|Japanese-American|"
                     r"Vietnamese-American|Filipino-American|Taiwanese-American|Pakistani-American|Bangladeshi-American|"
                     r"Hmong-American|Thai-American) "
                     r"(politicians|members|state legislators|mayors|women|people|lawyers|judges|activists|businesspeople|"
                     r"military personnel|.*in politics)"),
    ("Native American", CENT + r"(Native American|Alaska Native|Cherokee Nation|Chickasaw Nation|Choctaw Nation|"
                               r"Muscogee \(Creek\) Nation|Ho-Chunk|Laguna Pueblo|Citizen Potawatomi Nation) "
                               r"(politicians|members|state legislators|women|people|leaders|lawyers|.*in politics)"),
    ("Other", CENT + r"(Native Hawaiian|Arab-American|Arab American|Palestinian-American|Lebanese-American|"
                     r"Iranian-American) (politicians|members|state legislators|women|people|.*in politics)"),
]


def race_from_cats(cats):
    found = set()
    for c in cats:
        for lab, rx in RACE_CAT_RX:
            if re.search(rx, c) and "descent" not in c:
                found.add(lab)
    return found


def page_is_about_state(htm, st):
    """The linked article is accepted only if the race's state appears in its
    categories, infobox, or lead paragraphs (hatnotes removed)."""
    if any(st in c for c in categories(htm)):
        return True
    box = infobox(htm)
    if box and st in text_of(box):
        return True
    m = re.search(r'<div id="mw-content-text".*', htm, flags=re.S)
    body = m.group(0) if m else htm
    body = re.sub(r'<div[^>]*class="[^"]*hatnote[^"]*".*?</div>', " ", body, flags=re.S)
    lead = re.split(r"<h2", body, maxsplit=1)[0]
    return st in text_of(lead)


# ---------------------------------------------------------------- main


def main():
    cands = json.load(open(sys.argv[1]))
    res = json.load(open(sys.argv[2]))
    legs = load_legislators()
    vv, vv_born = load_voteview()
    caucus_links = load_memberships(CAUCUS_PAGES)
    race_links = load_memberships(RACE_PAGES)
    endorse = load_endorsements()

    out = {}
    audit = {}
    for c in cands:
        k = c["key"]
        r = res[k]
        eday = ELECTION_DAY[c["year"]]
        src = []
        rec = dict(gender=None, birthYear=None, race=None, incumbent=None, veteran=None, nominate=None,
                   caucuses=[], trumpEndorsed=None, priorOffice=None, src="")
        note = []
        end_how = None
        htm = wiki_html(r["wiki"]) if r.get("wiki") else None
        leg = legs.get(r.get("bioguide")) if r.get("bioguide") else None
        titles = set()
        if r.get("wiki"):
            titles.add(r["wiki"])
            for alt in r.get("alts", []):
                pass
        if htm:
            ct = canonical_title(htm)
            if ct:
                titles.add(ct)
            # sanity: article should mention the state (or be the president/VP)
            if c["office"] != "president" and not leg and not page_is_about_state(htm, STATES[c["state"]][0]):
                note.append("wiki page not tied to the race state (possible namesake); dropped")
                htm = None
        if leg and leg["id"].get("wikipedia"):
            titles.add(leg["id"]["wikipedia"])
        cats = categories(htm) if htm else []
        box = infobox(htm) if htm else None
        txt = article_text(htm) if htm else ""

        # ---- gender
        if leg and leg["bio"].get("gender"):
            rec["gender"] = leg["bio"]["gender"]
            src.append("congress-legislators")
        elif htm:
            g, she, he = gender_from_text(txt)
            if g:
                rec["gender"] = g
                src.append("Wikipedia")
            else:
                note.append(f"pronouns inconclusive she={she} he={he}")

        # ---- birth year
        if leg and leg["bio"].get("birthday"):
            rec["birthYear"] = int(leg["bio"]["birthday"][:4])
        elif r.get("bioguide") in vv_born:
            rec["birthYear"] = vv_born[r["bioguide"]]
            src.append("Voteview")
        elif box:
            m = re.search(r'class="bday">(\d{4})', box)
            if m:
                rec["birthYear"] = int(m.group(1))
            else:
                for cls, lab, t, _ in rows_of(box):
                    if lab == "Born":
                        m = re.search(r"\b(19[0-9]{2}|200[0-9])\b", t)
                        if m:
                            rec["birthYear"] = int(m.group(1))
                        break
        if rec["birthYear"] is None and cats:
            ys = [int(x[:4]) for x in cats if re.match(r"^\d{4} births$", x)]
            if len(ys) == 1:
                rec["birthYear"] = ys[0]
        if rec["birthYear"] is not None and "Wikipedia" not in src and not leg:
            src.append("Wikipedia")

        # ---- nominate
        if r.get("bioguide") in vv:
            rec["nominate"] = vv[r["bioguide"]][1]
            src.append(f"Voteview({vv[r['bioguide']][0]}th)")

        # ---- congressional service before election day
        served_before = []
        if leg:
            served_before = [t for t in leg["terms"] if t["start"] < eday]

        # ---- incumbent
        inc = None
        if c["office"] == "president":
            inc = False
        elif c["office"] == "house":
            if leg:
                inc = any(t["type"] == "rep" and t["state"] == c["state"] and int(t.get("district", 0)) == int(c["dist"])
                          and t["start"] < eday <= t["end"] for t in leg["terms"])
            else:
                inc = False  # never served in Congress
        elif c["office"] == "senate":
            if leg:
                inc = any(t["type"] == "sen" and t["state"] == c["state"] and int(t.get("class", 0)) == int(c["dist"])
                          and t["start"] < eday <= t["end"] for t in leg["terms"])
            else:
                inc = False
        elif c["office"] == "governor":
            inc = None
            if box:
                inc = False
                for h, s, e in offices(box):
                    if strip_ordinal(h) == f"Governor of {STATES[c['state']][0]}" and s < eday and (e is None or e >= eday):
                        inc = True
            if inc is None:
                # every sitting governor has a Wikipedia article, so a candidate without one is not the incumbent
                inc = False
        rec["incumbent"] = inc

        # ---- prior office
        best = None
        if served_before:
            best = "Congress"
        offs = offices(box) if box else []
        for h, s, e in offs:
            cl = classify_office(h)
            if cl == "Federal executive" or cl is None:
                continue
            if s < eday and (best is None or RANK[cl] > RANK[best]):
                best = cl
        if best is None and htm:
            for ct in cats:
                for rx, cl in CAT_OFFICE:
                    if cl and re.search(rx, ct) and (best is None or RANK[cl] > RANK[best]):
                        best = cl
            if best and offs:
                # the infobox lists only offices taken after this race; undated category may be that later office
                best = None
                note.append("priorOffice unknown: only post-race offices in infobox, categories undated")
            elif best:
                note.append("priorOffice from categories (undated)")
            elif offs:
                best = "None"
                note.append("only post-race offices")
            if best is None and offs:
                rec["priorOffice"] = None
        if best is None and htm and not any("priorOffice unknown" in n for n in note):
            best = "None"
        if c["office"] == "president" and c["name"] == "Donald Trump":
            best = None  # only prior office is the presidency itself, which has no category in the schema
            note.append("priorOffice null: former President (no schema category)")
        rec["priorOffice"] = best

        # ---- veteran
        if htm:
            vet = False
            if box and any(VET_LABELS.match(lab) for _, lab, _, _ in rows_of(box)):
                vet = True
            if any(VET_CATS.search(ct) and not VET_CAT_EXCL.search(ct) for ct in cats):
                vet = True
            rec["veteran"] = vet

        # ---- race
        lists_hit = sorted(lab for lab, links in race_links.items() if member_of(links, titles, None))
        cat_hit = race_from_cats(cats)
        found = set(lists_hit) | cat_hit
        how = None
        if len(found) == 1:
            rec["race"] = "Multiracial/Other" if found == {"Other"} else found.pop()
            how = "lists" if lists_hit else "categories"
        elif len(found) > 1:
            rec["race"] = "Multiracial/Other"
            how = "lists+categories"
            note.append("race sources: " + ",".join(sorted(set(lists_hit) | cat_hit)))
        elif leg:
            rec["race"] = "White"
            how = "exclusion"
        rec_race_how = how

        # ---- caucuses (only meaningful for members of Congress)
        if leg:
            rec["caucuses"] = [lab for lab, links in caucus_links.items() if member_of(links, titles, None)]

        # ---- Trump endorsement
        if c["party"] == "R" or (c["office"] == "president" and c["name"] == "Donald Trump"):
            if c["office"] == "president":
                rec["trumpEndorsed"] = None
            else:
                rows = endorse.get((c["office"], c["year"]))
                in_list = endorsed(rows, c, titles) if rows is not None else None
                in_box = box_endorsement(c, titles)
                if in_list or in_box:
                    rec["trumpEndorsed"] = True
                    end_how = "list" if in_list else "box"
                elif c["office"] == "house":
                    # the WP list is not exhaustive for 2024 House and race-page boxes are
                    # incomplete, so absence is not evidence: leave unknown
                    rec["trumpEndorsed"] = None
                else:
                    rec["trumpEndorsed"] = False
                    end_how = "list"

        # ---- src
        s = []
        if leg:
            s.append("congress-legislators")
        if r.get("bioguide") in vv or r.get("bioguide") in vv_born:
            s.append("Voteview")
        if htm:
            s.append("Wikipedia:" + (canonical_title(htm) or r["wiki"]))
        if rec_race_how == "lists":
            s.append("WP minority-member lists")
        elif rec_race_how == "exclusion":
            s.append("race=White by exclusion from WP minority-member lists")
        if rec["caucuses"]:
            s.append("WP caucus pages")
        if rec["trumpEndorsed"] is not None:
            s.append({"list": "WP Trump endorsements list", "box": "WP race-page endorsements box"}.get(end_how, "WP"))
        rec["src"] = "; ".join(s) if s else "none found"
        out[k] = rec
        audit[k] = dict(note=note, race_how=rec_race_how, titles=sorted(titles), winner=c["winner"], party=c["party"],
                        offices=offs[:8], cats=cats)
    with open(sys.argv[3], "w") as f:
        json.dump(out, f, indent=1, ensure_ascii=False, sort_keys=True)
    with open(os.path.join(SCRATCH, "audit.json"), "w") as f:
        json.dump(audit, f, indent=1, ensure_ascii=False)
    print("wrote", len(out))


if __name__ == "__main__":
    main()
