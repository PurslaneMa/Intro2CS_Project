"""Full-resolution coupled sphere-wave and normal-displacement optimization."""
from pathlib import Path
import json, math, sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'earth'))
import numpy as np
import torch as t
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from earth_fields import normals,Surface
root=Path('export')
out=root/'joint'
out.mkdir(exist_ok=True)
cfg=json.loads((Path(__file__).resolve().parent.parent / 'earth' / 'earth.json').read_text())
graph=json.loads((root/'graph.json').read_text())
base=graph['config']
assert base['field']=='waves' and base['mode']=='sphere'
def read(name,k=3):
    return np.fromfile(root/(name+'.bin'),'<u4' if name=='F' else '<f4').reshape(-1,k)
v=read('V').astype(float)
f=read('F').astype(np.int32)
s=Surface(v,f)
n=normals(v,f)
q0=read('Q').astype(float)
p0,g=read('phase',2).astype(float).T
height=1-np.clip(read('meters',1).ravel()/5600,0,1)**.65
b=s.smooth(s.walk,p0,cfg['bodySteps'])
lo,hi=np.percentile(b,[3,97])
rng=np.random.default_rng(base['seed'])
k=rng.normal(size=(16,3))
k=k/np.linalg.norm(k,axis=1,keepdims=True)*rng.uniform(.7,1.3,(16,1))*base['frequency']*2*np.pi
offset=rng.uniform(0,2*np.pi,16)
interval=json.loads((Path('cache')/graph['cacheKey']/'stats.json').read_text())['interval']
def init():
    # Upper envelope from measured normal rotation, propagated across edges.
    cap=np.full(len(v),cfg['bodyDepth']+cfg['groove']+cfg['relief'])
    length=np.empty(len(s.i))
    for idx in np.array_split(np.arange(len(s.i)),40):
        i,j=s.i[idx],s.j[idx]
        l=length[idx]=np.linalg.norm(v[i]-v[j],axis=1)
        np.minimum.at(cap,i,.22*l/np.maximum(1e-10,np.linalg.norm(n[i]-n[j],axis=1)))
    def envelope(x,slope):
        m=len(v)
        a=csr_matrix((np.r_[length*slope,x],(np.r_[s.i,np.full(m,m,np.int32)],np.r_[s.j,np.arange(m,dtype=np.int32)])),shape=(m+1,m+1))
        return dijkstra(a,indices=m)[:m]
    cap=envelope(cap,.16)
    cap=np.minimum(cap,s.smooth(s.walk,cap,20))
    broad=np.clip((b-lo)/(hi-lo),0,1)
    broad=cfg['bodyDepth']*broad**2*(3-2*broad)
    amp=np.minimum(cfg['relief'],.23*cap)
    return envelope(np.minimum(broad,.55*cap),.22),amp,cap

t.set_num_threads(6)
T=lambda x:t.as_tensor(x,dtype=t.float32)
dot=lambda a,b:(a*b).sum(-1)
cross=lambda a,b:t.linalg.cross(a,b)
norm=lambda x:dot(x,x).sqrt()
V,N,Q,P,G,H,B,K,O=map(T,(v,n,q0,p0,g,height,b,k.T,offset))
F=t.from_numpy(f).long()
def wave(q):return (q@K+O).cos().sum(1)/(math.sqrt(8)*interval)
W=wave(Q)
def field(q):
    delta=wave(q)-W
    p=P+delta
    u=((B+delta-lo)/(hi-lo)).clamp(0,1)
    body=cfg['bodyDepth']*u.square()*(3-2*u)
    groove=cfg['groove']*(.5+.5*(math.pi*(2*(p-p.round()).abs()/(G.clamp_min(1e-8)*cfg['width'])).clamp_max(1)).cos())
    return p,body,groove

def edges(x):
    a,b,c=x[F].unbind(1)
    return a,b-a,c-a
_,X,Y=edges(V)
Z=cross(X,Y)
D=norm(Z)
scale=4*math.pi/float(D.double().sum()/2)
xx,yy,xy=dot(X,X),dot(Y,Y),dot(X,Y)
def metric(x,y):
    return ((dot(x,x)*yy+dot(y,y)*xx-2*dot(x,y)*xy)/D.square()).clamp_min(0)
def barrier(r):
    return r-1-(r.clamp_min(.08)).log()+100*(.08-r).clamp_min(0).square()
a0,x0,y0=edges(Q)
floor=.85*dot(a0,cross(x0,y0))
_,l0,r0=edges(P)
def energy(q,d,amp,cap):
    p,body,groove=field(q)
    a,x,y=edges(q)
    j=dot(a,cross(x,y))/(D*scale)
    area=j.clamp_min(1e-8).log().square()
    distortion=metric(x,y)/(2*scale*j.clamp_min(1e-8))-1
    _,l,r=edges(p)
    freq=(l.square()*yy+r.square()*xx-2*l*r*xy)/D.square()
    texture=((freq*base['spacing']**2+.01).sqrt()-1).square()
    texture=texture+.2*base['spacing']**2*((l-l0).square()*yy+(r-r0).square()*xx-2*(l-l0)*(r-r0)*xy)/D.square()
    d=d+t.minimum(groove,.22*cap)
    _,x,y=edges(V-N*(d+amp*H)[:,None])
    ratio=dot(cross(x,y),Z)/D.square()
    strain=metric(x-X,y-Y)
    fidelity=((d-body-groove)/.012).square()
    # Area-weighted CVaR of log anisotropy, updated once per iteration.
    tail=(distortion+1).clamp_min(1).log()
    with t.no_grad():
        order=tail.argsort()
        cum=weights[order].cumsum(0)
        threshold=tail[order[t.searchsorted(cum,.9*cum[-1])]]
    cvar=threshold+10*(tail-threshold).relu()
    face=4*cvar+.8*area+8*distortion+.6*texture+1.4*strain+.45*barrier(ratio)
    loss=(face*weights).sum()+(fidelity*mass).sum()
    stats=[float(z.detach()) for z in (loss,area.mean(),distortion.mean(),texture.mean(),strain.mean(),fidelity.mean(),j.min(),ratio.min())]
    return loss,stats
weights=D/D.mean()
mass=T(s.mass/s.mass.mean()*len(f)/len(v))
def run(steps):
    global B,b,lo,hi,P,G,l0,r0
    from sphere_flow import polish
    if '--reuse-flow' in sys.argv:
        q=T(np.load(out/'polish0.032.npy'))
    else:
        q=polish(Q,edges,D,scale,metric,dot,cross,floor,weights,F)
    # Re-evaluate the broad target on the transported phase before fine tuning.
    shift=wave(q)-W
    from joint_phase import compensate
    corrected,widths,phase_loss=compensate(s,p0+shift.numpy(),base['spacing'],cfg['width'])
    P=T(corrected)-shift
    G=T(widths)
    _,l0,r0=edges(T(corrected))
    b=s.smooth(s.walk,corrected,cfg['bodySteps'])
    lo,hi=np.percentile(b,[3,97])
    B=T(b)-shift
    broad,amp,cap=map(T,init())
    _,body,groove=field(q)
    d=broad
    hist=[]
    # Mesh diffusion preconditions the long-wavelength component of the gradient.
    from scipy.sparse import diags
    walk=s.walk.astype('f')
    walk=.65*walk+diags(np.full(len(v),.35,dtype='f'))

    # Limit each tangent step using the smallest incident spherical altitude.
    alt=dot(a0,cross(x0,y0))/t.maximum(norm(x0-y0),t.maximum(norm(x0),norm(y0)))
    bound=t.full_like(P,float('inf'))
    for idx in F.T:
        bound.scatter_reduce_(0,idx,.04*alt,reduce='amin')
    for it in range(steps+1):
        q.requires_grad_(True)
        d.requires_grad_(True)
        loss,stats=energy(q,d,amp,cap)
        print(it,np.round(stats,6),flush=True)
        hist.append(stats)
        if it==steps:break
        loss.backward()
        with t.no_grad():
            dq=q.grad-q*dot(q.grad,q)[:,None]
            dd=d.grad
            lr=.8/(1+it*.15)
            dq=dq*(lr*2.e-7/(1+norm(dq)*.001))[:,None]
            long=dq.numpy()
            for _ in range(16):
                long=walk@long
            dq=.25*dq+1.5*T(long)
            dq*=t.minimum(t.ones_like(bound),bound/norm(dq).clamp_min(1e-15))[:,None]
            dd=lr*4.e-7*dd/(1+dd.abs()*.001)
            candidate=t.nn.functional.normalize(q-dq)
            # Freeze only offending proposals, keeping the previous feasible iterate.
            for _ in range(12):
                a,x,y=edges(candidate)
                bad=dot(a,cross(x,y))<floor
                if not bad.any():break
                candidate[F[bad].flatten()]=q[F[bad].flatten()]
            else:candidate=q.detach().clone()
            q=candidate
            d=t.minimum((d-dd).clamp_min(0),.55*cap)
    p,_,inc=field(q.detach())
    d=d.detach()+t.minimum(inc,.22*cap)
    np.savez(out/'solve.npz',q=q.detach().numpy(),p=p.numpy(),d=d.detach().numpy(),amp=amp.numpy(),hist=hist,gradient=G.numpy(),phase_loss=phase_loss)
if __name__=='__main__':run(int(sys.argv[1]) if len(sys.argv)>1 else 24)
