# Intro2CS Project · 奶蛙曲面雕刻

把闭合三角网格自动参数化到球面、在球面上生成刻线场、再把刻线刻回模型；配套地球影像、环面推广、联合优化与网页渲染器。

技术报告：[TECH_REPORT.md](TECH_REPORT.md)（[PDF（9 页）](docs/report/Naiwa-Report.pdf) · [离线 HTML](docs/report/Naiwa-Report.html)）

## 仓库结构

```text
main.py          主入口：球面映射 + 刻线相位 → export/（naiwa/1）与 Naiwa.html
project.json     主入口配置
fields.py  surface.py  contour_metrics.py  hand_guard.py   主流程依赖的模块
check.py         校验 export/ 的清单、哈希与刻线场
viewer/          交互预览生成（viewer.py + viewer.html.in → Naiwa.html）
SphereLab/       球面映射：Tutte 初值、拟合、细化、报告（初值 SphereLab/Naiwa/Q.npy）
SphereNoise/     球面噪声与刻线相位拟合；生产网格 NaiwaLeg.npz、四版球面坐标 Q_*.npy
earth/           地球奶蛙：影像/高程数据、earth.json、earth_fields.py、earth_mesh.py、earth_view.py、earth.html.in
post/            曲面后处理、内蕴纹理、反应扩散与消融评测（blocks.py、bind_layers.py、compare.py、test_blocks.py）
joint/           全顶点球面随机波与法向位移联合优化（joint.py、run_joint.py、joint_check.py …）
topology/        环面与双孔曲面（topology.py、auto_torus.py、periodic_map.py、TORUS_TASK.md …）
study/           Gabor 与球谐刻线场对照（study.py、study_export.py、study_view.py）
render/          渲染交付：默认经度网格 naiwa.npz、comparison.json、loader.mjs
renderer/        队友的网页渲染器（Three.js，离线可用；见 renderer/HANDOFF.md、renderer/README.md）
Engrave-v2/      早期数学图参考实现（独立，不与 naiwa/1 格式混用）
docs/            渲染交付说明（RENDER.md）、报告 PDF / 离线 HTML / 图
```

`export/`、`cache/`、`study/gabor/`、`study/harmonic/` 和根目录生成的 `*.html` 都是本地产物，已被 `.gitignore` 忽略、不入库。下文的 `python ...` 命令都在仓库根目录运行（`renderer/` 内的命令单独注明）。

## 快速开始

在根目录使用 Python 3.12，建议新建虚拟环境。默认使用已拟合的自适应球面映射，无需重新编译。

~~~sh
python -m pip install -r requirements.txt
python main.py project.json
python check.py
python viewer/viewer.py
~~~

双击生成的 Naiwa.html 查看预览。首次生成涉及约 112 万个顶点的稀疏求解，后续可复用 cache。不要提交 cache、export 或生成的网页。

## 交接给渲染端

先运行 main.py，然后使用 export/manifest.json 和 render/loader.mjs。可在根目录运行 python -m http.server 8080 --bind 127.0.0.1，在 localhost 页面的 ES 模块里调用下列函数。

~~~js
import {loadNaiwa, sample} from './render/loader.mjs'
const data = await loadNaiwa()
console.log(sample(data, 0, [0.2, 0.3, 0.5]))
~~~

- 网格 SphereNoise/NaiwaLeg.npz 含 V、F。右手系 Y 向上，三角形朝外，保留顶点顺序。1,118,935 顶点、2,237,866 面。
- 导出采用小端连续数组，F 为零基 uint32，其余 float32。Q 重心插值后归一化，phase 先插值未取模相位和梯度模，再计算刻槽。meters 为带符号米制高程。depth 为最终向内深度，已经含地形与刻线，不能再次叠加。
- graph.json 使用 naiwa/1。Engrave-v2 是独立的早期数学图参考实现，不与此格式混用。加载时按原始字节校验 SHA-256。

## 主流程：球面映射、刻线场与配置

project.json 的 mapping 可选 base、iso、repair、adaptive，分别对应 SphereLab/Naiwa/Q.npy 和 SphereNoise/Q_*.npy。四组球面坐标使用 float32，均绑定同一顶点编号。更换网格必须重新拟合。SphereLab/pipeline.py 处理闭合零亏格网格，另需 trimesh、g++、OpenMP，Windows 上部分脚本使用 WSL。SphereNoise 中 train.py、repair.py、adaptive.py 供重新训练，运行前请保存原坐标。

field 支持 waves、perlin、fbm、cells、simplex、gabor、harmonic、contours。mode 可选 sphere 或 hybrid，后者只用 raw。stage 可选 raw、linear、density、nonlinear。地理等高线用 raw。widthFix 控制线宽补偿，profile 可选 cosine、V、U。grooveWeight 和 reliefDepth 设零可分别关闭刻槽和高程。viewer/viewer.py 以默认 waves 的四级缓存生成演示，先恢复默认配置运行 main.py。

改进版 Gabor 和球谐在 topology/balanced.py。保持默认配置导出后，依次运行 python study/study.py、python study/study_view.py 生成 Study.html。python study/study_export.py gabor density 或 python study/study_export.py harmonic nonlinear 可输出独立 study/<名称>/export。网页为交互着色预览，真实几何位移由下游实现。

## 地球奶蛙（earth/）

### 数据与署名

- [NASA EOSDIS GIBS](https://gibs.earthdata.nasa.gov/) 2024-06-01 Terra 与 Aqua MODIS 真彩色全球影像（satellite.png、aqua.png）及 Terra 白天云量着色产品（modis.png）。预览用 [three-globe 底图](https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-blue-marble.jpg) 补充暗区，不作实时科学观测。
- [GMT SRTM15 Earth Relief v2.7](https://oceania.generic-mapping-tools.org/server/earth/earth_relief/earth_relief_20m_p.grd) 的 20 弧分全球高程，meters.npy 为 1080×540 米制数据，源 z 值乘 0.5 并翻转纬度，北在上。
- 海岸线来自 Natural Earth 1:110m，经 [world-atlas](https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json)。earth-mask.png 是渲染输入蒙版（在 SphereNoise/）。

### 固定对照流程

保持原版 Naiwa.html 与 export 根资产。根目录先运行默认 python main.py project.json，再依次运行

~~~sh
python earth/earth_fields.py
python earth/earth_mesh.py
python earth/earth_view.py
~~~

双击 Earth.html。固定 Q_adaptive，中央经度默认东经 33°，可实时调整，默认显示同日 Terra 与 Aqua 合成。关闭雕刻与位移可看原网格。切换显示模式不改变地形。中央经度滑块同步旋转地表贴图、云层和地形，模型纹路不动。高程凹凸与线宽开关只影响预览着色。页面用压缩后的顶点属性进行位移和刻线着色，正式渲染以导出的 float32 几何为准。

earth/earth.json 设定热扩散尺度、频带权重、主曲率引导步数、Gray–Scott 预设的 feed、kill、迭代次数，以及统一地形深度、刻槽深度和全宽。multi 为同一随机场的多尺度热扩散混合，principal 从平滑法线的切平面导数估算主方向，沿绝对曲率较小方向增强扩散，近脐点降低引导强度。maze 和 coral 是两组数值预设，不承诺特定斑纹。改完配置后重跑上述三步。旧版 blocks 和实验结果可按需加入，例如先执行相应的生成脚本（post/ 下的 blocks.py），然后运行

~~~sh
python earth/earth_mesh.py waves multi principal maze coral surface intrinsic reaction gabor=study/gabor/export/phase.bin harmonic=study/harmonic/export/phase.bin
python earth/earth_view.py
~~~

每次按提供的顺序重建图层列表。自定义输入需与当前奶蛙顶点顺序严格一致，裸表没有拓扑元数据，程序只检查长度、有限性和梯度非负。不同纹理只取相位和梯度，用统一的余弦槽截面重算实际深度。波纹以根目录默认导出的 phase.bin 为准。

渲染端 await loadNaiwa('./export/earth/principal/')。V 已位移，勿再叠加 depth，建议根据新 V 和 F 重算法线。保留父目录共享文件。每个面在原面法线方向的有向投影面积须大于原面积的 8%，不通过时减半相关顶点位移并复查。export/earth/report.json 记录受限顶点。此检查不排除非相邻面自交，未做细分，低于采样分辨率的细槽仍建议片元着色。

### 几何和云层对照

Earth.html 默认以地球底图加独立透明云层展示，云层浓度可调。该模式为示意合成，云图素材来自 [three.js earth_clouds_1024](https://threejs.org/examples/textures/planets/earth_clouds_1024.png)。切换到原始卫星拼接可查看 Terra 和 Aqua 的观测合成，跨轨道云形与缺测区会产生条带。灰模按钮关闭颜色和凹凸着色，保留实际位移；关闭方案几何才回到原网格。

earth.json 中 bodyDepth 和 bodySteps 控制每个方案的低频起伏。以平滑后的相位第 3 与 97 百分位归一化，叠加地形与细槽。脸、手和脚有软保护，仅适用于当前模型的坐标系。实际导出以 V.bin 为准，预览使用位移后的重算法线。默认配置下更换方案改变几何和刻线，但不重新参数化，地理坐标保持一致。关闭低频变形可设置 bodyDepth 为 0 后重建。

### 中央经度与计算复用

每个方案的 split.bin 为每点两个小端 float32 值，分别是固定深度和地形振幅。网页用 GPU 按当前经度采样高程，计算固定深度 + 振幅 × (1 − 归一化高度)。滑块不重跑球面优化、曲率引导、反应扩散或全顶点相位求解。拖动合并到每个动画帧一次绘制，恢复按钮回到项目默认经度。

网页是实时预览，使用量化高程和基准经度下的安全限幅，未逐帧复查面朝向。导出 JSON 中的 longitude 为东正西负角度。要交付新经度下的正式位移网格，将 project.json 的 longitude 设为该值，依次执行 python main.py project.json、python earth/earth_mesh.py、python earth/earth_view.py。普通随机波复用相位缓存，高程等值线本身依赖经度时需重新生成。无需重跑 earth/earth_fields.py。

### 交互精度

Earth.html 拖动经度、旋转、缩放时默认临时切换为约 20 万面的索引缓冲，复用原始顶点及其球面属性。停止约 180 ms 或结束经度拖动、旋转后恢复原网格。放大到 2.2 倍及以上或导出 PNG 时使用完整网格。轻量模式不参与计算或资产导出，细部可能有临时简化，可在页面关闭。着色器通过像素相位变化率过滤远处细刻线。

## 曲面后处理、内蕴纹理与消融评测（post/）

从仓库根目录运行。沿用上方默认 main.py 的 export 作为基线。新结果分别写入子目录，不会覆盖原模型和默认导出。

~~~sh
python post/blocks.py post/blocks.json --benchmark
python post/blocks.py post/intrinsic.json --benchmark --out export/intrinsic
python post/blocks.py post/reaction.json --benchmark --out export/reaction
python post/bind_layers.py
python post/compare.py
python post/test_blocks.py
~~~

post/compare.py 专用于默认奶蛙和 0.015 的全槽宽，输出 export/comparison.png，从左到右为原相位、曲率平滑与小环清理、引导后的内蕴噪声、反应扩散。画面仅显示线条，不含地形或位移。post/bind_layers.py 将三组结果与父目录的 V、F、Q、meters 绑定，先校验模型编号和文件哈希。保持目录结构，用 await loadNaiwa('./export/surface/') 读取，另两个路径为 ./export/intrinsic/ 和 ./export/reaction/。如果重建父级数据，重新生成并绑定子图层。

### 数据流

- phase 从匹配网格的二列 float32 小端相位表提取第一列。原始相位依赖 main.py。intrinsic 和 reaction 只要求 V、F，不使用球面、地球或默认导出。可在 JSON 里替换 mesh 为闭合、有一致朝向且非退化的三角网格 NPZ。自定义几何直接读取生成的 phase.bin 和 depth.bin，不使用奶蛙专用绑定器或预览器。
- intrinsic 以固定种子生成顶点白噪声，沿逆边长平方加权的随机游走做两次不同尺度的扩散并相减。它是离散图带通，依赖网格分辨率，没有显式特征分解。reaction 在同一邻接图上迭代 Gray–Scott 系统。参数 steps 为迭代次数，不代表物理时间。
- blocks 是按序执行的列表，每个块有 apply。guide 增大与指定三维轴对齐边的扩散权重，近似沿投影方向延伸纹路，尚不使用主曲率或骨架。calibrate 以面积平均梯度模重标定全局密度。curvature 使用半余切权重离散归一化梯度散度并按局部刚度限步。prune 逐整数层沿三角形边追踪闭合分支，只有周长低于 smallLoop、单侧连通区不超过 cap、相位偏差不超过 0.35 周期且没有额外边界时才尝试填平。它是局部启发式，没有计算持久同调。结果不保证保持所有曲线拓扑。
- 每个生效步骤以前序哈希和本层参数作为缓存依据。调整顺序或参数后按需重算，关掉的步骤不参与键计算。最终重算梯度与余弦槽深，正值向内。输出 phase.bin 为 N×2，depth.bin 为 N，均为小端 float32。本入口只管理相位链，不重新训练参数化。
- --benchmark 在 report.json 记录每个前缀的执行时间（不含评测）、缓存命中、曲线条数、短圈数、总线长、单位长度绝对转角和局部密度相对误差。转角使用跨边展开后的线段夹角，密度误差为面积平均的 |spacing × 梯度模 − 1|。短圈消失不代表有限槽宽下所有残留小点都消失。反应扩散以斑纹为目标，不适合只按等距性排序。

## 全顶点球面随机波联合优化（joint/）

使用默认 project.json 完成 main.py 和地球五方案导出后，在项目根目录安装 PyTorch 2.x，再依次运行

```powershell
python joint/joint.py 24
python joint/joint_export.py
python joint/joint_check.py
python joint/joint_metrics.py
python joint/diagnose_wave.py
python earth/earth_view.py --joint
```

也可直接 python joint/run_joint.py 24 串联上述六步。

打开 Earth-Joint.html。第一项使用全分辨率联合解，第二项为手部局部控制版。切换灰模并保留方案几何，可以观察真实刻槽。联合方案在拖动时仍使用全网格。

联合变量为单位球上每顶点的噪声方向和每顶点低频法向位移。保留原始地理方向。先在球面上用间距 0.08 和 0.032 的两级三维控制网格聚合切向梯度，局部缩短可能导致翻面的控制点步长。再对移动后的随机波做五轮有限元相位校正并重算线宽，最后进行全顶点优化。球面随机波在新方向上重新求值，增量同时进入相位和低频目标。地形随经度变化，刻槽和低频形变固定。局部法向变化与沿边最短路给出全身统一的位移上限。球面面积下限取各面初始值的 85%。手部分区只用于联合解的事后统计。

export/joint/mesh.npz 中 V 已含默认经度的形变，F 为原索引，Qwave 用于噪声，Qgeo 用于地理图层。勿再次施加 depth。split.bin 是两个小端 float32，分别为固定深度和地形振幅。comparison.json 按原网格面积加权汇总全身、指尖和躯干的第 10、50、90 百分位，默认目标间距为 0.085。report.json 中 loss 数组各列依次为加权总损失、面积项、各向异性项、纹理项、位移梯度项、深度保真项、最小相对球面面积、最小投影面积比。分项为未加权均值。edgeChange 是边长相对变化绝对值的中位数、99 分位数和最大值。

导出检查对打包精度下每个面的三个高程独立取 0 或 1，共八种组合。投影有向面积关于每个高程分别为仿射函数，因此这些角点涵盖全部经度的局部朝向极值。该检查不覆盖非邻接三角形之间的碰撞。当前仅球面随机波支持联合求解。渲染交付与复算说明见 [docs/RENDER.md](docs/RENDER.md)，默认经度网格是 render/naiwa.npz。

## 环面与双孔曲面（topology/）

在根目录用现有 Python 依赖运行，输出写入 export/topology，文件可重建。原始 T01 提供规则环面基准和变截面环公式，新增三叶结管与双孔厚板由 topology/topology_assets.py 自建。测试资产不入库。

~~~sh
python topology/topology.py
python topology/topology_screen.py
python topology/topology_benchmark.py
~~~

也可用 python topology/topology.py --partner "解压后的T01目录" 对照原交付包。该模式要求 V、F 与已知网格布局一致。程序只读取 NPZ 数组，不运行交付包脚本。两档标准环面用于收敛检验，小档仅输出几何和参数化。

### 环面坐标

仅支持已知双周期网格顺序 i*Nv+j，不是任意单孔扫描网格的自动切缝器。uv.npy 按 T01 约定以弧度保存基准坐标，charts.npz 内各坐标以圈为单位，周期为 1。渲染时将同一三角形第二、三个点相对第一点的差分别减去最近整数，再做重心插值与模 1。禁止直接跨接缝插值。cycles.json 为 u=0、v=0 的零基环，不重复起点。

- raw 为原参数。area 用每个四边格的三角形面积估计边缘和条件累积分布。harmonic 固定两个周期的绕数，用半余切刚度矩阵对两个坐标分别求最小 Dirichlet 能量解，固定一个顶点移除平移自由度。
- blend 在周期展开后按 --blend 混合，默认 0.35，0 为面积均衡，1 为调和。所有结果检查有向面积、面内闭合和总覆盖度。单位主半径规则环的面积坐标为 (v+r sin v)/(2π)，调和坐标为 atan2(√(1−r)sin(v/2),√(1+r)cos(v/2))/π，输入 v 为弧度。
- metrics.json 包括相对面积误差、拉伸比、解析误差和周期性。其中面积误差为按原曲面面积加权的归一化面积比绝对偏差。拉伸比在报告给出的平坦矩形长宽比下计算。矩形度量与球面度量不同。
- 周期纹理使用整数频率的 Fourier 波，内蕴纹理直接在实体网格上扩散。双孔厚板使用内蕴噪声和 Gray–Scott，不套环面。若以后需要全局图案，建议沿两组独立周期构造多图块，保留实体顶点索引、逐角对应、切边方向、过渡变换和角点等价类，先逐边验收再拟合。
- comparison.png 每行依次为原模型、面积棋盘、调和棋盘、折中映射的周期刻线、内蕴刻线。预览为线条着色。PLY 是真实位移后的几何，NPZ 的 phase 存相位和梯度模，depth 为实际内移量。screen.json 只对两个新资产及其刻槽版本进行浮点分离轴筛查，排除共顶点的三角形对，不是严格无自交证明。
- benchmark.json 按相同目标间距 0.115、种子 42 测试清理前的梯度密度误差、总线长和小环数。球面和环面使用各自模型，不能将结果当作同一几何上的算法排名。扩散步数随顶点数量调整，仍会受网格尺度影响。

### 单孔网格自动参数化

运行 `python topology/auto_torus.py input.npz --out export/my_ring`。输入为单个闭合、朝外、亏格为 1 的三角网格，V 为 N×3 坐标，F 为 M×3 零起始整数索引。无需 UV 或规则编号。请用普通 Python 运行，拓扑检查依赖断言。

脚本通过原网格和对偶网格的生成树寻找两条独立环路，求解周期调和坐标，再通过周期 Poisson 方程调节面积分布。输出均按原顶点顺序排列。

- turns.npy 保存 N×2 调和坐标，适合优先保持局部形状的纹样。balanced.npy 优先均匀分配面积，可能增加方向拉伸。
- 三角形内以第一个顶点为基准，将其余两个坐标差逐分量减去最近整数，插值后取 fract。直接插值原坐标会在周期边界产生裂纹。
- cycles.json 给出环路顶点索引，report.json 给出周期绕数、长宽比、面积误差、拉伸和翻转统计。不同编号可能改变纹理原点或方向。engraved.ply 和 engraved.npz 是面积校正后的雕刻示例。

运行 `python topology/topology.py` 生成基础样例，再运行 `python topology/verify_torus.py` 验证打乱编号的五组网格及开口和双孔反例。对比图位于 export/auto_torus/comparison.png。

下一阶段的单孔曲面资产范围见 [topology/TORUS_TASK.md](topology/TORUS_TASK.md)。

## 渲染模块（renderer/）

`renderer/` 是队友的网页渲染器（Three.js r128，离线可用）：读入 `naiwa/1` 导出或普通网格，逐像素计算刻槽，提供材质、线条外观、灯光、场景与图片导出。

- 最省事：直接双击 `renderer/index.html`，用内置的简化版奶蛙。
- 读完整版：先在仓库根目录运行 `python main.py project.json` 生成 `export/`，再 `cd renderer && node tools/serve.js 8080 --data ..`，浏览器打开 <http://127.0.0.1:8080/>。
- 四个场景在 `renderer/scenes/`，渲染结果截图在 `renderer/screenshots/`。
- 说明：[renderer/HANDOFF.md](renderer/HANDOFF.md)（交接说明，含场景表与导出生成命令）、[renderer/README.md](renderer/README.md)（界面、源码结构、工具、测试）。测试：`cd renderer && node --test tests/mesh.test.js tests/mesh-pick.test.js tests/naiwa.test.js tests/fields.test.js`（67 项）。

## 第三方与 AI 说明

- three.js r128（MIT，见 `renderer/vendor/three/LICENSE`）；Stanford Bunny 出处见 `renderer/assets/stanford-bunny/SOURCE.txt`。
- 渲染器的 AI 使用与计算资源说明见 `renderer/HANDOFF.md` 第 7、8 节；地球数据的来源见上文「数据与署名」。
