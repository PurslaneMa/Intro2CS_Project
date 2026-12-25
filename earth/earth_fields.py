import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from scipy.sparse import csr_matrix
from surface import Surface
import json,hashlib

def normals(v,f):
    n=np.zeros_like(v)
    for t in np.array_split(f,32):
        a,b,c=v[t.T]
        z=np.cross(b-a,c-a)
        for i in t.T: np.add.at(n,i,z)
    return n/np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-15)

def principal(s):
    # Fit the symmetric normal derivative in local tangent frames.
    n=s.smooth(s.walk,normals(s.v,s.f),12)
    n/=np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-12)
    u=np.cross(n,np.eye(3)[abs(n).argmin(1)])
    u/=np.linalg.norm(u,axis=1,keepdims=True)
    v=np.cross(n,u)
    g=s.graph.copy()
    dot=lambda x,y:np.einsum('ij,ij->i',x,y)
    for start in range(0,s.n,30000):
        stop=min(start+30000,s.n)
        edges=slice(g.indptr[start],g.indptr[stop])
        j=g.indices[edges]
        i=np.repeat(np.arange(start,stop),np.diff(g.indptr[start:stop+1]))
        dx=s.v[j]-s.v[i];dn=n[j]-n[i]
        x,y=dot(dx,u[i]),dot(dx,v[i])
        a,b=dot(dn,u[i]),dot(dn,v[i])
        avg=lambda z:np.bincount(i-start,z)
        A,B,C=avg(x*x),avg(x*y),avg(y*y)
        det=np.maximum(A*C-B*B,1e-20)
        h=(avg(a*x)*C-avg(a*y)*B)/det
        k=(avg(b*y)*A-avg(b*x)*B)/det
        cross=(avg(a*y)*A-avg(a*x)*B+avg(b*x)*C-avg(b*y)*B)/det
        theta=.5*np.arctan2(cross,h-k)+np.where(h+k>0,np.pi/2,0)
        confidence=np.clip(np.hypot(h-k,cross)/(abs(h)+abs(k)+.5),0,1)
        t=theta[i-start]
        align=(x*np.cos(t)+y*np.sin(t))**2/(x*x+y*y+1e-20)
        g.data[edges]=(1+45*confidence[i-start]*align**5)/dot(dx,dx)
    g.data/=np.repeat(np.asarray(g.sum(1)).ravel(),np.diff(g.indptr))
    return g

def generate(s,c):
    rng=np.random.default_rng(c['seed'])
    x=rng.normal(size=s.n)
    p=np.zeros_like(x);last=0
    for end,w in zip(c['scales'],c['weights'],strict=True):
        if end<=last:raise ValueError('scales must increase')
        x=s.smooth(s.walk,x,end-last)
        p+=w*x/x.std();last=end
    yield 'multi',p
    g=principal(s)
    yield 'principal',s.smooth(g,p,c['guideSteps'])
    r=s.smooth(s.walk,rng.normal(size=s.n),14)
    for name,(feed,kill,steps) in c['reactions'].items():
        b=.28*(r>np.quantile(r,.79));a=1-2*b
        for _ in range(steps):
            ab=a*b*b
            a,b=(a+.8*(.8*(s.walk@a-a)-ab+feed*(1-a)),
                 b+.8*(.4*(s.walk@b-b)+ab-(feed+kill)*b))
        yield name,b

if __name__=='__main__':
    c=json.loads(Path(__file__).with_name('earth.json').read_text())
    d=np.load('SphereNoise/NaiwaLeg.npz')
    s=Surface(d['V'],d['F'])
    for name,y in generate(s,c):
        target=Path('export')/name
        target.mkdir(exist_ok=True,parents=True)
        p=s.calibrate(y,c['spacing'],0)
        table=s.table(p,c['width'])
        assert np.isfinite(table).all()
        table.tofile(target/'phase.bin')
        print(name,np.percentile(p,[0,25,50,75,100]),flush=True)
