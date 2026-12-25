"""Reproducible closed assets. Right handed, Y up. Parameter axes in turns."""
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components

TAU=2*np.pi
def grid(n,m):
    a=np.arange(n*m).reshape(n,m)
    b=np.roll(a,-1,1);c=np.roll(a,-1,0)
    d=np.roll(c,-1,1)
    return np.stack([a,b,c,b,d,c],-1).reshape(-1,3)

def ring(n,m,variable=False,knot=False):
    u=TAU*np.arange(n)/n
    v=TAU*np.arange(m)/m
    if knot:
        # (2,3) torus knot. Both centerline and the material frame are periodic.
        def center(t):
            r=1+.42*np.cos(3*t)
            return np.column_stack([r*np.cos(2*t),.42*np.sin(3*t),r*np.sin(2*t)])
        def unit(z):return z/np.linalg.norm(z,axis=1,keepdims=True)
        tangent=unit(center(u+1e-5)-center(u-1e-5))
        normal=unit(center(u)-np.column_stack([np.cos(2*u),0*u,np.sin(2*u)]))
        binormal=unit(np.cross(tangent,normal))
        normal=np.cross(binormal,tangent)
        v=v[None,:]-3*u[:,None]
        xyz=center(u)[:,None,:]+.16*(normal[:,None,:]*np.cos(v)[...,None]+binormal[:,None,:]*np.sin(v)[...,None])
    else:
        u=u[:,None]
        r,h=.35,0
        if variable:
            a,b=np.random.default_rng(20261221).uniform(0,TAU,2)
            r=.29+.085*np.cos(2*u+a)+.035*np.cos(5*u-.4)
            h=.16*np.sin(2*u+b)+.07*np.sin(3*u)
        rho=1+r*np.cos(v)+0*u
        xyz=np.stack([rho*np.cos(u),np.broadcast_to(h+r*np.sin(v),rho.shape),rho*np.sin(u)],-1)
    return xyz.reshape(-1,3).astype('f'),grid(n,m)

def double_hole(n=192,rings=24,wall=14):
    # Join two punctured half-stadiums along their common diameter.
    coords=[];idx={};faces=[]
    def vertex(x,y,z):
        key=tuple(np.round([x,y,z],10))
        if key not in idx:
            idx[key]=len(coords);coords.append(key)
        return idx[key]
    t=TAU*np.arange(n)/n
    x,z=np.cos(t),np.sin(t)
    scale=np.where(x<0,1,1/np.maximum(abs(x),abs(z)))
    def quad(a,b,c,d):
        faces.extend([(a,b,c),(a,c,d)])
    for sign in [1,-1]:
        for up in [1,-1]:
            prev=None
            for r in np.linspace(0,1,rings+1):
                rad=.48+r*(scale-.48)
                line=[vertex(sign*(-1+X),.24*up,Z) for X,Z in zip(rad*x,rad*z)]
                if prev is not None:
                    for i in range(n):
                        ids=[prev[i-1],prev[i],line[i],line[i-1]]
                        quad(*(ids if sign*up>0 else ids[::-1]))
                prev=line
    # Boundary edges of the top carry the induced orientation.
    edges=set()
    for tri in faces:
        if coords[tri[0]][1]<0:continue
        for i,j in zip(tri,tri[1:]+tri[:1]):
            if (j,i) in edges:edges.remove((j,i))
            else:edges.add((i,j))
    for i,j in sorted(edges):
        a,b=i,j
        for y in np.linspace(.24,-.24,wall+1)[1:]:
            c,d=[vertex(coords[k][0],y,coords[k][2]) for k in (i,j)]
            quad(b,a,c,d)
            a,b=c,d
    v=np.array(coords);f=np.array(faces)
    # Round the rims without introducing open boundary vertices.
    g=csr_matrix((np.ones(f.size),(f.ravel(),f[:,[1,2,0]].ravel())),shape=(len(v),)*2)
    for _ in range(9):v=.45*v+.55*(g@v)/g.sum(1).A
    return v.astype('f'),f

def validate(s,genus):
    g=s.graph
    assert connected_components(g,directed=False)[0]==1
    chi=s.n-g.nnz//2+len(s.f)
    assert chi==2-2*genus
    a,b,c=s.v[s.f.T]
    volume=(np.cross(b,c)*a).sum()/6
    assert volume>0
    # Opposite edges in each oriented vertex link must form one cycle.
    successor=dict(zip((s.i.astype(np.int64)*s.n+s.j).tolist(),s.f[:,[2,0,1]].ravel().tolist()))
    for i in range(s.n):
        adj=g.indices[g.indptr[i]:g.indptr[i+1]]
        start=j=int(adj[0])
        for k in range(len(adj)):
            j=successor[i*s.n+j]
            if j==start:break
        assert k+1==len(adj) and j==start
    return dict(vertices=s.n,triangles=len(s.f),chi=chi,genus=genus,area=float(s.area.sum()),volume=float(volume))
