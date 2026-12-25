"""Validate the actual packed WebGL data and export a separate joint solution."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from joint import *
import itertools
from hand_guard import hand_weight

def certify(fixed,amp):
    normal=T(np.rint(n*32767)/32767)
    def check():
        dd=T(np.stack([fixed,amp],1).astype('f2').astype('f'))
        va=V-normal*dd[:,0:1]
        vb=-normal*dd[:,1:]
        a,b,c=va[F].unbind(1)
        i,j,k=vb[F].unbind(1)
        minimum=t.full_like(D,1e9)
        for u,h,w in itertools.product([0,1],repeat=3):
            x=b+j*h-a-i*u
            y=c+k*w-a-i*u
            minimum=t.minimum(minimum,dot(cross(x,y),Z)/D.square())
        return minimum
    for step in range(14):
        score=check()
        bad=score<.12
        print('DEM',step,int(bad.sum()),float(score.min()),flush=True)
        if not bad.any():return float(score.min())
        ids=np.unique(f[bad.numpy()])
        amp[ids]*=.75
    raise ValueError('Uncertified displaced geometry')

def export():
    data=np.load(out/'solve.npz')
    q,p,fixed,amp,hist=[data[key] for key in ('q','p','d','amp','hist')]
    g=data['gradient']
    if not np.isfinite(hist).all() or hist[-1,0]>=hist[0,0]:raise ValueError('Loss did not improve')
    a,x,y=edges(T(q))
    if not (dot(a,cross(x,y))>=floor).all():raise ValueError('Sphere area')
    minimum=certify(fixed,amp)
    d=fixed+amp*height
    new=(v-n*d[:,None]).astype('<f4')
    mask=(hand_weight(v,f)>0)&(v[:,1]<1.43)
    stats=dict(phaseLoss=data['phase_loss'].tolist(),loss=hist.tolist(),packedMinArea=minimum,longitude=base['longitude'])
    for name,m in [('all',np.ones(len(v),bool)),('hands',mask)]:
        tri=f[m[f].all(1)]
        a,b,c=tri.T
        def length(r):return np.linalg.norm(r[b]-r[a],axis=1)
        def normal(r):return np.cross(r[b]-r[a],r[c]-r[a])
        ref=normal(v)
        ratio=(normal(new.astype(float))*ref).sum(1)/(ref*ref).sum(1)
        if ratio.min()<=.08:raise ValueError('orientation')
        stats[name]=dict(vertices=int(m.sum()),meanDepth=float(d[m].mean()),maxDepth=float(d[m].max()),
          edgeChange=np.percentile(abs(length(new)/length(v)-1),[50,99,100]).tolist(),minArea=float(ratio.min()),
          qRMS=float(np.mean(((q[m]-q0[m])**2).sum(1))**.5),phaseRMS=float(np.mean((p[m]-p0[m])**2)**.5))
        print(name,stats[name])
    np.column_stack((fixed,amp)).astype('<f4').tofile(out/'split.bin')
    np.column_stack((p,g)).astype('<f4').tofile(out/'phase.bin')
    np.savez_compressed(out/'mesh.npz',V=new,F=f,Qwave=q,Qgeo=q0.astype('f'),depth=d,phase=p,gradient=g)
    (out/'report.json').write_text(json.dumps(stats,indent=2))

if __name__=='__main__':export()
