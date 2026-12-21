from noise import *
from scipy.sparse import csr_matrix
def prepare(V,F,Q):
 dot=lambda x,y:(x*y).sum(1)
 stats=[]
 for f in np.array_split(F,1+len(F)//80000):
  a,b,c=V[f].transpose(1,0,2);A,B,C=Q[f].transpose(1,0,2)
  X=b-a;Y=c-a;U=B-A;W=C-A
  d=np.linalg.norm(np.cross(X,Y),axis=1)
  z=np.cross(U,W)
  if np.any(dot(A,z)<=0) or np.any(d==0):raise ValueError('invalid input triangles')
  D=np.linalg.norm(z,axis=1)
  K=(dot(X,X)*dot(W,W)+dot(Y,Y)*dot(U,U)-2*dot(X,Y)*dot(U,W))/(2*d*D)
  stats.append(np.stack([d*.5,D/d,np.arccosh(np.maximum(1,K))]))
 area,J,L=np.concatenate(stats,1)
 scale=np.sqrt(4*np.pi/area.sum())
 # log maximum stretch ratio, plus severe compression or expansion
 score=np.maximum(L,.75*abs(np.log(J/scale**2)))
 i=F.ravel();j=F[:,[1,2,0]].ravel()
 w=np.repeat(area,3)
 mass=np.bincount(i,w)
 G=csr_matrix((np.ones(len(i)),(i,j)),shape=(len(V),len(V)))
 inv=1/np.asarray(G.sum(axis=1)).ravel()
 def blur(t,n):
  for _ in range(n):t=.4*t+.6*inv*(G@t)
  return t
 n=int(np.clip(len(F)/18000,2,145))
 z=blur(np.bincount(i,np.repeat(score,3)*w)/mass,n)
 m=np.clip((z-np.log(1.65))/np.log(4.3/1.65),0,1)
 alpha=blur(m*m*(3-2*m),n)
 center=np.average(V,axis=0,weights=mass)
 return alpha,(V-center)*(scale*np.sqrt(2)),area,np.exp(L),center,scale*np.sqrt(2)
def corrected(P,Q,alpha,r,fp=0.,raw=False):
 P=np.asarray(P);Q=np.asarray(Q);alpha=np.asarray(alpha)
 base=np.array(field(Q,r,fp))
 k=alpha>.00001
 if k.any():
  x=P[k];signal=0.
  for i in range(3):
   u=x[:,i]+1.71*i;v=x[:,(i+1)%3]+.84*i
   for j in range(2):
    t=v+j*np.pi/2
    uv=np.stack([np.cos(u)*np.cos(t),np.sin(u)*np.cos(t),np.sin(t)],axis=1)
    signal+=field(np.roll(uv,i,axis=1),r,np.asarray(fp)[k] if np.ndim(fp) else fp)
  t=alpha[k]*np.pi/2
  base[k]=np.cos(t)*base[k]+np.sin(t)*signal/np.sqrt(6)
 if raw:return base
 return r['maxDepth']*(.5+.5*np.tanh((base-r['bias'])*r['contrast']))
def sample(P,Q,alpha,F,face,bary,r,fp=0.):
 ids=F[face];b=np.asarray(bary)
 def interp(x):return (x[ids]*b[...,None]).sum(-2)
 return corrected(interp(P),interp(Q),(alpha[ids]*b).sum(-1),r,fp)
