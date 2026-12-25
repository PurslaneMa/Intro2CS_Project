import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
def hand_weight(v,f):
    x,y,z=v.T
    low=y<1.65
    a,b,c=f[low[f].all(1)].T
    adj=coo_matrix((np.ones(2*len(a),bool),(np.r_[a,b],np.r_[b,c])),shape=(len(v),)*2)
    _,label=connected_components(adj,directed=False)
    seeds=[np.where(low,sign*x,-np.inf).argmax() for sign in (-1,1)]
    mask=np.isin(label,label[seeds]) & low
    t=np.clip((1.65-y)/.22,0,1)
    return mask*t*t*(3-2*t)

class HandRelief:
    """Bound normal rotation and depth slope independently on the hand mesh."""
    def __init__(self,v,f,n):
        w=hand_weight(v,f)
        self.ids=ids=np.flatnonzero(w>0)
        self.w=w[ids]
        self.xyz=v[ids]
        faces=np.searchsorted(ids,f[(w[f]>0).all(1)])
        i,j=faces.ravel(),faces[:,[1,2,0]].ravel()
        self.i,self.j=np.r_[i,j],np.r_[j,i]
        length=lambda a: np.linalg.norm(a[ids[i]]-a[ids[j]],axis=1)
        l=length(v)
        self.length=np.r_[l,l]
        cap=np.full(len(ids),.009)
        radius=l/np.maximum(length(n),1e-10)
        np.minimum.at(cap,self.i,.14*np.r_[radius,radius])
        self.cap=self.envelope(cap,.075)
        self.dem=.18*self.cap
        np.minimum.at(self.dem,self.i,.10*self.length)

    def envelope(self,target,slope):
        # Multi-source shortest paths with initial costs equal to target depths.
        from scipy.sparse.csgraph import dijkstra
        from scipy.sparse import csr_matrix
        k=len(target)
        g=csr_matrix((slope*self.length,(self.i,self.j)),shape=(k+1,k+1))
        # Duplicate half edges must never double the permissible slope.
        a,b=g.nonzero()
        g.data[:]=slope*np.linalg.norm(self.xyz[a]-self.xyz[b],axis=1)
        source=csr_matrix((target,(np.full(k,k),np.arange(k))),shape=g.shape)
        from scipy.sparse import vstack
        graph=vstack([g[:k],source[k]],format='csr')
        return dijkstra(graph,indices=k)[:k]

    def apply(self,body,groove,amplitude):
        ids,w=self.ids,self.w
        # Reserve independent depth for incisions even on a saturated broad relief.
        for field,fraction,slope in [(body,.52,.09),(groove,.30,.20)]:
            budget=fraction*self.cap
            local=self.envelope(budget*np.tanh(field[ids]/budget),slope)
            field[ids]+=(local-field[ids])*w
        amplitude[ids]+=(np.minimum(amplitude[ids],self.dem)-amplitude[ids])*w

def verify():
    import json,itertools
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parent / 'earth'))
    from earth_fields import normals
    root=Path('export/earth')
    v=np.fromfile('export/V.bin','<f4').reshape(-1,3).astype(float)
    f=np.fromfile('export/F.bin','<u4').reshape(-1,3)
    w=hand_weight(v,f)
    m=(w>0)&(v[:,1]<1.43)
    n=np.rint(normals(v,f)*32767)/32767
    triangles=f[m[f].all(1)]
    assert len(triangles)>60000
    def cross(q):
        a,b,c=q.transpose(1,0,2)
        return np.cross(b-a,c-a)
    orig=v[triangles]
    ref=cross(orig)
    length=lambda p:np.linalg.norm(p[:,1]-p[:,0],axis=1)
    for layer in json.loads((root/'report.json').read_text())['layers']:
        q=np.fromfile(root/layer/'V.bin','<f4').reshape(-1,3)
        d=np.linalg.norm(q[m]-v[m],axis=1)
        split=np.fromfile(root/layer/'split.bin','<f4').reshape(-1,2)
        fixed,amp=split[triangles].astype('f2').astype(float).transpose(2,0,1)
        # Projected signed area is multi-affine in the three independent DEM samples.
        minimum=1
        for corner in itertools.product([0,1],repeat=3):
            p=orig-n[triangles]*(fixed+amp*corner)[...,None]
            minimum=min(minimum,((cross(p)*ref).sum(1)/(ref*ref).sum(1)).min())
        change=abs(length(q[triangles])/length(orig)-1)
        print(layer,len(d),np.count_nonzero(d),d.mean(),d.max(),np.percentile(change,99),change.max(),minimum)
        assert minimum>.08 and change.max()<.30 and d.mean()>.0001

if __name__=='__main__':
    verify()
