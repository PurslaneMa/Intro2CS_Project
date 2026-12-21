import numpy as np
from scipy.sparse import csc_matrix
from scipy.sparse.linalg import splu
def initialize(v,f,central=False):
 n=len(v)
 # puncture at frontmost point of the belly
 cent=v[f].mean(1)-v.mean(0)
 a,b,c=f[np.argmax(cent[:,2]-2.2*np.linalg.norm(cent[:,:2],axis=1))] if central else f[np.argmax(v[f,2].mean(1))]
 i=f.ravel();j=f[:,[1,2,0]].ravel()
 L=csc_matrix((-np.ones(len(i)),(i,j)),shape=(n,n))
 d=np.bincount(i).astype(float);d[[a,b,c]]+=1
 L.setdiag(d)
 rhs=np.zeros((n,2));rhs[b,0]=1;rhs[c,1]=1
 del i,j
 
 lu=splu(L,permc_spec='MMD_AT_PLUS_A',diag_pivot_thresh=0,options={'SymmetricMode':True})
 xy=lu.solve(rhs)
 del lu
 
 uv=(xy-xy[a])@np.linalg.inv(xy[[b,c]]-xy[a])@np.array([[1,0],[.5,.8660254]])
 uv-=uv.mean(0)
 uv/=np.median(np.linalg.norm(uv,axis=1))
 for i in range(10):
  r=(uv**2).sum(1)
  q=np.column_stack((2*uv,r-1))/(1+r[:,None])
  m=q.mean(0)
  uv-=m[:2]*1.35
  uv*=np.exp(-m[2]*1.35)
 U,_,V=np.linalg.svd(q.T@(v-v.mean(0)))
 q=q@(U@V)
 def det(q,f):
  a,b,c=q[f].transpose(1,0,2)
  return (a*np.cross(b-a,c-a)).sum(1)
 if np.median(det(q,f))<0:q[:,0]*=-1
 for it in range(16):
  d=det(q,f)
  k=d.argmin()
  if d[k]>2e-11:break
  a=q[f[k,0]].copy()
  sel=np.sum((q-a)**2,1)<.45**2
  ff=f[sel[f].any(1)]
  r=q[sel]-a
  r2=(r*r).sum(1,keepdims=True)
  start=q[sel].copy()
  
  for power in [.29,.2,.12,.06,.03,.01]:
   t=a+r*(1+(.12**2/(r2+max(1e-17,200*abs(d[k]))))*(1-r2/.45**2)**3)**power
   q[sel]=t/np.linalg.norm(t,axis=1,keepdims=True)
   if np.min(det(q,ff))>0: break
  else:
   q[sel]=start
   break
 return q

