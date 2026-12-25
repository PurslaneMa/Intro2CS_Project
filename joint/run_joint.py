"""Run from a completed Earth export, keeping all previous comparison layers."""
from pathlib import Path
import subprocess,sys
root=Path(__file__).resolve().parent.parent
here=Path(__file__).resolve().parent
for script,args in [(here/'joint.py',sys.argv[1:]),(here/'joint_export.py',[]),
                    (here/'joint_check.py',[]),(here/'joint_metrics.py',[]),(here/'diagnose_wave.py',[]),(root/'earth'/'earth_view.py',['--joint'])]:
    subprocess.run([sys.executable,str(script),*args],cwd=root,check=True)
print(root/'Earth-Joint.html')
