"""Shared helpers for building election JSON files."""
import html
import os
import re
import subprocess
import time

RAW_DIR = os.environ.get(
    "ELECTIONS_RAW_DIR",
    "/tmp/claude-0/s/670789969014/scratchpad/elections-raw2",
)
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "elections")
OUT_DIR = os.path.normpath(OUT_DIR)
UA = "voter-sim-research/0.1"

STATES = [
    # name, postal, fips
    ("Alabama", "AL", "01"), ("Alaska", "AK", "02"), ("Arizona", "AZ", "04"),
    ("Arkansas", "AR", "05"), ("California", "CA", "06"), ("Colorado", "CO", "08"),
    ("Connecticut", "CT", "09"), ("Delaware", "DE", "10"),
    ("District of Columbia", "DC", "11"), ("Florida", "FL", "12"),
    ("Georgia", "GA", "13"), ("Hawaii", "HI", "15"), ("Idaho", "ID", "16"),
    ("Illinois", "IL", "17"), ("Indiana", "IN", "18"), ("Iowa", "IA", "19"),
    ("Kansas", "KS", "20"), ("Kentucky", "KY", "21"), ("Louisiana", "LA", "22"),
    ("Maine", "ME", "23"), ("Maryland", "MD", "24"), ("Massachusetts", "MA", "25"),
    ("Michigan", "MI", "26"), ("Minnesota", "MN", "27"), ("Mississippi", "MS", "28"),
    ("Missouri", "MO", "29"), ("Montana", "MT", "30"), ("Nebraska", "NE", "31"),
    ("Nevada", "NV", "32"), ("New Hampshire", "NH", "33"), ("New Jersey", "NJ", "34"),
    ("New Mexico", "NM", "35"), ("New York", "NY", "36"),
    ("North Carolina", "NC", "37"), ("North Dakota", "ND", "38"), ("Ohio", "OH", "39"),
    ("Oklahoma", "OK", "40"), ("Oregon", "OR", "41"), ("Pennsylvania", "PA", "42"),
    ("Rhode Island", "RI", "44"), ("South Carolina", "SC", "45"),
    ("South Dakota", "SD", "46"), ("Tennessee", "TN", "47"), ("Texas", "TX", "48"),
    ("Utah", "UT", "49"), ("Vermont", "VT", "50"), ("Virginia", "VA", "51"),
    ("Washington", "WA", "53"), ("West Virginia", "WV", "54"),
    ("Wisconsin", "WI", "55"), ("Wyoming", "WY", "56"),
]
NAME_TO_POSTAL = {n: p for n, p, f in STATES}
POSTAL_TO_FIPS = {p: f for n, p, f in STATES}
POSTAL_TO_NAME = {p: n for n, p, f in STATES}

# 2020-census apportionment (118th/119th Congress)
APPORTIONMENT = {
    "AL": 7, "AK": 1, "AZ": 9, "AR": 4, "CA": 52, "CO": 8, "CT": 5, "DE": 1,
    "FL": 28, "GA": 14, "HI": 2, "ID": 2, "IL": 17, "IN": 9, "IA": 4, "KS": 4,
    "KY": 6, "LA": 6, "ME": 2, "MD": 8, "MA": 9, "MI": 13, "MN": 8, "MS": 4,
    "MO": 8, "MT": 2, "NE": 3, "NV": 4, "NH": 2, "NJ": 12, "NM": 3, "NY": 26,
    "NC": 14, "ND": 1, "OH": 15, "OK": 5, "OR": 6, "PA": 17, "RI": 2, "SC": 7,
    "SD": 1, "TN": 9, "TX": 38, "UT": 4, "VT": 1, "VA": 11, "WA": 10, "WV": 2,
    "WI": 8, "WY": 1,
}


def fetch(url, dest, pause=1.0):
    """Download url to dest with curl unless it already exists."""
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    subprocess.run(["curl", "-sSfL", "-A", UA, "-o", dest, url], check=True)
    time.sleep(pause)
    return dest


def wiki(page):
    dest = os.path.join(RAW_DIR, page.replace("/", "_") + ".html")
    return fetch("https://en.wikipedia.org/wiki/" + page, dest)


def strip_tags(s):
    s = re.sub(r"<sup[^>]*>.*?</sup>", "", s, flags=re.S)
    s = re.sub(r'<span style="display:none">.*?</span>', "", s, flags=re.S)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s).replace("\xa0", " ")
    return re.sub(r"\s+", " ", s).strip()


PARTY_CODES = {
    "Republican": "R", "Democratic": "D", "Democratic (DFL)": "D", "DFL": "D",
    "Democratic–Farmer–Labor": "D", "Democratic-Farmer-Labor": "D",
    "Democratic–NPL": "D", "Democratic-NPL": "D", "Democratic-Nonpartisan League": "D",
    "Libertarian": "L", "Green": "G", "Independent": "I", "Constitution": "C",
    "Working Families": "WF", "Conservative": "CON",
    "No Party Preference": "I", "Nonpartisan": "I",
}


def party_code(p):
    p = p.strip()
    if p in PARTY_CODES:
        return PARTY_CODES[p]
    if p.startswith("Democratic"):
        return "D"
    if p.startswith("Republican"):
        return "R"
    if p.startswith("Libertarian"):
        return "L"
    if p.startswith("Green"):
        return "G"
    if p.startswith("Independent"):
        return "I"
    return "O:" + p
