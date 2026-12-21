"""Nonlinear refinement with screened FEM preconditioning and backtracking."""
import numpy as np
from scipy.sparse import diags
from scipy.sparse.linalg import cg

def refine(t,p,s,area,pen,K,grad,scatter,metric,params):
    u,v,w=metric
    l,r,g=grad(p)
    target=1/np.hypot(s*g,params['critical'])
    x0,y0=l*target,r*target
    beta=params['direction']
    anchor=params['anchor']
    mu=params['density']
    total=area.sum()
    def evaluate(z,derivative=False):
        x,y,G=grad(z)
        # Smooth the norm near stationary points.
        m=np.sqrt((s*G)**2+1.e-4)
        bias=np.dot(area,m)/total-1
        dx=x-x0
        dy=y-y0
        diff=z-p
        value=(np.dot(area,(m-1)**2+beta*s*s*(u*dx*dx+2*v*dx*dy+w*dy*dy))
               +anchor*s*s*np.dot(pen,diff**2))/total+mu*bias*bias
        if not derivative:
            return float(value)
        f=(m-1+mu*bias)/m
        X=f*x+beta*dx
        Y=f*y+beta*dy
        j=area*(u*X+v*Y)
        k=area*(v*X+w*Y)
        # Gradient scaled by total/(2*s^2).
        return float(value),scatter(np.column_stack([-j-k,j,k]))+anchor*pen*diff
    M=diags(1/K.diagonal())
    history=[evaluate(t)]
    for _ in range(params['steps']):
        loss,b=evaluate(t,True)
        delta,status=cg(K,b,M=M,maxiter=params['inner'],rtol=.01)
        slope=2*s*s*np.dot(b,delta)/total
        if status<0 or not np.isfinite(slope): raise ArithmeticError('PCG failure')
        if slope<=1.e-12: break
        step=1/(1+beta)
        for _ in range(12):
            candidate=t-step*delta
            new=evaluate(candidate)
            if new<=loss-1.e-4*step*slope: break
            step*=.5
        else: break
        t=candidate
        history.append(new)
        print('nonlinear',len(history)-1,new,step,flush=True)
    return t,history
