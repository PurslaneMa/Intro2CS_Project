"""Sphere-space multiscale preconditioner. No anatomical labels."""
import numpy as np
from scipy.sparse import csr_matrix
import torch as t

def lattice(q,h):
    xyz=q.numpy()/h
    base=np.floor(xyz).astype(np.int32)
    frac=xyz-base
    m=len(q)
    side=int(2/h)+6
    stride=np.array([side**2,side,1],np.int32)
    keys=(base+side//2)@stride
    offsets=np.indices((2,2,2)).reshape(3,8).T
    idx=keys[:,None]+(offsets@stride).astype(np.int32)
    unique,ix=np.unique(idx,return_inverse=True)
    data=np.ones((m,8),'f')
    for axis in range(3):
        data*=np.where(offsets[:,axis],frac[:,axis,None],1-frac[:,axis,None])
    return csr_matrix((data.ravel(),ix.ravel().astype(np.int32),np.arange(0,8*m+1,8,dtype=np.int32)),shape=(m,len(unique)))

def polish(Q,edges,D,scale,metric,dot,cross,floor,weights,F):
    q=Q.clone()
    def measures(q):
        a,x,y=edges(q)
        j=dot(a,cross(x,y))/(D*scale)
        k=metric(x,y)/(2*scale*j.clamp_min(1e-8))
        return j,k
    j0,_=measures(q)
    focus=1+3*(-j0.log()).clamp(0,3)
    def loss(q):
        j,k=measures(q)
        cost=1.1*j.clamp_min(1e-8).log().square()+4*k.clamp_min(1).log()
        return (weights*focus*cost).mean()
    for h in (.08,.032):
        A=lattice(Q,h)
        for it in range(5):
            q.requires_grad_(True)
            old=loss(q)
            old.backward()
            with t.no_grad():
                g=q.grad-q*dot(q.grad,q)[:,None]
                v=A.T@g.numpy()
                v/=np.maximum(np.linalg.norm(v,axis=1,keepdims=True),np.percentile(np.linalg.norm(v,axis=1),80))
                # A bad face only constrains the lattice nodes supporting it.
                for _ in range(6):
                    direction=t.from_numpy(A@v)
                    trial=t.nn.functional.normalize(q-.035*h*direction)
                    a,x,y=edges(trial)
                    bad=dot(a,cross(x,y))<floor*1.015
                    if not bad.any():break
                    nodes=np.unique(A.indices.reshape(-1,8)[F[bad].numpy()])
                    v[nodes]*=.35
                direction=t.from_numpy(A@v)
                for step in (.035,.0175,.00875,.004375,.0021875):
                    cand=t.nn.functional.normalize(q-step*h*direction)
                    a,x,y=edges(cand)
                    if (dot(a,cross(x,y))<floor).any():continue
                    new=loss(cand)
                    if new<old:
                        q=cand
                        print(h,it,step,float(old),float(new),flush=True)
                        break
                else:
                    q=q.detach()
                    break
        np.save('export/joint/polish'+str(h)+'.npy',q.detach().numpy())
    return q.detach()

if __name__=='__main__':
    from joint import Q,edges,D,scale,metric,dot,cross,floor,weights,F
    polish(Q,edges,D,scale,metric,dot,cross,floor,weights,F)
