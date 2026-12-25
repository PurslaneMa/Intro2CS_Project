"""Run a cached sequence of surface processing blocks; benchmark each prefix."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import time
import numpy as np
from surface import Surface, contours


def digest(*items):
    h=hashlib.sha256()
    for item in items:
        if isinstance(item,Path):
            h.update(item.read_bytes())
        else:
            h.update(json.dumps(item,sort_keys=True).encode())
    return h.hexdigest()


def execute(c,out,benchmark=False):
    out=Path(out)
    out.mkdir(exist_ok=True,parents=True)
    mesh=Path(c['mesh'])
    d=np.load(mesh)
    s=Surface(d['V'],d['F'])
    s.graph  # Validate orientation even if all blocks are off.
    spacing,width=c['spacing'],c['width']
    limit=c['smallLoop']
    if not 0<width<spacing or not limit>0 or not c['depth']>0:
        raise ValueError('Invalid engraving dimensions')
    source=c['source']
    path=Path(c['phase']) if source=='phase' else None
    base=Path(__file__).resolve().parent.parent
    key=digest(mesh,Path(__file__),base/'surface.py',
               base/'contour_metrics.py',source,
               path if path else [c['seed'],c['steps'],spacing,c.get('offset',0)])
    cache=Path('cache')/'surface'
    cache.mkdir(exist_ok=True,parents=True)
    rows=[]
    p=None
    for index,block in enumerate([None]+c['blocks']):
        if block is not None:
            if not block.get('apply',True):
                continue
            op=block['op']
            kw={k:v for k,v in block.items() if k not in ['op','apply']}
            if op=='prune': kw.setdefault('limit',limit)
            if op=='calibrate': kw.setdefault('spacing',spacing)
            key=digest(key,op,kw)
        else:
            op=source
        filename=cache/(key+'.npy')
        start=time.perf_counter()
        hit=filename.exists()
        if hit:
            p=np.load(filename)
        else:
            if index==0:
                if path:
                    p=np.fromfile(path,'<f4').reshape(s.n,2)[:,0].astype(float)
                else:
                    p=s.calibrate(s.generate(source,c['seed'],c['steps']),spacing,c.get('offset',0))
            else:
                fn={'guide':s.guide,'curvature':s.curvature,'prune':s.prune,'calibrate':s.calibrate}[op]
                p=fn(p,**kw)
            if p.shape!=(s.n,) or not np.isfinite(p).all():raise ValueError(op)
            np.save(filename,p)
        row=dict(block=op,cacheHit=hit,seconds=round(time.perf_counter()-start,3),key=key)
        if benchmark:
            row.update(contours(s.v,s.f,p,limit)[1])
            row.pop('filled')
            row['densityMAE']=float(np.average(abs(s.gradient(p)*spacing-1),weights=s.area))
        rows.append(row)
        print(row,flush=True)
    table=s.table(p,width)
    if not c.get('widthFix',True):
        table[:,1]=np.median(table[:,1])
    x,g=table.T
    t=np.minimum(1,2*abs(x-np.rint(x))/(width*g))
    depth=c['depth']*(.5+.5*np.cos(np.pi*t))
    table.tofile(out/'phase.bin')
    depth.astype('<f4').tofile(out/'depth.bin')
    report=dict(config=c,vertices=s.n,triangles=len(s.f),steps=rows,
                meshSHA256=digest(mesh),phaseSHA256=digest(out/'phase.bin'),depthSHA256=digest(out/'depth.bin'))
    (out/'report.json').write_text(json.dumps(report,indent=2))
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('config',nargs='?',default='blocks.json')
    parser.add_argument('--out',default='export/surface')
    parser.add_argument('--benchmark',action='store_true')
    args=parser.parse_args()
    execute(json.loads(Path(args.config).read_text(encoding='utf-8-sig')),args.out,args.benchmark)
