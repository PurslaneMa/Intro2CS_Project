from pathlib import Path
import numpy as np,subprocess,os
os.chdir(Path(__file__).parent)
m=np.load('NaiwaLeg.npz')
v=m['V'].astype('d');f=m['F'].astype('i');q=np.load('Q_iso.npy').astype('d')
with open('repair-input.bin','wb') as fp:
 for x in (np.array([len(v),len(f)],'i'),v,f,q):x.tofile(fp)
s=Path('iso.cpp').read_text().replace('train.bin','repair-input.bin').replace('best.bin','repair-best.bin').replace('best.txt','repair-best.txt').replace('coef=.75,pen=.55','coef=2.8,pen=.35').replace('mu0=.10','mu0=.035').replace('int passes=mode==3?(t<.20*T?6:t<.45*T?2:0):0;', 'int passes=t<70?5:t<160?2:0;').replace('rate=.063','rate=.082')
Path('repair.cpp').write_text(s)
subprocess.run(['g++','-O3','-fopenmp','-std=gnu++17','repair.cpp','-o','repair.exe'],check=True)
with open('repair.csv','w') as fp:subprocess.run(['./repair.exe','300','3'],stdout=fp,check=True,env=dict(os.environ,OMP_NUM_THREADS='8'))
out=np.fromfile('repair-best.bin').reshape(q.shape)
assert out.shape==q.shape
np.save('Q_repair.npy',out)
