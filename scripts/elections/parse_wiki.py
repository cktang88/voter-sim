"""Parse Wikipedia "Election box" tables (Template:Election box begin) from rendered HTML."""
import re, html as htmlmod

def clean(s):
    s = re.sub(r'<sup[^>]*class="[^"]*reference[^"]*".*?</sup>', '', s, flags=re.S)
    s = re.sub(r'<style.*?</style>', '', s, flags=re.S)
    s = re.sub(r'<[^>]+>', ' ', s)
    s = htmlmod.unescape(s)
    s = s.replace('\xa0', ' ')
    return re.sub(r'\s+', ' ', s).strip()

def num(s):
    s = clean(s).replace(',', '').replace('%', '').strip()
    s = s.replace('−', '-')
    m = re.match(r'^-?\d+(\.\d+)?$', s)
    return float(s) if m else None

def strip_datamw(s):
    return re.sub(r" data-mw='[^']*'", '', s)

def headings_index(page):
    """List of (pos, level, text) for h2/h3/h4/h5 headings."""
    out = []
    for m in re.finditer(r'<h([2-5])[^>]*>(.*?)</h\1>', page, flags=re.S):
        out.append((m.start(), int(m.group(1)), clean(m.group(2))))
    return out

def heading_path(heads, pos):
    path = {}
    for p, lvl, txt in heads:
        if p > pos:
            break
        path[lvl] = txt
        for l in list(path):
            if l > lvl:
                del path[l]
    return [path[k] for k in sorted(path)]

def find_tables(page):
    """Yield (start, end, html) for top-level tables (handles nesting)."""
    pos = 0
    while True:
        m = re.search(r'<table\b', page[pos:])
        if not m:
            return
        start = pos + m.start()
        depth = 0
        for t in re.finditer(r'<(/?)table\b', page[start:]):
            depth += -1 if t.group(1) else 1
            if depth == 0:
                end = start + t.end() + 1
                break
        else:
            return
        yield start, end, page[start:end]
        pos = end

def parse_box(tbl):
    cap = re.search(r'<caption>(.*?)</caption>', tbl, flags=re.S)
    caption = clean(cap.group(1)) if cap else ''
    rows = []
    total = None
    for tr in re.finditer(r'<tr([^>]*)>(.*?)</tr>', tbl, flags=re.S):
        attrs, body = tr.group(1), tr.group(2)
        cells = re.findall(r'<(td|th)([^>]*)>(.*?)</\1>', body, flags=re.S)
        texts = [clean(c[2]) for c in cells]
        if 'vcard' in attrs:
            party = cand = None
            nums = []
            for tag, a, inner in cells:
                if 'class="org"' in a or "class=\"org\"" in a:
                    party = clean(inner)
                elif 'class="fn"' in a:
                    parts = [clean(x) for x in re.split(r'<br\s*/?>|</?li\b[^>]*>|<p\b[^>]*>|</p>|<div\b[^>]*>|</div>', inner)]
                    parts = [x for x in parts if x]
                    cand = parts[0] if parts else clean(inner)
            # numeric cells after the candidate
            numeric = [num(c[2]) for c in cells if 'class="org"' not in c[1] and 'class="fn"' not in c[1]]
            numeric = [x for x in numeric]
            # first numeric cell = votes, second = pct (skip color cell which is empty)
            vals = [clean(c[2]) for c in cells if 'class="org"' not in c[1] and 'class="fn"' not in c[1]]
            vals = [v for v in vals if v != '']
            votes = num(vals[0]) if len(vals) > 0 else None
            pct = num(vals[1]) if len(vals) > 1 else None
            if cand is None:
                cand = party  # write-in / "None of these candidates" rows
                party = party
            rows.append(dict(party=party, name=cand, votes=votes, pct=pct, raw=vals))
        else:
            if texts and any(re.match(r'^(Total votes|Total)$', t, re.I) for t in texts[:2]):
                nn = [num(c[2]) for c in cells[1:]]
                nn = [x for x in nn if x is not None]
                if nn:
                    total = nn[0]
    return dict(caption=caption, rows=rows, total=total)

def election_boxes(page):
    page2 = strip_datamw(page)
    heads = headings_index(page2)
    boxes = []
    for start, end, tbl in find_tables(page2):
        if 'plainrowheaders' not in tbl[:300] or 'vcard' not in tbl:
            continue
        b = parse_box(tbl)
        b['headings'] = heading_path(heads, start)
        b['pos'] = start
        boxes.append(b)
    return boxes
