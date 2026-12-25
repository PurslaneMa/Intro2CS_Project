"""Keep the geographic reference fixed. Export actual offset vertices and a shared F."""
import json,hashlib,sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from earth_fields import normals, Surface

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def project(v,f,n,depth):
    scale=np.ones(len(v))
    ref=np.empty((len(f),3))
    for ids in np.array_split(np.arange(len(f)),32):
        a,b,c=v[f[ids].T]
        ref[ids]=np.cross(b-a,c-a)
    for step in range(20):
        q=(v-n*(scale*depth)[:,None]).astype('<f4')
        failed=[]
        for ids in np.array_split(np.arange(len(f)),32):
            a,b,c=q[f[ids].T].astype(float)
            new=np.cross(b-a,c-a)
            refn=ref[ids]
            failed.append(ids[(new*refn).sum(1)<=.08*(refn*refn).sum(1)])
        bad=np.concatenate(failed)
        if not step: initial=len(bad)
        if not len(bad):
            return q,scale*depth,scale,dict(initialUnsafe=int(initial),limited=int(sum(scale<1)),finalUnsafe=0)
        scale[np.unique(f[bad])]*=.5
    raise ValueError('Could not certify orientation')

def run(names):
    root=Path('export')
    c=json.loads(Path(__file__).with_name('earth.json').read_text())
    base=json.loads((root/'graph.json').read_text())['config']
    if base['mapping']!='adaptive':
        raise ValueError('Restore default project.json and run main.py')
    meta=json.loads((root/'manifest.json').read_text())
    def load(key):
        item=meta['buffers'][key]
        path=root/item['file']
        if digest(path)!=item['sha256']: raise ValueError(key)
        return np.fromfile(path,item['dtype']).reshape(item['shape'])
    v=load('V').astype(float); f=load('F')
    n=normals(v,f)
    surface=Surface(v,f)
    # Soft anatomical protection for the fixed Naiwa asset.
    x,y,z=v.T
    def ramp(t):
        t=np.clip(t,0,1)
        return t*t*(3-2*t)
    face=ramp((y-2.77)/.33)

    feet=1-ramp((y-.11)/.29)
    from hand_guard import HandRelief
    hands=HandRelief(v,f,n)
    protection=1-.93*np.maximum(face,feet)
    height=np.clip(load('meters')/5600,0,1)**.65
    load('Q')
    target=root/'earth'
    target.mkdir(exist_ok=True)
    result=dict(meshHash=meta['meshHash'],config=c,longitude=base["longitude"],layers={})
    for spec in names:
        name,_,custom=spec.partition('=')
        if not name.isidentifier() or not name.isascii() or name in result['layers']:
            raise ValueError(name)
        folder=target/name
        if custom:
            if not Path(custom).is_file():raise ValueError(custom)
            folder.mkdir(exist_ok=True)
            path=folder/'phase.bin'
            path.write_bytes(Path(custom).read_bytes())
        else:
            path=root/('phase.bin' if name=='waves' else name+'/phase.bin')
        table=np.fromfile(path,'<f4').reshape(len(v),2)
        p,g=table.T
        if not np.isfinite(table).all() or np.any(g<0):raise ValueError('Invalid phase table')
        t=np.minimum(1,2*abs(p-np.rint(p))/(np.maximum(g,1e-12)*c['width']))
        groove=.5+.5*np.cos(np.pi*t)
        # The smooth signed phase controls the broad relief independently of cuts.
        broad=surface.smooth(surface.walk,p.astype(float),c['bodySteps'])
        lo,hi=np.percentile(broad,[3,97])
        u=np.clip((broad-lo)/max(hi-lo,1e-9),0,1)
        body=c['bodyDepth']*u*u*(3-2*u)*protection
        incision=protection*c['groove']*groove
        amplitude=protection*c['relief']
        hands.apply(body,incision,amplitude)
        depth=body+incision+amplitude*(1-height)
        new,d,scale,stats=project(v,f,n,depth)
        stats.update(bodyRange=[float(body.min()),float(body.max())],meanDepth=float(d.mean()))
        folder=target/name;folder.mkdir(exist_ok=True)
        # Separate the model-fixed features from the rotating height map.
        fixed=scale*(body+incision)
        amplitude*=scale
        np.column_stack((fixed,amplitude)).astype('<f4').tofile(folder/'split.bin')
        new.tofile(folder/'V.bin')
        d.astype('<f4').tofile(folder/'depth.bin')
        graph=dict(version='naiwa/1',config=dict(base,field=name,earthLayer=c,reliefDepth=c['relief'],grooveWeight=1,
                    tool=dict(width=c['width'],depth=c['groove'],profile='cosine')),displaced=True)
        (folder/'graph.json').write_text(json.dumps(graph))
        manifest=dict(graph='graph.json',graphHash=digest(folder/'graph.json'),buffers={})
        h=hashlib.sha256(np.array([len(v),len(f)],'<u4').tobytes())
        h.update(new.tobytes());h.update(f.tobytes())
        manifest['meshHash']=h.hexdigest()
        for key,item in meta['buffers'].items():
            filename=item['file'] if key in ('V','depth') else '../../'+item['file']
            if key=='phase':filename='phase.bin' if custom else '../../'+path.relative_to(root).as_posix()
            manifest['buffers'][key]=dict(item,file=filename,sha256=digest(folder/filename))
        (folder/'manifest.json').write_text(json.dumps(manifest,indent=2))
        print(name,stats,flush=True)
        result['layers'][name]=stats
    (target/'report.json').write_text(json.dumps(result,indent=2))

if __name__=='__main__':
    run(sys.argv[1:] or ['waves','multi','principal','maze','coral'])
