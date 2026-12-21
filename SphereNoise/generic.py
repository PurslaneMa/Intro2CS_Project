from engrave import ROOT,inputs,unit,perlin3,gradients,cut,cfg,np,json
from auto import prepare
import subprocess,sys

def waves(q,seed,f):
    rng=np.random.default_rng(seed)
    k=unit(rng.normal(size=(16,3)))*rng.uniform(.7,1.3,(16,1))
    return np.cos((q@k.T)*f*2*np.pi+rng.uniform(0,2*np.pi,16)).sum(1)/np.sqrt(8)

def cells(q,seed,f):
    from scipy.spatial import cKDTree
    sites=unit(np.random.default_rng(seed).normal(size=(round(16*f*f),3)))
    return cKDTree(sites).query(q)[0]*f

fields={'waves':waves,'cells':cells,'perlin':lambda q,seed,f:perlin3(q*f,seed)}
def evaluate(fn,Q,P,a,mode):
    def get(q):
        y=np.asarray(fn(unit(q)),float)
        if y.shape!=(len(q),) or not np.isfinite(y).all():
            raise ValueError('Expected one finite scalar per point')
        return y
    y=get(Q)
    if mode=='sphere': return y
    if mode!='hybrid': raise ValueError(mode)
    # Center all seven evaluations using a fixed spherical reference.
    mu=get(unit(np.random.default_rng(1).normal(size=(4096,3)))).mean()
    idx=a>1e-5
    x=P[idx]; s=0.
    for i in range(3):
        u=x[:,i]+1.71*i
        for j in range(2):
            v=x[:,(i+1)%3]+.84*i+j*np.pi/2
            q=np.column_stack([np.cos(u)*np.cos(v),np.sin(u)*np.cos(v),np.sin(v)])
            s+=get(np.roll(q,i,axis=1))-mu
    t=a[idx]*np.pi/2
    y=y.copy()
    y[idx]=mu+(y[idx]-mu)*np.cos(t)+s*np.sin(t)/np.sqrt(6)
    return y

def bake(fn,V,F,Q,P,a,mass,spacing,mode='sphere'):
    y=evaluate(fn,Q,P,a,mode)
    g=gradients(V,F,y)
    interval=np.average(g,weights=mass)*spacing
    if not np.isfinite(interval) or interval<=0 or spacing<=cfg['width']:
        raise ValueError('Need varying field and spacing > width')
    p=y/interval+cfg['offset']
    g=g/interval
    G=np.clip(g,max(1e-12,.12*np.median(g)),.84/cfg['width'])
    return np.column_stack([p,G]).astype('f'),dict(interval=float(interval),clippedVertexFraction=float(np.mean(g!=G)))

