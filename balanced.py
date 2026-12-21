import numpy as np
from scipy.spatial import cKDTree
from scipy.special import eval_legendre
def unit(x):return x/np.maximum(np.linalg.norm(x,axis=-1,keepdims=True),1e-12)
def gabor(q,seed,f):
 rng=np.random.default_rng(seed)
 n=max(48,round(24*f*f))
 j=np.arange(n);y=1-2*(j+.5)/n;r=np.sqrt(1-y*y)
 phi=j*2.39996323+rng.uniform(-.13,.13,n)
 c=unit(np.column_stack([r*np.cos(phi),y,r*np.sin(phi)])+rng.normal(size=(n,3))*.22/np.sqrt(n))
 k=unit(np.cross(c,[.24,1.,.15])+rng.normal(size=c.shape)*.16)
 k=unit(k-c*(k*c).sum(1,keepdims=True))
 phase=rng.uniform(-np.pi,np.pi,n)
 pairs=cKDTree(q).sparse_distance_matrix(cKDTree(c),1.25/f,output_type='coo_matrix')
 a,b=pairs.row,pairs.col
 h=(pairs.data*f/1.25)**2
 w=np.exp(-3*h)*(1-h)**2
 z=np.einsum('ij,ij->i',q[a]-c[b],k[b])*f*1.2
 return np.bincount(a,w*np.cos(2*np.pi*z+phase[b]),minlength=len(q))/np.sqrt(np.bincount(a,w*w,minlength=len(q))+.03)
def harmonic(q,seed,f):
 rng=np.random.default_rng(seed)
 result=np.zeros(len(q))
 for l,amp in [(max(2,round(f*i)),a) for i,a in [(1.7,.38),(2.7,.68),(3.7,1),(4.7,.72),(5.7,.32)]]:
  dirs=unit(rng.normal(size=(16,3)))
  w=unit(rng.normal(size=16))
  result+=amp*np.sqrt(2*l+1)*(eval_legendre(l,np.clip(q@dirs.T,-1,1))@w)
 return result
