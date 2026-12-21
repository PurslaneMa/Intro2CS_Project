"""Build an offline Earth comparison page from the exported layers."""
from pathlib import Path
import base64,json
from PIL import Image
from io import BytesIO
import numpy as np
from earth_fields import normals
root=Path('export')
report=json.loads((root/'earth/report.json').read_text())
layers=report['layers']
def enc(b): return base64.b64encode(b).decode()
def read(k):return enc(Path('earth',k).read_bytes())
v=np.fromfile(root/'V.bin','<f4').reshape(-1,3)
f=np.fromfile(root/'F.bin','<u4').reshape(-1,3)
n=normals(v.astype(float),f)
arrays=[enc(v.tobytes()),enc(np.rint(n*32767).astype('<i2').tobytes()),enc((root/'Q.bin').read_bytes())]
for name in layers:
    folder=root/'earth'/name
    path=json.loads((folder/'manifest.json').read_text())['buffers']['phase']['file']
    phase=np.fromfile(folder/path,'<f4').reshape(-1,2)
    split=np.fromfile(folder/'split.bin','<f4').reshape(-1,2)
    new=v-n*split[:,0,None]
    vn=normals(new.astype(float),f)
    record=np.empty((len(v),7),dtype='<i2')
    record[:,:4]=np.column_stack([phase,split]).astype('<f2').view('<i2')
    record[:,4:]=np.rint(vn*32767)
    arrays.append(enc(record.tobytes()))
# Cluster only for interaction. Retain original vertex IDs and all attributes.
def preview_indices(v,f,step=.014):
    cell=np.floor(v/step).astype(np.int32)
    code=np.ravel_multi_index((cell-cell.min(0)).T,np.ptp(cell,axis=0)+1)
    _,group=np.unique(code,return_inverse=True)
    group=group.ravel()
    dist=((v/step-cell-.5)**2).sum(1)
    order=np.lexsort((dist,group))
    first=order[np.r_[True,np.diff(group[order])!=0]]
    a,b,c=first[group[f]].T
    keep=(a!=b)&(b!=c)&(c!=a)
    return np.stack([a[keep],b[keep],c[keep]],axis=1).astype('<u4')

preview=preview_indices(v,f)
print('Interaction triangles',len(preview),'full',len(f))
arrays.extend([enc(f.tobytes()),enc(preview.tobytes())])
h=BytesIO()
Image.fromarray(np.rint(np.clip(np.load('earth/meters.npy')/5600,0,1)**.65*255).astype('uint8')).save(h,format='PNG')
mask=enc(Path('SphereNoise/earth-mask.png').read_bytes())
images=[read('satellite.png'),read('earth.jpg'),enc(h.getvalue()),read('clouds.png'),read('modis.png'),read('aqua.png')]
labels={'waves':'球面随机波','multi':'多尺度内蕴纹理','principal':'主曲率引导','maze':'反应扩散 A','coral':'反应扩散 B','surface':'闭环修补','intrinsic':'内蕴纹理','reaction':'反应扩散'}
options=''.join('<option>'+labels.get(k,k)+'</option>' for k in layers)
s=Path('earth.html.in').read_text(encoding='utf8')
s=s.replace('DEFAULT_LON',str(report['longitude']))
s=s.replace('LAYEROPTIONS',options).replace('LAYERNAMES',json.dumps(list(layers))).replace('SLOTCOUNT',str(len(layers)+3))
s=s.replace('MASKDATA',mask).replace('EXTRA_IMAGES',json.dumps(images)).replace('BUFFERDATA',json.dumps(arrays))
s=s.replace('.0075*max',str(float(report['config']['width'])/2)+'*max')
s=s.replace('.015*max',str(float(report['config']['width']))+'*max')
Path('Earth.html').write_text(s,encoding='utf8')
