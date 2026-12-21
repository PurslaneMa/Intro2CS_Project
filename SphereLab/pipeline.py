import sys,os,subprocess,argparse,shutil
from pathlib import Path
base=Path(__file__).resolve().parent

import numpy as np,trimesh
from init import initialize
def load(path):
 if path.suffix=='.npz':
  d=np.load(path);v=d['V'].astype(float);f=d['F'].astype(np.int32)
  m=trimesh.Trimesh(v,f,process=False)
 else:
  m=trimesh.load(path,force='mesh',process=False)
  if m.is_watertight and m.is_winding_consistent and m.volume<0:m.invert()
  v=m.vertices.copy();f=m.faces.astype(np.int32)
 if not (m.is_watertight and m.is_winding_consistent and m.body_count==1 and m.euler_number==2 and m.volume>0 and len(np.unique(f))==len(v) and np.all(m.area_faces>0)):raise ValueError('requires connected oriented closed genus zero triangle mesh without unused vertices')
 return v,f
def geom(v,f):
 a,b,c=v[f].transpose(1,0,2)
 X=b-a;Y=c-a;Z=np.cross(X,Y)
 area=np.linalg.norm(Z,axis=1)
 ang=np.zeros(len(v))
 for i,u,w in [(0,X,Y),(1,-X,Y-X),(2,-Y,X-Y)]:
  ang+=np.bincount(f[:,i],np.arctan2(area,(u*w).sum(1)),minlength=len(v))
 curv=abs(2*np.pi-ang)
 hot=np.clip(curv/max(np.percentile(curv,95),1e-9),0,1)
 return area/area.sum(),hot[f].max(1)
def angles(q,f):
 a,b,c=q[f].transpose(1,0,2)
 return 2*np.arctan2((a*np.cross(b-a,c-a)).sum(1),1+(a*b+b*c+c*a).sum(1))
def prep(path,out,initial=None):
 v,f=load(path)
 if initial:q=np.load(initial)
 else:
  w,_=geom(v,f)
  opts=[]
  for central in (False,True):
   trial=initialize(v,f,central)
   o=angles(trial,f)
   if o.min()>0 and abs(o.sum()-4*np.pi)<1e-6:
    opts.append((float(w@np.log(o/(4*np.pi*w))**2),central,trial))
  if not opts:raise ValueError("no valid Tutte chart")
  score,central,q=min(opts,key=lambda x:x[0]);print("central",central,"loss",score)
 if q.shape!=v.shape or not np.allclose(np.linalg.norm(q,axis=1),1):raise ValueError('invalid unit coordinates')
 o=angles(q,f)
 print(path,len(v),o.min(),sum(o<=0),o.sum(),flush=True)
 if not(o.min()>0 and abs(o.sum()-4*np.pi)<1e-6):raise ValueError('initialization failed orientation or degree check')
 w,h=geom(v,f)
 out.mkdir(exist_ok=True,parents=True)
 if not initial:
  from caps import expand
  import json
  q,layers=expand(q,f,w,angles)
  print('caps',len(layers),flush=True)
  (out/'caps.json').write_text(json.dumps(layers))
 with open(out/'train.bin','wb') as fp:
  np.array([len(v),len(f)],'<i4').tofile(fp);v.astype('<f8').tofile(fp);f.astype('<i4').tofile(fp);q.astype('<f8').tofile(fp)
 h.tofile(out/'hot.bin')
 np.savez(out/'mesh.npz',V=v,F=f,Phi=q)
def native(args,cwd,**kw):
 subprocess.run((['wsl.exe','--exec'] if os.name=='nt' else [])+args,cwd=cwd,check=True,**kw)
def compile_solver():
 native(['g++','fit.cpp','-std=c++17','-O3','-fopenmp','-o','fit'],base)
def fit(out,modes,steps):
 for mode in modes:
  run=out/str(mode);run.mkdir(exist_ok=True)
  for file in ['train.bin','hot.bin','fit']:
   shutil.copy(base/file if file=='fit' else out/file,run/file)
  with (run/'log.csv').open('w') as log:
   native(['env','OMP_NUM_THREADS=6','./fit',str(steps),str(mode)],run,stdout=log)
  print(out,mode,(run/'best.txt').read_text(),flush=True)
  for file in ['train.bin','hot.bin','fit']:(run/file).unlink()
if __name__=='__main__': 
 p=argparse.ArgumentParser()
 p.add_argument('mesh',type=Path);p.add_argument('--initial',type=Path);p.add_argument('--out',type=Path,required=True);p.add_argument('--steps',type=int,default=1500);p.add_argument('--modes',default='0123')
 p.add_argument('--rounds',type=int,default=3)
 a=p.parse_args()
 if a.out.exists():raise ValueError("choose a new output directory")
 if a.steps<1 or not a.modes or set(a.modes)-set("0123"):raise ValueError("invalid schedule")
 prep(a.mesh,a.out,a.initial);compile_solver();fit(a.out,list(map(int,a.modes)),a.steps)
 from report import report
 report(a.out)

 from refine import refine
 refine(a.out,rounds=a.rounds)
 print("Selected",a.out/(a.out/'selected.txt').read_text()/'Q.npy')

