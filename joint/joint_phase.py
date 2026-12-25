"""Screened finite-element phase correction on the transported field."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from scipy.sparse import coo_matrix,diags
from SphereNoise.nonlinear import refine

def compensate(s,p,spacing,width):
    a,b,c=s.v[s.f.T]
    x,y=b-a,c-a
    dot=lambda a,b:np.einsum('ij,ij->i',a,b)
    d=(2*s.area)**2
    u,v,w=dot(y,y)/d,-dot(x,y)/d,dot(x,x)/d
    del a,b,c,x,y,d
    def grad(z):
        i,j,k=z[s.f.T]
        l,r=j-i,k-i
        return l,r,np.sqrt(np.maximum(0,u*l*l+2*v*l*r+w*r*r))
    def scatter(z):
        return np.bincount(s.i,z.ravel(),minlength=s.n)
    pen=s.mass/(.52*spacing)**2
    K=diags(pen,format='csr')
    for i,j,t in [(0,1,u+v),(0,2,w+v),(1,2,-v)]:
        mat=coo_matrix((s.area*t,(s.f[:,i],s.f[:,j])),shape=K.shape).tocsr()
        mat=mat+mat.T
        K=K+diags(mat@np.ones(s.n))-mat
    corrected,history=refine(p,p,spacing,s.area,pen,K,grad,scatter,(u,v,w),
        dict(steps=5,inner=12,direction=.48,anchor=.85,density=3.,critical=.13))
    g=scatter(np.repeat(grad(corrected)[2]*s.area,3))/(3*s.mass)
    return corrected,np.clip(g,.12*np.median(g),.84/width),history
