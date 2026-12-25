# 接口说明

页面加载后，全局有这些对象：

| 对象 | 作用 |
|---|---|
| `MR.MeshData` | 网格数据容器与几何管线 |
| `MR.MeshIO` | 文件读写 |
| `MR.MeshGen` | 程序化网格生成器 |
| `MR.TextureSlots` | 纹理槽位状态 |
| `MR.Stage` / `MR.Surface` | 舞台与网格物体 |
| `MR.Naiwa` / `MR.NaiwaSurface` | 队友 naiwa/1 导出的读取与显示 |
| `MR.Fields` | 队友刻线场的浏览器实现：对任意网格生成刻线数据（相位、梯度、槽深） |
| `MR.PostFX` | 泛光后处理（舞台在“泛光”打开时使用） |
| `MR.MeshPick` / `MR.FaceOverlay` | 面重心、邻域、按索引上色、测地闭环；叠在物体表面的辅助层 |
| `MR.Scenes` | 内置场景（小房间、集合体）与可调尺寸的形体 |
| `MR.app` | 当前页面的应用对象 |

## 1. 网格输入

### MeshData

```js
const mesh = MR.MeshData.create({
  positions: Float32Array,   // 3V：x y z …
  indices: Uint32Array,      // 3F：三角形顶点下标，逆时针为正面（朝外）
  uvs: Float32Array,         // 2V，可选
  normals: Float32Array      // 3V，可选（管线不读，见下）
});
```

数组也可以是普通数组。`create` 会复制一份，并校验下标范围和数值是否有限。

### 交给渲染器

```js
MR.app.loadMesh(mesh, { label: '刻槽后的球', creaseAngle: 40, doubleSided: false });
```

- 用这一个网格替换当前场景。
- 默认平移到地面上方并水平居中，只影响显示；`ground: false` 保留原坐标。
- 之后可以换网格（比如刻槽前后对比），再重新取景：

```js
MR.app.items[0].surface.setMesh(newMesh);
MR.app.refit();
```

### 从文件

把文件拖进窗口，或者：

```js
const mesh = MR.MeshIO.parse(arrayBuffer, 'name.obj');   // .obj / .ply / .stl / .json
```

| 格式 | 支持的内容 |
|---|---|
| OBJ | `v`、`vt`、`f`（负下标、多边形扇形三角化） |
| PLY | ascii、binary_little_endian、binary_big_endian |
| STL | 二进制、ASCII |
| JSON | `{ positions, indices, uvs }`，数组或 `{ b64, dtype }`；也接受对接方（Engrave 2.0）的 `vertices` / `faces`，按行嵌套的数组 |

文件里的法线一律不读入。扩展名不认识时按内容猜。

### 管线做了什么

1. 校验下标，丢弃退化三角形。
2. 按位置合并重复顶点（量化到包围盒对角线的 1e-6），统计拓扑。
3. 逐角计算法线：折痕角 0 为平直，180 为平滑，中间值只平均夹角不超过阈值的邻面。
4. 没有 UV 时用盒式投影兜底。
5. 展开成非索引三角形缓冲，交给 three.js。

### surface.stats

| 字段 | 含义 |
|---|---|
| `vertices` / `uniqueVertices` | 顶点数 / 按位置合并后的顶点数 |
| `triangles` / `degenerate` | 三角形数 / 退化三角形数 |
| `edges`、`boundaryEdges`、`manifoldEdges`、`nonManifoldEdges` | 边总数、只属于一个三角形的边、属于两个的边、属于三个以上的边 |
| `flippedEdges` | 相邻三角形绕向不一致的边数 |
| `components` | 连通分量数 |
| `closed` / `orientable` | 是否无边界 / 是否封闭且绕向一致 |
| `euler` / `genus` | 欧拉示性数 / 亏格（不可定向时为 `null`） |
| `area` / `volume` | 表面积 / 有向体积（朝外为正，只对封闭网格有意义） |
| `bounds` | `{ min, max, size, center, diagonal }` |

## 2. 纹理槽位

### 约定

| 槽位 | 内容 | 约定 |
|---|---|---|
| `albedo` | 颜色贴图 | sRGB；与物体底色相乘 |
| `height` | 高度图 | 1 = 原始表面，0 = 凹槽最深处；`options.depth` 为最大刻深（世界单位） |
| `normal` | 切线空间法线贴图 | 可选；不设时由 `height` 推出凹凸 |
| `roughness` | 粗糙度贴图 | 取 G 通道 |

### 用法

```js
MR.app.setTexture('height', source, { depth: 0.03 });   // 当前场景所有可贴纹理的物体
MR.app.setTexture('albedo', source);
MR.app.clearTexture('height');
MR.app.clearTextures();

// 只给某一个物体
MR.app.items[2].surface.setTexture('height', source, { depth: 0.02 });
```

### 来源

| 类型 | 说明 |
|---|---|
| URL 字符串 | data URL 或同源图片 |
| `<img>`、`<canvas>`、ImageBitmap | |
| ImageData | |
| `{ data, width, height }` | Uint8，单通道或 RGBA；第 0 行对应 v = 0 |
| `THREE.Texture` | 原样使用 |

通用参数：`wrap`（`'repeat'` 默认，或 `'clamp'`）、`repeat: [u, v]`。
`height` 另有 `depth`（默认 0.02）和 `bump: false`（关闭凹凸）；`normal` 另有 `strength`。

### height 槽位现在怎么接

- 顶点沿法线向内位移 `depth·(1 − h)`。
- 片元按高度图扰动法线。
- 阴影深度通道用同一张图，所以影子和几何一致。

这是接口的占位实现：网格稀疏、图案边缘锐利时会出锯齿。

## 3. 图片输出

```js
const shot = MR.app.capturePNG({ width: 1920, height: 1080 });
// shot.blob      PNG（Blob）
// shot.snapshot  当时的相机与灯光设置
MR.download(shot.blob, 'render.png');
```

导出与窗口无关：竖直视角不变，宽高比按导出分辨率；窗口比导出更宽时左右会被裁。

### 累积超采样

```js
const shot = await MR.app.captureAsync({ width: 1200, height: 1500, samples: 32 }, (done, total) => { … });
```

同一个画面渲染多次，每次把相机偏移不到一个像素，在线性空间里求平均，最后统一做色调映射。
几何边缘、逐像素刻槽、阴影一起被超采样。同一时间只允许一个累积导出。

### 可复现的对比

```js
const snap = MR.app.stage.snapshot();   // { camera: { position, target, fov }, light: { … } }
MR.app.stage.restore(snap);
```

`snapshot` 是纯 JSON，可以和图片一起存下来。

## 3b. 队友的 naiwa/1 导出

导出目录里有 `manifest.json`、`graph.json` 和六个二进制数组：V、F、Q、phase、meters、depth。
读入时逐个文件校验 SHA-256。

```js
const data = await MR.Naiwa.fromUrl('/@data/export/');      // 或 MR.Naiwa.fromFiles(拖进来的文件)
const surface = await MR.app.loadNaiwa('/@data/export/', { material: 'ceramic' });
MR.app.setNaiwaEarth('/@data/earth/satellite.png');         // earth 材质的底图
```

`loadNaiwa` 会替换当前场景。材质：`ceramic`（黄色，默认）、`bronze`、`plaster`、`earth`（`surface.setMaterial(name)`）。导出里没有颜色数据，所以默认材质用黄色。

刻槽在片元着色器里逐像素计算：相位和梯度模按顶点插值，槽剖面由 `graph.config.tool` 的
`width`、`depth`、`profile` 决定。`surface.setGrooveGain(g)` 可以调刻槽强度（1 为导出值，0 关闭）。

选中奶蛙后换刻线（同一个网格的另一个导出），物体位置不变：

```js
await MR.app.setNaiwaExport(MR.app.items[0], 'export/intrinsic');   // 返回 'full' 或 'embedded'
```

`graph.json` 顶层有 `displaced: true` 时（队友的地球图层），V 已经含地形和刻槽，渲染端不再叠加 `depth`，
法线按位移后的 V 重算。

读不到服务器数据时退回内置的简化版：`MR.assets.getNaiwa('naiwa-lite-export')`，结构和 `MR.Naiwa.load`
的返回值相同（由 `tools/pack-naiwa.js` 生成）。

### 任意网格上的刻线纹理

`MR.NaiwaSurface` 不只用于奶蛙：任何 `MeshData` 都可以用 `MR.Fields.generate` 生成同样结构的数据，
交给它逐像素画刻槽（见下面 4b 的 `setItemTexture`）。`graph.config` 里的 `tool`、`grooveWeight`、
`reliefDepth` 含义与队友的导出一致。

## 4. 显示与光照

```js
MR.app.display.shading = 'flat';     // 'auto' | 'smooth' | 'crease' | 'flat'
MR.app.display.creaseAngle = 30;     // 只在 'crease' 时生效
MR.app.display.wireframe = true;
MR.app.display.clay = true;
MR.app.applyDisplay();

MR.app.stage.setLight({ azimuth: 350, elevation: 46, intensity: 2, ambient: 0.3, shadows: true });
MR.app.stage.setViewPreset('top');   // 'iso' | 'front' | 'side' | 'top'
```

方位角约定：0° 在正前方（+Z），90° 在右侧（+X）；仰角从地平线向上。

## 4b. 多物体、键盘、灯光、分块

```js
// 物体
await MR.app.addPrimitive('torus', { radius: 1.2 });  // 把内置形体加进当前场景（可带尺寸参数）
await MR.app.addNaiwa('/@data/export/', { material: 'bronze' });
await MR.app.addMesh(mesh, { label: 'a.obj' });
MR.app.select(0);                                    // -1 取消选中
MR.app.moveSelected(0.5, 0, 0);                      // 平移选中的物体
MR.app.setSelectedPosition([1, 0, 2]);
MR.app.removeItem(1);
MR.app.clearObjects();
const hit = MR.app.pick(ndcX, ndcY);                 // 屏幕上点一下：{ index, faceIndex, point, pointLocal }

// 尺寸与外观（it 是 app.items[i]）
MR.app.setItemParam(it, 'radius', 1.2);             // 形体自己的尺寸参数：重新生成网格
MR.app.setItemScale(it, 1.5);
MR.app.setItemRotation(it, 0, 0.5, 0);              // 欧拉角，弧度
MR.app.setItemColor(it, 0xc0392b);
MR.app.setItemRoughness(it, 0.8);
MR.app.setItemGrain(it, true);                      // 表面颗粒（奶蛙和带纹理的物体不支持）

// 纹理（刻线）：对任意网格都适用；传 null 去掉
MR.app.setItemTexture(it, { field: 'perlin', frequency: 3, seed: 42, spacing: 0.085, width: 0.015, depth: 0.004, profile: 'cosine' });
MR.Fields.list();                                   // [{ id, label, graph }]
const data = MR.Fields.generate(mesh, { field: 'gabor' });   // 与 MR.Naiwa.load() 相同结构；另有 interval、meanEdge
MR.Fields.emptyPattern(mesh);                      // 没有图案的数据：只想要材质纹理时用

// 线条外观（需要物体有图案：奶蛙或带纹理的网格）
MR.app.setItemLook(it, { mode: 'metal', a: 0xd4af37, p: [0.25, 1, 0, 0] });
//   mode: 'none' | 'engrave' | 'band' | 'glow' | 'metal' | 'aurora' | 'gem'；a、b 是颜色；p 是该外观的四个参数
// 渲染倍率（1 = 导出值）：密度、槽宽、槽深
MR.app.setItemRender(it, { density: 2, width: 0.8, depth: 1 });
// 本身的材质
MR.app.materialPresets;                            // { ceramic, bronze, plaster, black, custom, wood, marble, glaze, earth }
MR.app.setItemMaterial(it, 'black');               // 纯色预设直接给颜色和粗糙度；wood / marble / glaze 是逐像素的材质纹理
MR.app.setItemMat(it, { a: 0xc89b63, b: 0x6b4220, p: [1, 1, 0.62, 0.05] });   // 材质纹理的颜色和参数
// 泛光与动画（整个场景）
MR.app.stage.setBloom({ enabled: true, strength: 0.8, radius: 0.5, threshold: 1 });
MR.app.stage.setAnimated(true);                    // 打开后时间量每帧更新，流动效果才会动
// 物体上的对应字段：it.look、it.render、it.matMode、it.mat、it.material

// 区域上色（hit 来自 app.pick；点吸附到最近的顶点）
MR.app.poolAdd(hit);                                // 点池里加一个点：{ pid, index, added }
MR.app.poolRemove(it, k); MR.app.poolClear(it);
MR.app.draftAdd(it, k);                             // 把点池里的第 k 个点加进正在连的多边形
MR.app.draftCancel(it);
const poly = MR.app.polyCommit(it, 0xe4572e);       // 上色：{ id, pids, color, flip, faces, points }
MR.app.polyFlip(it, poly.id); MR.app.polyColor(it, poly.id, 0x17bebb); MR.app.polyRemove(it, poly.id);
MR.MeshPick.vertexInfo(mesh);                       // { pid, U, pos }：合并重复顶点后的规范顶点
MR.MeshPick.nearestVertex(mesh, [x, y, z]);
MR.MeshPick.loopRegion(mesh, [{ pid }, …]);         // { points, faces } 或 null（不连通）

// 面索引（先选中一个物体）
MR.app.setFaceColors('rainbow');                    // 'rainbow' | 'bands' | null（关）
const found = MR.app.showFace(5000);                // { face, neighbors }：标红这个面，周围的面标橙
MR.MeshPick.centroid(mesh, f);                      // 面的重心
MR.MeshPick.neighbors(mesh, f, 64);                 // 与面 f 共顶点的面（升序，最多 64 个）

// 保存与恢复
const json = MR.app.exportScene();                  // 场景的 JSON 文本
const skipped = await MR.app.importScene(json);     // 没能载入的物体：[{ label, message }]
MR.app.serialize(); MR.app.restore(data);           // 对象形式
MR.app.saveToStorage(); MR.app.loadFromStorage(); MR.app.clearStorage();   // 浏览器本地的自动保存

// 场景与形体
MR.Scenes.list;                                     // [{ id, label }]
MR.Scenes.primitive('wall').params;                 // [{ key, label, min, max, step, value }]
MR.Scenes.build('wall', { width: 9, height: 6 });   // MeshData：底面在 y = 0，水平居中
MR.Scenes.specs('room');                            // 小房间的物体描述列表
await MR.app.loadScene('room');

// 场景文件里奶蛙可以写 lite: true：用内置的简化版（八个并排时完整版太重）
// { naiwa: true, exportId: 'export', lite: true, material: 'black', look: { mode: 'metal' }, position: [...], scale: 0.45 }

// 分块上色（先选中一个物体；块号按面存，每个三角形一个颜色）
MR.app.applyBlocks('components');                   // 连通分量
MR.app.applyBlocks('bands', { n: 4 });              // 按高度分 4 层
MR.app.applyBlocks('phase', { n: 4 });              // 奶蛙：按刻线相位分 4 带
MR.app.brushBlock(pointLocal, radius, false);       // 点选：新建一块；第三个参数 true 加到上一块
MR.app.setBlockColor(it, 0, 0xff0000);             // 改这个物体第 1 块的颜色（只影响它）
MR.app.applyBlocks('clear');
// it.blocks = { labels: Uint16Array(面数), count, tool, n, palette, perFace: true, strokes? }

// 辅助物
MR.app.stage.setAxesVisible(true);
MR.app.stage.setGridVisible(true);
```

键盘：W/A/S/D 移动相机，Q/E 升降，Shift 加速；方向键移动选中的物体（左右 X，上下 Z），PageUp/PageDown 升降，Delete 删除，Esc 取消选中。

导出的照片不含坐标轴、地面网格、线框、选中框、光源图标、点池的点和多边形的线。

```js
// 灯光
MR.app.stage.addLight({ type: 'point', color: 0xffffff, intensity: 20, position: [3, 4, 3], castShadow: true });
MR.app.stage.addLight({ type: 'directional', intensity: 1.2, azimuth: 60, elevation: 50, castShadow: true });
MR.app.stage.updateLight(1, { intensity: 80, position: [2, 4, 2] });
MR.app.stage.removeLight(1);
MR.app.stage.getLights();
MR.app.stage.setLightGizmosVisible(false);          // 场景里的光源图标
MR.app.stage.frame(Object.assign(MR.app.stage.currentView(), { withLights: true }));   // 保持视角，把光源图标框进画面
```

## 5. 排错

未捕获的脚本错误会显示在舞台上方，并记在 `MR.errors` 里。
