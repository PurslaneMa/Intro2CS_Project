import base64,json,numpy as np
from PIL import Image,ImageDraw,ImageFilter,ImageChops
from pathlib import Path
import os
os.chdir(Path(__file__).parent)
d=json.load(open('land.json'))
tr=d['transform']
arcs=[np.cumsum(a,axis=0)*tr['scale']+tr['translate'] for a in d['arcs']]
im=Image.new('L',(4096,2048))
draw=ImageDraw.Draw(im)
for poly in d['objects']['land']['geometries'][0]['arcs']:
 for i,ring in enumerate(poly):
  x,y=np.concatenate([arcs[j] if j>=0 else arcs[~j][::-1] for j in ring]).T
  x=np.unwrap(x,period=360)
  if y.min()<-80:
   x=np.r_[x,x[-1],x[0]]
   y=np.r_[y,-90,-90]
  for shift in [-360,0,360]:
   draw.polygon(list(zip((x+shift+180)*4096/360,(90-y)*2048/180)),fill=255 if not i else 0)
edge=ImageChops.subtract(im.filter(ImageFilter.MaxFilter(7)),im.filter(ImageFilter.MinFilter(7)))
Image.merge('RGB',(im,edge,im)).save('earth-mask.png')
