"""Tree-cotree periodic harmonic coordinates from only V and F."""
import argparse,json,sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from scipy.sparse import csr_matrix,diags
from scipy.sparse.csgraph import breadth_first_order
from scipy.sparse.linalg import splu
from surface import Surface
from topology_assets import validate
from periodic_map import lift,measure,periodic
from topology import engrave,ply


def cycle(a,b,parent):
    # First traverse the non-tree edge a->b, then return via the tree.
    def chain(v):
        path=[]
        while v>=0:
            path.append(int(v))
            v=parent[v]
        return path
    left,right=chain(a),chain(b)
    while left and right and left[-1]==right[-1]:
        common=left.pop()
        right.pop()
    return np.array([common]+left[::-1]+right)


def basis(s):
    i,j=s.i,s.j
    _,parent=breadth_first_order(s.graph,int(s.v[:,0].argmax()))
    # Each halfedge is indexed by 3*face+corner.
    order=np.argsort(i.astype('i8')*s.n+j)
    opposite=np.empty(len(i),int)
    opposite[order]=np.argsort(j.astype('i8')*s.n+i)
    eligible=(parent[i]!=j)&(parent[j]!=i)
    a,b=np.arange(len(i))//3,opposite//3
    dual=csr_matrix((np.ones(eligible.sum()),(a[eligible],b[eligible])),shape=(len(s.f),)*2)
    visited,dp=breadth_first_order(dual,0)
    if len(visited)!=len(s.f):raise ValueError('Disconnected dual')
    extra=np.flatnonzero(eligible&(i<j)&(dp[a]!=b)&(dp[b]!=a))
    if len(extra)!=2:raise ValueError('Expected genus one')
    cuts=np.zeros((len(i),2))
    loops=[]
    for k,h in enumerate(extra):
        loops.append(cycle(i[h],j[h],parent))
        path=cycle(a[h],b[h],dp)
        for face,other in zip(path,np.roll(path,-1)):
            edge=3*face+int(np.flatnonzero(b[3*face:3*face+3]==other)[0])
            cuts[edge,k]=1
            cuts[opposite[edge],k]=-1
    if np.any(cuts.reshape(-1,3,2).sum(1)):raise ValueError('Open cocycle')
    return cuts,loops


def solve(s,cuts,positive):
    i,j=s.i,s.j
    A=csr_matrix((s.cot,(i,j)),shape=s.graph.shape)
    A=A+A.T
    if positive:A.data=np.maximum(A.data,.001)
    K=diags(A.sum(1).A.ravel())-A
    rhs=cuts*A[i,j].A.reshape(-1,1)
    rhs=np.column_stack([np.bincount(i,t,minlength=s.n) for t in rhs.T])
    q=np.zeros_like(rhs)
    q[1:]=splu(K[1:,1:].tocsc()).solve(rhs[1:])
    delta=q[j]-q[i]+cuts
    G=delta.T@(s.cot[:,None]*delta)
    # Gauss reduction in the Dirichlet metric. Integer column operations
    # preserve the winding lattice, unlike an arbitrary PCA rotation.
    U=np.eye(2,dtype=int)
    for _ in range(64):
        H=U.T@G@U
        if H[0,0]>H[1,1]:
            U=U[:,::-1].copy()
            continue
        k=round(H[0,1]/H[0,0])
        if not k:break
        U[:,1]-=k*U[:,0]
    D=delta@U
    if abs(D).max()>=.5:raise ValueError('Underresolved periodic edge')
    u,v=D[::3],-D[2::3]
    det=u[:,1]*v[:,0]-u[:,0]*v[:,1]
    if det.sum()<0:U[:,1]*=-1
    q=((q-q[s.v[:,0].argmax()])@U)%1
    aspect=float(np.sqrt(H[1,1]/H[0,0]))
    return q,aspect,measure(s,q,aspect)


def parameterize(v,f):
    if not __debug__:raise RuntimeError('Mesh validation requires Python without -O')
    s=Surface(v,f)
    try:info=validate(s,1)
    except AssertionError as e:raise ValueError('Expected one closed outward genus-one manifold') from e
    cuts,loops=basis(s)
    for positive in [False,True]:
        try:
            q,aspect,metrics=solve(s,cuts,positive)
            break
        except ValueError:
            if positive:raise
    winding=np.array([lift(q[np.roll(loop,-1)]-q[loop]).sum(0) for loop in loops])
    if not np.allclose(winding,winding.round(),atol=1e-7) or abs(round(np.linalg.det(winding)))!=1:
        raise ValueError('Invalid period basis')
    info.update(metrics,aspect=aspect,positiveFallback=positive,winding=winding.round().astype(int).tolist())
    return q,loops,info



def rebalance(s,q,aspect,steps=8):
    """Periodic density transport. Smooth the source before solving Poisson."""
    from scipy.ndimage import map_coordinates
    shape=(128,64)
    k=np.meshgrid(*(np.fft.fftfreq(n,1/n) for n in shape),indexing='ij')
    denom=(k[0]/aspect)**2+k[1]**2
    denom[0,0]=1
    best=measure(s,q,aspect)
    for _ in range(steps):
        i,j=(q*np.array(shape)).T
        hist=np.zeros(shape)
        for x in [0,1]:
            for y in [0,1]:
                w=(1-abs(i%1-x))*(1-abs(j%1-y))
                np.add.at(hist,((i.astype(int)+x)%shape[0],(j.astype(int)+y)%shape[1]),s.mass*w)
        freq=np.fft.fft2(hist/hist.mean()-1)*np.exp(-.5*((k[0]/6)**2+(k[1]/4)**2))
        def component(axis):
            c=-1j*freq*k[axis]/(2*np.pi*denom*(aspect**2 if axis==0 else 1))
            return map_coordinates(np.fft.ifft2(c).real,[i,j],order=3,mode='grid-wrap')
        move=np.column_stack([component(0),component(1)])
        for step in [.55,.275,.1375,.06875,.034375]:
            if abs(step*move).max()>.25:continue
            proposal=(q+step*move)%1
            try:score=measure(s,proposal,aspect)
            except ValueError:continue
            if score['areaMAE']<best['areaMAE']-1e-5:
                q,best=proposal,score
                break
        else:break
    return q,best


def run(mesh,out,shuffle=False):
    data=np.load(mesh,allow_pickle=False)
    v,f=data['V'],data['F']
    rng=np.random.default_rng(42)
    idx=rng.permutation(len(v)) if shuffle else np.arange(len(v))
    faces=np.argsort(idx)[f]
    if shuffle:rng.shuffle(faces)
    q,loops,info=parameterize(v[idx],faces)
    q=q[np.argsort(idx)]
    out.mkdir(exist_ok=True,parents=True)
    np.save(out/'turns.npy',q)
    (out/'cycles.json').write_text(json.dumps([idx[t].tolist() for t in loops]))
    s=Surface(v,f)
    area,info['balanced']=rebalance(s,q,info['aspect'])
    winding=[lift(area[idx[np.roll(t,-1)]]-area[idx[t]]).sum(0) for t in loops]
    if not np.allclose(winding,info['winding'],atol=1e-7,rtol=0):
        raise ValueError('Density correction changed the winding basis')
    np.save(out/'balanced.npy',area)
    wave=periodic(area,info['aspect'])
    info['periodError']=float(abs(wave-periodic(area+[1,-1],info['aspect'])).max())
    table,new,depth,info['engraving']=engrave(Surface(v,f),wave,.115)
    ply(out/'engraved.ply',new,f)
    np.savez_compressed(out/'engraved.npz',V=new,F=f,phase=table,depth=depth)
    info['shuffled']=shuffle
    (out/'report.json').write_text(json.dumps(info,indent=2))
    print(mesh,info,flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('mesh',type=Path)
    p.add_argument('--out',type=Path,default=Path('export/auto_torus'))
    p.add_argument('--shuffle',action='store_true')
    args=p.parse_args()
    run(args.mesh,args.out,args.shuffle)
