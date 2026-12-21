import os
os.environ['OPENBLAS_NUM_THREADS']='1'
from engrave import *
from scipy.sparse import coo_matrix,diags
from scipy.sparse.linalg import cg
import sys
source=sys.argv[1] if len(sys.argv)>1 else 'waveSphere'
opts=json.loads((ROOT/'generic.json').read_text())
assert opts['patterns'][source]['mode']=='sphere'
s=opts['spacing']
mesh=np.load(ROOT/cfg['mesh'])
V,F=mesh['V'].astype(float),mesh['F']
p=np.load(ROOT/(source+'-table.npy'))[:,0].astype(float)
a,b,c=V[F.T]
x=b-a;y=c-a
dot=lambda x,y:np.einsum('ij,ij->i',x,y)
z=np.cross(x,y);D=dot(z,z);area=np.sqrt(D)/2
u=dot(y,y)/D;v=-dot(x,y)/D;w=dot(x,x)/D
del x,y,z,D,b,c
def grad(t):
 i,j,k=t[F.T]
 l=j-i;r=k-i
 return l,r,np.sqrt(np.maximum(0,u*l*l+2*v*l*r+w*r*r))
l,r,g=grad(p)
# Screened projection of a rescaled gradient onto integrable fields
factor=1/np.hypot(s*g,.19)
def scatter(t):
 return np.bincount(F.ravel(),t.ravel(),minlength=len(V))
h=area*(factor-1)
j=h*(u*l+v*r);k=h*(v*l+w*r)
rhs=scatter(np.column_stack([-j-k,j,k]))
mass=scatter(np.repeat(area/3,3))
K=diags(mass/(.72*s)**2,format='csr')
for i,j,t in [(0,1,u+v),(0,2,w+v),(1,2,-v)]:
 B=coo_matrix((area*t,(F[:,i],F[:,j])),shape=K.shape).tocsr()
 B=B+B.T
 K=K+diags(B@np.ones(len(V)))-B
del B,h,j,k
print('solving',flush=True)
d,info=cg(K,rhs,M=diags(1/K.diagonal()),rtol=1e-5,maxiter=420)
print('solver',info,np.linalg.norm(K@d-rhs)/np.linalg.norm(rhs),flush=True)
ids=np.unique(np.floor(((a+V[F[:,1]]+V[F[:,2]])/3-V.min(0))/.16).astype(int),axis=0,return_inverse=True)[1].ravel()
A=np.bincount(ids,area)
mask=A>.016
results={}
# Preserve mean gradient by scaling the target in this linear solve.
# Solve the same screened system with the original phase gradient as RHS.
pen=mass/(.72*s)**2
b0=K@p-pen*p
e,status=cg(K,b0,M=diags(1/K.diagonal()),rtol=1e-5,maxiter=420)
print('second solve',status,flush=True)
m0=np.average(g,weights=area)
gain=1.
for _ in range(5):
 t=p+d+(gain-1)*(e+d)
 gain*=m0/np.average(grad(t)[2],weights=area)
print('target gain',gain,flush=True)

from nonlinear import refine
dense=p+d+(gain-1)*(e+d)
params=json.loads((ROOT/'nonlinear.json').read_text())
opt,history=refine(dense,p,s,area,pen,K,grad,scatter,(u,v,w),params)
(ROOT/(source+'-loss.json')).write_text(json.dumps(dict(params=params,loss=history),indent=2))
for label,t in [(source,p),(source+'Fit',p+d),(source+'Dense',dense),(source+'Nonlinear',opt)]:
 L,R,G=grad(t)
 avg=lambda x:float(np.average(x,weights=area))
 cos=((u*l+v*r)*L+(v*l+w*r)*R)/np.maximum(g*G,1e-16)
 angle=np.degrees(np.arccos(np.clip(cos,-1,1)))
 # exact segment lengths of integer contours
 low,mid,high=np.sort(t[F],axis=1).T
 start=np.ceil(low)
 length=np.zeros(len(F))
 for n in range(int(np.max(high-low))+1):
  level=start+n
  length+=2*area*G*np.maximum(0,np.minimum((level-low)/np.maximum(mid-low,1e-15),(high-level)/np.maximum(high-mid,1e-15)))/np.maximum(high-low,1e-15)
 density=np.bincount(ids,length)/A
 results[label]=dict(totalLength=float(length.sum()),localDensityMAE=avg(abs(s*G-1)),patchDensityMAE=float(np.average(abs(s*density[mask]-1),weights=A[mask])),meanDensity=avg(s*G),angle=avg(angle),flip=avg(cos<0),phaseRMS=float(np.sqrt(np.average((p-t)**2,weights=mass))),coverage=float(A[mask].sum()/A.sum()))
 print(label,results[label],flush=True)
 if label!=source:
  gg=gradients(V,F,t)
  table=np.column_stack([t,np.clip(gg,.12*np.median(gg),.84/cfg['width'])]).astype('f')
  np.save(ROOT/(label+'-table.npy'),table)
  np.save(ROOT/(label+'-depth.npy'),cut(*table.T))
(ROOT/(source+'-fit.json')).write_text(json.dumps(results,indent=2))
