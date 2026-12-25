import os,sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'topology'))
os.environ['OPENBLAS_NUM_THREADS']='1'
from main import *
from engrave import gradients
import balanced
os.chdir(R)
d=np.load(S/'NaiwaLeg.npz');v=d['V'];f=d['F'];q=np.load(S/'Q_adaptive.npy').astype(float)
a,P,area,*_=prepare(v,f,q)
mass=np.bincount(f.ravel(),np.repeat(area,3))
for name in ['gabor','harmonic']:
 w=R/'study'/name;w.mkdir(exist_ok=True,parents=True)
 for x in ['auto.py','noise.py','engrave.py','fit_phase.py','nonlinear.py','nonlinear.json']:shutil.copyfile(S/x,w/x)
 dump(w/'engrave.json',dict(cfg,mesh='../../SphereNoise/NaiwaLeg.npz',mapping='../../SphereNoise/Q_adaptive.npy'))
 dump(w/'generic.json',dict(patterns={'field':dict(mode='sphere')},spacing=.095))
 fn=getattr(balanced,name)
 y=np.concatenate([fn(t,42,3) for t in np.array_split(q,50)])
 gg=gradients(v,f,y);step=np.average(gg,weights=mass)*.095
 g=gg/step
 table=np.column_stack([y/step+.37,np.clip(g,.12*np.median(g),.84/.015)]).astype('f')
 np.save(w/'field-table.npy',table)
 print(name,step,flush=True)
 subprocess.run([sys.executable,'fit_phase.py','field'],cwd=w,check=True)
