from pipeline import *
from caps import expand
from report import report
import json
def refine(source,steps=900,rounds=3):
 d=np.load(source/'mesh.npz')
 v,f=d['V'],d['F']
 q=np.load(source/'Q.npy')
 w,hot=geom(v,f)
 def energy(p):return w@np.log(angles(p,f)/(4*np.pi*w))**2
 best=energy(q);bestpath=source
 for stage in range(rounds):
  if best<.12:break
  path=source/('stage'+str(stage))
  u,layers=expand(q,f,w,angles,12,True)
  print('pre',best,'caps',len(layers),'post',energy(u),flush=True)
  path.mkdir(exist_ok=True)
  (path/'caps.json').write_text(json.dumps(layers))
  np.save(path/'input.npy',u)
  prep(source/'mesh.npz',path,path/'input.npy')
  fit(path,[2],steps)
  try:report(path)
  except ValueError:break
  candidate=np.load(path/'Q.npy')
  score=energy(candidate)
  def rank(folder):
   d=json.loads((folder/"report.json").read_text())
   return d[d["winner"]]["rank"]
  if score>best*.99 or rank(path)>=rank(bestpath):break
  q=candidate;best=score;bestpath=path
 (source/'selected.txt').write_text(str(bestpath.relative_to(source)))
if __name__=='__main__':refine(Path(sys.argv[1]))
