from main import *
from fields import fields
out=R/'export'
m=json.loads((out/'manifest.json').read_text())
assert sha((out/'graph.json').read_bytes())==m['graphHash']
for key,b in m['buffers'].items():
 data=(out/b['file']).read_bytes()
 assert sha(data)==b['sha256']
 x=np.frombuffer(data,dtype=b['dtype']).reshape(b['shape'])
 if key=='F': assert x.max()<m['buffers']['V']['shape'][0]
 if key=='Q':
  assert np.max(abs(np.linalg.norm(x,axis=1)-1))<1e-5
  q=x[::300].astype(float)
 if key=='depth': print('Depth range',x.min(),x.max())
for name,fn in fields.items():
 y=fn(q,42,3)
 assert np.isfinite(y).all() and y.std()>0 and np.allclose(y[:80],fn(q[:80],42,3),atol=1e-6),name
 print(name,len(y))
print('OK')
