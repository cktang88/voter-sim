#!/usr/bin/env python3
"""Fetch (cached) the rendered Wikipedia article of every resolved candidate,
plus any extra titles given on the command line.
Usage: python3 -I fetch_pages.py resolved.json ["Extra title" ...]"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import fetch_wiki  # noqa

titles = list(sys.argv[2:])
res = json.load(open(sys.argv[1]))
for v in res.values():
    if v.get("wiki") and v["wiki"] not in titles:
        titles.append(v["wiki"])
ok = bad = 0
for i, t in enumerate(titles):
    p = fetch_wiki(t)
    if p:
        ok += 1
    else:
        bad += 1
        print("FAIL", t, flush=True)
    if i % 50 == 0:
        print(i, "/", len(titles), flush=True)
print("done ok", ok, "fail", bad)
