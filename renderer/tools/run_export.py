"""在隔离模式下运行队友的 main.py，生成 export/（清单 + 二进制数组）。

    python -I tools/run_export.py <工程根目录> [配置文件，默认 project.json]

-I 让 Python 不把当前目录和脚本目录加入模块搜索路径；这里只显式加入
工程根目录和 SphereNoise（队友自己的模块）。脚本本身放在渲染器目录里，
不在队友的工程目录内。
"""
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(root / 'SphereNoise'))
sys.path.insert(0, str(root))

import main  # noqa: E402

main.main(sys.argv[2] if len(sys.argv) > 2 else 'project.json')
