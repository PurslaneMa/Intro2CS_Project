"""Periodic coordinates in turns. All differences are lifted across seams."""
import numpy as np
from scipy.sparse import csr_matrix,diags
from scipy.sparse.linalg import splu

def lift(x):return x-np.rint(x)

def harmonic(s,q):
    # Minimize Dirichlet energy within the same integer period class.
    i,j=s.i,s.j
    a=csr_matrix((s.cot,(i,j)),shape=s.graph.shape)
    a=a+a.T
    K=diags(a.sum(1).A.ravel())-a
    delta=lift(q[j]-q[i])*s.cot[:,None]
    rhs=np.column_stack([np.bincount(i,d)-np.bincount(j,d) for d in delta.T])
    correction=splu(K[1:,1:].tocsc()).solve(rhs[1:])
    out=q.copy()
    out[1:]+=correction
    if np.max(abs(lift(q[j]-q[i])+out[j]-q[j]-out[i]+q[i]))>=.5:
        raise ValueError('Period lift ambiguous')
    return out%1

def balance(s,n,m):
    # Integrate the area density first across slabs then around each cross section.
    cells=s.area.reshape(n,m,2).sum(2)
    def cdf(x):return (np.cumsum(x,axis=-1)-x)/x.sum(axis=-1,keepdims=True)
    u=cdf(cells.sum(1))
    v=cdf(cells+np.roll(cells,1,axis=0))
    return np.column_stack([u.repeat(m),v.ravel()])

def measure(s,q,aspect):
    a,b,c=q[s.f.T]
    x,y=lift(b-a),lift(c-a)
    if np.max(abs(x-y-lift(b-c)))>1e-7:raise ValueError('Nonclosing chart')
    det=x[:,1]*y[:,0]-x[:,0]*y[:,1]
    if det.min()<=0 or abs(det.sum()*.5-1)>1e-6:raise ValueError('Fold or degree error')
    ratio=det*.5*s.area.sum()/s.area
    A,B,C=s.v[s.f.T];X,Y=B-A,C-A
    dot=lambda a,b:np.einsum('ij,ij->i',a,b)
    x=x*[aspect,1];y=y*[aspect,1]
    K=(dot(X,X)*dot(y,y)+dot(Y,Y)*dot(x,x)-2*dot(x,y)*dot(X,Y))/(4*s.area*det*aspect)
    stretch=np.exp(np.arccosh(np.maximum(K,1)))
    avg=lambda x:float(np.average(x,weights=s.area))
    return dict(areaMAE=avg(abs(ratio-1)),stretch=avg(stretch),maxStretch=float(stretch.max()),flips=0)

def solve(s,n,m,regular=False):
    q=np.indices((n,m)).reshape(2,-1).T/[n,m]
    aspect=np.linalg.norm(grid_edges(s.v,n,m,0),axis=2).mean()*n/(np.linalg.norm(grid_edges(s.v,n,m,1),axis=2).mean()*m)
    charts={'raw':q,'area':balance(s,n,m),'harmonic':harmonic(s,q)}
    if regular:
        aspect=np.sqrt(1-.35**2)/.35
    report={k:measure(s,z,aspect) for k,z in charts.items()}
    if regular:
        t=q[:,1]*2*np.pi
        a=(t+.35*np.sin(t))/(2*np.pi)
        h=np.arctan2(np.sqrt(.65)*np.sin(t/2),np.sqrt(1.35)*np.cos(t/2))/np.pi
        for key,ref in [('area',a),('harmonic',h)]:
            report[key]['analyticMaxTurns']=float(np.abs(lift(charts[key]-np.column_stack([q[:,0],ref]))).max())
    return charts,report,aspect

def grid_edges(v,n,m,axis):
    x=v.reshape(n,m,3)
    return np.roll(x,-1,axis=axis)-x

def periodic(q,aspect,seed=42):
    rng=np.random.default_rng(seed)
    k=rng.integers(-4,5,(24,2))
    k[:,0]=np.rint(k[:,0]*aspect)
    angle=rng.uniform(0,2*np.pi,len(k))
    return np.sin(2*np.pi*q@k.T+angle).sum(1)/np.sqrt(len(k))
