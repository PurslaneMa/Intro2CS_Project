from pathlib import Path
import numpy as np,subprocess,os,json
from scipy.sparse import csr_matrix
os.chdir(Path(__file__).parent)
m=np.load('NaiwaLeg.npz')
v=m['V'].astype('d');f=m['F'].astype('i');q=np.load('Q_repair.npy').astype('d')
def stats(Q):
 rows=[]
 for t in np.array_split(f,30):
  a,b,c=v[t.T];A,B,C=Q[t.T]
  x=b-a;y=c-a;X=B-A;Y=C-A
  dot=lambda x,y:np.einsum('ij,ij->i',x,y)
  w=np.linalg.norm(np.cross(x,y),axis=1);z=np.cross(X,Y);h=np.linalg.norm(z,axis=1)
  assert np.all(dot(z,A)>0)
  K=(dot(X,X)*dot(y,y)+dot(Y,Y)*dot(x,x)-2*dot(x,y)*dot(X,Y))/(2*w*h)
  rows.append([w,h,np.exp(np.arccosh(np.maximum(1,K)))])
 w,h,r=np.concatenate(rows,axis=1)
 return w,h/w*w.sum()/h.sum(),r
w,J,r=stats(q)
score=np.maximum(np.log(r)/np.log(4),np.abs(np.log(J))/np.log(3))
i=f.ravel();j=f[:,[1,2,0]].ravel()
G=csr_matrix((np.ones(len(i)),(i,j)),shape=(len(v),len(v)))
a=np.bincount(i,np.repeat(w*score,3))/np.bincount(i,np.repeat(w,3))
inv=1/np.asarray(G.sum(1)).ravel()
for _ in range(30):a=.45*a+.55*inv*(G@a)
a=np.clip((a-.48)/.62,0,1);a=a*a*(3-2*a)
hot=a[f].mean(1)
if __name__=='__main__':
 a.tofile('adaptive-mask.bin');hot.tofile('adaptive-hot.bin')
 with open('adaptive-input.bin','wb') as fp:
  for x in (np.array([len(v),len(f)],'i'),v,f,q):x.tofile(fp)
 subprocess.run(['g++','-O3','-fopenmp','-std=gnu++17','adaptive.cpp','-o','adaptive.exe'],check=True)
 with open('adaptive.csv','w') as fp:subprocess.run(['./adaptive.exe','120','3'],stdout=fp,check=True,env=dict(os.environ,OMP_NUM_THREADS='8'))
 out=np.fromfile('adaptive-best.bin').reshape(q.shape).astype('f')
 _,H,R=stats(out.astype(float))
 result={}
 for name,mask in [('all',w>0),('priority',hot>.8),('protected',hot==0),('stretch4',r>4)]:
  def metrics(j,k):
   mean=lambda z:float(np.average(z[mask],weights=w[mask]))
   return dict(stretch=mean(k),logAreaError=mean(abs(np.log(j))),within2=mean(abs(np.log(j))<np.log(2)),over4=mean(k>4))
  result[name]=dict(coverage=float(w[mask].sum()/w.sum()),before=metrics(J,r),after=metrics(H,R))
 assert np.array_equal(out[a==0],q[a==0].astype('f'))
 result.update(flips=0,frozen=int((a==0).sum()))
 print(result)
 Path('adaptive-report.json').write_text(json.dumps(result,indent=2))
 np.save('Q_adaptive.npy',out)
