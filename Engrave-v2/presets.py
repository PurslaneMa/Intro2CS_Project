from engine import *
def save(name,x):
 Path(name).write_text(json.dumps(x,indent=2,default=lambda a:a.tolist())+'\n',encoding='utf8')
v=np.array([[0,0,0],[1,0,0],[0,1,0]]);f=np.array([[0,1,2]])
def node(i,s,o,d,**p):return dict(id=i,input=s,op=o,domain=d,params=p)
A=[0,1,0]
def waves(seed,count):
 def rand():
  nonlocal seed
  seed=(1664525*seed+1013904223)%4294967296
  return seed/4294967296
 terms=[]
 for _ in range(count):
  z=2*rand()-1;t=2*np.pi*rand();r=np.sqrt(1-z*z)
  terms.append(([7*r*np.cos(t),7*r*np.sin(t),7*z],2*np.pi*rand()))
 return terms
nodes=[node('P','mesh','position','object'),node('Phi','mesh','sphere','S2',values=[[0,0,1],[1,0,0],[0,1,0]]),node('Psi1','Phi','rotate','S2',axis=A,degrees=20),node('Psi2','Psi1','twist','S2',axis=A,degrees=60),node('T','Psi2','stripes','field',axis=[1,0,0],period=.4,phase=.1),node('H','T','profile','coverage',halfWidth=.17,shape='cosine'),node('D','H','depth','length',height=.02)]
doc=dict(version='engrave/2.0',meshSha256=digest(v,f),nodes=nodes,output='D')
save('mapped.json',doc)
save('mesh.json',dict(vertices=v,faces=f))
save('direct.json',dict(version='engrave/2.0',nodes=[nodes[0],dict(nodes[4],input='P'),*nodes[5:]],output='D'))
save('random.json',dict(version='engrave/2.0',nodes=[nodes[0],node('T','P','waves','field',seed=2026,terms=waves(2026,8)),dict(nodes[5],params=dict(halfWidth=.3,shape='v')),nodes[6]],output='D'))
save('plan.json',dict(version='plan/2.0',target='demo',mesh='mesh.json',graph='mapped.json',requests=[dict(mode='live'),dict(mode='vertex',cut='Psi2'),dict(mode='vertex',cut='D'),dict(mode='geometry')]))
