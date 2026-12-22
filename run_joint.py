"""Run from a completed Earth export, keeping all previous comparison layers."""
from pathlib import Path
import subprocess,sys
root=Path(__file__).resolve().parent
for script,args in [('joint.py',sys.argv[1:]),('joint_export.py',[]),
                    ('joint_check.py',[]),('joint_metrics.py',[]),('diagnose_wave.py',[]),('earth_view.py',['--joint'])]:
    subprocess.run([sys.executable,script,*args],cwd=root,check=True)
print(root/'Earth-Joint.html')
