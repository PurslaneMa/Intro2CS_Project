"""Surface-only engraving blocks. No spherical coordinates required."""
from functools import cached_property
import numpy as np
from scipy.sparse import csr_matrix
from contour_metrics import contours


class Surface:
    def __init__(self,v,f):
        self.v = np.asarray(v,float)
        self.f = np.asarray(f,np.int32)
        self.i = self.f.ravel()
        self.j = self.f[:,[1,2,0]].ravel()
        self.n = len(v)
        self.area = np.empty(len(f))
        self.mass = np.zeros(len(v))
        for batch in np.array_split(np.arange(len(f)), 24):
            a,b,c = self.v[self.f[batch].T]
            self.area[batch] = np.linalg.norm(np.cross(b-a,c-a),axis=1)/2
        self.mass = np.bincount(self.i, np.repeat(self.area/3,3), minlength=self.n)
        if self.area.min()<=0 or self.mass.min()<=0:
            raise ValueError('Degenerate face or unused vertex')

    @cached_property
    def graph(self):
        g = csr_matrix((np.ones(len(self.i)),(self.i,self.j)),shape=(self.n,)*2)
        if (g!=g.T).nnz or g.data.max()!=1:
            raise ValueError('Require consistently oriented closed mesh')
        return g

    def diffusion(self,axis=None,strength=0):
        shape = self.graph.shape
        weights = np.empty(len(self.i))
        for batch in np.array_split(np.arange(len(self.i)),32):
            i,j = self.i[batch],self.j[batch]
            delta = self.v[j]-self.v[i]
            d2 = (delta*delta).sum(1)
            weight = 1/d2
            if axis is not None:
                weight *= 1+strength*(delta@axis)**2/d2
            weights[batch] = weight
        g = csr_matrix((weights,(self.i,self.j)),shape=shape)
        g.data /= np.repeat(np.asarray(g.sum(1)).ravel(),np.diff(g.indptr))
        return g

    @cached_property
    def walk(self):
        return self.diffusion()

    @staticmethod
    def smooth(g,x,steps,rate=.65):
        for _ in range(steps):
            x = x+rate*(g@x-x)
        return x

    def generate(self,kind,seed,steps):
        rng = np.random.default_rng(seed)
        x = rng.standard_normal(self.n)
        if kind=='intrinsic':
            # Difference of two heat filters selects a mesh-frequency band.
            a = self.smooth(self.walk,x,max(1,steps//4))
            return a-self.smooth(self.walk,a,steps)
        if kind=='reaction':
            b = self.smooth(self.walk,x,8)
            b = .28*(b>np.quantile(b,.84))
            a = 1-2*b
            for _ in range(steps):
                ab = a*b*b
                a,b = (a+.8*(.8*(self.walk@a-a)-ab+.035*(1-a)),
                       b+.8*(.4*(self.walk@b-b)+ab-.097*b))
            return b
        raise ValueError(kind)

    def guide(self,p,axis,steps,strength=10):
        axis = np.asarray(axis,float)
        if axis.shape!=(3,) or not np.linalg.norm(axis)>0 or strength<0:
            raise ValueError('Invalid axis or strength')
        g = self.diffusion(axis/np.linalg.norm(axis),strength)
        return self.smooth(g,p,steps)

    @cached_property
    def cot(self):
        # Half cotangent opposite each directed edge, in face order.
        weights=np.empty(self.f.shape)
        for batch in np.array_split(np.arange(len(self.f)),24):
            t=self.v[self.f[batch]]
            for i in range(3):
                x=t[:,i]-t[:,i-1]
                y=t[:,(i+1)%3]-t[:,i-1]
                weights[batch,i]=(x*y).sum(1)/(4*self.area[batch])
        return weights.ravel()

    def curvature(self,p,steps,rate=.65):
        # Lumped FEM divergence of the normalized per-face gradient.
        # Divide by a local absolute stiffness bound for a stable time step.
        if not 0<rate<=1: raise ValueError('Invalid rate')
        eps=max(1.e-10,.1*np.average(self.gradient(p),weights=self.area))
        for _ in range(steps):
            g=np.hypot(self.gradient(p),eps)
            w=self.cot/np.repeat(g,3)
            flux=w*(p[self.j]-p[self.i])
            div=np.bincount(self.i,flux)-np.bincount(self.j,flux)
            bound=np.bincount(self.i,abs(w))+np.bincount(self.j,abs(w))
            p=p+rate*div/np.maximum(bound,1.e-15)
        return p

    def prune(self,p,limit,cap=256):
        return contours(self.v,self.f,p,limit,self.graph,cap)[0]

    def gradient(self,p):
        mag = np.empty(len(self.f))
        for batch in np.array_split(np.arange(len(self.f)),24):
            t = self.f[batch]
            a,b,c = self.v[t.T]
            x,y,z = p[t.T]
            mag[batch] = np.linalg.norm((y-x)[:,None]*(c-a)-(z-x)[:,None]*(b-a),axis=1)/(2*self.area[batch])
        return mag

    def calibrate(self,p,spacing,offset=.37):
        scale = np.average(self.gradient(p),weights=self.area)*spacing
        if not np.isfinite(scale) or scale<=1e-12:
            raise ValueError('Field collapsed, change parameters')
        return (p-np.average(p,weights=self.mass))/scale+offset

    def table(self,p,width):
        mag = self.gradient(p)
        g = np.bincount(self.i,np.repeat(mag*self.area/3,3))/self.mass
        return np.column_stack([p,np.clip(g,max(1e-8,.12*np.median(g)),.84/width)]).astype('<f4')
