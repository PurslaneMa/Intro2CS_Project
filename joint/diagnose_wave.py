import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'earth'))
import numpy as np
from hand_guard import hand_weight
from surface import Surface
v=np.fromfile('export/V.bin','<f4').reshape(-1,3).astype(float)
f=np.fromfile('export/F.bin','<u4').reshape(-1,3)
q=np.fromfile('export/Q.bin','<f4').reshape(-1,3).astype(float)
w=hand_weight(v,f)
s=Surface(v,f)
import json
cache=Path('cache')/json.loads(Path('export/graph.json').read_text())['cacheKey']
joint=np.load('export/joint/solve.npz')
raw=np.load(cache/'field-table.npy')[:,0].astype(float)
p=np.fromfile('export/phase.bin','<f4').reshape(-1,2)[:,0].astype(float)
b=s.smooth(s.walk,p,32)
lo,hi=np.percentile(b,[3,97])
u=np.clip((b-lo)/(hi-lo),0,1)
body=.032*u*u*(3-2*u)
for name,m in [('tips',(w>0)&(v[:,1]<1.32)),('torso',(abs(v[:,0])<.44)&(v[:,1]>1.55)&(v[:,1]<2.25))]:
 t=f[m[f].all(1)]
 a,x,y=v[t].transpose(1,0,2);x-=a;y-=a
 A,X,Y=q[t].transpose(1,0,2);X-=A;Y-=A
 norm=lambda x:np.linalg.norm(x,axis=1)
 dot=lambda x,y:(x*y).sum(1)
 d=norm(np.cross(x,y));D=norm(np.cross(X,Y))
 k=(dot(x,x)*dot(Y,Y)+dot(y,y)*dot(X,X)-2*dot(x,y)*dot(X,Y))/(2*d*D)
 def stats(label,r):
  i=r.argsort()
  print(name,label,np.interp([.1,.5,.9],np.cumsum(d[i])/d.sum(),r[i]))
 stats('stretch',np.exp(np.arccosh(np.maximum(k,1))))
 stats('area',D/d*s.area.sum()/(4*np.pi))
 A,X,Y=joint['q'][t].astype(float).transpose(1,0,2);X-=A;Y-=A
 D=norm(np.cross(X,Y))
 k=(dot(x,x)*dot(Y,Y)+dot(y,y)*dot(X,X)-2*dot(x,y)*dot(X,Y))/(2*d*D)
 stats('joint stretch',np.exp(np.arccosh(np.maximum(k,1))))
 stats('joint area',D/d*s.area.sum()/(4*np.pi))
 for label,r in [('raw',raw),('final',p),('joint',joint['p'].astype(float)),('body',body)]:
  a,l,h=r[t].T
  g=norm((l-a)[:,None]*y-(h-a)[:,None]*x)/d
  stats(label,1/np.maximum(g,1e-10) if label!='body' else g)
from earth_fields import normals
n=normals(v,f)
t=f[((w>0)&(v[:,1]<1.43))[f].all(1)]
a,b,c=t.T
g=np.fromfile('export/phase.bin','<f4').reshape(-1,2)[:,1]
inc=.001*(1+np.cos(np.pi*np.minimum(1,2*abs(p-np.rint(p))/(np.maximum(g,1e-12)*.015))))
dem=.008*(1-np.clip(np.fromfile('export/meters.bin','<f4')/5600,0,1)**.65)
def test(d):
 z=v-n*d[:,None]
 cross=lambda r:np.cross(r[b]-r[a],r[c]-r[a])
 print((dot(cross(z),cross(v))<=0).sum(),np.percentile(abs(norm(z[b]-z[a])/norm(v[b]-v[a])-1),[99,100]))
print(len(t))
for d in [inc,dem,body,inc+dem,inc+dem+body]:test(d)
