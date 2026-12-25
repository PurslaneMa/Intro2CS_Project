"""Reject static exports with intersecting triangles before renderer handoff."""
import numpy as np
import pymeshlab as ml
from pathlib import Path

def check(v,f):
    ms=ml.MeshSet()
    ms.add_mesh(ml.Mesh(vertex_matrix=v.astype(float),face_matrix=f.astype('i4')))
    ms.compute_selection_by_self_intersections_per_face()
    return int(ms.current_mesh().face_selection_array().sum())

if __name__=='__main__':
    probe=np.array([[0,0,0],[2,0,0],[0,2,0],[.3,.3,-1],[.3,.3,1],[.6,.6,1]])
    assert check(probe,np.arange(6).reshape(2,3))==2
    data=np.load(Path('export/joint/mesh.npz'))
    count=check(data['V'],data['F'])
    print('Intersecting faces:',count,flush=True)
    if count:raise ValueError('Reject intersecting export')
