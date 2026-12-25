import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from main import *
from PIL import Image
import base64
from io import BytesIO
os.chdir(R)
def png(a):
 b=BytesIO();Image.fromarray(a).save(b,format='PNG');return base64.b64encode(b.getvalue()).decode()
def img(name):return base64.b64encode((R/'earth'/name).read_bytes()).decode()
def noise_map():
 y,x=np.mgrid[:512,:1024]
 u=((x+.5)/1024-.5)*2*np.pi;v=(.5-(y+.5)/512)*np.pi
 q=np.stack([np.sin(u)*np.cos(v),np.sin(v),np.cos(u)*np.cos(v)],2).reshape(-1,3)
 out=[]
 for key in ['simplex','gabor','harmonic']:
  f=fields[key]
  arr=np.concatenate([f(t,42,3) for t in np.array_split(q,20)])
  assert np.isfinite(arr).all() and arr.std()>0
  out.append(np.clip(128+arr/arr.std()*36,0,255).reshape(512,1024))
 return png(np.stack(out,2).astype('uint8'))
cache=R/'cache'/json.loads((R/'export/graph.json').read_text())['cacheKey']
extra=[img('satellite.png'),img('earth.jpg'),png(np.rint(np.clip(np.load('earth/meters.npy')/5600,0,1)**.65*255).astype('uint8')),noise_map(),img('modis.png'),img('aqua.png')]
os.chdir(S)
mesh=np.load('NaiwaLeg.npz')
V=mesh['V'].astype('f');F=mesh['F'].astype('uint32')
N=np.zeros_like(V)
for f in np.array_split(F,32):
 a,b,c=V[f.T];n=np.cross(b-a,c-a)
 for i in f.T: np.add.at(N,i,n)
N/=np.maximum(1e-12,np.linalg.norm(N,axis=1,keepdims=True))
def enc(b):return base64.b64encode(b).decode()
data=[(V-[0,1.78,0])/2,N,np.load('../SphereLab/Naiwa/Q.npy'),np.load('Q_iso.npy')]
arrays=[np.rint(x*32767).astype('<i2') for x in data]
for name in ['','Fit','Dense','Nonlinear']:
 t=np.load(cache/('field'+name+'-table.npy'))
 arrays.append(t.astype('<f2'))
arrays[3]=data[3].astype('<f4')
arrays.append(np.load('Q_repair.npy').astype('<f4'))
arrays.append(np.load('Q_adaptive.npy').astype('<f4'))
html=Path(__file__).with_name('viewer.html.in').read_text(encoding='utf8').replace('EXTRA_IMAGES',json.dumps(extra)).replace('MASKDATA',enc(Path('earth-mask.png').read_bytes())).replace('BUFFERDATA',json.dumps([enc(x.tobytes()) for x in arrays+[F]]))
(R/'Naiwa.html').write_text(html,encoding='utf8')
