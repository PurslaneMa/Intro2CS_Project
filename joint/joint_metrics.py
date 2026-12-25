"""Area-weighted ground truth on original triangles. Labels are diagnostic only."""
import json,sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from hand_guard import hand_weight
root=Path('export')
out=root/'joint'
v=np.fromfile(root/'V.bin','<f4').reshape(-1,3).astype(float)
f=np.fromfile(root/'F.bin','<u4').reshape(-1,3)
w=hand_weight(v,f)
tips=((w>0)&(v[:,1]<1.32))[f].all(1)
torso=((abs(v[:,0])<.44)&(v[:,1]>1.55)&(v[:,1]<2.25))[f].all(1)
dot=lambda a,b:np.einsum('ij,ij->i',a,b)
def metrics(q,p):
    parts=[]
    for tri in np.array_split(f,32):
        a,x,y=v[tri].transpose(1,0,2)
        x-=a;y-=a
        A,X,Y=q[tri].astype(float).transpose(1,0,2)
        X-=A;Y-=A
        d=np.linalg.norm(np.cross(x,y),axis=1)
        z=np.cross(X,Y)
        if not (dot(z,A)>0).all():raise ValueError('Sphere fold')
        D=np.linalg.norm(z,axis=1)
        k=(dot(x,x)*dot(Y,Y)+dot(y,y)*dot(X,X)-2*dot(x,y)*dot(X,Y))/(2*d*D)
        i,j,l=p[tri].astype(float).T
        grad=np.linalg.norm((j-i)[:,None]*y-(l-i)[:,None]*x,axis=1)/d
        parts.append(np.stack([d,D/d,np.exp(np.arccosh(np.maximum(k,1))),grad]))
    d,r,k,g=np.concatenate(parts,axis=1)
    r*=d.sum()/(8*np.pi)
    result={}
    for region,m in [('all',slice(None)),('tips',tips),('torso',torso)]:
        weight=d[m]
        def quantiles(values):
            val=values[m]
            idx=val.argsort()
            return np.interp([.1,.5,.9],np.cumsum(weight[idx])/weight.sum(),val[idx]).tolist()
        z=np.log(k[m]); threshold=np.log(quantiles(k)[2])
        result[region]=dict(cvarLogStretch=float(threshold+10*np.average(np.maximum(z-threshold,0),weights=weight)),stretch=quantiles(k),area=quantiles(r),spacing=quantiles(1/np.maximum(g,1e-10)),
            densityMAE=float(np.average(abs(.085*g[m]-1),weights=weight)))
    return result
results={}
for key in ['v2','solve']:
    path=out/(key+'.npz')
    if path.exists():
        data=np.load(path)
        results[key]=metrics(data['q'],data['p'])
        print(key,results[key]['tips'],flush=True)
(out/'comparison.json').write_text(json.dumps(results,indent=2))
