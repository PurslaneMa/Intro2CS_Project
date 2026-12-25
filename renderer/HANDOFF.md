# 渲染模块交接说明（给写报告的同学）

这个目录是项目里“渲染模块”的全部内容：把队友生成的网格和刻线数据画成图片的网页程序。
队友的纹理 / 几何模块就是仓库根目录下的那些脚本与数据（`main.py`、`SphereNoise/`、`SphereLab/`、`earth/` 等）。

## 1. 包里有什么

| 路径 | 内容 |
|---|---|
| `renderer/` | 渲染模块（网页程序）。双击 `renderer/index.html` 就能打开 |
| `renderer/scenes/room.json`、`room2.json`、`eight.json`、`eight_edited.json` | 四个场景文件，在渲染器里用“打开场景…”读入 |
| `renderer/screenshots/` | 渲染结果截图，可直接用作报告或海报的插图 |
| `renderer/HANDOFF.md` | 本文 |
| `renderer/README.md` | 渲染器的开发说明（界面、源码结构、工具、测试） |

## 2. 在仓库里的位置

`renderer/` 就在仓库根目录；队友的工程就是仓库根目录本身（`main.py`、`SphereNoise/`、`SphereLab/`、`earth/` 等）。
场景文件在 `renderer/scenes/`，打开时在页面里手动选。

渲染器要读队友的导出目录（仓库根目录下的 `export/` 等，每份约 67 MB）。这些导出不在仓库里，要先按第 4 节生成。

## 3. 怎么打开

**最省事**：双击 `renderer/index.html`。不需要联网、安装或服务器。

- 默认载入小房间场景，奶蛙用内置的简化版（约 31 万个三角形，刻线还在，只是三角形更大）。
- `scenes/` 里的 `room.json`、`room2.json`、`eight.json` 也能读：奶蛙读不到完整版时会自动退回内置的简化版。
- `eight_edited.json` 双击打开时，第 3、5、6 只奶蛙读不到（它们用的刻线没有内置简化版），会被跳过，页面会提示。

**完整版**：起一个本地服务器（需要 Node.js）：

```
cd renderer
node tools/serve.js 8080 --data ..
```

然后用浏览器打开 <http://127.0.0.1:8080/>。这时奶蛙读完整版（223 万个三角形），每次打开要读几秒。

说明：双击打开时“读不到就退回内置简化版”这条路径，是用屏蔽网络请求的方式在本地服务器下验证的，没有在 `file://` 下实际打开过。

## 4. 四个场景文件

| 文件 | 内容 | 需要的导出 |
|---|---|---|
| `scenes/room.json` | 小房间：奶蛙站在展台中间，四面墙（红 / 绿 / 白），还有地板、球、立方体、圆环、双耳瓶；地板、球、立方体带刻线纹理 | `export/` |
| `scenes/room2.json` | 在 room 的基础上，把球换成三个叠在一起的小球，各带一种纹理（waves / perlin / gabor）和分块上色 | `export/` |
| `scenes/eight.json` | 八个奶蛙并排，背后一面墙，脚下是地板；八种“材质 × 线条外观”的组合 | `export/` |
| `scenes/eight_edited.json` | 在 eight 的基础上改过的版本（见下） | `export/`、`export_cells/`、`export_fbm/`、`export/intrinsic/` |

`eight_edited.json` 的八只奶蛙，从左到右：

1. 木纹，没有线条
2. 青铜色 + 雕刻（刻槽）
3. 黑釉 + cells 刻线 + 宝石镶嵌
4. 大理石 + 蓝色平滑色带
5. 大理石 + fbm 刻线 + 棕色色带，并按刻线分带分块上色
6. 大理石 + 内蕴噪声刻线 + 极光
7. 青绿色陶瓷釉面 + 红 / 金宝石镶嵌
8. 地球（卫星影像），没有线条

使用时注意：

- `eight_edited.json` 用的是完整版奶蛙：8 × 223 万 ≈ 1790 万个三角形，机器吃力时不要开。
- 它的灯光只有一盏点光源，在左前上方。
- 截图 `eight_1.png`–`eight_4.png` 里第 3 只奶蛙是橙色底、暗红色刻线；文件里存的是后来改成的黑釉 + 宝石镶嵌。写报告时用哪一张，请和发这个包的同学确认。

生成导出的命令（需要 Python、numpy、scipy）：

```
# 1) 默认刻线：在仓库根目录
python main.py project.json

# 2) cells 和 fbm：在 renderer 目录下运行，再把生成的 export 文件夹改名
python -I tools/run_export.py .. naiwa-configs/cells.json
#   → 把仓库根目录的 export 改名为 export_cells
python -I tools/run_export.py .. naiwa-configs/fbm.json
#   → 把仓库根目录的 export 改名为 export_fbm

# 3) 内蕴噪声
python -I tools/run_pkg.py .. post.blocks post/intrinsic.json --benchmark --out export/intrinsic
```

第 2 步每次都会重新生成 `export/`，所以先做第 1 步，之后不要再重复第 1 步。
其它刻线（perlin、simplex、gabor、harmonic、等高线、反应扩散、地球图层等）的生成命令见 `renderer/docs/HANDOFF.md` 第 4 节。

## 5. 截图

都在 `renderer/screenshots/`（`assembly_3840x2160.png` 是集合体场景的 4K 图）。

| 文件 | 内容 |
|---|---|
| `eight_1.png`–`eight_4.png` | 八个奶蛙的场景，四个角度 |
| `origin.png`、`origin2.png` | 小房间：青铜色奶蛙（雕刻刻线）、双耳瓶、圆环；`origin2` 是全景 |
| `cells.png`、`perlin.png` | 小房间里的奶蛙换成 cells / perlin 刻线，并分块上色（绿色） |
| `copper.png`、`copper2.png` | 同上，铜色的奶蛙 |
| `poster1.png`、`poster2.png` | 小房间，奶蛙是绿色线条（平滑色带），球和立方体带刻线 |
| `naiwa_1920x1080.png` | 单只奶蛙（默认刻线，雕刻），灰色背景 |

除最后一张是 1920×1080 外，其余都是 3840×2160。

## 6. 报告里怎么写渲染模块

下面是素材，按报告的格式自己组织。

- **定位**：渲染模块把“几何 + 刻线数据”变成图片。它不生成纹理，也不改队友的数据。
- **输入**：三角形网格（OBJ / PLY / STL / JSON），或队友的 `naiwa/1` 导出（`manifest.json`、`graph.json` 和 V、F、Q、phase、meters、depth 六组二进制数组）。
- **输出**：PNG 图片（1280×720 到 3840×2160），也可以导出 OBJ。
- **技术**：浏览器里运行的网页程序，用 Three.js r128（放在 `renderer/vendor/` 里，不联网），不需要安装。
- **网格处理**：读入后校验下标、合并重复顶点、按折痕角算法线，并统计拓扑（边、边界、亏格、连通分量）。
- **刻槽怎么画**：队友的刻槽比三角形细得多，所以顶点只按地形位移，刻槽在片元着色器里逐像素计算：
  把相位和梯度模按顶点插值，得到每个像素到刻线中线的距离和槽宽，再算槽的剖面（余弦 / V 形 / U 形）、法线扰动和自阴影。
  导出图片时用抖动累积超采样做抗锯齿。
- **外观分三层**，互相独立，可以任意组合：
  1. 图案：哪种刻线（奶蛙用队友的导出；其它几何体用同一套刻线场在浏览器里的实现）、频率、随机种子、间距、线宽。
  2. 线条外观：雕刻（刻槽）、平滑色带、自发光、金属描线、极光、宝石镶嵌。
  3. 本身的材质：黄色陶瓷、青铜、石膏、黑釉、木纹、大理石、陶瓷釉面（开片）、地球影像。
  另有渲染倍率（密度、槽宽、槽深），不改导出就能调；泛光和动画是整个场景的开关。
- **其它功能**：多光源与阴影、多个物体、区域上色（选点连多边形）、分块上色、面索引定位、场景保存与恢复。
- **测试**：`renderer/tests/` 下 67 项，全部通过（`node --test tests/mesh.test.js` 等四个文件）。

## 7. 报告要求的两项披露

**AI 使用**（草稿，请按实际情况修改）：

- 渲染模块（`renderer/`）是在 AI 编程助手（ZCode，模型 MiniMax-M4）的协助下写的：同学提出需求、判断效果，助手写代码、改 bug、在浏览器里验证。
- 队友的纹理 / 几何模块由队友完成。`renderer/src/core/fields.js` 是助手按队友的 Python 代码、把十种刻线场移植到浏览器里的版本。
- 其它部分如果也用了 AI，请补充。

**计算资源**：

- 渲染模块：一台个人笔记本（Windows），浏览器 + Node.js，没有用 GPU 集群或云计算。
- 生成队友的导出：同一台机器上的 Python（numpy、scipy），每份导出约 67 MB。
- 队友那部分用了什么计算资源，请问队友。

## 8. 第三方

- three.js r128，MIT 许可：`renderer/vendor/three/LICENSE`。
- Stanford Bunny：`renderer/assets/stanford-bunny/SOURCE.txt`。
- 队友的纹理生成算法的参考文献见队友的 README。

## 9. 已知限制

- 双击打开时奶蛙是内置的简化版，完整版要起本地服务器。
- 浏览器里的刻线场按队友的定义重新实现，参数含义一致，但随机数不同，图案不会和 Python 生成的逐点相同。
- three.js 是 2021 年的 r128 版本。
