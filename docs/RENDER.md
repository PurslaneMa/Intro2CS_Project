# 奶蛙渲染交付 V3

默认使用 render/naiwa.npz，东经 33°，Y 向上。静态渲染只依赖 NumPy。模型已有真实雕刻，勿二次位移。

```python
import numpy as np
m = np.load("render/naiwa.npz", allow_pickle=False)
vertices = m["V"].astype("<f4")
indices = m["F"].astype("<u4")
for name in m.files:
    m[name].astype("<u4" if name == "F" else "<f4").tofile(name + ".bin")
```

网格可用 render/loader.mjs 在网页里加载（用法见 README）。

每个数组按行连续。V 和 F 分别为 1118935×3 顶点和 2237866×3 零基三角形。直接绘制索引网格，按变形后顶点重新计算面积加权法线。其余属性与顶点一一对应。

- Qgeo 与 Qwave 均为三维单位方向。重心插值后归一化。地球使用 Qgeo，Qwave 仅用于随机波。贴图坐标为 u = fract(0.5 + atan2(x,z)/(2π) + 33/360)，v = 0.5 − asin(y)/π，图像首行为北。跨经度接缝时修正采样导数。
- phase 和 gradient 为单通道补偿相位和槽宽控制值。先插值再取周期。t = clamp(2 abs(phase − round(phase)) / max(0.015 gradient, 1e-8), 0, 1)，刻线遮罩为 (1 + cos(πt))/2。只用于着色。depth 为已经施加的总内移量。
- 可旋转地形需重建 export/joint/split.bin，使用原始 SphereNoise/NaiwaLeg.npz 的 V、F 和原始单位法线。每顶点两个 float32，位移为 fixed + amplitude × (1 − height)。高度归一化及着色器参照 earth/earth_view.py 和 earth/earth.html.in。仅移动颜色时可直接改经度。

完整复算先按 README 生成默认地球五层，再安装 torch 和 pymeshlab，运行 python joint/run_joint.py 24。最终导出来自 export/joint/mesh.npz。更换资产后运行 python joint/joint_check.py 检查导出网格。检测失败应停止交付。当前默认经度自交面数为零。任意经度已检查局部朝向，非局部碰撞只检查默认经度。

render/comparison.json 对比 v2 和 solve（V3）。CVaR 取面积加权最差 10% 的对数拉伸均值。训练中使用 log((r+1/r)/2) 作为平滑替代，r 为主拉伸比。全身 P90 略降，指尖中位拉伸和密度误差略升。若本地没有旧版 v2.npz，复算只生成当前指标。
