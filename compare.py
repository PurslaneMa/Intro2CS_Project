import numpy as np
from scipy.ndimage import gaussian_filter
from PIL import Image
import sys
from pathlib import Path
def raster(v,f,q,t):
 n=np.zeros_like(v)
 for fs in np.array_split(f,40):
  a,b,c=v[fs.T];norm=np.cross(b-a,c-a)
  for col in fs.T:np.add.at(n,col,norm)
 n/=np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-16)
 c=np.array([208,208,208])
 def render(t,face=False):
  S=1600;Y,X=np.mgrid[:S,:S].astype('f')/S
  bg=np.array([49,53,59])-Y[:,:,None]*[21,22,23]
  bg=bg*(1-.28*np.exp(-((X-.52)/.26)**2-((Y-.917)/.03)**2)[:,:,None])
  z=np.full(S*S,-20,'f');buf=bg.reshape(-1,3)
  coords=np.zeros((S*S,q.shape[1]),'f')
  a,b=np.cos(t),np.sin(t)
  R=np.array([[a,0,-b],[-.023*b,.9997,-.023*a],[.9997*b,.023,.9997*a]],'f')
  p=(v-[0,1.8,0])@R.T
  N=n@R.T
  light=np.maximum(0,N@[-.48,.74,.47])
  spec=np.maximum(0,N@[-.27,.42,.865])**45
  colors=c*(.43+.62*light[:,None]+.072*N[:,1:2])+spec[:,None]*30+((1-np.clip(N[:,2:],0,1))**4)*22

  p[:,:2]=p[:,:2]*[385,-385]+800
  if face:
   p[:,0]=(p[:,0]-550)*3.4+800
   p[:,1]=(p[:,1]-246)*3.4+800
   bg[:]=[43,46,50]
  visible=f[(p[f,1].min(1)>0)&(p[f,1].max(1)<S)&(p[f,0].min(1)>0)&(p[f,0].max(1)<S)] if face else f
  for faces in np.array_split(visible,100):
   tri=p[faces]
   lo=np.ceil(tri[:,:,:2].min(1)).astype(int);hi=np.floor(tri[:,:,:2].max(1)).astype(int)
   w,h=(hi-lo+1).T
   counts=w*h;idx=np.repeat(np.arange(len(w)),counts)
   off=np.arange(len(idx))-np.repeat(counts.cumsum()-counts,counts)
   x=lo[idx,0]+off%w[idx];y=lo[idx,1]+off//w[idx]
   A,B,C=tri[idx].transpose(1,0,2)
   dx=x-A[:,0];dy=y-A[:,1]
   u,r,_=(B-A).T;l,s,_=(C-A).T
   det=u*s-l*r+1e-20
   j=(dx*s-dy*l)/det;k=(dy*u-dx*r)/det
   mask=(j>=0)&(k>=0)&(j+k<=1)&(det<0)
   ids=y[mask]*S+x[mask];ff=faces[idx[mask]]
   weights=np.stack([1-j-k,j,k],1)[mask]
   zz=(p[ff,2]*weights).sum(1)
   np.maximum.at(z,ids,zz)
   keep=z[ids]==zz.astype('f')
   coords[ids[keep]]=(q[ff[keep]]*weights[keep,:,None]).sum(1)
   buf[ids[keep]]=(colors[ff[keep]]*weights[keep,:,None]).sum(1)
  Z=z.reshape(S,S);mask=Z>-10
  for r in [9,36]:
   blur=gaussian_filter(np.where(mask,Z,0),r)/np.maximum(.001,gaussian_filter(mask.astype('f'),r))
   bg[mask]*=(1-.17*np.clip((blur[mask]-Z[mask])*9,0,1))[:,None]
  return bg,coords.reshape(S,S,q.shape[1]),mask
 return render(t)

if __name__=='__main__':
    mesh=np.load('SphereNoise/NaiwaLeg.npz')
    inputs=sys.argv[1:] or ['export','export/surface','export/intrinsic','export/reaction']
    tables=[np.fromfile(Path(p)/'phase.bin','<f4').reshape(-1,2) for p in inputs]
    bg,attrib,mask=raster(mesh['V'].astype('f'),mesh['F'],np.column_stack(tables),.32)
    plate=Image.new('RGB',(430*len(inputs),680))
    for i in range(len(inputs)):
        p,g=attrib[:,:,2*i:2*i+2].transpose(2,0,1)
        footprint=np.maximum(1e-6,np.hypot(*np.gradient(p)))
        d=abs(p-np.rint(p))
        w=.0075*g
        coverage=np.clip((np.minimum(w,d+.5*footprint)-np.maximum(-w,d-.5*footprint))/footprint,0,1)
        im=bg.copy()
        im[mask]*=(1-coverage[mask,None]*.84)*[1.12,1.02,.84]
        tile=Image.fromarray(im.clip(0,255).astype('uint8')).crop((327,52,1273,1548))
        plate.paste(tile.resize((430,680),Image.Resampling.LANCZOS),(430*i,0))
    plate.save('export/comparison.png')
    plate.resize((258*len(inputs),408)).save('export/small.png')
