#!/usr/bin/env python3
"""Issue-referendum model from CES 2024 policy questions.

For every policy item, support is modelled separately among validated Harris voters and validated Trump
voters (weights vvweight_post), with the same design as the base vote model (scripts/research/
ces_base_model.py): race, sex, age band, education, all two-way interactions, state effects and
state x race effects, ridge-penalised the same way.

The app then asks "how would this simulated electorate vote on X?" as
    sum over cells of voters x [ pD x support|Harris voter + (1 - pD) x support|Trump voter ]
so the referendum inherits everything the election model already calibrates (who votes where, and how
each group in each county votes). Respondents who skipped an item are dropped from that item.

usage: python3 -I scripts/research/ces_issues.py <rec.pkl> <ces24.csv> <out json>
"""
import importlib.util, json, os, sys
import numpy as np, pandas as pd

# reuse the base model's design and fitting code
spec = importlib.util.spec_from_file_location("bm", os.path.join(os.path.dirname(os.path.abspath(__file__)), "_ces_design.py"))
bm = importlib.util.module_from_spec(spec); spec.loader.exec_module(bm)

ISSUES = [
    # id, CES column, topic, short label, full question wording (CES 2024 Common Content)
    ("abortion_choice", "CC24_324a", "Abortion", "Abortion legal as a matter of choice", "Always allow a woman the right to obtain an abortion as a matter of choice"),
    ("abortion_limited", "CC24_324b", "Abortion", "Abortion only for rape, incest, life", "Permit abortion only in case of rape, incest or when the woman's life is in danger"),
    ("abortion_ban", "CC24_324c", "Abortion", "Ban abortion in all cases", "Make abortions illegal in all circumstances"),
    ("abortion_expand", "CC24_324d", "Abortion", "Expand abortion access", "Expand access to abortion, including making it more affordable, broadening the types of providers who can offer care, and protecting access to abortion clinics"),
    ("contraception", "CC24_340a", "Abortion", "Protect access to contraception", "Prohibit government restrictions on the provision of, and access to, contraceptives"),
    ("abortion_bill", "CC24_340b", "Abortion", "Bar restrictions on abortion services", "Prohibit government restrictions on the provision of, and access to, abortion services"),
    ("assault_ban", "CC24_321a", "Guns & police", "Ban assault rifles", "Ban assault rifles"),
    ("concealed", "CC24_321b", "Guns & police", "Easier concealed-carry permits", "Make it easier for people to obtain concealed-carry permit"),
    ("background", "CC24_321c", "Guns & police", "Background checks on all gun sales", "Require criminal background checks on all gun sales"),
    ("police_up", "CC24_321d", "Guns & police", "10% more police", "Increase the number of police on the street by 10 percent, even if it means fewer funds for other public services"),
    ("police_down", "CC24_321e", "Guns & police", "10% fewer police, more services", "Decrease the number of police on the street by 10 percent, and increase funding for other public services"),
    ("gun_package", "CC24_321f", "Guns & police", "Safer Communities Act package", "Increase spending on mental health and school safety; allow police to confiscate guns from people deemed to be dangerous by a judge; prohibit people convicted of domestic violence from owning guns; enhance background checks on minors; increase penalties for illegal gun purchases"),
    ("legal_status", "CC24_323a", "Immigration", "Legal status for working immigrants", "Grant legal status to all illegal immigrants who have held jobs and paid taxes for at least 3 years, and not been convicted of any felony crimes"),
    ("border_patrol", "CC24_323b", "Immigration", "More border patrols", "Increase the number of border patrols on the US-Mexican border"),
    ("wall", "CC24_323c", "Immigration", "Build a border wall", "Build a wall between the U.S. and Mexico"),
    ("dreamers", "CC24_323d", "Immigration", "Citizenship path for Dreamers", "Provide permanent resident status to children of immigrants who were brought to the United States by their parents (Dreamers), with a pathway to citizenship if they meet the citizenship requirements and have committed no crimes"),
    ("asylum", "CC24_340f", "Immigration", "Deny asylum after illegal crossing", "Deny access to asylum for immigrants who cross the US-Mexico border illegally"),
    ("epa_co2", "CC24_326a", "Environment & energy", "EPA regulates CO₂", "Give the Environmental Protection Agency power to regulate carbon dioxide emissions"),
    ("renewables", "CC24_326b", "Environment & energy", "20% renewable electricity", "Require that at least 20 percent of electricity be generated with renewable sources such as wind, solar, or hydroelectric power"),
    ("epa_enforce", "CC24_326c", "Environment & energy", "Stronger clean air/water enforcement", "Strengthen the Environmental Protection Agency enforcement of the Clean Air Act and Clean Water Act even if it costs U.S. jobs"),
    ("fossil", "CC24_326d", "Environment & energy", "More fossil fuel production", "Increase fossil fuel production in the U.S."),
    ("leases", "CC24_326e", "Environment & energy", "Halt oil/gas leases on federal land", "Halt new oil and gas leases on federal lands"),
    ("gas_stoves", "CC24_326f", "Environment & energy", "Block a gas-stove ban", "Prevent the government from banning gas stoves"),
    ("zoning", "CC24_328a", "Economy & health", "Relax zoning for apartments", "Relax local zoning laws in your state to allow for construction of more apartments and condos"),
    ("housing_credit", "CC24_328b", "Economy & health", "Tax incentives for low-income housing", "Expand federal tax incentives to encourage developers to build homes for people who make less than half of the average income in your area"),
    ("medicaid_work", "CC24_328c", "Economy & health", "Medicaid work requirement", "Require able-bodied adults under 64 years of age who do not have dependents to have a job in order to receive Medicaid"),
    ("aca_repeal", "CC24_328d", "Economy & health", "Repeal the Affordable Care Act", "Repeal the Affordable Care Act"),
    ("medicaid_expand", "CC24_328e", "Economy & health", "Expand Medicaid", "Expand Medicaid to cover individuals making less than $25,000 and families making less than $40,000 a year"),
    ("student_loans", "CC24_323f", "Economy & health", "Forgive $20k of student debt", "Forgive up to $20,000 of student loan debt for each person"),
    ("tax_cuts", "CC24_341a", "Economy & health", "Extend the 2017 tax cuts", "Extend the tax cuts enacted in 2017, which reduced individual and corporate income tax rates and limited deductions on mortgage interest and state and local taxes"),
    ("corp_tax", "CC24_341b", "Economy & health", "Corporate tax 21% → 28%", "Raise the corporate income tax rate from 21 percent to 28 percent"),
    ("top_tax", "CC24_341c", "Economy & health", "Top tax rate to 35% over $400k", "Allow tax rates on those earning $400,000 or more a year to rise to 35 percent"),
    ("infrastructure", "CC24_341d", "Economy & health", "$150B/yr on infrastructure", "Spend $150 billion a year for 8 years on construction and repair of roads and bridges, rail, public transit, airports, water systems, broadband internet, and electric grid"),
    ("marriage", "CC24_340c", "Rights & tech", "Federal recognition of same-sex marriage", "Require that all federal agencies recognize same-sex marriages and interracial marriages"),
    ("tiktok", "CC24_340d", "Rights & tech", "Ban TikTok unless sold", "Ban TikTok unless China sells it to a US company"),
    ("surveillance", "CC24_340e", "Rights & tech", "Renew warrantless surveillance", "Renew the federal surveillance programs that were adopted after 9/11 which allow the government to search private electronic data without a search warrant"),
]

rec = pd.read_pickle(sys.argv[1])
rec = rec[rec.sex.notna()].copy()
rec["sex"] = rec.sex.astype(int)
raw = pd.read_csv(sys.argv[2], usecols=["caseid"] + [x[1] for x in ISSUES])
df = rec.merge(raw, on="caseid", how="left")
FIPS = sorted(df.state.unique())
vote = df[df.harris.notna() & (df.vvweight_post > 0)].copy()
print("validated two-party voters", len(vote))

out = {"source": "CES 2024 Common Content (doi:10.7910/DVN/X11EP6), validated voters; scripts/research/ces_issues.py",
       "cells": "index = ((race*2+sex)*5+ageBand)*5+edu, ageBand 0..4 = 18-24..65+; values are log-odds of support",
       "issues": []}
for iid, col, topic, label, q in ISSUES:
    item = {"id": iid, "col": col, "topic": topic, "label": label, "question": q}
    nat = {}
    for side, val in (("D", 1), ("R", 0)):
        s = vote[(vote.harris == val) & vote[col].notna()]
        y = (s[col].values == 1).astype(float)
        cells, sr, _ = bm.fit(s, y, s.vvweight_post, FIPS, want_sd=False)
        item["cells" + side] = [round(float(v), 3) for v in cells]
        item["state" + side] = {k: [round(float(x), 3) for x in v] for k, v in sr.items()}
        nat[side] = float(np.average(y, weights=s.vvweight_post))
        item["n" + side] = int(len(s))
    s = vote[vote[col].notna()]
    item["cesVoters"] = round(float(np.average(s[col].values == 1, weights=s.vvweight_post)), 4)
    item["cesHarris"], item["cesTrump"] = round(nat["D"], 4), round(nat["R"], 4)
    print(f"{iid:16s} voters {item['cesVoters']:.3f}  Harris {nat['D']:.3f}  Trump {nat['R']:.3f}")
    out["issues"].append(item)
json.dump(out, open(sys.argv[3], "w"), separators=(",", ":"))
print("wrote", sys.argv[3], os.path.getsize(sys.argv[3]) // 1024, "KB")
