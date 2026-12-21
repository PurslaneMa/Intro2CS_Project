from auto import *
cfg=json.loads((ROOT/'engrave.json').read_text())
def inputs():
 d=np.load(ROOT/cfg['mesh']);V,F=d['V'].astype(float),d['F']
 Q=np.load(ROOT/cfg['mapping'])
 a,P,*_=prepare(V,F,Q)
 return V,F,Q,P,a
def phases(P,Q,a):
 r=dict(recipes()['perlin'],seed=cfg['seed'],frequency=cfg['isoline']['frequency'])
 n=corrected(P,Q,a,r,raw=True)
 h=cfg['parallel'];w=cfg['warp']
 # Blend along a single scalar phase, before contour extraction
 parallel=Q@unit(np.array(h['axis']))+h['amount']*n
 def bend(x):
  t=np.stack([perlin3(x*w['warpFrequency'],cfg['seed']+i+1) for i in range(3)],axis=1)
  return unit(x+w['strength']*t)
 warp=corrected(P+.10*np.stack([perlin3(P*2,cfg['seed']+i+1) for i in range(3)],axis=1),bend(Q),a,dict(r,frequency=w['frequency']),raw=True)
 return np.column_stack((n,parallel,warp))
def profile(t,style):
 t=np.clip(t,0,1)
 if style=='V':return 1-t
 if style=='U':return 1-t*t
 if style=='cosine':return .5+.5*np.cos(np.pi*t)
 raise ValueError(style)
def cut(phi,g):
 return cfg['depth']*profile(2*np.abs(phi-np.rint(phi))/(np.maximum(g,1e-12)*cfg['width']),cfg['profile'])
def sample(table,F,face,bary,compensate=True):
 p,g=np.moveaxis((np.asarray(bary)[...,None]*table[F[face]]).sum(-2),-1,0)
 return cut(p,g if compensate else np.median(table[:,1]))
def gradients(V,F,p):
 accum=np.zeros(len(V));mass=accum.copy()
 for f in np.array_split(F,25):
  A,B,C=V[f].transpose(1,0,2)
  X=B-A;Y=C-A;Z=np.cross(X,Y)
  area=np.linalg.norm(Z,axis=1)
  a,b,c=p[f].T
  g=np.linalg.norm((b-a)[:,None]*Y-(c-a)[:,None]*X,axis=1)/area
  for i in f.T:
   np.add.at(accum,i,g*area);np.add.at(mass,i,area)
 return accum/mass
