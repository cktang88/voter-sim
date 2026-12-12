#!/usr/bin/env python3
"""CPS November 2024 Voting Supplement, Table 4b (Census P20-587): reported turnout of citizens by state and
race / Hispanic origin. Writes data/research/cps/state_race_turnout_2024.json:
  {fips: {race index: [percent voted of citizens, 90% margin of error, citizens (thousands)]}}
race index as in the app: 0 white non-Hispanic, 1 Black alone, 2 Hispanic, 3 Asian alone.
usage: python3 -I scripts/research/cps_state_race.py <vote04b_2024.xlsx> <out.json>
"""
import json, sys
import pandas as pd

NAMES = {"ALABAMA": "01", "ALASKA": "02", "ARIZONA": "04", "ARKANSAS": "05", "CALIFORNIA": "06", "COLORADO": "08", "CONNECTICUT": "09",
         "DELAWARE": "10", "DISTRICT OF COLUMBIA": "11", "FLORIDA": "12", "GEORGIA": "13", "HAWAII": "15", "IDAHO": "16", "ILLINOIS": "17",
         "INDIANA": "18", "IOWA": "19", "KANSAS": "20", "KENTUCKY": "21", "LOUISIANA": "22", "MAINE": "23", "MARYLAND": "24",
         "MASSACHUSETTS": "25", "MICHIGAN": "26", "MINNESOTA": "27", "MISSISSIPPI": "28", "MISSOURI": "29", "MONTANA": "30",
         "NEBRASKA": "31", "NEVADA": "32", "NEW HAMPSHIRE": "33", "NEW JERSEY": "34", "NEW MEXICO": "35", "NEW YORK": "36",
         "NORTH CAROLINA": "37", "NORTH DAKOTA": "38", "OHIO": "39", "OKLAHOMA": "40", "OREGON": "41", "PENNSYLVANIA": "42",
         "RHODE ISLAND": "44", "SOUTH CAROLINA": "45", "SOUTH DAKOTA": "46", "TENNESSEE": "47", "TEXAS": "48", "UTAH": "49",
         "VERMONT": "50", "VIRGINIA": "51", "WASHINGTON": "53", "WEST VIRGINIA": "54", "WISCONSIN": "55", "WYOMING": "56", "UNITED STATES": "US"}
RACE = {"White non-Hispanic alone": 0, "Black alone": 1, "Hispanic (any race)": 2, "Asian alone": 3}
x = pd.read_excel(sys.argv[1], header=None)
out = {}
for _, r in x.iterrows():
    st, grp = str(r[0]).strip().upper(), str(r[1]).strip()
    if st not in NAMES or grp not in RACE:
        continue
    try:
        pct, moe, cit = float(r[12]), float(r[13]), float(r[3])
    except (TypeError, ValueError):
        continue  # "-" : base too small
    if pct != pct or moe != moe:
        continue
    out.setdefault(NAMES[st], {})[RACE[grp]] = [pct, moe, cit]
json.dump({"source": "Census CPS November 2024, P20-587 Table 4b (reported voting of citizens)", "states": out}, open(sys.argv[2], "w"))
print(len(out), out["US"], out["13"])
