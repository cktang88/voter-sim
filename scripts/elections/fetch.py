#!/usr/bin/env python3
"""Fetch rendered Wikipedia HTML pages into a raw directory (cached).
Usage: fetch.py RAWDIR "Page title" ["Page title" ...]"""
import os, sys, time, urllib.parse, subprocess

UA = "voter-sim-research/0.1"

def fname(title):
    return title.replace(" ", "_").replace("/", "_") + ".html"

def fetch(rawdir, title, force=False):
    path = os.path.join(rawdir, fname(title))
    if os.path.exists(path) and os.path.getsize(path) > 1000 and not force:
        return path
    url = "https://en.wikipedia.org/wiki/" + urllib.parse.quote(title.replace(" ", "_"))
    for attempt in range(4):
        r = subprocess.run(["curl", "-sL", "-A", UA, "-o", path, "-w", "%{http_code}", url],
                           capture_output=True, text=True)
        code = r.stdout.strip()
        time.sleep(1.2)
        if code == "200":
            return path
        print(f"  {title}: HTTP {code}, retry", file=sys.stderr)
        time.sleep(5 * (attempt + 1))
    if os.path.exists(path):
        os.remove(path)
    return None

if __name__ == "__main__":
    rawdir = sys.argv[1]
    os.makedirs(rawdir, exist_ok=True)
    for t in sys.argv[2:]:
        p = fetch(rawdir, t)
        print(("OK   " if p else "FAIL ") + t)
