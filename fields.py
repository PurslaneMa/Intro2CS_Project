from generic import fields,unit,perlin3,np
from pathlib import Path
from scipy.ndimage import map_coordinates
def earth(q,lon=33):
 z=np.load(Path(__file__).parent/'earth/meters.npy')
 u=(.5+np.arctan2(q[:,0],q[:,2])/(2*np.pi)+lon/360)%1
 v=.5-np.arcsin(np.clip(q[:,1],-1,1))/np.pi
 return map_coordinates(z,[np.clip(v*540-.5,0,539),u*1080-.5],order=1,mode='grid-wrap')
def simplex(q,seed,f):
 rng=np.random.default_rng(seed)
 p=rng.permutation(256);grad=unit(rng.normal(size=(256,3)))
 x=q*f
 i=np.floor(x+x.sum(1,keepdims=True)/3).astype(int)
 a=x-i+i.sum(1,keepdims=True)/6
 rank=a.argsort(axis=1).argsort(axis=1)
 y=0.
 for j in range(4):
  k=(rank>=3-j).astype(int)
  t=a-k+j/6
  X,Y,Z=(i+k).T
  h=p[(X+p[(Y+p[Z%256])%256])%256]
  y+=np.maximum(0,.5-(t*t).sum(1))**4*(grad[h]*t).sum(1)
 return 64*y
def gabor(q,seed,f):
 from scipy.spatial import cKDTree
 rng=np.random.default_rng(seed)
 sites=unit(rng.normal(size=(max(16,int(12*f*f)),3)))
 k=unit(np.array([1.,.23,.08]))
 phase=rng.uniform(-np.pi,np.pi,len(sites))
 a,b=cKDTree(q).sparse_distance_matrix(cKDTree(sites),1.5/f,output_type='coo_matrix').nonzero()
 t=(q[a]-sites[b])*f
 v=np.maximum(0,1-(t*t).sum(1)/2.25)**3*np.cos(2*np.pi*(t@k)*1.8+phase[b])
 return np.bincount(a,v,minlength=len(q))
def harmonic(q,seed,f):
 from scipy.special import eval_legendre
 rng=np.random.default_rng(seed)
 a=unit(rng.normal(size=(12,3)))
 return sum(w*eval_legendre(max(1,round(f*4)+j%3),np.clip(q@d,-1,1)) for j,(d,w) in enumerate(zip(a,rng.normal(size=12))))
def fbm(q,seed,f):
 return sum(.53**i*perlin3(q*f*2**i,seed,i) for i in range(5))
fields.update(simplex=simplex,gabor=gabor,harmonic=harmonic,fbm=fbm,contours=lambda q,seed,f:earth(q)/1000)
