from pathlib import Path
import numpy as np,os,subprocess
root=Path(__file__).resolve().parent
os.chdir(root)
d=np.load('NaiwaLeg.npz')
v,f=d['V'],d['F']
with open('train.bin','wb') as fp:
 np.array([len(v),len(f)],'<i4').tofile(fp)
 v.astype('<f8').tofile(fp);f.astype('<i4').tofile(fp)
 np.load('../SphereLab/Naiwa/Q.npy').astype('<f8').tofile(fp)
def run(*args,**kw):
 subprocess.run((['wsl.exe','--exec'] if os.name=='nt' else [])+list(args),check=True,**kw)
run('g++','iso.cpp','-O3','-march=native','-std=c++17','-fopenmp','-o','iso')
with open('train.csv','w') as log:run('env','OMP_NUM_THREADS=6','./iso','1500','0',stdout=log)
q=np.fromfile('best.bin','<f8').reshape(-1,3)
assert q.shape==v.shape
np.save('Q_iso.npy',q)
