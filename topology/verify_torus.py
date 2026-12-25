import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from auto_torus import run,parameterize
from topology import render
from topology_assets import ring,double_hole
from surface import Surface
from pathlib import Path
import numpy as np,json
from PIL import Image

def test():
    root=Path('export/auto_torus')
    root.mkdir(exist_ok=True,parents=True)
    v,f=ring(96,48,variable=True)
    subset=f[::5]
    mid=len(v)+np.arange(len(subset))
    v=np.vstack([v,v[subset].mean(1)])
    f=np.vstack([np.delete(f,np.arange(0,len(f),5),axis=0)]+[np.column_stack([subset[:,i-1],subset[:,i],mid]) for i in range(3)])
    np.savez(root/'irregular.npz',V=v,F=f)
    for bad in [double_hole(),(v,f[1:])]:
        try:parameterize(*bad)
        except ValueError:continue
        raise AssertionError('Invalid input accepted')
    plate=Image.new('RGB',(1760,1035))
    for i,key in enumerate(['irregular','torus_128x64','variable_ring','trefoil','torus_512x256']):
        mesh=root/'irregular.npz' if not i else Path('export/topology')/key/'mesh.npz'
        out=root/key
        run(mesh,out,True)
        report=json.loads((out/'report.json').read_text())
        assert report['balanced']['areaMAE']<report['areaMAE'] and report['periodError']<1e-9
        if i<2:continue
        d=np.load(mesh)
        tiles=render(Surface(d['V'],d['F']),{k:np.load(out/(k+'.npy')) for k in ('turns','balanced')},[np.load(out/'engraved.npz')['phase']],report['aspect'],.83)
        for j,tile in enumerate(tiles):plate.paste(tile,(440*j,345*((i-1)%3)))
    plate.save(root/'comparison.png')
    plate.resize((880,518)).save(root/'small.png')
if __name__=='__main__':test()
