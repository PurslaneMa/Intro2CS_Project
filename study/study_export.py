from pathlib import Path
import hashlib,json,sys,os
import numpy as np
root=Path(__file__).resolve().parent.parent
os.chdir(root)
name=sys.argv[1] if len(sys.argv)>1 else 'gabor'
stage=sys.argv[2] if len(sys.argv)>2 else 'density'
if name not in ['gabor','harmonic']:raise ValueError(name)
suffix={'raw':'','linear':'Fit','density':'Dense','nonlinear':'Nonlinear'}[stage]
src=Path('export')
out=Path('study')/name/'export'
out.mkdir(exist_ok=True)
m=json.loads((src/'manifest.json').read_text())
sha=lambda b:hashlib.sha256(b).hexdigest()
cfg=json.loads((src/'graph.json').read_text())['config']
assert cfg['mapping']=='adaptive' and cfg['longitude']==33
for key in ['V','F','Q','meters']:
 item=m['buffers'][key];path=src/item['file']
 assert sha(path.read_bytes())==item['sha256']
 if key=='Q':assert sha(np.load('SphereNoise/Q_adaptive.npy').astype('<f4').tobytes())==item['sha256']
 (out/item['file']).write_bytes(path.read_bytes())
table=np.load(out.parent/('field'+suffix+'-table.npy'))
p,g=table.T
depth=.002*(1+np.cos(np.pi*np.clip(2*abs(p-np.rint(p))/(g*.015),0,1)))
for k,z in [('phase',table),('depth',depth)]:
 b=z.astype('<f4').tobytes()
 item=m['buffers'][k];item['sha256']=sha(b);(out/item['file']).write_bytes(b)
cfg.update(field=name+'-balanced',stage=stage,spacing=.095,frequency=3,mode='sphere',seed=42,widthFix=True,reliefDepth=0,grooveWeight=1,tool=dict(width=.015,depth=.004,profile='cosine',offset=.37))
b=json.dumps(dict(version='naiwa/1',config=cfg,phaseHash=m['buffers']['phase']['sha256']),sort_keys=True,separators=(',',':')).encode()
m['graphHash']=sha(b)
(out/'graph.json').write_bytes(b)
(out/'manifest.json').write_text(json.dumps(m,indent=2))
print(out,depth.max())
