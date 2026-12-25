"""Floating-point SAT screening for nonincident faces. Not an exact predicate."""
from pathlib import Path
import json
import numpy as np
from scipy.spatial import cKDTree


def possible(v,f):
    tri=v[f].astype(float)
    low,high=tri.min(1),tri.max(1)
    center=(low+high)/2
    radius=np.linalg.norm(high-low,axis=1)/2
    tree=cKDTree(center)
    count=0
    for batch in np.array_split(np.arange(len(f)),max(1,len(f)//2500)):
        hits=tree.query_ball_point(center[batch],radius[batch]+radius.max()+1e-10)
        i=np.repeat(batch,list(map(len,hits)))
        j=np.concatenate(hits)
        use=(j>i)&np.all(low[i]<=high[j]+1e-10,1)&np.all(high[i]>=low[j]-1e-10,1)
        i,j=i[use],j[use]
        keep=~(f[i,:,None]==f[j,None,:]).any((1,2))
        a,b=tri[i[keep]],tri[j[keep]]
        e=np.roll(a,1,axis=1)-a
        g=np.roll(b,1,axis=1)-b
        n,m=np.cross(e[:,0],e[:,1]),np.cross(g[:,0],g[:,1])
        axes=[n,m]+[np.cross(e[:,k],g[:,l]) for k in range(3) for l in range(3)]
        axes.extend(np.cross(n,e[:,k]) for k in range(3))
        overlap=np.ones(len(a),bool)
        for axis in axes:
            u=np.einsum('ijk,ik->ij',a,axis)
            w=np.einsum('ijk,ik->ij',b,axis)
            eps=1e-10*np.linalg.norm(axis,axis=1)
            overlap&=(u.max(1)+eps>=w.min(1))&(w.max(1)+eps>=u.min(1))
        count+=int(overlap.sum())
    return count


if __name__=='__main__':
    root=Path('export/topology')
    results={}
    for name in ['trefoil','double_hole']:
        for p in sorted((root/name).glob('*.ply')):
            with p.open('rb') as fp:
                for line in iter(fp.readline,b'end_header\n'):
                    if not line:raise ValueError(p)
                    if line.startswith(b'element vertex'):n=int(line.split()[2])
                    if line.startswith(b'element face'):m=int(line.split()[2])
                v=np.fromfile(fp,'<f4',3*n).reshape(-1,3)
                f=np.fromfile(fp,[('n','u1'),('f','<i4',3)],m)['f']
            results[name+'/'+p.name]=possible(v,f)
            print(name,p.name,results[name+'/'+p.name],flush=True)
    (root/'screen.json').write_text(json.dumps(results,indent=2))
