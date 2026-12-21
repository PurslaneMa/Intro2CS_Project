# Intro2CS Project · 奶蛙曲面雕刻

仓库保留生产模型、球面映射、地球纹理、算法源码和渲染接口。预览图、测试模型、缓存和二进制导出均在本地生成。

## 快速开始

在根目录使用 Python 3.12，建议新建虚拟环境。默认使用已拟合的自适应球面映射，无需重新编译。

~~~sh
python -m pip install -r requirements.txt
python main.py project.json
python check.py
python viewer.py
~~~

双击生成的 Naiwa.html 查看预览。首次生成涉及约 112 万个顶点的稀疏求解，后续可复用 cache。不要提交 cache、export 或生成的网页。

## 交接给渲染端

先运行 main.py，然后使用 export/manifest.json 和 loader.mjs。可在根目录运行 python -m http.server 8080 --bind 127.0.0.1，在 localhost 页面的 ES 模块里调用下列函数。

~~~js
import {loadNaiwa, sample} from './loader.mjs'
const data = await loadNaiwa()
console.log(sample(data, 0, [0.2, 0.3, 0.5]))
~~~

- 网格 SphereNoise/NaiwaLeg.npz 含 V、F。右手系 Y 向上，三角形朝外，保留顶点顺序。1,118,935 顶点、2,237,866 面。
- 导出采用小端连续数组，F 为零基 uint32，其余 float32。Q 重心插值后归一化，phase 先插值未取模相位和梯度模，再计算刻槽。meters 为带符号米制高程。depth 为最终向内深度，已经含地形与刻线，不能再次叠加。
- graph.json 使用 naiwa/1。Engrave-v2 是独立的早期数学图参考实现，不与此格式混用。加载时按原始字节校验 SHA-256。

## 配置和实验

project.json 的 mapping 可选 base、iso、repair、adaptive，分别对应 SphereLab/Naiwa/Q.npy 和 SphereNoise/Q_*.npy。四组球面坐标使用 float32，均绑定同一顶点编号。更换网格必须重新拟合。SphereLab/pipeline.py 处理闭合零亏格网格，另需 trimesh、g++、OpenMP，Windows 上部分脚本使用 WSL。SphereNoise 中 train.py、repair.py、adaptive.py 供重新训练，运行前请保存原坐标。

field 支持 waves、perlin、fbm、cells、simplex、gabor、harmonic、contours。mode 可选 sphere 或 hybrid，后者只用 raw。stage 可选 raw、linear、density、nonlinear。地理等高线用 raw。widthFix 控制线宽补偿，profile 可选 cosine、V、U。grooveWeight 和 reliefDepth 设零可分别关闭刻槽和高程。viewer.py 以默认 waves 的四级缓存生成演示，先恢复默认配置运行 main.py。

改进版 Gabor 和球谐在 balanced.py。保持默认配置导出后，依次运行 python study.py、python study_view.py 生成 Study.html。python study_export.py gabor density 或 python study_export.py harmonic nonlinear 可输出独立 study/<名称>/export。网页为交互着色预览，真实几何位移由下游实现。

## 地球数据与署名

- [NASA EOSDIS GIBS](https://gibs.earthdata.nasa.gov/) 2024-06-01 Terra 与 Aqua MODIS 真彩色全球影像（satellite.png、aqua.png）及 Terra 白天云量着色产品（modis.png）。预览用 [three-globe 底图](https://cdn.jsdelivr.net/npm/three-globe/example/img/earth-blue-marble.jpg) 补充暗区，不作实时科学观测。
- [GMT SRTM15 Earth Relief v2.7](https://oceania.generic-mapping-tools.org/server/earth/earth_relief/earth_relief_20m_p.grd) 的 20 弧分全球高程，meters.npy 为 1080×540 米制数据，源 z 值乘 0.5 并翻转纬度，北在上。
- 海岸线来自 Natural Earth 1:110m，经 [world-atlas](https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json)。earth-mask.png 是渲染输入蒙版。

下一阶段的单孔曲面资产范围见 [环面任务书](TORUS_TASK.md)。
