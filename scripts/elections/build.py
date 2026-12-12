#!/usr/bin/env python3
"""Build senate.json and governors.json from cached Wikipedia state-level election pages.

Usage: build.py RAWDIR OUTDIR
RAWDIR holds HTML fetched by fetch.py (pages listed in races.py)."""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import parse_wiki, races
from fetch import fname

PARTY_CODES = {
    "Democratic": "D", "Democratic (DFL)": "D", "Democratic–NPL": "D", "Democratic-NPL": "D",
    "Democratic / Progressive": "D", "DFL": "D",
    "Republican": "R",
    "Independent": "I", "No party listed": "I", "No party preference": "I", "Nonpartisan": "I",
    "Libertarian": "L",
    "Green": "G", "Pacific Green": "G",
    "Constitution": "C", "American Constitution": "C",
    "Working Families": "WF", "Conservative": "CON", "Independent American": "IA",
    "Unity": "UNI", "Socialist Workers": "SW", "Approval Voting": "AV", "America First": "AF",
    "U.S. Taxpayers": "UST", "U.S. Taxpayers'": "UST", "Progressive": "PRO", "Natural Law": "NL",
    "Legal Marijuana NOW": "LMN", "Legal Marijuana Now": "LMN", "LaRouche": "LAR",
    "Independent Party": "IPC", "Green Mountain Peace and Justice": "GMPJ", "Green Mountain": "GMPJ",
    "Working People": "WP", "Working Class": "WC", "We the People": "WTP", "Vote Better": "VB",
    "Vote Affordable": "VA", "United Citizens": "UC", "Socialism and Liberation": "PSL",
    "No Labels": "NLB", "Mountain": "MTN", "Keystone": "KEY", "Kentucky": "KY",
    "Independence": "IND", "Freedom and Unity": "FU", "Forward": "FWD",
    "End the Corruption!": "ETC", "E.P.I.C.": "EPIC", "Disrupt the Corruption": "DTC",
    "Cheaper Gas Groceries": "CGG", "Better Party": "BP", "American Center": "AC",
    "Aloha ʻĀina": "AA",
}
NON_CANDIDATE = re.compile(r'^(write[- ]?ins?|none of these candidates|blank|scattering|other|others)$', re.I)

# Box selection overrides: page -> substring the chosen box caption must contain
CAPTION_PICK = {
    "2022 United States Senate election in Georgia": "runoff",
}
# Pages without standard election boxes: parse a plain results table with this caption.
PLAIN_TABLE = {
    "2022 United States Senate election in Alaska": "2022 United States Senate election in Alaska",
    "2022 United States Senate election in Louisiana": "2022 United States Senate election in Louisiana",
    "2023 Louisiana gubernatorial election": "2023 Louisiana gubernatorial election",
}
# Named write-in candidates' party affiliation
WRITEIN_PARTY = {"Phil Lyman": "R"}
# Winners who are not D/R: which caucus they align with.
CAUCUS_OVERRIDE = {"Bernie Sanders": "D", "Angus King": "D"}

RACE_NOTES = {
    ("senate", "GA", 2022): "Dec 6, 2022 runoff. First round (Nov 8): Warnock 1,946,117 (49.44%), Walker 1,908,442 (48.49%), Chase Oliver (L) 81,365 (2.07%).",
    ("senate", "ID", 2026): "Democratic nominee David Roth withdrew (July 28); former Democratic state rep. Todd Achilles ran as an independent. No Democrat on the ballot.",
    ("senate", "MT", 2026): "Independent Seth Bodnar ran with support from many local Democrats; Democratic nominee Alani Bankhead stayed on the ballot.",
    ("senate", "NE", 2026): "Democratic nominee Cindy Burbank withdrew (July 17); state Democratic chair endorsed independent Dan Osborn. No Democrat on the ballot.",
    ("senate", "SD", 2026): "Democratic nominee Julian Beaudion withdrew (Aug 4); Brian Bengs (2022 Democratic nominee) ran as an independent. No Democrat on the ballot.",
    ("senate", "NE", 2024): "No Democratic nominee; Democrats backed independent Dan Osborn, who said he would not caucus with either party.",
    ("senate", "MN", 2024): "Klobuchar was elected Governor of Minnesota in 2026 and plans to resign in Jan 2027; a DFL governor appoints an interim successor until a Nov 2027 special election.",
    ("senate", "TN", 2024): "Blackburn was elected Governor of Tennessee in 2026 and plans to resign in Jan 2027; a successor will be appointed until a Nov 2028 special election.",
    ("senate", "FL", 2026): "Special election for the remainder of Marco Rubio's term (ends Jan 2029).",
    ("senate", "OH", 2026): "Special election for the remainder of JD Vance's term (ends Jan 2029).",
    ("governor", "RI", 2026): "Independent Ken Block finished second, ahead of the Republican nominee.",
    ("governor", "WY", 2026): "Constitution Party nominee finished second, ahead of the Democratic nominee.",
    ("governor", "UT", 2024): "Phil Lyman (Republican, lost the primary) ran as a write-in candidate.",
    ("senate", "AK", 2022): "Ranked-choice; first-choice votes shown. Final (round 3) result: Murkowski 136,330 (53.70%) vs Tshibaka 117,534 (46.30%).",
    ("senate", "LA", 2022): "Louisiana jungle primary (Nov 8, 2022); Kennedy won outright with a majority, no runoff.",
    ("governor", "LA", 2023): "Louisiana jungle primary (Oct 14, 2023); Landry won outright with a majority, no runoff.",
    ("senate", "CA", 2022): "Regular election for full term (a concurrent special for the remainder of the term had the same top two).",
    ("senate", "CA", 2024): "Regular election for full term (a concurrent special for the remainder of the term had the same top two).",
    ("senate", "UT", 2022): "Utah Democrats endorsed independent Evan McMullin instead of fielding a nominee.",
    ("senate", "VT", 2024): "Sanders runs as independent (wins Democratic nomination and declines it); caucuses with Democrats.",
    ("senate", "ME", 2024): "King is an independent who caucuses with Democrats.",
}

def clean_name(n):
    flags = re.findall(r'\((incumbent|withdrew|withdrawn|write-in)\)', n, flags=re.I)
    n = re.sub(r'\s*\((incumbent|withdrew|withdrawn|write-in|inc\.)\)', '', n, flags=re.I)
    return re.sub(r'\s+', ' ', n).strip(), [f.lower() for f in flags]

def party_code(p):
    if p is None:
        return "O"
    p = p.strip()
    if p in PARTY_CODES:
        return PARTY_CODES[p]
    raise KeyError(f"unknown party label {p!r}")

def plain_table_rows(page, caption):
    page2 = parse_wiki.strip_datamw(page)
    for s, e, tbl in parse_wiki.find_tables(page2):
        cap = re.search(r'<caption[^>]*>(.*?)</caption>', tbl, flags=re.S)
        if not cap or parse_wiki.clean(cap.group(1)) != caption or 'infobox' in tbl[:300]:
            continue
        if 'Total votes' not in parse_wiki.clean(tbl):
            continue
        rows, total = [], None
        for tr in re.finditer(r'<tr[^>]*>(.*?)</tr>', tbl, flags=re.S):
            cells = [parse_wiki.clean(c[1]) for c in re.findall(r'<(td|th)[^>]*>(.*?)</\1>', tr.group(1), flags=re.S)]
            cells = [c for c in cells if c != '']
            if not cells:
                continue
            if cells[0].lower().startswith('total votes'):
                total = parse_wiki.num(cells[1])
                continue
            nums = [(i, parse_wiki.num(c)) for i, c in enumerate(cells)]
            nums = [(i, v) for i, v in nums if v is not None]
            if len(nums) < 2:
                continue
            first = nums[0][0]
            texts = cells[:first]
            if not texts or texts[0] in ('Party', 'Inactive ballots'):
                continue
            if len(texts) == 1:
                party, name = texts[0], texts[0]
            else:
                party, name = texts[0], texts[1]
            rows.append(dict(party=party, name=name, votes=nums[0][1], pct=nums[1][1], raw=cells))
        return dict(caption=caption, rows=rows, total=total, headings=[])
    raise ValueError(f"plain table {caption!r} not found")

def select_box(page_title, html, special):
    if page_title in PLAIN_TABLE:
        return plain_table_rows(html, PLAIN_TABLE[page_title])
    boxes = parse_wiki.election_boxes(html)
    cands = []
    for b in boxes:
        h = ' > '.join(b['headings']).lower()
        cap = b['caption'].lower()
        if 'primary' in h or 'primary' in cap or 'convention' in h:
            continue
        if not b['rows']:
            continue
        cands.append(b)
    if page_title in CAPTION_PICK:
        cands = [b for b in cands if CAPTION_PICK[page_title] in b['caption'].lower()]
    else:
        cands = [b for b in cands if 'runoff' not in b['caption'].lower()]
        if len(cands) > 1:
            cands = [b for b in cands if ('special' in b['caption'].lower()) == special]
    if len(cands) != 1:
        raise ValueError(f"{page_title}: {len(cands)} candidate boxes")
    return cands[0]

def collapse(box):
    """Merge fusion rows (NY/CT style 'Total' rows), drop non-candidate rows into others."""
    rows = box['rows']
    out, others, notes = [], [], []
    i = 0
    pending = []  # component rows for a fusion candidate
    for r in rows:
        name, flags = clean_name(r['name'] or '')
        party = (r['party'] or '').strip()
        if party == 'Total':
            comps = [p for p in out if p['name'] == name and p.get('_fusion_open')]
            if not comps:
                raise ValueError(f"Total row without components: {name}")
            first = comps[0]
            parts = ", ".join(f"{c['_label']} {int(c['votes']):,}" for c in comps)
            for c in comps[1:]:
                out.remove(c)
            first.update(votes=r['votes'], pct_listed=r['pct'])
            first['_fusion_open'] = False
            notes.append(f"{name} fusion ticket: {parts}.")
            continue
        if re.match(r'^write[- ]?ins?$', party, re.I) and not NON_CANDIDATE.match(name):
            # named write-in candidate: keep as a candidate
            code = WRITEIN_PARTY.get(name, 'WI')
            if (r['pct'] or 0) >= 0.5:
                notes.append(f"{name} was a write-in candidate" + (f" (party code {code})." if code != 'WI' else "."))
            out.append(dict(name=name, party=code, votes=r['votes'], pct_listed=r['pct'],
                            _label=party, _fusion_open=True))
            continue
        if NON_CANDIDATE.match(name) or NON_CANDIDATE.match(party):
            others.append(dict(name=name, votes=r['votes'], pct_listed=r['pct']))
            continue
        # same candidate on another line without a Total row (fusion without total)
        prev = [p for p in out if p['name'] == name]
        if prev and not any(p.get('_fusion_open') for p in prev):
            raise ValueError(f"duplicate candidate {name} without Total row")
        if 'withdrew' in flags or 'withdrawn' in flags:
            notes.append(f"{name} withdrew but remained on the ballot.")
        out.append(dict(name=name, party=party_code(party), votes=r['votes'], pct_listed=r['pct'],
                        _label=party, _fusion_open=True))
    for o in out:
        o.pop('_fusion_open', None)
        o.pop('_label', None)
    return out, others, notes

def build_entry(kind, r, rawdir, fips):
    html = open(os.path.join(rawdir, fname(r['page'])), encoding='utf-8').read()
    box = select_box(r['page'], html, r.get('special', False))
    cands, others, notes = collapse(box)
    total = box['total']
    rowsum = sum(c['votes'] for c in cands) + sum(o['votes'] or 0 for o in others)
    if total is None:
        total = rowsum
        notes.append("Total votes not listed in source; computed as sum of rows.")
    elif abs(rowsum - total) > max(2, 0.0005 * total):
        notes.append(f"Source rows sum to {int(rowsum):,} vs listed total {int(total):,}.")
    for c in cands:
        c['pct'] = round(100.0 * c['votes'] / total, 2)
    cands.sort(key=lambda c: -c['votes'])
    keep = [c for c in cands if c['pct'] >= 0.5 or c is cands[0] or c is cands[1]]
    rest = [c for c in cands if c not in keep]
    other_votes = sum(c['votes'] for c in rest) + sum(o['votes'] or 0 for o in others)
    other_names = [c['name'] for c in rest] + [o['name'] for o in others if (o['votes'] or 0) > 0]
    final = [dict(name=c['name'], party=c['party'], votes=int(c['votes']), pct=c['pct']) for c in keep]
    if other_votes > 0:
        final.append(dict(name="Others", party="O", votes=int(other_votes),
                          pct=round(100.0 * other_votes / total, 2)))
        nota = [o for o in others if o['name'].lower().startswith('none of these')]
        if nota:
            notes.append(f"'Others' includes None of These Candidates ({int(nota[0]['votes']):,} votes).")
    winner = cands[0]
    if len(cands) > 1 and cands[0]['votes'] == cands[1]['votes']:
        raise ValueError("tie")
    caucus = CAUCUS_OVERRIDE.get(winner['name'], winner['party'] if winner['party'] in ('D', 'R') else None)
    real = [c for c in cands]
    entry = dict(state=r['state'], stateFips=fips, year=r['year'])
    if kind == 'senate':
        entry['class'] = r['cls']
    entry.update(special=r.get('special', False), candidates=final, winner=winner['name'],
                 winnerParty=winner['party'], caucus=caucus,
                 uncontested=len(real) == 1, totalVotes=int(total))
    n = RACE_NOTES.get((kind, r['state'], r['year']))
    allnotes = ([n] if n else []) + notes
    entry['notes'] = " ".join(allnotes)
    entry['source'] = "https://en.wikipedia.org/wiki/" + r['page'].replace(' ', '_')
    return entry

def main():
    rawdir, outdir = sys.argv[1], sys.argv[2]
    os.makedirs(outdir, exist_ok=True)
    for kind, lst, fn in (('senate', races.senate_races(), 'senate.json'),
                          ('governor', races.governor_races(), 'governors.json')):
        out = []
        for r in lst:
            out.append(build_entry(kind, r, rawdir, races.STATES[r['state']][1]))
        out.sort(key=lambda e: (e['state'], e.get('class', 0)))
        with open(os.path.join(outdir, fn), 'w') as f:
            json.dump(out, f, indent=2, ensure_ascii=False)
            f.write('\n')
        print(f"wrote {len(out)} entries to {os.path.join(outdir, fn)}")

if __name__ == '__main__':
    main()
