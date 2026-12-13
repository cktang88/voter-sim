#!/usr/bin/env python3
"""Base voter model from CES 2024 validated voters (replaces hand-set additive targets).

Two weighted, ridge-penalised logits fitted by IRLS:
  preference: Harris (vs Trump) among validated voters, weights vvweight_post
  turnout:    validated 2024 vote among citizens,         weights commonpostweight
Predictors: race(6), sex(2), age(5 adult bands), education(5), all two-way interactions among them,
state fixed effects and state x race effects. Ridge penalties: interactions 1, state 2, state x race 4
(in units of the information of one weighted respondent), which shrinks thin state x race groups toward
the national race effect (empirical-Bayes style).

Output data/research/ces_base_model.json:
  pref[cell] / turn[cell]: log-odds for each of the 300 adult cells (race,sex,age1..5,edu) at the
      vote-weighted average state effect;  stateRacePref[stateFips][race], stateRaceTurn[...]: offsets;
      stateRacePrefSd: posterior SD of each preference offset (Laplace, x Kish design effect).
usage: python3 -I scripts/research/ces_base_model.py <ces rec.pkl> <out json>
"""
import json, sys
import numpy as np, pandas as pd

ces = pd.read_pickle(sys.argv[1])
ces = ces[ces.sex.notna()].copy()
ces["sex"] = ces.sex.astype(int)
FIPS = sorted(ces.state.unique())
import importlib.util, os
_spec = importlib.util.spec_from_file_location("_ces_design", os.path.join(os.path.dirname(os.path.abspath(__file__)), "_ces_design.py"))
_m = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(_m)
NR, NS, NA, NE = _m.NR, _m.NS, _m.NA, _m.NE


def fit(df, y, w):
    return _m.fit(df, y, w, FIPS)


vote = ces[ces.harris.notna() & (ces.vvweight_post > 0)].copy()
pref, sr_pref, sd_pref = fit(vote, vote.harris.values, vote.vvweight_post)
cit = ces[ces.citizen & (ces.commonpostweight > 0) & ces.tookpost].copy()
turn, sr_turn, _ = fit(cit, cit.voted.values.astype(float), cit.commonpostweight)

# report national margins implied (validated voters)
def share(df, wcol, ycol, by):
    g = df.groupby(by)
    return (g.apply(lambda x: np.average(x[ycol], weights=x[wcol]))).round(3).to_dict()
print("CES Harris share by race:", share(vote, "vvweight_post", "harris", "race"))
print("by race x sex:", share(vote, "vvweight_post", "harris", ["race", "sex"]))
print("by race x age:", share(vote, "vvweight_post", "harris", ["race", "age"]))
print("turnout by race:", share(cit, "commonpostweight", "voted", "race"))
json.dump({"source": "CES 2024 Common Content, validated voters (doi:10.7910/DVN/X11EP6); scripts/research/ces_base_model.py",
           "cells": "index = ((race*2+sex)*5+ageBand)*5+edu, ageBand 0..4 = 18-24..65+",
           "pref": [round(v, 4) for v in pref], "turn": [round(v, 4) for v in turn],
           "stateRacePref": {k: [round(x, 4) for x in v] for k, v in sr_pref.items()},
           "stateRacePrefSd": {k: [round(x, 4) for x in v] for k, v in sd_pref.items()},
           "stateRaceTurn": {k: [round(x, 4) for x in v] for k, v in sr_turn.items()},
           "n": {"vote": int(len(vote)), "turnout": int(len(cit))}}, open(sys.argv[2], "w"))
