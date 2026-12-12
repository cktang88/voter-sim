"""Cross-check model-derived citizen voting-age population (CVAP) against the Census's directly
published CVAP tables B29001 (by age) and B29002 (by education), which the model is not fitted to."""
import json, sys, numpy as np
X = sys.argv[1]
def read(t):
    L = open(f"{X}/{t}.dat").read().splitlines(); h = L[0].split('|')
    cols = [i for i, c in enumerate(h) if '_E' in c]
    return {r.split('|')[0].split('US')[1]: np.array([float(r.split('|')[i]) for i in cols]) for r in L[1:]}
A, E = read('b29001'), read('b29002')
for name in ['states', 'cds']:
    m = json.load(open(f'public/data/{name}.json')); b = np.fromfile(f'public/data/{name}.bin', '<f4').reshape(m['count'], m['stride'])
    cells = b[:, :360].reshape(-1, 6, 2, 6, 5); cit = b[:, 360:432].reshape(-1, 6, 2, 2, 3)
    cp = b[:, 432:455]
    c0 = np.clip(cit[:, :, :, 1, 0:2].sum(-1), 1e-4, 1 - 1e-4)
    L = np.log(c0 / (1 - c0)) + cp[:, :12].reshape(-1, 6, 2)
    cs = 1 / (1 + np.exp(-(L[:, :, :, None, None] + cp[:, None, None, 13:18, None] + cp[:, None, None, None, 18:23])))
    cv = cells[:, :, :, 1:, :] * cs  # g r s a5 e
    rs_model = cv.sum((3, 4)); rs_b05003 = cells[:, :, :, 1:, :].sum((3, 4)) * c0
    print('  race x sex citizen totals vs B05003: max rel diff %.3f%%' % (100 * np.nanmax(np.abs(rs_model / np.maximum(rs_b05003, 1) - 1) * (rs_b05003 > 1000))))
    errs = {'total': [], '45-64': [], '65+': [], 'edu': []}
    worst = []
    for g, gid in enumerate(m['ids']):
        if gid not in A: continue
        pa, pe = A[gid], E[gid]
        tot = cv[g].sum(); errs['total'].append(tot / pa[0] - 1)
        errs['45-64'].append(cv[g][:, :, 3].sum() / pa[3] - 1); errs['65+'].append(cv[g][:, :, 4].sum() / pa[4] - 1)
        ours = cv[g].sum((0, 1, 2)); ours = ours / ours.sum()
        pub = np.array([pe[1] + pe[2], pe[3], pe[4] + pe[5], pe[6], pe[7]]); pub = pub / pub.sum()
        d = np.abs(ours - pub).max(); errs['edu'].append(d); worst.append((d, m['names'][g], np.round(100 * ours, 1), np.round(100 * pub, 1)))
    print(f"== {name} ({len(errs['total'])} geos)")
    for k, v in errs.items():
        v = np.array(v) * 100
        print(f"  {k:6s} mean abs err {np.abs(v).mean():.2f}{'pts' if k=='edu' else '%'}  max {np.abs(v).max():.2f}")
    worst.sort(key=lambda x: -x[0])
    for w in worst[:3]: print('   worst edu:', w[1], 'model', w[2], 'published', w[3])
