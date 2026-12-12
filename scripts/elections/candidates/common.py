"""Shared helpers for the candidate-attribute pipeline (stdlib only)."""
import html, os, re, subprocess, sys, time, unicodedata, urllib.parse

UA = "voter-sim-research/0.1 (candidate attribute dataset)"
SCRATCH = os.environ.get("CAND_SCRATCH", "/tmp/claude-0/s/670789969014/scratchpad/cand")
WIKI_DIR = os.path.join(SCRATCH, "wiki")
DL_DIR = os.path.join(SCRATCH, "dl")
RACE_DIRS = [os.path.join(os.path.dirname(SCRATCH), d) for d in ("elections-raw", "elections-raw2")]

SUFFIX = {"jr", "sr", "ii", "iii", "iv", "v"}


def strip_accents(s):
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


def name_tokens(name):
    """Lower-case tokens with quotes/nicknames, initials and suffixes dropped."""
    s = strip_accents(html.unescape(name)).lower()
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[\"“”‘’'].*?[\"“”‘’']", " ", s)  # "Nickname"
    s = s.replace("-", " ").replace(".", " ").replace(",", " ")
    toks = [t for t in s.split() if t and t not in SUFFIX]
    return toks


def name_key(name):
    t = name_tokens(name)
    long = [x for x in t if len(x) > 1]
    if not long:
        return None
    return (long[0], long[-1])


def last_name(name):
    t = [x for x in name_tokens(name) if len(x) > 1]
    return t[-1] if t else None


def title_from_href(href):
    href = html.unescape(href)
    m = re.match(r"(?:https?://en\.wikipedia\.org)?(?:/wiki/|\./)([^?#]+)", href)
    if not m:
        return None
    return urllib.parse.unquote(m.group(1)).replace("_", " ")


ANCHOR = re.compile(r"<a\s([^>]*)>(.*?)</a>", re.S)


def anchors(htm):
    """Yield (pos, title, text, is_red) for wiki links."""
    for m in ANCHOR.finditer(htm):
        attrs, inner = m.group(1), m.group(2)
        hm = re.search(r'href="([^"]+)"', attrs)
        if not hm:
            continue
        href = hm.group(1)
        red = "redlink=1" in href or 'class="new"' in attrs
        t = title_from_href(href)
        if not t or ":" in t.split(" ")[0] and re.match(r"^(File|Category|Help|Special|Wikipedia|Template|Portal|Talk):", t):
            continue
        text = html.unescape(re.sub(r"<[^>]+>", "", inner)).strip()
        yield m.start(), t, text, red


def fname(title):
    return title.replace(" ", "_").replace("/", "_") + ".html"


def fetch_wiki(title, force=False, pause=1.0):
    os.makedirs(WIKI_DIR, exist_ok=True)
    path = os.path.join(WIKI_DIR, fname(title))
    if os.path.exists(path) and os.path.getsize(path) > 1000 and not force:
        return path
    if os.path.exists(path + ".404") and not force:
        return None
    url = "https://en.wikipedia.org/wiki/" + urllib.parse.quote(title.replace(" ", "_"))
    for attempt in range(5):
        r = subprocess.run(["curl", "-sL", "-A", UA, "-o", path, "-w", "%{http_code}", url],
                           capture_output=True, text=True)
        code = r.stdout.strip()
        time.sleep(pause)
        if code == "200":
            return path
        if code == "404":
            open(path + ".404", "w").close()
            break
        print(f"  {title}: HTTP {code}, retry", file=sys.stderr)
        time.sleep(10 * (attempt + 1))
    if os.path.exists(path):
        os.remove(path)
    return None


def text_of(htm):
    htm = re.sub(r"<(script|style)\b.*?</\1>", " ", htm, flags=re.S)
    return html.unescape(re.sub(r"<[^>]+>", " ", htm))
