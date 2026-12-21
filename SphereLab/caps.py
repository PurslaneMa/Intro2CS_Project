import numpy as np
from scipy.spatial import cKDTree
def expand(q,f,w,angles,steps=48,guard=False):
 rng=np.random.default_rng(97)
 idx=rng.choice(len(w),4096,p=w)
 z=angles(q,f)
 layers=[]
 for it in range(steps):
  p=q[f[idx]].mean(1);p/=np.linalg.norm(p,axis=1)[:,None]
  L=np.log(z[idx]/(4*np.pi*w[idx]))
  pick=np.r_[np.argsort(L)[:8],rng.choice(len(L),40)]
  centers=p[pick]
  k=np.array([32,100,360,1000])
  dist=cKDTree(p).query(centers,k=k)[0]
  a=np.maximum(1e-11,dist**2/4)
  mass=k/len(p)
  b=np.clip((mass-a)*.52,0,.12)
  s=np.clip((1-centers@p.T)*.5,0,1)[:,None,:]
  a=a[:,:,None];b=b[:,:,None]
  h=((1+b/(s+a))/(1+b/(1+a)))**.49
  dl=np.log(h*(1-.49*s*b/((s+a)*(s+a+b))))
  aniso=np.log(h)+np.log((1-s*h)/np.maximum(1-s,1e-14)+1e-14)-dl
  score=np.mean(dl*(2*L+dl)+.22*aniso**2,axis=-1)
  i,j=np.unravel_index(np.argmin(score),score.shape)
  if score[i,j]>-2e-4:break
  c=centers[i];r=float(a[i,j,0]);weight=float(b[i,j,0])
  S=((q-c)**2).sum(1,keepdims=True)*.25
  for attempt in range(15):
   h=((1+weight/(S+r))/(1+weight/(1+r)))**.49
   Q=(q-c*(1-2*S))*np.sqrt(h*np.maximum(0,1-S*h)/np.maximum(1-S,1e-15))+c*(1-2*S*h)
   Q/=np.linalg.norm(Q,axis=1)[:,None]
   O=angles(Q,f)
   if O.min()>0 and (not guard or O.min()>=.3*z.min() and angles(Q.astype("f").astype(float),f).min()>0) and (w@np.log(O/(4*np.pi*w))**2)<(w@np.log(z/(4*np.pi*w))**2):
    q=Q;z=O;layers.append(dict(c=c.tolist(),r=[r],w=[weight],power=.49));break
   weight*=.5
  else:continue
 return q,layers
