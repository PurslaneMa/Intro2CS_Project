"""Small procedural checks; no fixture assets or sphere parameterization."""
import json
import tempfile
import unittest
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from surface import Surface,contours
from blocks import execute


def torus(m=48,n=24):
    i,j=np.mgrid[:m,:n]
    u,v=2*np.pi*i/m,2*np.pi*j/n
    r=1+.35*np.cos(v)
    xyz=np.stack([r*np.cos(u),.35*np.sin(v),r*np.sin(u)],-1)
    a=i*n+j
    b=np.roll(a,-1,axis=1)
    c=np.roll(a,-1,axis=0)
    d=np.roll(b,-1,axis=0)
    return xyz.reshape(-1,3),np.stack([a,b,c,c,b,d],-1).reshape(-1,3)


class TestSurface(unittest.TestCase):
    def setUp(self):
        self.v,self.f=torus()
        self.s=Surface(self.v,self.f)

    def test_two_cycles(self):
        p=self.v[:,1]+.01
        out,info=contours(self.v,self.f,p,10,self.s.graph,cap=100)
        self.assertEqual(info['loops'],2)
        self.assertAlmostEqual(info['length'],4*np.pi,delta=.04)
        np.testing.assert_array_equal(out,p)

    def test_one_island(self):
        p=np.full(self.s.n,.3)
        self.assertEqual(contours(self.v,self.f,p,.5)[1]['loops'],0)
        p[2]=-.01
        out,info=contours(self.v,self.f,p,.5,self.s.graph)
        self.assertEqual(info['filled'],1)
        self.assertEqual(contours(self.v,self.f,out,.5)[1]['loops'],0)

    def test_intrinsic(self):
        q=self.s.generate('intrinsic',7,30)
        moved=Surface(self.v[:,[2,0,1]]+10,self.f)
        np.testing.assert_allclose(q,moved.generate('intrinsic',7,30),atol=1e-10)
        self.assertTrue(np.isfinite(self.s.generate('reaction',2,50)).all())
        self.assertLess(np.std(self.s.guide(q,[0,1,0],10)),np.std(q))

    def test_bypass_and_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            np.savez(root/'mesh.npz',V=self.v,F=self.f)
            c=json.loads(Path(__file__).with_name('intrinsic.json').read_text())
            c.update(mesh=str(root/'mesh.npz'),steps=16,spacing=.25,blocks=[])
            before=execute(c,root)
            c['blocks']=[dict(op='curvature',apply=False)]
            after=execute(c,root)
            self.assertEqual(before['phaseSHA256'],after['phaseSHA256'])
            self.assertTrue(after['steps'][0]['cacheHit'])
            c['seed']+=1
            self.assertNotEqual(before['phaseSHA256'],execute(c,root)['phaseSHA256'])

if __name__=='__main__':unittest.main()
