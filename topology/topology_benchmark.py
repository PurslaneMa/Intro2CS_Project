"""Matched controls on each surface; not a cross-model ranking."""
import json,sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from surface import Surface
from periodic_map import periodic
from contour_metrics import contours

def benchmark(root):
    report=json.loads((root/'metrics.json').read_text())
    results={}
    for name in ['torus_512x256','variable_ring','trefoil','double_hole','Naiwa']:
        folder=root/name
        sphere=name=='Naiwa'
        d=np.load('SphereNoise/NaiwaLeg.npz' if sphere else folder/'mesh.npz')
        s=Surface(d['V'],d['F'])
        spacing=.115
        result=results[name]={}
        def score(k,y):
            p=s.calibrate(y,spacing,.09)
            avg=np.average(abs(s.gradient(p)*spacing-1),weights=s.area)
            stats=contours(s.v,s.f,p,.5*spacing)[1]
            result[k]=dict(densityMAE=float(avg),length=stats['length'],tiny=stats['tiny'])
        if sphere:
            from main import fields
            score('sphere',fields['waves'](np.load('SphereNoise/Q_adaptive.npy'),42,3))
        elif name!='double_hole':
            charts=np.load(folder/'charts.npz')
            for key in charts.files:score(key,periodic(charts[key],report[name]['aspect']))
        # Diffusion length in edges is mesh-dependent.
        score('intrinsic',s.generate('intrinsic',42,max(20,round(100*s.n/131072))))
        print(name,result,flush=True)
    (root/'benchmark.json').write_text(json.dumps(results,indent=2))

if __name__=='__main__':benchmark(Path('export/topology'))
