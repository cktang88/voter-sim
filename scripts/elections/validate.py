#!/usr/bin/env python3
"""Validate senate.json / governors.json.

Usage: validate.py DATADIR [RAWDIR]
With RAWDIR, also cross-checks every race against the national summary pages
("YYYY United States Senate elections", "YYYY United States gubernatorial elections")."""
import json, os, re, sys, html as htmlmod
from collections import Counter, defaultdict
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import races

STATE_NAMES = {v[0]: k for k, v in races.STATES.items()}
problems = []

def flag(kind, msg):
    problems.append((kind, msg))
    print(f"  [{kind}] {msg}")

def check_entries(entries, label, expect_n):
    print(f"\n=== {label}: {len(entries)} entries")
    if len(entries) != expect_n:
        flag("COUNT", f"{label}: expected {expect_n}, got {len(entries)}")
    for e in entries:
        tag = f"{label} {e['state']} {e['year']}" + (f" class {e['class']}" if 'class' in e else "")
        c = e['candidates']
        s = sum(x['pct'] for x in c)
        if abs(s - 100) > 0.1:
            flag("PCT_SUM", f"{tag}: percentages sum to {s:.2f}")
        vs = sum(x['votes'] for x in c if x['votes'] is not None)
        if e.get('totalVotes') and vs != e['totalVotes']:
            flag("VOTE_SUM", f"{tag}: candidate votes sum {vs:,} != totalVotes {e['totalVotes']:,}")
        for x in c:
            if x['votes'] is not None and e.get('totalVotes'):
                if abs(100 * x['votes'] / e['totalVotes'] - x['pct']) > 0.011:
                    flag("PCT_CALC", f"{tag}: {x['name']} pct {x['pct']} inconsistent with votes")
        real = sorted([x for x in c if x['party'] != 'O'], key=lambda x: -x['votes'])
        if real[0]['name'] != e['winner'] or real[0]['party'] != e['winnerParty']:
            flag("WINNER", f"{tag}: winner field {e['winner']} != top vote-getter {real[0]['name']}")
        if e['winnerParty'] not in ('D', 'R'):
            flag("NON_DR_WINNER", f"{tag}: winner {e['winner']} ({e['winnerParty']}), caucus {e['caucus']}")
        if e['caucus'] not in ('D', 'R'):
            flag("CAUCUS", f"{tag}: caucus {e['caucus']!r}")
        if len(real) >= 2:
            a, b = real[0], real[1]
            def align(x):
                if x['name'] == e['winner']:
                    return e['caucus']
                return x['party']
            pair = sorted([align(a), align(b)])
            if pair != ['D', 'R']:
                flag("TOP_TWO", f"{tag}: top two {a['name']} ({a['party']}) {a['pct']}%, {b['name']} ({b['party']}) {b['pct']}%")
        if e.get('uncontested'):
            flag("UNCONTESTED", tag)

def text_of(path):
    s = open(path, encoding='utf-8').read()
    s = re.sub(r" data-mw='[^']*'", '', s)
    s = re.sub(r'<script.*?</script>|<style.*?</style>', '', s, flags=re.S)
    s = re.sub(r'<[^>]+>', ' ', s)
    s = htmlmod.unescape(s).replace('\xa0', ' ')
    s = re.sub(r'[ \t]+', ' ', s)
    return [l.strip() for l in s.split('\n') if l.strip()]

def summary_blocks(lines):
    """state -> list of candidate lists [(name, party, pct, isWinner)] from race-summary sections."""
    blocks = defaultdict(list)
    cur_state, cur = None, None
    for l in lines:
        st = re.sub(r'\s*\((Class \d|special|regular)\)\s*$', '', l, flags=re.I)
        st = re.sub(r'\s*\[ \w+ \]$', '', st)
        if st in STATE_NAMES:
            cur_state = STATE_NAMES[st]
            cur = None
            continue
        m = re.match(r'^▌\s*(Y\s+)?(.+?)\s*\(([^()]+)\)\s*([\d.]+)%', l)
        if m and cur_state:
            if cur is None:
                cur = []
                blocks[cur_state].append(cur)
            cur.append((m.group(2).strip(), m.group(3), float(m.group(4)), bool(m.group(1))))
        elif cur is not None and not l.startswith('Others') and not l.startswith('▌'):
            cur = None
    return blocks

def lastname(n):
    return surname(n).split()[-1]

def surname(n):
    n = re.sub(r'\b(Jr|Sr|III|II)\b\.?', '', n)
    n = re.sub(r'[^\w\s-]', ' ', n).replace('-', ' ').strip()
    w = n.split()
    return (w[0][0] + ' ' + w[-1]).lower() if len(w) > 1 else n.lower()

def crosscheck(entries, label, rawdir, pages_by_year):
    print(f"\n=== Cross-check {label} against national summary pages")
    nbad = 0
    for e in entries:
        page = pages_by_year.get(e['year'])
        if not page:
            continue
        blocks = summary_blocks(text_of(os.path.join(rawdir, page)))
        ws = surname(e['winner'])
        match = None
        for b in blocks.get(e['state'], []):
            if any(w and lastname(n) == lastname(e['winner']) for n, p, pct, w in b):
                match = b
        tag = f"{label} {e['state']} {e['year']}"
        if not match:
            flag("XCHECK", f"{tag}: winner {e['winner']} not found as winner on {page}")
            nbad += 1
            continue
        for n, p, pct, w in match:
            ours = [c for c in e['candidates'] if lastname(c['name']) == lastname(n)]
            if len(ours) > 1:
                ours = [c for c in ours if surname(c['name']) == surname(n)]
            if not ours:
                if pct >= 0.5:
                    flag("XCHECK", f"{tag}: summary lists {n} {pct}% not among our candidates")
                    nbad += 1
                continue
            if abs(ours[0]['pct'] - pct) > 0.15:
                flag("XCHECK", f"{tag}: {n} summary {pct}% vs ours {ours[0]['pct']}%")
                nbad += 1
    print(f"  cross-check discrepancies: {nbad}")

def main():
    datadir = sys.argv[1]
    rawdir = sys.argv[2] if len(sys.argv) > 2 else None
    sen = json.load(open(os.path.join(datadir, 'senate.json')))
    gov = json.load(open(os.path.join(datadir, 'governors.json')))

    check_entries(sen, "Senate", 100)
    per_state = Counter(e['state'] for e in sen)
    bad = {s: n for s, n in per_state.items() if n != 2}
    print(f"  states: {len(per_state)}; states without exactly 2 seats: {bad or 'none'}")
    if len(per_state) != 50 or bad:
        flag("COUNT", f"senate per-state counts {bad}")
    cls = Counter(e['class'] for e in sen)
    print(f"  by class: {dict(sorted(cls.items()))}  (expect 1:33, 2:33, 3:34)")
    for s, lst in defaultdict(list, {k: [e['class'] for e in sen if e['state'] == k] for k in per_state}).items():
        if len(set(lst)) != len(lst):
            flag("CLASS", f"{s} has duplicate class {lst}")
    cc = Counter(e['caucus'] for e in sen)
    pc = Counter(e['winnerParty'] for e in sen)
    print(f"  Senate composition by caucus (Jan 2027): {dict(cc)}")
    print(f"  Senate winners by party label: {dict(pc)}")
    yr = Counter((e['year'], e['special']) for e in sen)
    print(f"  by (year, special): {dict(sorted(yr.items()))}")

    check_entries(gov, "Governor", 50)
    gs = Counter(e['state'] for e in gov)
    if len(gs) != 50:
        flag("COUNT", "governor states != 50")
    print(f"  governors by party: {dict(Counter(e['winnerParty'] for e in gov))}")
    print(f"  governors by year: {dict(sorted(Counter(e['year'] for e in gov).items()))}")

    if rawdir:
        crosscheck(sen, "Senate", rawdir, {y: f"{y}_United_States_Senate_elections.html" for y in (2022, 2024, 2026)})
        crosscheck(gov, "Governor", rawdir, {y: f"{y}_United_States_gubernatorial_elections.html" for y in (2023, 2024, 2025, 2026)})

    print("\n=== Summary of flags")
    for k, n in sorted(Counter(k for k, _ in problems).items()):
        print(f"  {k}: {n}")

if __name__ == '__main__':
    main()
