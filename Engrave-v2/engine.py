import numpy as np,json,hashlib,struct,re
from pathlib import Path
def unit(x):
 r=np.linalg.norm(x)
 if r<1e-10: raise ValueError('zero direction')
 return x/r
def jac(fn,x,h=1e-5):
 return np.column_stack([(fn(x+t)-fn(x-t))/(2*h) for t in np.eye(len(x))*h])
def digest(v,f):
 return hashlib.sha256(struct.pack('<II',len(v),len(f))+v.astype('<f4').tobytes()+f.astype('<u4').tobytes()).hexdigest()
def op(name,x,p):
 if name=='position':return x
 if name=='sphere':return unit(x)
 if name=='rotate':
  a=unit(np.array(p['axis']));t=np.deg2rad(p['degrees'])
  return np.cos(t)*x+np.sin(t)*np.cross(a,x)+(1-np.cos(t))*a.dot(x)*a
 if name=='twist':
  a=unit(np.array(p['axis']))
  return op('rotate',x,dict(axis=a,degrees=p['degrees']*a.dot(x)))
 if name=='stripes':
  u=unit(np.array(p['axis'])).dot(x)/p['period']+p['phase']
  return np.array([(u-np.floor(u+.5))*p['period']])
 if name=='waves':
  return np.array([sum(np.cos(np.dot(k,x)+t) for k,t in p['terms'])/len(p['terms'])])
 if name=='profile':
  t=abs(x[0])/p['halfWidth']
  return np.array([{'cosine':lambda:.5+.5*np.cos(np.pi*min(t,1)),'v':lambda:max(0,1-t),'u':lambda:np.sqrt(max(0,1-t*t)),'flat':lambda:float(t<=1),'gaussian':lambda:np.exp(-2*t*t)}[p['shape']]()])
 if name=='depth':return x*p['height']
 raise ValueError(name)
class Engine:
 def __init__(self,v,f,doc):
  self.v=np.array(v,float); self.f=np.array(f,int);self.doc=doc
  self.mesh=digest(self.v,self.f)
  if doc.get('meshSha256',self.mesh)!=self.mesh:raise ValueError('mesh mismatch')
  self.key=hashlib.sha256(json.dumps(doc,sort_keys=True,separators=(',',':')).encode()).hexdigest()
  self.nodes={};self.cache={}
  if doc['version']!='engrave/2.0':raise ValueError('version')
  for n in doc['nodes']:
   i=n['id'];o=n['op'];src=n['input']
   if not re.fullmatch('[a-zA-Z][a-zA-Z0-9_]*',i) or i in self.nodes or i=='mesh':raise ValueError(i)
   domain='mesh' if src=='mesh' else self.nodes[src]['domain']
   expected={'position':['mesh'],'sphere':['mesh'],'rotate':['object','S2'],'twist':['S2'],'stripes':['object','S2'],'waves':['object','S2'],'profile':['field'],'depth':['coverage']}[o]
   if domain not in expected:raise ValueError('domain '+i)
   out=dict(position='object',sphere='S2',stripes='field',waves='field',profile='coverage',depth='length').get(o,domain)
   if n['domain']!=out:raise ValueError('output '+i)
   if o=='sphere' and (len(n['params']['values'])!=len(v) or 'meshSha256' not in doc):raise ValueError('sphere table')
   self.nodes[i]=n
  if self.nodes[doc['output']]['domain']!='length':raise ValueError('expected depth')
 def query(self,face,b,want=None,footprint=None):
  b=np.array(b,float)
  if not 0<=face<len(self.f) or min(b)<-1e-8 or abs(sum(b)-1)>1e-7:raise ValueError('surface query')
  ids=self.f[face];tri=self.v[ids];E=(tri[1:]-tri[0]).T
  N=unit(np.cross(*E.T));P=np.linalg.pinv(E)
  out={};todo=set()
  for i in (want or self.nodes):
   while i!='mesh' and i not in todo:
    todo.add(i)
    if i in self.cache:break
    i=self.nodes[i]['input']
  for i,n in self.nodes.items():
   if i not in todo:continue
   o=n['op'];p=n['params'];src=n['input'];sphere=n['domain']=='S2'
   root=src=='mesh' or i in self.cache
   if root:
    table=self.cache[i] if i in self.cache else (self.v if o=='position' else np.asarray(p['values']))
    q=table[ids];x=b[1:];fn=lambda y:q[0]+(q[1:]-q[0]).T@y
    if sphere:
     linear=fn;fn=lambda y:unit(linear(y))
   else:
    prev=out[src];x=prev['value'];fn=lambda y:op(o,y,p)
   z=fn(x);L=jac(fn,x);J=L if root else L@prev['Juv'];G=J@P
   valid=bool((root or prev['smooth']) and np.allclose(L,jac(fn,x,5e-6),rtol=1e-3,atol=1e-6))
   if not root and o=='profile':
    t=abs(x[0])/p['halfWidth']
    if (p['shape']=='v' and t<1e-7) or (p['shape'] in ['flat','v','u'] and abs(t-1)<1e-7):valid=False
   r=dict(value=z,local=L,Juv=J,Jobject=G,smooth=valid,source='vertex' if i in self.cache else 'live',localInput='uv' if root else src)
   if footprint is not None:r['Jscreen']=G@np.asarray(footprint)
   if len(z)==1:
    r['gradient']=G[0];a=np.cross(N,G[0]);r['tangent']=unit(a) if valid and np.linalg.norm(a)>1e-9 else None
   else:
    r['stretch']=np.linalg.svd(G,compute_uv=False)[:2];r['areaScale']=np.prod(r['stretch'])
   out[i]=r
  return dict(position=b@tri,normal=N,nodes={i:r for i,r in out.items() if want is None or i in want})
 def bake(self,i,path):
  if self.cache:raise ValueError('bake from live graph')
  a=[None]*len(self.v)
  for j,face in enumerate(self.f):
   for k,v in enumerate(face):
    if a[v] is None:a[v]=self.query(j,np.eye(3)[k],[i])['nodes'][i]['value']
  arr=np.asarray(a,dtype='<f4')
  np.savez(path,data=arr,mesh=self.mesh,graph=self.key,node=i)
 def attach(self,i,path):
  with np.load(path,allow_pickle=False) as a:
   if (str(a['mesh']),str(a['graph']),str(a['node']))!=(self.mesh,self.key,i):raise ValueError('stale cache')
   x=a['data'];d=3 if self.nodes[i]['domain'] in ('object','S2') else 1
   if x.shape!=(len(self.v),d) or x.dtype!='<f4' or not np.isfinite(x).all():raise ValueError('bad data')
   self.cache[i]=x.astype(float)
 def displaced(self):
  n=np.zeros_like(self.v);t=self.v[self.f];c=np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0])
  for k in self.f.T:np.add.at(n,k,c)
  d=np.zeros(len(n));i=self.doc['output']
  for j,face in enumerate(self.f):
   for k,v in enumerate(face):d[v]=self.query(j,np.eye(3)[k],[i])['nodes'][i]['value'][0]
  return self.v-d[:,None]*np.array([unit(x) for x in n]),self.f.copy()
