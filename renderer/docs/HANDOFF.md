# 交接说明（渲染模块 ↔ 队友的纹理 / 几何模块）

一句话：渲染端已经能直接读队友的 `naiwa/1` 导出，**不需要队友改格式**。
下面分七部分：渲染端交什么、需要队友交什么、渲染端怎么理解数据、这次联调做了什么、发现的问题、怎么验收、渲染端新增的能力。

## 1. 渲染端提交什么

> 2026-12-24：给写报告同学的交接包是 `project/renderer-handoff.zip`（渲染器、四个场景文件、截图和一份说明）。
> 队友的工程不在这个包里，从 git 拉原来的压缩包即可。下面说的 `project/handoff/` 是更早的交接文件夹
> （里面有一份队友源码的副本和当时的渲染器），内容已经被新的交接包取代。

交接文件夹是 `project/handoff/`，由 `node renderer/tools/make-handoff.js` 生成（只复制，不动原文件夹）：
里面是渲染器整目录和队友工程的源码，不含队友 README 说不提交的 `cache`、`export`、生成的网页。

| 提交物 | 路径（相对 `project/`） | 说明 |
|---|---|---|
| 渲染器 | `renderer/` 整个目录 | 双击 `index.html` 就能用；three.js 已放在 `vendor/`，不联网 |
| 内置奶蛙 | `renderer/assets/naiwa/naiwa-lite-export.js` | 简化版（155,533 顶点 / 311,639 面，12.7 MB），没有服务器数据时自动使用 |
| 接口说明 | `renderer/docs/INTERFACE.md` | 渲染端对外的 JS 接口 |
| 交接说明 | `renderer/docs/HANDOFF.md` | 本文 |
| 示例图 | `renderer/samples/*.png` | 集合体、各种刻线场、材质、多物体场景 |
| 测试 | `renderer/tests/*.test.js` | 67 项：`node --test tests/mesh.test.js` 等四个文件 |
| 工具 | `renderer/tools/` | 本地服务器、打包资源、隔离模式下运行队友脚本、生成 room2 和交接文件夹 |

看完整版奶蛙要起本地服务器（一份导出约 67 MB，双击打开读不到）：

```
cd renderer
node tools/serve.js 8080 --data ..
```

然后打开 <http://127.0.0.1:8080/>。“场景”里选“奶蛙 Naiwa”，“奶蛙刻线”里选导出，“奶蛙材质”里选材质。

## 2. 需要队友交什么

### 2.1 现有格式（已经能用，请照这个交）

- 每个导出目录里一套文件：`manifest.json`、`graph.json` 和各个 `.bin`（V、F、Q、phase、meters、depth）。
- 子目录用 `../` 引用父目录的 V / F / Q / meters，保持目录结构（`export/intrinsic/` 就是这样）。
- `meshHash`、`graphHash` 和每个 buffer 的 `sha256` 要和文件一致。渲染端逐个校验，对不上会拒绝载入。
- README 里写清每个导出的路径和生成命令（现在的 README 已经写了）。
- 按队友 README 的约定，`cache/`、`export/` 和生成的网页不提交；渲染端在自己机器上生成。

### 2.2 新的刻线场、新的图层

- 只要还是 `naiwa/1`，渲染端不用改任何代码：把导出放到 `export*/` 下，告诉渲染端目录名即可。
- **V 已经位移的导出**（地形和刻槽都烘进了顶点，比如 `export/earth/*`）：在 `graph.json` 顶层写
  `"displaced": true`（`earth_mesh.py` 已经这样做了）。渲染端看到它就不再叠加 `depth`。
- `graph.config` 里和渲染有关的字段：`tool.width`、`tool.depth`、`tool.profile`（`cosine` / `V` / `U`）、
  `grooveWeight`、`reliefDepth`、`spacing`、`longitude`。不认识的字段会被忽略。

### 2.3 新的几何体（环面任务 T01）

- 最方便的是 `mesh.ply`：直接拖进渲染器窗口就能导入（支持 ascii、binary_little_endian、binary_big_endian）。
- `mesh.npz`（V 为 N×3 float32、F 为 M×3 零基整数）也可以：我用 numpy 读出后写成 JSON，再用
  `tools/pack-mesh.js` 打包成页面内置资源。
- 渲染端会按位置合并重复顶点并重算法线（不读文件里的法线），所以任务书验收单里的
  “闭合、绕向一致朝外、无退化面”对渲染很重要：朝里的面在单面材质下是看不见的。
- `uv.npy`、`cycles.json` 渲染端暂时用不到（没有 UV 的网格用盒式投影兜底），但请照任务书交。
- T01 的 P0 规格（Y 向上、R=1、r=0.35）渲染端有同参数的圆环
  `MR.MeshGen.torus({ radius: 1, tube: 0.35 })`，但它不是 P0 的交付物（分辨率、顶点顺序、uv、cycles 都没按任务书来）。
  等 `mesh.ply` 到了直接导入。

### 2.4 纹理贴图

- 普通网格有四个槽位：颜色 `albedo`、高度 `height`、法线 `normal`、粗糙度 `roughness`，给 PNG / JPG 即可。
  约定见 `docs/INTERFACE.md` 第 2 节。

## 3. 渲染端怎么理解 `naiwa/1`

| 文件 | 渲染端怎么用 |
|---|---|
| `manifest.json` | 读每个 buffer 的 `file`、`dtype`、`shape`，逐个校验 `sha256` |
| `graph.json` | `version` 必须是 `naiwa/1`；`config` 决定槽宽、槽深、剖面；`displaced` 决定要不要位移 |
| `V`、`F` | 右手系、Y 向上、三角形朝外。保留 32 位索引，面的顺序不变（面索引 = F 的行号） |
| `Q` | 球面坐标，给“地球”材质贴卫星影像用 |
| `phase`（N×2） | 第 1 列是未取模的相位，第 2 列是梯度模。逐像素插值后算出刻槽的位置和宽度 |
| `meters` | 高程，“地球”材质按它上色 |
| `depth` | 最终向内深度。`displaced` 为假时，渲染端只用其中的地形部分位移顶点；刻槽不位移，由片元着色器逐像素算出来（比网格分辨率细） |

渲染端不做的事：不重新训练参数化、不改 phase、不写回导出目录。

## 4. 这次联调做了什么

渲染端已经把队友工程里的导出全部导入，页面“奶蛙刻线”下拉框里都能选（读不到的会置灰）：

| 导出目录 | 内容 | 生成方式 |
|---|---|---|
| `export/` | 默认 waves | `python main.py project.json` |
| `export_perlin` `export_fbm` `export_cells` `export_simplex` `export_gabor` `export_harmonic` `export_contours` | 七种刻线场 | `python -I tools/run_export.py <工程根目录> naiwa-configs/<名字>.json`（生成到 `export/`），再把目录改名为 `export_<名字>` |
| `export/surface/` | 曲率平滑 + 清理小环 | `python blocks.py blocks.json --benchmark`，再 `python bind_layers.py` |
| `export/intrinsic/` | 内蕴噪声 | `python blocks.py intrinsic.json --benchmark --out export/intrinsic` |
| `export/reaction/` | 反应扩散 | `python blocks.py reaction.json --benchmark --out export/reaction` |
| `study/gabor/export/` | 改进版 Gabor（密度阶段） | `python study.py`，再 `python study_export.py gabor density` |
| `study/harmonic/export/` | 改进版球谐（非线性阶段） | `python study.py`，再 `python study_export.py harmonic nonlinear` |
| `export/earth/{waves,multi,principal,maze,coral}/` | 地球图层（V 已位移） | `python earth_fields.py`，再 `python earth_mesh.py` |

- 队友的脚本都按队友 README 的命令跑；渲染端用 `python -I tools/run_pkg.py <工程根目录> <模块名> [参数]` 在隔离模式下调用。
- 这些生成物都在队友的工程目录里，没有放进渲染器目录（只有简化版奶蛙内置）。
- 换刻线：选中奶蛙后改“奶蛙刻线”，**立即生效**，物体位置不变。
- 地球图层会自动换成“地球”材质并载入 `earth/satellite.png`。

## 5. 发现的问题

1. **“只有 waves 能用”不是数据问题。** 在界面里 perlin、gabor、内蕴噪声、主曲率引导等都能正常载入。
   原因是换了刻线只对“下次添加”生效，已经在场景里的奶蛙不会变。现在改成立即切换。
2. **地球“主曲率引导”图层有几条很宽的黑带。** 这些地方的相位梯度在导出里被截到了下限
   （1.10，是中位数的 0.12 倍），实际更平；渲染端按固定线宽算，槽就被撑宽了。
   建议导出未截断的梯度，或者在 `config` 里给出真实梯度。
3. **队友的包里目前只有一个几何体**（`SphereNoise/NaiwaLeg.npz`），其余都是同一个网格的不同纹理导出。
   `TORUS_TASK.md` 描述的环面资产还没有交付。
4. **跑队友的 blocks / study / earth 脚本需要 scipy。** 渲染端在 conda 环境 `cenv` 里装了 scipy 1.18.1
   （`requirements.txt` 里本来就有）。
5. **地球图层的 `depth.bin` 是“地形 + 刻槽”的完整深度，而 V 已经位移。** 渲染端按 `displaced` 处理，
   不再叠加 depth，法线按位移后的 V 重算。

## 6. 怎么确认渲染端工作正常

```
cd renderer
node --test tests/mesh.test.js        # 38 项：网格管线、文件读写、生成器、纹理槽位
node --test tests/mesh-pick.test.js   # 9 项：面索引、邻域、测地闭环
node --test tests/naiwa.test.js       # 5 项：导出校验（找不到 ../../export/ 时跳过）
node --test tests/fields.test.js      # 15 项：十种纹理场
```

页面上：选一个刻线 → 换材质 → “导出”里选分辨率 → 导出 PNG。照片里不含坐标轴、光源图标、选中框等辅助物。

## 7. 渲染端新增的能力

- **队友的刻线场现在能用在任意几何体上。** 渲染端按队友的字段定义（`generic.py`、`fields.py`、
  `surface.py` 里的 `generate` / `calibrate` / `table` / `cut`）在浏览器里重新实现了一遍（`src/core/fields.js`）：
  waves、perlin、fbm、cells、simplex、gabor、harmonic、等高线、内蕴噪声、反应扩散。
  参数含义一致（间距、槽宽、槽深、剖面、频率、种子），界面上都可以调；点“随机”换一个种子就换一张图案。
  但随机数发生器不同，图案不会和 Python 生成的逐点相同。
  界面上每个物体单独选“加不加、加哪种”。
- **内蕴噪声和反应扩散**在合并重复顶点后的网格图上迭代，超过约 30 万个顶点的网格（奶蛙）会提示“网格太大”，
  这两种请继续用队友的导出。
- **小房间场景**：奶蛙站在展台上，四面墙（红 / 绿 / 白）加地板，房间里还有几个几何体；墙的颜色和长、高可调。
- **外观分三层，可以任意组合**：
  - 图案：纹理场、频率、种子、间距、线宽（奶蛙的图案来自队友的导出）。
  - 线条外观：雕刻、平滑色带、自发光、金属描线、极光、宝石镶嵌。
  - 本身的材质：黄色陶瓷、青铜、石膏、黑釉、木纹、大理石、陶瓷釉面（开片）。
  - 另有渲染倍率（密度、槽宽、槽深），奶蛙不用重新生成导出就能调；泛光和动画是整个场景的开关。
- **场景可以保存**：导出成 JSON 文件，并且自动存在浏览器里，关掉再打开还在。
