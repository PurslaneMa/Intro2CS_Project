"""Generate genus-one and genus-two assets, compare parameterizations and engrave."""
import argparse,json,sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'earth'))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'post'))
import numpy as np
from PIL import Image
from topology_assets import ring,double_hole,validate
from periodic_map import solve,measure,periodic,lift
from surface import Surface
from earth_fields import normals
from earth_mesh import project
from compare import raster

def engrave(s,z,spacing):
    p=s.calibrate(z,spacing,.09)
    p=s.prune(p,.5*spacing)
    table=s.table(p,.024)
    x,g=table.T
    depth=.003*(1+np.cos(np.pi*np.minimum(1,abs(x-np.rint(x))/(.012*g))))
    new,d,_,report=project(s.v,s.f,normals(s.v,s.f),depth)
    report['densityMAE']=float(np.average(abs(s.gradient(p)*spacing-1),weights=s.area))
    return table,new,d.astype('f'),report

def ply(path,v,f):
    with path.open('wb') as fp:
        fp.write(('ply\nformat binary_little_endian 1.0\nelement vertex %d\nproperty float x\nproperty float y\nproperty float z\nelement face %d\nproperty list uchar int vertex_indices\nend_header\n'%(len(v),len(f))).encode())
        v.astype('<f4').tofile(fp)
        t=np.empty(len(f),dtype=[('n','u1'),('tri','<i4',3)])
        t['n']=3;t['tri']=f;t.tofile(fp)

def render(s,charts,tables,aspect,angle):
    # Interpolate sin and cos, never wrap a scalar linearly across the seam.
    attrs=[np.ones((s.n,1))]
    for q in charts.values():
        attrs.extend([np.cos(2*np.pi*q),np.sin(2*np.pi*q)])
    attrs.extend(tables)
    x,y=np.cos(angle),np.sin(angle)
    v=s.v@np.array([[1,0,0],[0,x,y],[0,-y,x]])
    v*=1.72/np.max(abs(v))
    bg,attr,m=raster((v+[0,1.8,0]).astype('f'),s.f,np.column_stack(attrs).astype('f'),0)
    results=[]
    def tile(z):
        img=bg.copy()
        img[m]*=(1-.84*z[m,None])*[1.12,1.02,.84]
        results.append(Image.fromarray(img.clip(0,255).astype('uint8')).crop((85,140,1515,1260)).resize((440,345),Image.Resampling.LANCZOS))
    tile(np.zeros_like(m))
    j=1
    for _ in charts:
        u,v=np.arctan2(attr[:,:,j+2:j+4],attr[:,:,j:j+2]).transpose(2,0,1)/np.pi
        tile((np.floor(round(5*aspect)*u)+np.floor(5*v))%2)
        j+=4
    for _ in tables:
        p,g=attr[:,:,j:j+2].transpose(2,0,1)
        tile(np.clip(.5+(.012*g-abs(p-np.rint(p)))/np.maximum(1e-6,np.hypot(*np.gradient(p))),0,1))
        j+=2
    return results

def run(root,partner,blend):
    root.mkdir(parents=True,exist_ok=True)
    result={}
    sheet=Image.new('RGB',(440*5,345*3))
    for row,(name,n,m) in enumerate([('torus_128x64',128,64),('torus_512x256',512,256),('variable_ring',256,128),('trefoil',512,64),('double_hole',0,0)]):
        dst=root/name;dst.mkdir(exist_ok=True)
        v,f=ring(n,m,row==2,row==3) if n else double_hole()
        if partner and row<3:
            src=partner/name
            with np.load(src/'mesh.npz',allow_pickle=False) as data:
                if not np.array_equal(f,data['F']) or not np.allclose(v,data['V'],atol=2e-7,rtol=0):
                    raise ValueError('Unexpected T01 vertex order or geometry')
                v,f=data['V'],data['F']
        s=Surface(v,f)
        r=result[name]=validate(s,1 if n else 2)
        np.savez_compressed(dst/'mesh.npz',V=v,F=s.f)
        ply(dst/'mesh.ply',v,s.f)
        charts={};tables=[];aspect=1
        if n:
            charts,r['maps'],aspect=solve(s,n,m,row<2)
            u=charts['area'];delta=lift(charts['harmonic']-u)
            if abs(delta).max()>.48:raise ValueError('Ambiguous blending branch')
            charts['blend']=(u+blend*delta)%1
            r['maps']['blend']=measure(s,charts['blend'],aspect)
            r.update(blend=blend,aspect=aspect)
            np.savez(dst/'charts.npz',**charts)
            np.save(dst/'uv.npy',charts['raw']*2*np.pi)
            (dst/'cycles.json').write_text(json.dumps({'u0':list(range(m)),'v0':list(range(0,n*m,m))}))
            if row==0:continue
            q=charts['blend']
            wave=periodic(q,aspect)
            r['periodError']=float(abs(wave-periodic(q+[1,-1],aspect)).max())
            assert r['periodError']<1.e-10
            table,new,d,r['periodic']=engrave(s,wave,.115)
            np.savez_compressed(dst/'periodic.npz',phase=table,depth=d,V=new,F=s.f)
            ply(dst/'periodic.ply',new,s.f);tables.append(table)
        z=s.generate('intrinsic',42,100 if row==1 else 30)
        table,new,d,r['intrinsic']=engrave(s,z,.115)
        np.savez_compressed(dst/'intrinsic.npz',phase=table,depth=d,V=new,F=s.f)
        ply(dst/'intrinsic.ply',new,s.f);tables.append(table)
        if not n:
            z=s.generate('reaction',42,120)
            table,new,d,r['reaction']=engrave(s,z,.115)
            tables.append(table);ply(dst/'reaction.ply',new,s.f)
        tiles=render(s,charts,tables,aspect,.83 if n else .95)
        strip=Image.new('RGB',(440*len(tiles),345))
        for i,tile in enumerate(tiles):strip.paste(tile,(440*i,0))
        strip.save(dst/'preview.png')
        if n:
            for i,k in enumerate([0,2,3,5,6]):sheet.paste(tiles[k],(440*i,345*(row-1)))
        print(name,r['genus'],r['intrinsic'],flush=True)
    sheet.save(root/'comparison.png')
    sheet.resize((1100,518)).save(root/'small.png')
    (root/'metrics.json').write_text(json.dumps(result,indent=2))

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--partner',type=Path)
    p.add_argument('--out',type=Path,default=Path('export/topology'))
    p.add_argument('--blend',type=float,default=.35)
    a=p.parse_args()
    if not 0<=a.blend<=1:p.error('blend must be in [0,1]')
    run(a.out,a.partner,a.blend)
