"""Shared CES cell-model design and ridge-logit fit (used by ces_base_model.py and ces_issues.py)."""
import numpy as np

NR, NS, NA, NE = 6, 2, 5, 5


def design(df, fips_list):
    cols, names, pen = [], [], []
    def add(v, name, p):
        cols.append(v.astype(float)); names.append(name); pen.append(p)
    n = len(df)
    add(np.ones(n), "icept", 0)
    r, s, a, e = df.race.values, df.sex.values, df.age.values, df.edu.values
    for k in range(1, NR): add(r == k, f"r{k}", 0.01)
    add(s == 1, "s1", 0.01)
    for k in range(1, NA): add(a == k, f"a{k}", 0.01)
    for k in range(1, NE): add(e == k, f"e{k}", 0.01)
    dims = {"r": (r, NR), "s": (s, NS), "a": (a, NA), "e": (e, NE)}
    for x, y in [("r", "s"), ("r", "a"), ("r", "e"), ("s", "a"), ("s", "e"), ("a", "e")]:
        vx, kx = dims[x]; vy, ky = dims[y]
        for i in range(1, kx):
            for j in range(1, ky):
                add((vx == i) & (vy == j), f"{x}{i}{y}{j}", 1.0)
    st = df.state.values
    for f in fips_list: add(st == f, f"st{f}", 2.0)
    for f in fips_list:
        for k in range(NR): add((st == f) & (r == k), f"sr{f}_{k}", 4.0)
    return np.column_stack(cols), names, np.array(pen)


def irls(X, y, w, pen, iters=30):
    w = np.asarray(w, float); w = w / w.mean()
    b = np.zeros(X.shape[1])
    P = np.diag(pen)
    for _ in range(iters):
        eta = X @ b
        p = 1 / (1 + np.exp(-eta))
        W = w * p * (1 - p)
        H = X.T @ (X * W[:, None]) + P
        g = X.T @ (w * (y - p)) - P @ b
        step = np.linalg.solve(H, g)
        b += step
        if np.abs(step).max() < 1e-6:
            break
    # posterior covariance (Laplace), inflated by the Kish design effect of the survey weights
    deff = 1 + (w.std() / w.mean()) ** 2
    return b, np.linalg.inv(H) * deff


def fit(df, y, w, FIPS, want_sd=True):
    X, names, pen = design(df, FIPS)
    b, cov = irls(X, y, w, pen)
    coef = dict(zip(names, b))
    ix = {n: i for i, n in enumerate(names)}
    rk = df.race.values.astype(int)
    xbar = [np.average(X[rk == k], axis=0, weights=w.values[rk == k]) for k in range(NR)]
    # cell predictions at the weighted-average state effect
    stw = df.groupby("state")[w.name].sum().reindex(FIPS, fill_value=0)
    st_mean = sum(coef[f"st{f}"] * stw[f] for f in FIPS) / stw.sum()
    cells = []
    for r in range(NR):
        for s in range(NS):
            for a in range(NA):
                for e in range(NE):
                    v = coef["icept"] + st_mean
                    v += coef.get(f"r{r}", 0) + coef.get(f"s{s}", 0) + coef.get(f"a{a}", 0) + coef.get(f"e{e}", 0)
                    for (x, i), (yy, j) in [(("r", r), ("s", s)), (("r", r), ("a", a)), (("r", r), ("e", e)), (("s", s), ("a", a)), (("s", s), ("e", e)), (("a", a), ("e", e))]:
                        v += coef.get(f"{x}{i}{yy}{j}", 0)
                    cells.append(v)
    sr, sd = {}, {}
    for f in FIPS:
        sr[f"{int(f):02d}"] = [coef[f"st{f}"] - st_mean + coef[f"sr{f}_{k}"] for k in range(NR)]
        # SD of how race k votes in this state: the model's prediction for the average member of race k
        # (national covariate mix) placed in this state. Its parts are strongly anti-correlated, so the
        # separate SDs of the state and state x race coefficients would overstate it.
        if not want_sd:
            continue
        sdk = []
        for k in range(NR):
            x = xbar[k].copy()
            x[[ix[n] for n in names if n.startswith("st") or n.startswith("sr")]] = 0
            x[ix[f"st{f}"]] = 1; x[ix[f"sr{f}_{k}"]] = 1
            sdk.append(float(np.sqrt(x @ cov @ x)))
        sd[f"{int(f):02d}"] = sdk
    return np.array(cells), sr, sd


