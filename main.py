from pathlib import Path
import json,sys,os,hashlib,subprocess,shutil
R=Path(__file__).resolve().parent
S=R/'SphereNoise'
sys.path.insert(0,str(S))
import numpy as np
from generic import bake
from engrave import cfg,cut
from auto import prepare
from fields import fields,earth
def sha(b):return hashlib.sha256(b).hexdigest()
def dump(p,x):p.write_text(json.dumps(x,indent=2))
def main(options):
 os.chdir(R)
 c=json.loads(Path(options).read_text())
 maps={'base':'../SphereLab/Naiwa/Q.npy','iso':'Q_iso.npy','repair':'Q_repair.npy','adaptive':'Q_adaptive.npy'}
 mesh=S/'NaiwaLeg.npz';mapping=S/maps[c['mapping']]
 cfg.update(mesh=mesh.name,mapping=maps[c['mapping']],**c['tool'])
 config={k:c[k] for k in ['mapping','field','frequency','seed','mode','spacing','tool']}
 if c['field']=='contours':config['longitude']=c['longitude']
 deps=[mesh,mapping,R/'main.py',R/'fields.py',R/'earth/meters.npy']+[S/(x+'.py') for x in ['auto','generic','noise','engrave','fit_phase','nonlinear']]+[S/'nonlinear.json']
 key=sha((json.dumps(config,sort_keys=True)+''.join(sha(p.read_bytes()) for p in deps)).encode())
 work=R/'cache'/key
 work.mkdir(exist_ok=True,parents=True)
 d=np.load(mesh);V=d['V'].astype(float);F=d['F'];Q=np.load(mapping).astype('f').astype(float)
 assert len(V)==len(Q)
 raw=work/'field-table.npy'
 if not raw.exists():
  a,P,area,*_=prepare(V,F,Q)
  m=np.bincount(F.ravel(),np.repeat(area,3))
  fn=lambda q:np.concatenate([fields[c['field']](t,c['seed'],c['frequency']) for t in np.array_split(q,1+len(q)//40000)])
  if c['field']=='contours': fn=lambda q:earth(q,c['longitude'])/1000
  table,stats=bake(fn,V,F,Q,P,a,m,c['spacing'],c['mode'])
  dump(work/'stats.json',stats)
  np.save(raw,table)
  print('baked',stats,flush=True)
 else:print('cache hit',key,flush=True)
 suffix={'raw':'','linear':'Fit','density':'Dense','nonlinear':'Nonlinear'}[c['stage']]
 if suffix and not (work/'field-fit.json').exists():
  if c['mode']!='sphere':raise ValueError('Fit requires sphere mode')
  for x in ['auto.py','generic.py','noise.py','engrave.py','fit_phase.py','nonlinear.py','nonlinear.json']:shutil.copyfile(S/x,work/x)
  dump(work/'engrave.json',dict(cfg,mesh=str(mesh),mapping=str(mapping)))
  dump(work/'generic.json',dict(patterns={'field':dict(mode='sphere')},spacing=c['spacing']))
  subprocess.run([sys.executable,'fit_phase.py','field'],cwd=work,check=True)
 table=np.load(work/('field'+suffix+'-table.npy'))
 if c['field']=='contours' and suffix:raise ValueError('Choose raw for geographic fidelity')
 if not c['widthFix']:table[:,1]=np.median(table[:,1])
 h=earth(Q,c['longitude'])
 height=np.clip(h/5600,0,1)**.65
 groove=cut(*table.T)
 dep=c['grooveWeight']*groove+c['reliefDepth']*(1-height)
 out=R/'export';out.mkdir(exist_ok=True)
 import struct
 graph=json.dumps(dict(version='naiwa/1',config=c,cacheKey=key),sort_keys=True,separators=(',',':')).encode()
 (out/'graph.json').write_bytes(graph)
 manifest=dict(graph='graph.json',graphHash=sha(graph),meshHash=sha(struct.pack('<II',len(V),len(F))+V.astype('<f4').tobytes()+F.astype('<u4').tobytes()),buffers={})
 for name,x in [('V',V),('F',F),('Q',Q),('phase',table),('meters',h),('depth',dep)]:
  t=x.astype('<u4' if name=='F' else '<f4')
  assert np.isfinite(t).all()
  b=t.tobytes();(out/(name+'.bin')).write_bytes(b)
  manifest['buffers'][name]=dict(file=name+'.bin',dtype=t.dtype.str,shape=t.shape,sha256=sha(b))
 dump(out/'manifest.json',manifest)
 print('exported',out)
if __name__=='__main__':main(sys.argv[1] if len(sys.argv)>1 else 'project.json')
