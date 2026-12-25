"""Build an offline Earth comparison page from the exported layers."""
from pathlib import Path
import base64,json,sys
from PIL import Image
from io import BytesIO
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from earth_fields import normals
root=Path('export')
report=json.loads((root/'earth/report.json').read_text())
joint='--joint' in sys.argv
layers=list(report['layers'])
if joint:
    info=json.loads((root/'joint/report.json').read_text())
    if info['longitude']!=report['longitude']:raise ValueError('Rebuild joint solution')
    layers.insert(0,'joint')
def enc(b): return base64.b64encode(b).decode()
def read(k):return enc(Path('earth',k).read_bytes())
v=np.fromfile(root/'V.bin','<f4').reshape(-1,3)
f=np.fromfile(root/'F.bin','<u4').reshape(-1,3)
n=normals(v.astype(float),f)
arrays=[enc(v.tobytes()),enc(np.rint(n*32767).astype('<i2').tobytes()),enc((root/'Q.bin').read_bytes())]
for name in layers:
    folder=root/'earth'/name
    if name=='joint':
        folder=root/'joint'
        path='phase.bin'
    else:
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
    from hand_guard import hand_weight
    group=group.ravel().astype(np.int64)
    keep=hand_weight(v,f)>0
    group[keep]=group.max()+1+np.arange(keep.sum())
    group=np.unique(group,return_inverse=True)[1].ravel()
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
labels={'joint':'联合优化 V3 · 球面随机波','waves':'球面随机波','multi':'多尺度内蕴纹理','principal':'主曲率引导','maze':'反应扩散 A','coral':'反应扩散 B','surface':'闭环修补','intrinsic':'内蕴纹理','reaction':'反应扩散'}
options=''.join('<option>'+labels.get(k,k)+'</option>' for k in layers)
s=Path(__file__).with_name('earth.html.in').read_text(encoding='utf8')
s=s.replace('DEFAULT_LON',str(report['longitude']))
s=s.replace('LAYEROPTIONS',options).replace('LAYERNAMES',json.dumps(list(layers))).replace('SLOTCOUNT',str(len(layers)+3))
s=s.replace('MASKDATA',mask).replace('EXTRA_IMAGES',json.dumps(images)).replace('BUFFERDATA',json.dumps(arrays))
s=s.replace('.0075*max',str(float(report['config']['width'])/2)+'*max')
s=s.replace('.015*max',str(float(report['config']['width']))+'*max')
if joint:
    s=s.replace('const quick=interacting===true', "const quick=$('stage').selectedIndex!==0&&interacting===true")
    s=s.replace('拖动时轻量预览','其他方案拖动时轻量预览')
    s=s.replace('灰模保留几何','联合优化使用全精度网格。灰模保留几何')
Path('Earth-Joint.html' if joint else 'Earth.html').write_text(s,encoding='utf8')
