"""在隔离模式下运行队友工程里的其它脚本（post.blocks、post.bind_layers、study.study 等）。

    python -I tools/run_pkg.py <工程根目录> <模块名> [参数…]

与 run_export.py 相同：-I 让 Python 不把当前目录和脚本目录加入模块搜索路径，
这里只显式加入工程根目录和 SphereNoise（队友自己的模块），并把工作目录切到
工程根目录（队友的脚本用相对路径）。脚本本身放在渲染器目录里，不在队友的
工程目录内。队友的脚本用 sys.argv 读参数，这里原样转交。
"""
import os
import runpy
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
module = sys.argv[2]
sys.path.insert(0, str(root / 'SphereNoise'))
sys.path.insert(0, str(root / 'earth'))
sys.path.insert(0, str(root))
os.chdir(root)
sys.argv = [module] + sys.argv[3:]
runpy.run_module(module, run_name='__main__')
