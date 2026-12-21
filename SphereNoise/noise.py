import numpy as np,json
from pathlib import Path
from functools import lru_cache
ROOT=Path(__file__).resolve().parent
def unit(x):
 return x/np.maximum(1e-30,np.linalg.norm(x,axis=-1,keepdims=True))
@lru_cache(128)
def table(seed,octave):
 rng=np.random.default_rng([seed,octave])
 perm=rng.permutation(256).astype(np.int32)
 G=unit(rng.normal(size=(256,3)))
 R,_=np.linalg.qr(rng.normal(size=(3,3)))
 R*=rng.choice([-1.,1.],size=3)
 R[:,0]*=np.linalg.det(R)
 return perm,G,R,rng.uniform(0,256,3)
def perlin3(p,seed=17,octave=0):
 # p has arbitrary shape (...,3) in lattice units
 P,G,R,T=table(seed,octave)
 x=np.asarray(p,dtype=float)@R+T
 i=np.floor(x).astype(np.int32);t=x-i
 fade=t*t*t*(10+t*(-15+6*t))
 val=np.zeros(t.shape[:-1])
 for a in (0,1):
  h=P[(i[...,0]+a)&255]
  for b in (0,1):
   j=P[(h+i[...,1]+b)&255]
   w=(fade[...,0] if a else 1-fade[...,0])*(fade[...,1] if b else 1-fade[...,1])
   for c in (0,1):
    g=G[P[(j+i[...,2]+c)&255]]
    dot=g[...,0]*(t[...,0]-a)+g[...,1]*(t[...,1]-b)+g[...,2]*(t[...,2]-c)
    val+=w*(fade[...,2] if c else 1-fade[...,2])*dot
 return val
def field(q,recipe,footprint=0.):
 # spherical footprint in chord units per pixel, evaluated at shading time
 p=unit(np.asarray(q,float))
 v=0.;power=0.
 for j in range(recipe['octaves']):
  freq=recipe['frequency']*recipe['lacunarity']**j
  amp=recipe['gain']**j
  band=np.clip((.6-np.asarray(footprint)*freq)/.35,0,1)
  power+=amp*amp
  if np.any(band):v=v+amp*band*perlin3(p*freq,recipe['seed'],j)
 return v/np.sqrt(power)
def depth(q,recipe,footprint=0.):
 x=field(q,recipe,footprint)
 return recipe['maxDepth']*(.5+.5*np.tanh((x-recipe['bias'])*recipe['contrast']))
def sample(Q,F,face,bary,recipe,footprint=0.):
 p=(Q[F[face]]*np.asarray(bary)[...,None]).sum(-2)
 return depth(p,recipe,footprint)
def recipes():
 return json.loads((ROOT/'noise.json').read_text())['materials']
