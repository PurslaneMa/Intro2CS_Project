from pipeline import *
import json
def wp(x,w,p):
 j=np.argsort(x);return float(x[j[np.searchsorted(w[j].cumsum(),p)]])
def report(out):
 d=np.load(out/'mesh.npz');v,f,q0=d['V'],d['F'],d['Phi']
 w,h=geom(v,f)
 hot=h>=.999
 if not hot.any():hot=h>=np.percentile(h,95)
 dot=lambda x,y:(x*y).sum(1)
 def measure(q):
  o=angles(q,f)
  if not(o.min()>0 and abs(o.sum()-4*np.pi)<1e-6 and np.max(abs(np.linalg.norm(q,axis=1)-1))<1e-8):raise ValueError('invalid map')
  L=np.log(o/(4*np.pi*w));k=[]
  for tri in np.array_split(f,max(1,len(f)//80000)):
   a,b,c=v[tri].transpose(1,0,2);X=b-a;Y=c-a
   a,b,c=q[tri].transpose(1,0,2);U=b-a;W=c-a
   k.append((dot(X,X)*dot(W,W)+dot(Y,Y)*dot(U,U)-2*dot(X,Y)*dot(U,W))/(2*np.linalg.norm(np.cross(X,Y),axis=1)*np.linalg.norm(np.cross(U,W),axis=1)))
  K=np.maximum(np.concatenate(k),1)
  E=L*L+.65*np.log(K)+.15*np.minimum(0,L+2)**2
  ratio=K+np.sqrt(K*K-1)
  return dict(area=float(w@(L*L)),shape=float(w@np.log(K)),within2=float(w[abs(L)<np.log(2)].sum()),P99=wp(ratio,w,.99),hot=float(w[hot]@E[hot]/w[hot].sum()),score=float(w@E),minArea=float(o.min()),omega=float(o.sum()),bad32=int(np.sum(angles(q.astype('f').astype(float),f)<=0)))
 def polish(q):
  # fit an infinitesimal conformal boost, then apply the exact Mobius transformation
  p=q[f].mean(1);p/=np.linalg.norm(p,axis=1)[:,None]
  l=np.log(angles(q,f)/(4*np.pi*w))
  u=np.linalg.solve((p.T*w)@p+np.eye(3)*1e-8,p.T@(w*l))/4
  u*=min(1,.15/(np.linalg.norm(u)+1e-15))
  Q=q+u
  return (1-u@u)*Q/dot(Q,Q)[:,None]+u,u
 def rank(m):return m['score']+.1*m['hot']+.10*np.log(m['P99'])
 rows={'initial':measure(q0)}
 best=float('inf');winner=None
 for r in sorted(out.iterdir()):
  if not r.is_dir() or not r.name.isdigit() or not (r/'best.bin').exists():continue
  q=np.fromfile(r/'best.bin','<f8').reshape(-1,3)
  before=measure(q); t,u=polish(q)
  try:after=measure(t)
  except ValueError:after=None
  good=after and not after['bad32'] and rank(after)<rank(before) and after['P99']<=1.01*before['P99']
  final=after if good else before
  log=np.genfromtxt(r/'log.csv',delimiter=',',names=True,ndmin=1)
  rows[r.name]=dict(before=before,after=after,boost=u.tolist(),accepted=bool(good),step=int((r/'best.txt').read_text()),stop=int(log[-1]['step']),seconds=float(log[-1]['sec']),rank=float(rank(final)))
  if (rank(final)<best and not final['bad32']):
   winner=r.name;best=rank(final);np.save(out/'Q.npy',t if good else q)
  print(out,r.name,*(round(final[x],5) for x in ['area','shape','P99','hot','score']),bool(good),flush=True)
 if winner is None:raise ValueError('no valid full precision and float32 candidate')
 rows.update(winner=winner,vertices=len(v),faces=len(f),hotShare=float(w[hot].sum()))
 (out/'report.json').write_text(json.dumps(rows,indent=2))
 Q=np.load(out/'Q.npy')
 with (out/'sphere.ply').open('wb') as fp:
  fp.write(('ply\nformat binary_little_endian 1.0\nelement vertex %d\nproperty float x\nproperty float y\nproperty float z\nelement face %d\nproperty list uchar int vertex_indices\nend_header\n'%(len(Q),len(f))).encode())
  Q.astype('<f4').tofile(fp)
  t=np.empty(len(f),[('n','u1'),('tri','<i4',3)]);t['n']=3;t['tri']=f;t.tofile(fp)
if __name__=='__main__':
 for x in sys.argv[1:]:report(Path(x))
