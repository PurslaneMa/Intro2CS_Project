"""Attach an engraving layer to a verified matching naiwa/1 mesh."""
from pathlib import Path
import hashlib,json,struct,sys
import numpy as np


def sha(data):
    return hashlib.sha256(data).hexdigest()


def bind(directory):
    root=Path('export').resolve()
    out=Path(directory).resolve()
    if out.parent!=root:
        raise ValueError('Use a direct subfolder of export/')
    report=json.loads((out/'report.json').read_text())
    c=report['config']
    file=Path(c['mesh'])
    if sha(file.read_bytes())!=report['meshSHA256']:
        raise ValueError('Source mesh changed')
    mesh=np.load(file)
    h=hashlib.sha256(struct.pack('<II',len(mesh['V']),len(mesh['F'])))
    h.update(mesh['V'].astype('<f4').tobytes())
    h.update(mesh['F'].astype('<u4').tobytes())
    manifest=json.loads((root/'manifest.json').read_text())
    if h.hexdigest()!=manifest['meshHash']:
        raise ValueError('Mesh ordering mismatch')
    for name,item in manifest['buffers'].items():
        if name in ('phase','depth'):
            item['sha256']=report[name+'SHA256']
        else:
            item['file']='../'+item['file']
        if sha((out/item['file']).read_bytes())!=item['sha256']:
            raise ValueError('Changed buffer: '+name)
    graph=(root/manifest['graph']).read_bytes()
    if sha(graph)!=manifest['graphHash']:
        raise ValueError('Changed parent graph')
    config=json.loads(graph)['config']
    config.update(field=c['source'],stage='surface',blocks=c,spacing=c['spacing'],
                  tool=dict(width=c['width'],depth=c['depth'],profile='cosine'),
                  widthFix=c.get('widthFix',True),reliefDepth=0,grooveWeight=1)
    graph=json.dumps(dict(version='naiwa/1',config=config),sort_keys=True).encode()
    (out/'graph.json').write_bytes(graph)
    manifest.update(graphHash=sha(graph),graph='graph.json')
    (out/'manifest.json').write_text(json.dumps(manifest,indent=2))


if __name__=='__main__':
    for name in sys.argv[1:] or ['export/surface','export/intrinsic','export/reaction']:
        bind(name)
