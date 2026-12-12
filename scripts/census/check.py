import json, numpy as np, sys
d='public/data/'
for name in ['states','cds','counties']:
    m=json.load(open(d+name+'.json')); b=np.fromfile(d+name+'.bin','<f4').reshape(m['count'],m['stride'])
    cells=b[:,:360].reshape(-1,6,2,6,5); cit=b[:,360:432].reshape(-1,6,2,2,3)
    adult=cells[:,:,:,1:,:].sum(-1)  # g r s a
    cv=(adult*cit[:,:,:,1:2,0:2].sum(-1)).sum()
    print(name,'pop16+ %.1fM adults %.1fM CVAP %.1fM'%(cells.sum()/1e6, adult.sum()/1e6, cv/1e6))
    r=cells.sum((0,2,3,4)); print('  race %',np.round(100*r/r.sum(),1))
    e=cells[:,:,:,2:,:].sum((0,1,2,3)); print('  edu25+ %',np.round(100*e/e.sum(),1))
    if name=='states':
        i=m['ids'].index('06'); c=cells[i]; print('  CA race%',np.round(100*c.sum((1,2,3))/c.sum(),1))
        # white edu vs black edu nationally
        w=cells[:,0,:,2:,:].sum((0,1,2)); bl=cells[:,1,:,2:,:].sum((0,1,2)); print('  white25 edu',np.round(100*w/w.sum(),1),' black25',np.round(100*bl/bl.sum(),1))
        for a in m['attrs']:
            arr=b[:,a['offset']:a['offset']+a['C']*a['K']].reshape(-1,a['C'],a['K'])
            print('   ',a['key'],a['cond'],np.round(arr.mean((0,1)),3))
