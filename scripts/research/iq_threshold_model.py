"""Latent-threshold model of age-normed IQ given educational attainment.
IQ = 100 + 15*Z, latent schooling propensity S ~ N(0,1), corr(Z,S)=rho. Education category k for an age band
is S between thresholds set from that band's education distribution (national ACS shares from the simulator's
public/data/states.bin). Then IQ | k is a (near-normal) mixture with
  mean = 100 + 15*rho*E[S|k],  sd = 15*sqrt(1 - rho^2 + rho^2*Var[S|k]).
Usage: python3 -I scripts/research/iq_threshold_model.py [states.bin states.json]  -> prints JSON."""
import json
import sys
from math import erf, exp, pi, sqrt

import numpy as np

AGES = ['16-17', '18-24', '25-34', '35-44', '45-64', '65+']


def phi(x):
    return exp(-x * x / 2) / sqrt(2 * pi) if np.isfinite(x) else 0.0


def Phi_inv(p):
    lo, hi = -10.0, 10.0
    for _ in range(80):
        mid = (lo + hi) / 2
        if 0.5 * (1 + erf(mid / sqrt(2))) < p:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def trunc_moments(a, b):
    """mean and variance of standard normal truncated to (a,b)."""
    Pa = 0.5 * (1 + erf(a / sqrt(2))) if np.isfinite(a) else 0.0
    Pb = 0.5 * (1 + erf(b / sqrt(2))) if np.isfinite(b) else 1.0
    Z = Pb - Pa
    m = (phi(a) - phi(b)) / Z
    ta = a * phi(a) if np.isfinite(a) else 0.0
    tb = b * phi(b) if np.isfinite(b) else 0.0
    v = 1 + (ta - tb) / Z - m * m
    return m, v


def table(shares, rho):
    cum = np.cumsum(shares)[:-1]
    th = [-np.inf] + [Phi_inv(c) for c in cum] + [np.inf]
    out = []
    for k in range(len(shares)):
        if shares[k] <= 0:
            out.append(None); continue
        m, v = trunc_moments(th[k], th[k + 1])
        out.append((round(100 + 15 * rho * m, 1), round(15 * sqrt(1 - rho ** 2 + rho ** 2 * v), 1)))
    return out


def main():
    binf = sys.argv[1] if len(sys.argv) > 1 else 'public/data/states.bin'
    jsf = sys.argv[2] if len(sys.argv) > 2 else 'public/data/states.json'
    m = json.load(open(jsf)); b = np.fromfile(binf, dtype='<f4')
    tot = np.zeros(360)
    for g in range(m['count']):
        tot += b[g * m['stride']: g * m['stride'] + 360]
    ae = tot.reshape(6, 2, 6, 5).sum(axis=(0, 1))
    shares = ae / ae.sum(1, keepdims=True)
    res = {'edu_shares_by_age': {AGES[a]: np.round(shares[a], 4).tolist() for a in range(6)}, 'by_rho': {}}
    for rho in [0.5, 0.6, 0.7]:
        res['by_rho'][str(rho)] = {AGES[a]: table(shares[a], rho) for a in range(1, 6)}
    print(json.dumps(res, indent=1))


if __name__ == '__main__':
    main()
