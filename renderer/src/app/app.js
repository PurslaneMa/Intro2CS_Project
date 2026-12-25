/*
 * app.js — 应用对象：场景、物体、尺寸、纹理、区域上色、分块上色、显示与灯光、保存与恢复、导出
 *
 * 页面启动后挂在 window.MR.app，可以在控制台或别的脚本里直接调用，例如：
 *   await MR.app.loadScene('room');
 *   MR.app.select(0); MR.app.applyBlocks('bands', { n: 4 });
 *   const shot = await MR.app.captureAsync({ width: 1920, height: 1080, samples: 32 });
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const THREE = root.THREE;

  const PALETTE = [0xe4572e, 0x17bebb, 0xffc914, 0x76b041, 0x2e86ab, 0xa55eea, 0xf78fb3, 0x596275, 0xf5a623, 0x4b7bec];
  const STORAGE_KEY = 'mr.scene.v1';          // 浏览器本地自动保存用的键

  function b64(typed) {
    const u8 = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }

  function unb64(str, Type) {
    const bin = atob(str), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Type(bytes.buffer, 0, bytes.length / Type.BYTES_PER_ELEMENT);
  }

  function createApp(container) {
    const stage = new MR.Stage(container);
    const ground = new MR.Surface(MR.MeshGen.disc({ radius: 60, segments: 96, rings: 6 }), {
      name: 'ground', color: 0xc9cdd3, roughness: 0.95, creaseAngle: 0, castShadow: false
    });
    stage.add(ground, true);

    const app = {
      stage: stage,
      ground: ground,
      items: [],            // 当前场景的物体（见 defaultItem）
      sceneId: null,
      sceneLabel: '',
      selected: -1,         // 选中的物体下标，-1 为没选中
      display: { shading: 'auto', creaseAngle: 40, wireframe: false, clay: false, doubleSided: false, ground: true },
      naiwaBase: '/@data/',                         // 队友工程目录在本地服务器上的位置
      palette: PALETTE.slice(),                     // 分块上色用的调色板
      _listeners: [],
      _naiwaCache: new Map(),
      _loadSeq: 0,
      _loading: false,
      _dirty: false,                                // 场景变了，还没自动保存
      _saveError: null
    };

    let polySeq = 0;
    let selBox = null;

    // 相机、灯光变了也会调用 invalidate：借它标记“需要自动保存”
    const invalidate = stage.invalidate.bind(stage);
    stage.invalidate = function () { app._dirty = true; invalidate(); };

    /* ---------- 取景 ---------- */

    /** 物体表面的采样点（世界坐标），供取景用：总数不超过 6 万，大网格等间隔抽取 */
    function samplePoints() {
      const MAX = 60000;
      let total = 0;
      for (const it of app.items) total += it.surface.mesh.geometry.attributes.position.count;
      const stride = Math.max(1, Math.floor(total / MAX));
      const pts = [];
      for (const it of app.items) {
        const arr = it.surface.mesh.geometry.attributes.position.array;
        const m = it.surface.mesh.matrixWorld.elements;
        for (let i = 0; i < arr.length; i += 3 * stride) {
          const x = arr[i], y = arr[i + 1], z = arr[i + 2];
          pts.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14]);
        }
      }
      return new Float32Array(pts);
    }

    /** 重新计算取景范围和阴影范围（不动相机） */
    function updateBounds() {
      stage.setBounds(stage.getBounds(), samplePoints());
    }

    /** 重新计算取景范围并居中（换了物体、挪动了物体之后调用） */
    app.refit = function () {
      updateBounds();
      stage.frame();
    };

    /* ---------- 物体 ---------- */

    function defaultItem() {
      return {
        kind: 'mesh',            // 'primitive' 内置形体 | 'mesh' 导入的网格 | 'naiwa' 奶蛙
        label: '物体',
        surface: null,           // MR.Surface 或 MR.NaiwaSurface
        mesh: null,              // 源网格（MeshData）；奶蛙没有，用 surface.data
        primitive: null, params: null,
        color: 0xb9bec6, roughness: 0.55, metalness: 0, grain: false,
        colorOverridden: false, roughnessOverridden: false, metalnessOverridden: false,
        doubleSided: false, castShadow: true, creaseAngle: 40, texturable: true,
        texture: null,           // 图案（浏览器里生成的）：{ field, frequency, seed, spacing, width, depth, profile }；奶蛙的图案来自导出
        look: { mode: 'none', a: 0xffffff, b: 0x000000, p: [1, 0.5, 0.5, 0] },   // 线条外观
        render: { density: 1, width: 1, depth: 1 },                             // 渲染倍率：密度、槽宽、槽深
        matMode: '', mat: { a: 0xffffff, b: 0x000000, p: [1, 1, 0.5, 0.05] },   // 本身的材质纹理（'' = 纯色）
        pool: [],                // 点池：规范顶点编号
        draft: [],               // 正在连的多边形：点池里的下标
        polys: [],               // 已上色的多边形：{ id, pids, color, flip, faces, points }
        blocks: null,            // 分块上色：{ labels, count, tool, n }
        faceMode: null,          // 面索引上色：'rainbow' | 'bands' | null
        exportId: null, material: null, data: null, embedded: false
      };
    }

    /** 这个物体需不需要“图案表面”（线条外观和材质纹理都是逐像素画在它上面的） */
    function needsPattern(it) {
      return it.kind === 'naiwa' || !!it.texture || !!it.matMode ||
        (!!it.look && it.look.mode !== 'none' && it.look.mode !== 'engrave');
    }

    /** 把颜色、材质预设、线条外观、渲染倍率、材质纹理写到图案表面上 */
    function applyPatternState(it, s) {
      if (it.kind === 'naiwa') {
        if (MR.NaiwaSurface.MATERIALS[it.material]) {
          s.setMaterial(it.material);
          if (it.colorOverridden) s.setColor(it.color);
          if (it.roughnessOverridden) s.setRoughness(it.roughness);
          if (it.metalnessOverridden) s.setMetalness(it.metalness);
          if (it.material === 'earth') app.setNaiwaEarth(app.naiwaBase + 'earth/satellite.png', s);
        } else {
          // 黑釉、自定义颜色、木纹这类预设不在奶蛙自己的材质表里：直接给颜色和粗糙度
          s.setColor(it.color); s.setRoughness(it.roughness); s.setMetalness(it.metalness);
        }
      } else {
        s.setColor(it.color); s.setRoughness(it.roughness); s.setMetalness(it.metalness);
      }
      s.setLook(it.look);
      s.setRender(it.render);
      s.setMatMode(it.matMode, it.mat);
    }

    /** 按物体的属性创建表面：普通网格，或图案表面（奶蛙、带纹理的网格、带材质纹理 / 线条外观的网格） */
    function makeSurface(it) {
      if (needsPattern(it)) {
        const data = it.kind === 'naiwa' ? it.data
          : (it.texture ? MR.Fields.generate(it.mesh, it.texture) : MR.Fields.emptyPattern(it.mesh));
        const s = new MR.NaiwaSurface(data, {});
        applyPatternState(it, s);
        return s;
      }
      const s = new MR.Surface(it.mesh, {
        name: it.kind, color: it.color, roughness: it.roughness, metalness: it.metalness,
        creaseAngle: it.creaseAngle, doubleSided: it.doubleSided, castShadow: it.castShadow
      });
      s.setGrain(it.grain);
      return s;
    }

    /** 把全局显示选项和物体自带的分块应用到物体上 */
    function applyItemDisplay(it) {
      const s = it.surface, d = app.display;
      const angle = d.shading === 'smooth' ? 180
        : d.shading === 'flat' ? 0
        : d.shading === 'crease' ? d.creaseAngle
        : it.creaseAngle;                       // auto：各物体用自带的折痕角
      if (s.creaseAngle !== angle) s.setCreaseAngle(angle);
      s.setWireframe(d.wireframe);
      s.setClay(d.clay);
      s.setDoubleSided(d.doubleSided || it.doubleSided);   // 全局开关，或物体自带的双面
      if (it.blocks) s.setBlocks(it.blocks.labels, it.blocks.palette);
    }

    function refreshSelBox() {
      if (!selBox) return;
      if (app.selected < 0 || !app.items[app.selected]) return;
      stage.helpers.remove(selBox);
      selBox.geometry.dispose();
      selBox.material.dispose();
      selBox = new THREE.BoxHelper(app.items[app.selected].surface.mesh, 0x2f6fed);
      selBox.userData.helper = true;              // 导出照片时隐藏
      stage.helpers.add(selBox);
    }

    /** 换一个表面实例（加 / 去掉纹理、网格变了），位置、朝向、显示状态都保留 */
    function rebuildSurface(it) {
      const old = it.surface, m = old.mesh;
      const pos = m.position.clone(), rot = m.rotation.clone(), scl = m.scale.clone();
      const wire = old.wire.visible, clay = !!old._clay, dbl = old.material.side === THREE.DoubleSide;
      stage.remove(old);
      const s = makeSurface(it);
      s.mesh.position.copy(pos); s.mesh.rotation.copy(rot); s.mesh.scale.copy(scl);
      s.mesh.updateMatrixWorld(true);
      stage.add(s);
      it.surface = s;
      s.setWireframe(wire); s.setClay(clay); s.setDoubleSided(dbl);
      if (it.blocks) s.setBlocks(it.blocks.labels, it.blocks.palette);
      if (it.faceMode) s.getFaceOverlay().setFaceColors(MR.MeshPick.faceColors(s.meshData, it.faceMode));
      refreshOverlay(it);
      refreshSelBox();
      stage.invalidate();
    }

    /** 换了网格：点池、多边形、分块都是按顶点编号存的，网格变了就清掉；底面保持在原来的高度 */
    function replaceMesh(it, mesh) {
      const m = it.surface.mesh;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const oldMinY = m.geometry.boundingBox.min.y;
      it.mesh = mesh;
      it.pool = []; it.draft = []; it.polys = []; it.blocks = null;
      if (it.texture || it.kind === 'naiwa') {
        rebuildSurface(it);
      } else {
        it.surface.setBlocks(null);
        it.surface.setMesh(mesh);
        refreshOverlay(it);
      }
      const sm = it.surface.mesh;
      if (!sm.geometry.boundingBox) sm.geometry.computeBoundingBox();
      sm.position.y += (oldMinY - sm.geometry.boundingBox.min.y) * sm.scale.y;
      sm.updateMatrixWorld(true);
      refreshSelBox();
      updateBounds();
      stage.invalidate();
      app._emit('props');
    }

    /** 新物体摆位：在现有物体的范围里找一块空地（离其它物体最远），放在那里的支撑面上 */
    const down = new THREE.Raycaster();
    function placeNew(mesh) {
      mesh.updateMatrixWorld(true);
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const bb = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
      const box = new THREE.Box3(), others = [];
      for (const it of app.items) {
        const g = it.surface.mesh;
        g.updateMatrixWorld(true);
        if (!g.geometry.boundingBox) g.geometry.computeBoundingBox();
        const b = g.geometry.boundingBox.clone().applyMatrix4(g.matrixWorld);
        others.push(b);
        box.union(b);
      }
      if (box.isEmpty()) {
        mesh.position.set(-cx, -bb.min.y, -cz);
        mesh.updateMatrixWorld(true);
        return;
      }
      const area = function (b) { return (b.max.x - b.min.x) * (b.max.z - b.min.z); };
      const total = area(box);
      const solid = others.filter(function (b) { return area(b) <= 0.6 * total; });   // 地板这类大平面不算障碍
      let best = null, bestScore = -Infinity;
      const N = 9, mx = (box.min.x + box.max.x) / 2, mz = (box.min.z + box.max.z) / 2;
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const x = box.min.x + (box.max.x - box.min.x) * (0.1 + 0.8 * i / (N - 1));
          const z = box.min.z + (box.max.z - box.min.z) * (0.1 + 0.8 * j / (N - 1));
          let score = Infinity;
          for (const b of solid) {
            score = Math.min(score, Math.hypot(Math.max(b.min.x - x, 0, x - b.max.x), Math.max(b.min.z - z, 0, z - b.max.z)));
          }
          score -= 0.02 * Math.hypot(x - mx, z - mz);      // 同样空的时候离中心近的优先
          if (score > bestScore) { bestScore = score; best = [x, z]; }
        }
      }
      down.set(new THREE.Vector3(best[0], box.max.y + 1, best[1]), new THREE.Vector3(0, -1, 0));
      const hits = down.intersectObjects(app.items.map(pickTarget), false);
      const supportY = hits.length ? hits[0].point.y : box.min.y;
      mesh.position.set(best[0] - cx, supportY - bb.min.y, best[1] - cz);
      mesh.updateMatrixWorld(true);
    }

    /** 选中一个物体（-1 取消选中）。选中的物体会显示一个线框盒。 */
    app.select = function (i) {
      if (selBox) {
        stage.helpers.remove(selBox);
        selBox.geometry.dispose();
        selBox.material.dispose();
        selBox = null;
      }
      app.selected = (i >= 0 && i < app.items.length) ? i : -1;
      if (app.selected >= 0) {
        selBox = new THREE.BoxHelper(app.items[app.selected].surface.mesh, 0x2f6fed);
        selBox.userData.helper = true;              // 导出照片时隐藏
        stage.helpers.add(selBox);
      }
      stage.invalidate();
      app._emit('select');
    };

    /** 清空场景里的所有物体 */
    app.clearObjects = function () {
      app.select(-1);
      for (const it of app.items) stage.remove(it.surface);
      app.items = [];
    };

    app.removeItem = function (i) {
      const it = app.items[i];
      if (!it) return;
      if (app.selected === i) app.select(-1);
      else if (app.selected > i) app.selected--;
      stage.remove(it.surface);
      app.items.splice(i, 1);
      app.refit();
      app._emit('scene');
    };

    /** 平移选中的物体 */
    app.moveSelected = function (dx, dy, dz) {
      const it = app.items[app.selected];
      if (!it) return;
      const p = it.surface.mesh.position;
      p.x += dx; p.y += dy; p.z += dz;
      it.surface.mesh.updateMatrixWorld(true);
      if (selBox) selBox.update();
      stage.invalidate();
      app._emit('move');
    };

    /** 把选中的物体放到指定位置 */
    app.setSelectedPosition = function (pos) {
      const it = app.items[app.selected];
      if (!it) return;
      it.surface.mesh.position.set(pos[0], pos[1], pos[2]);
      it.surface.mesh.updateMatrixWorld(true);
      if (selBox) selBox.update();
      stage.invalidate();
      app._emit('move');
    };

    /** 射线检测用的网格：大奶蛙用内置的简化版（形状相同、三角形少 7 倍），其余用本体 */
    let proxyMesh = null;
    function naiwaProxy() {
      if (proxyMesh) return proxyMesh;
      const data = MR.assets.getNaiwa('naiwa-lite-export');
      if (!data) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(data.V, 3));
      g.setIndex(new THREE.BufferAttribute(data.F, 1));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      proxyMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());    // 不进场景，只用来做射线检测
      proxyMesh.matrixAutoUpdate = false;
      return proxyMesh;
    }

    function pickTarget(it) {
      const mesh = it.surface.mesh;
      if (it.kind !== 'naiwa' || it.surface.stats.triangles <= 400000) return mesh;
      const proxy = naiwaProxy();
      if (!proxy) return mesh;
      proxy.matrixWorld.copy(mesh.matrixWorld);
      return proxy;
    }

    /** 在屏幕上点一下，返回点中的物体：{ index, faceIndex, point, pointLocal }；没点中返回 null */
    const raycaster = new THREE.Raycaster();
    const pickSphere = new THREE.Sphere(), pickC = new THREE.Vector3();
    app.pick = function (ndcX, ndcY) {
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), stage.camera);
      const ray = raycaster.ray;
      // 先按包围球排序：射线经过的物体里，近的先试；命中之后，比它更远的就不用试了。
      // 奶蛙有 223 万个三角形，每个物体都完整试一遍会很慢。
      const list = [];
      for (let i = 0; i < app.items.length; i++) {
        const target = pickTarget(app.items[i]), g = target.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        pickSphere.copy(g.boundingSphere).applyMatrix4(target.matrixWorld);
        pickC.copy(pickSphere.center).sub(ray.origin);
        const tca = pickC.dot(ray.direction);
        const d2 = pickC.lengthSq() - tca * tca, r2 = pickSphere.radius * pickSphere.radius;
        if (d2 > r2) continue;                       // 射线不经过这个包围球
        list.push({ index: i, target: target, t: Math.max(0, tca - Math.sqrt(r2 - d2)) });
      }
      list.sort(function (a, b) { return a.t - b.t; });
      let best = null, bestIndex = -1;
      for (const e of list) {
        if (best && e.t > best.distance) break;
        const hits = raycaster.intersectObject(e.target, false);
        if (hits.length && (!best || hits[0].distance < best.distance)) { best = hits[0]; bestIndex = e.index; }
      }
      if (!best) return null;
      const mesh = app.items[bestIndex].surface.mesh;
      return {
        index: bestIndex, faceIndex: best.object === mesh ? best.faceIndex : -1,   // 用简化版检测时面索引不可用
        point: best.point.clone(), pointLocal: mesh.worldToLocal(best.point.clone())
      };
    };

    /* ---------- 物体描述 → 物体 ---------- */

    /** 读入一份导出（带缓存）。服务器读不到时，退回内置的简化版。 */
    async function loadNaiwaData(url) {
      let data = app._naiwaCache.get(url);
      if (data) return data;
      try {
        data = await MR.Naiwa.fromUrl(url);
      } catch (e) {
        const id = url.replace(app.naiwaBase, '').replace(/\/$/, '').replace(/\//g, '-');
        data = MR.assets.getNaiwa('naiwa-lite-' + id);
        if (!data) throw e;
        data.embedded = true;
      }
      if (app._naiwaCache.size >= 2) app._naiwaCache.delete(app._naiwaCache.keys().next().value);
      app._naiwaCache.set(url, data);
      return data;
    }

    /**
     * 按描述加一个物体（异步：奶蛙要读文件）。
     * spec: { primitive, params } | { mesh: MeshData } | { naiwa: true, exportId, material }，
     *       另有 label、position、rotation、scale、color、roughness、metalness、grain、doubleSided、
     *       castShadow、creaseAngle、texture、pool、polys、blocks。
     * opts.exact 为真时（恢复保存的场景）position 就是物体原点的位置；否则是底面中心的位置。
     */
    async function addSpec(spec, opts) {
      opts = opts || {};
      const d = spec, it = defaultItem();
      const prim = d.primitive ? MR.Scenes.primitive(d.primitive) : null;
      if (prim) {
        it.kind = 'primitive'; it.primitive = d.primitive;
        it.params = Object.assign(MR.Scenes.defaults(d.primitive), d.params || {});
        it.label = d.label || prim.label;
        it.color = d.color !== undefined ? d.color : prim.color;
        it.roughness = d.roughness !== undefined ? d.roughness : prim.roughness;
        it.metalness = d.metalness !== undefined ? d.metalness : (prim.metalness || 0);
        it.creaseAngle = d.creaseAngle !== undefined ? d.creaseAngle : prim.creaseAngle;
      } else if (d.naiwa) {
        it.kind = 'naiwa'; it.exportId = d.exportId || 'export'; it.material = d.material || 'ceramic';
        it.label = d.label || '奶蛙'; it.texturable = false; it.creaseAngle = 180;
        it.color = d.color !== undefined ? d.color : 0xf4c430;
      } else if (d.mesh) {
        it.kind = 'mesh'; it.mesh = d.mesh;
        it.label = d.label || '导入的网格';
        it.color = d.color !== undefined ? d.color : 0x4f6fa8;
        it.roughness = d.roughness !== undefined ? d.roughness : 0.55;
        it.creaseAngle = d.creaseAngle !== undefined ? d.creaseAngle : 40;
      } else {
        throw new Error('物体描述里既没有 primitive、mesh，也没有 naiwa');
      }
      it.doubleSided = !!d.doubleSided;
      it.castShadow = d.castShadow !== false;
      it.grain = !!d.grain;
      it.colorOverridden = !!d.colorOverridden;
      it.roughnessOverridden = !!d.roughnessOverridden;
      it.metalnessOverridden = !!d.metalnessOverridden;
      it.texture = d.texture ? Object.assign({}, d.texture) : null;
      // 线条外观是后来加的：旧场景文件里没有 look 字段，那时奶蛙本来就是雕刻
      const look = d.look || (it.kind === 'naiwa' ? MR.lookDefaults('engrave') : null);
      it.look = look ? Object.assign(MR.lookDefaults(look.mode), look) : MR.lookDefaults('none');
      it.render = Object.assign({ density: 1, width: 1, depth: 1 }, d.render || {});
      it.matMode = d.matMode || '';
      it.mat = Object.assign({ a: 0xffffff, b: 0x000000, p: [1, 1, 0.5, 0.05] }, d.mat || {});
      if (it.kind !== 'naiwa') it.material = d.material || 'custom';
      if (it.texture && it.look.mode === 'none') it.look.mode = 'engrave';     // 有图案的物体默认雕刻
      if (!it.texture && it.kind !== 'naiwa') it.look.mode = 'none';           // 没有图案就不画线
      it.pool = (d.pool || []).slice();

      if (it.kind === 'primitive') it.mesh = MR.Scenes.build(it.primitive, it.params);
      if (it.kind === 'naiwa') {
        it.lite = !!d.lite;                       // true：用内置的简化版（八个并排时完整版太重）
        it.data = it.lite ? MR.assets.getNaiwa('naiwa-lite-' + it.exportId.replace(/\//g, '-')) : await loadNaiwaData(app.naiwaBase + it.exportId + '/');
        if (!it.data) throw new Error('没有内置的简化版：' + it.exportId);
        it.embedded = !!it.data.embedded;
      }
      const s = makeSurface(it);
      it.surface = s;
      stage.add(s);
      const m = s.mesh;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox, scl = d.scale || 1;
      m.scale.setScalar(scl);
      if (opts.exact && d.position) {
        m.position.fromArray(d.position);
      } else if (d.position) {
        const c = bb.getCenter(new THREE.Vector3());
        m.position.set(d.position[0] - c.x * scl, d.position[1] - bb.min.y * scl, d.position[2] - c.z * scl);
      }
      if (d.rotation) m.rotation.set(d.rotation[0], d.rotation[1], d.rotation[2], 'XYZ');
      m.updateMatrixWorld(true);
      applyItemDisplay(it);

      if (d.blocks) restoreBlocks(it, d.blocks);
      const info = MR.MeshPick.vertexInfo(s.meshData);
      it.pool = it.pool.filter(function (p) { return p >= 0 && p < info.U; });
      for (const p of (d.polys || [])) {
        if (!p.pids || p.pids.length < 3 || !p.pids.every(function (x) { return x >= 0 && x < info.U; })) continue;
        const poly = { id: ++polySeq, pids: p.pids.slice(), color: p.color, flip: !!p.flip, faces: null, points: null };
        computePoly(it, poly);
        it.polys.push(poly);
      }
      refreshOverlay(it);
      app.items.push(it);
      return it;
    }

    /** 载入一组物体描述，替换当前场景（异步）。返回跳过的物体名。 */
    app.loadSpecs = async function (specs, id, label) {
      const seq = ++app._loadSeq;
      app._loading = true;
      app.clearObjects();
      app.sceneId = id;
      app.sceneLabel = label || '';
      app._emit('loading');
      const skipped = [];
      for (const spec of specs) {
        if (seq !== app._loadSeq) return null;       // 期间又发起了新的载入
        try { await addSpec(spec); } catch (e) {
          console.error(e);
          skipped.push({ label: spec.label || spec.primitive || '奶蛙', message: e && e.message ? e.message : String(e) });
        }
      }
      if (seq !== app._loadSeq) return null;
      app._loading = false;
      app.lastSkipped = skipped;
      app.applyDisplay();
      app.refit();
      app._emit('scene');
      return skipped;
    };

    /** 切换到内置场景（见 scenes.js）：清空现有物体，换成这个场景。返回 Promise。 */
    app.loadScene = function (id) {
      if (id === 'naiwa') return app.loadNaiwa(app.naiwaBase + 'export/');
      const specs = MR.Scenes.specs(id);
      if (!specs && !MR.Scenes.primitive(id)) throw new Error('未知场景: ' + id);
      app.display.doubleSided = false;
      app.display.ground = id !== 'room';            // 小房间自带地板
      const L = MR.Scenes.lights(id);
      stage.setLight(L.key);
      while (stage.lights.length > 1) stage.removeLight(stage.lights.length - 1);
      for (const e of L.extra) stage.addLight(e);
      return app.loadSpecs(specs || [{ primitive: id }], id, MR.Scenes.get(id).label).then(function (skipped) {
        const v = MR.Scenes.view(id);
        if (v && skipped) stage.frame(v);             // 场景自带的默认视角
        return skipped;
      });
    };

    /** 把一个内置形体加进当前场景（不清空），返回新加的物体 */
    app.addPrimitive = async function (id, params) {
      if (!MR.Scenes.primitive(id)) throw new Error('不能添加这个: ' + id);
      const it = await addSpec({ primitive: id, params: params });
      placeNew(it.surface.mesh);
      app.applyDisplay();
      app.refit();
      app.select(app.items.length - 1);
      app._emit('scene');
      return [it];
    };

    /**
     * 把一个外部网格加进当前场景（导入文件、或别的脚本算出来的网格）。
     * @param {object} mesh  MeshData
     * @param {object} [options]
     *   label        显示名
     *   ground       默认 true：平移到地面上方并水平居中（只影响显示，不改原网格）
     *   doubleSided  默认 true
     *   creaseAngle / color / roughness
     */
    app.addMesh = async function (mesh, options) {
      options = options || {};
      const st = MR.MeshData.analyze(mesh).stats;
      if (st.triangles - st.degenerate === 0) throw new Error('网格里没有有效的三角形');
      let m = mesh;
      if (options.ground !== false) {
        const b = MR.MeshData.bounds(mesh);
        m = MR.MeshData.transformed(mesh,
          [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b.center[0], -b.min[1], -b.center[2], 1]);
      }
      const it = await addSpec({
        mesh: m, label: options.label || '导入的网格',
        color: options.color !== undefined ? options.color : 0x4f6fa8,
        roughness: options.roughness, creaseAngle: options.creaseAngle !== undefined ? options.creaseAngle : 40,
        doubleSided: options.doubleSided !== false
      });
      placeNew(it.surface.mesh);
      app.applyDisplay();
      app.refit();
      app.select(app.items.length - 1);
      app._emit('scene');
      return it;
    };

    /** 用一个外部网格替换当前场景 */
    app.loadMesh = function (mesh, options) {
      app.clearObjects();
      app.sceneId = 'imported';
      app.sceneLabel = (options && options.label) || '导入的网格';
      return app.addMesh(mesh, options);
    };

    /**
     * 把队友的 naiwa/1 导出加进当前场景（异步，不清空）。
     * @param {string} url  含 manifest.json 的目录，例如 '/@data/export/'
     * @param {{material?: string, label?: string}} [options]
     */
    app.addNaiwa = async function (url, options) {
      options = options || {};
      const id = url.replace(app.naiwaBase, '').replace(/\/$/, '');
      const it = await addSpec({ naiwa: true, exportId: id, material: options.material, label: options.label });
      placeNew(it.surface.mesh);
      app.applyDisplay();
      app.refit();
      app.select(app.items.length - 1);
      app._emit('scene');
      return it;
    };

    /** 读入队友的导出并替换当前场景 */
    app.loadNaiwa = async function (url, options) {
      const seq = ++app._loadSeq;
      app._loading = true;
      app.clearObjects();
      app.sceneId = 'naiwa';
      app.sceneLabel = (options && options.label) || '奶蛙 Naiwa';
      const it = await app.addNaiwa(url, options);
      if (seq !== app._loadSeq) return null;
      app._loading = false;
      app._emit('scene');
      return it;
    };

    /** 给一个奶蛙就地换刻线（同一网格的另一个导出），位置不变。返回 'full' 或 'embedded' */
    app.setNaiwaExport = async function (it, id) {
      const data = await loadNaiwaData(app.naiwaBase + id + '/');
      it.data = data; it.embedded = !!data.embedded; it.exportId = id; it.lite = false;
      it.surface.setData(data);
      if (it.surface._overlay) { it.surface._overlay.dispose(); it.surface._overlay = null; }
      it.pool = []; it.draft = []; it.polys = []; it.blocks = null;      // 顶点编号可能变了
      refreshOverlay(it);
      refreshSelBox();
      stage.invalidate();
      app._emit('scene');
      return it.embedded ? 'embedded' : 'full';
    };

    /** 给一个奶蛙换材质预设：ceramic / bronze / plaster / earth（会取消之前手动改过的颜色和粗糙度） */
    /** 给一个奶蛙换材质预设 */
    app.setNaiwaMaterial = function (it, name) {
      if (it.kind === 'naiwa') app.setItemMaterial(it, name);
    };

    /** 给一个奶蛙装入地球影像（等距圆柱投影，北在上） */
    app.setNaiwaEarth = function (url, surface) {
      const s = surface || (app.items.length ? app.items[0].surface : null);
      if (!s || !s.setEarthTexture) return;
      new THREE.TextureLoader().load(url, function (tex) {
        tex.encoding = THREE.sRGBEncoding;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.generateMipmaps = false;            // 经度接缝处不能做 mipmap
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        s.setEarthTexture(tex);
      });
    };

    /* ---------- 尺寸与外观 ---------- */

    /** 改形体的一个尺寸参数（如球的半径、墙的长和高）：重新生成网格 */
    app.setItemParam = function (it, key, value) {
      if (it.kind !== 'primitive') return;
      it.params[key] = value;
      replaceMesh(it, MR.Scenes.build(it.primitive, it.params));
    };

    app.setItemScale = function (it, s) {
      it.surface.setScale(s);
      if (selBox && app.items[app.selected] === it) selBox.update();
      stage.invalidate();
      app._emit('move');
    };

    app.setItemRotation = function (it, x, y, z) {
      it.surface.setRotation(x, y, z);
      if (selBox && app.items[app.selected] === it) selBox.update();
      stage.invalidate();
      app._emit('move');
    };

    app.setItemColor = function (it, hex) {
      it.color = hex; it.colorOverridden = true;
      it.surface.setColor(hex);
      app._emit('props');
    };

    app.setItemRoughness = function (it, v) {
      it.roughness = v; it.roughnessOverridden = true;
      if (it.surface.setRoughness) it.surface.setRoughness(v);
      app._emit('props');
    };

    app.setItemMetalness = function (it, v) {
      it.metalness = v; it.metalnessOverridden = true;
      if (it.surface.setMetalness) it.surface.setMetalness(v);
      app._emit('props');
    };

    /** 表面颗粒（奶蛙和带刻线纹理的物体不支持） */
    app.setItemGrain = function (it, on) {
      it.grain = !!on;
      if (it.surface.setGrain) it.surface.setGrain(on);
      app._emit('props');
    };

    /**
     * 给物体加 / 去掉刻线纹理（队友的刻线场，对任意网格都适用）。
     * tex: null（去掉），或 { field, frequency, seed, spacing, width, depth, profile }。
     */
    app.setItemTexture = function (it, tex) {
      if (it.kind === 'naiwa') throw new Error('奶蛙的图案来自队友的导出，请在“奶蛙刻线”里换');
      it.texture = tex ? Object.assign({
        field: 'waves', frequency: 3, seed: 42, spacing: 0.085, width: 0.015, depth: 0.004, profile: 'cosine'
      }, tex) : null;
      if (it.texture && it.look.mode === 'none') it.look.mode = 'engrave';     // 有了图案，默认雕刻
      if (!it.texture) it.look.mode = 'none';                                   // 没了图案，也就不画线
      rebuildSurface(it);
      app._emit('props');
    };

    /** 物体的外观或材质变了：表面类型不用换就只更新参数，要换才重建 */
    function refreshSurface(it) {
      const pattern = !!it.surface.setLook;
      if (needsPattern(it) !== pattern) { rebuildSurface(it); return; }
      if (pattern) {
        applyPatternState(it, it.surface);
      } else {
        it.surface.setColor(it.color); it.surface.setRoughness(it.roughness); it.surface.setMetalness(it.metalness);
      }
    }

    /** 线条外观：{ mode: 'none' | 'engrave' | 'band' | 'glow' | 'metal' | 'aurora' | 'gem', a, b, p }。没有图案的物体不能画线。 */
    app.setItemLook = function (it, look) {
      it.look = Object.assign(MR.lookDefaults(look.mode || it.look.mode), it.look, look);
      if (!it.texture && it.kind !== 'naiwa') it.look.mode = 'none';
      refreshSurface(it);
      app._emit('props');
    };

    /** 渲染倍率：{ density, width, depth }（1 = 导出值） */
    app.setItemRender = function (it, r) {
      it.render = Object.assign({ density: 1, width: 1, depth: 1 }, it.render, r);
      if (it.surface.setRender) it.surface.setRender(it.render);
      app._emit('props');
    };

    /** 材质预设：纯色的几种直接给颜色和粗糙度；木纹、大理石、陶瓷釉面是逐像素的材质纹理 */
    const MATERIAL_PRESETS = MR.MATERIAL_PRESETS;
    app.materialPresets = MATERIAL_PRESETS;

    /** 本身的材质：换成某个预设 */
    app.setItemMaterial = function (it, name) {
      const P = MATERIAL_PRESETS[name];
      if (!P || (P.naiwa && it.kind !== 'naiwa')) return;
      it.material = name;
      it.matMode = P.mode || '';
      if (P.mode) it.mat = { a: P.a, b: P.b, p: P.p.slice() };
      if (P.color !== undefined) {
        it.color = P.color; it.roughness = P.roughness; it.metalness = P.metalness;
        it.colorOverridden = false; it.roughnessOverridden = false; it.metalnessOverridden = false;
      }
      refreshSurface(it);
      app._emit('props');
    };

    /** 材质纹理的颜色和参数：{ a, b, p: [尺度, 对比度, 粗糙度, 裂纹宽度] } */
    app.setItemMat = function (it, mat) {
      it.mat = Object.assign({}, it.mat, mat);
      refreshSurface(it);
      app._emit('props');
    };

    /* ---------- 区域上色：点池与多边形 ---------- */

    /** 按多边形顶点算出围住的面和轮廓线 */
    function computePoly(it, poly) {
      const md = it.surface.meshData;
      let r = null;
      try {
        r = MR.MeshPick.loopRegion(md, poly.pids.map(function (pid) { return { pid: pid }; }));
      } catch (e) { r = null; }
      if (!r) { poly.faces = new Uint32Array(0); poly.points = null; return poly; }
      poly.points = r.points;
      let faces = r.faces;
      if (poly.flip) {                       // 翻转：取另一侧
        const inside = new Set(faces), out = [], F = md.indices.length / 3;
        for (let f = 0; f < F; f++) if (!inside.has(f)) out.push(f);
        faces = Uint32Array.from(out);
      }
      poly.faces = faces;
      return poly;
    }

    /** 把点池、正在连的多边形、已上色的多边形画到物体的叠加层上 */
    function refreshOverlay(it) {
      const o = it.surface.getFaceOverlay();
      const marks = it.polys.filter(function (p) { return p.faces && p.faces.length; })
        .map(function (p) { return { faces: p.faces, color: p.color }; });
      o.setMarks(marks.length ? marks : null);
      const info = MR.MeshPick.vertexInfo(it.surface.meshData);
      const pts = function (pids) {
        const a = new Float32Array(3 * pids.length);
        for (let k = 0; k < pids.length; k++) {
          const p = pids[k];
          a[3 * k] = info.pos[3 * p]; a[3 * k + 1] = info.pos[3 * p + 1]; a[3 * k + 2] = info.pos[3 * p + 2];
        }
        return a;
      };
      const draft = it.draft.map(function (k) { return it.pool[k]; });
      const curves = it.polys.filter(function (p) { return p.points; })
        .map(function (p) { return { points: p.points, color: p.color }; });
      if (draft.length >= 2) curves.push({ points: pts(draft), color: 0xe8590c });
      o.setCurves(curves.length ? curves : null);
      o.setPoints([{ points: pts(it.pool), color: 0x1c7ed6, size: 12 }, { points: pts(draft), color: 0xe8590c, size: 14 }]);
    }

    /** 点池里加一个点（hit 来自 app.pick；吸附到最近的顶点）。返回 { pid, index, added } */
    app.poolAdd = function (hit) {
      const it = app.items[hit.index];
      if (!it) return null;
      const pid = MR.MeshPick.nearestVertex(it.surface.meshData, [hit.pointLocal.x, hit.pointLocal.y, hit.pointLocal.z]);
      if (pid < 0) return null;
      let k = it.pool.indexOf(pid);
      const added = k < 0;
      if (added) { it.pool.push(pid); k = it.pool.length - 1; }
      refreshOverlay(it);
      app._emit('paint');
      return { pid: pid, index: k, added: added };
    };

    /** 删掉点池里的第 k 个点 */
    app.poolRemove = function (it, k) {
      if (k < 0 || k >= it.pool.length) return;
      it.pool.splice(k, 1);
      it.draft = it.draft.filter(function (x) { return x !== k; }).map(function (x) { return x > k ? x - 1 : x; });
      refreshOverlay(it);
      app._emit('paint');
    };

    app.poolClear = function (it) {
      it.pool = []; it.draft = [];
      refreshOverlay(it);
      app._emit('paint');
    };

    /** 把点池里的第 k 个点加进正在连的多边形 */
    app.draftAdd = function (it, k) {
      if (k < 0 || k >= it.pool.length) return;
      it.draft.push(k);
      refreshOverlay(it);
      app._emit('paint');
    };

    app.draftCancel = function (it) {
      it.draft = [];
      refreshOverlay(it);
      app._emit('paint');
    };

    /** 把正在连的多边形上色并存成一个多边形；返回它 */
    app.polyCommit = function (it, color) {
      if (it.draft.length < 3) throw new Error('至少选 3 个点才能连成多边形');
      const poly = { id: ++polySeq, pids: it.draft.map(function (k) { return it.pool[k]; }), color: color, flip: false, faces: null, points: null };
      computePoly(it, poly);
      it.polys.push(poly);
      it.draft = [];
      refreshOverlay(it);
      app._emit('paint');
      return poly;
    };

    function findPoly(it, id) {
      for (const p of it.polys) if (p.id === id) return p;
      return null;
    }

    app.polyRemove = function (it, id) {
      it.polys = it.polys.filter(function (p) { return p.id !== id; });
      refreshOverlay(it);
      app._emit('paint');
    };

    app.polyFlip = function (it, id) {
      const p = findPoly(it, id);
      if (!p) return;
      p.flip = !p.flip;
      computePoly(it, p);
      refreshOverlay(it);
      app._emit('paint');
    };

    app.polyColor = function (it, id, color) {
      const p = findPoly(it, id);
      if (!p) return;
      p.color = color;
      refreshOverlay(it);
      app._emit('paint');
    };

    app.polyClear = function (it) {
      it.polys = [];
      refreshOverlay(it);
      app._emit('paint');
    };

    /* ---------- 分块上色 ---------- */

    /** 每个物体有自己的分块调色板：改一个物体的颜色不影响别的物体 */
    function paletteOf(it) {
      return it.blocks && it.blocks.palette ? it.blocks.palette : app.palette.slice();
    }

    function computeBlocks(it, tool, n) {
      const md = it.surface.meshData, idx = md.indices, pos = md.positions, F = idx.length / 3;
      const labels = new Uint16Array(F);          // 逐面的块号：每个三角形一个颜色，块与块之间是硬边
      let count;
      if (tool === 'components') {
        const c = MR.MeshData.components(md);
        for (let f = 0; f < F; f++) labels[f] = c.labels[idx[3 * f]] + 1;      // 0 留给“不上色”
        count = c.count;
      } else if (tool === 'bands') {
        count = Math.max(2, n || 4);
        const b = MR.MeshData.bounds(md), lo = b.min[1], size = b.size[1] || 1;
        for (let f = 0; f < F; f++) {
          const y = (pos[3 * idx[3 * f] + 1] + pos[3 * idx[3 * f + 1] + 1] + pos[3 * idx[3 * f + 2] + 1]) / 3;
          labels[f] = Math.min(count - 1, Math.max(0, Math.floor((y - lo) / size * count))) + 1;
        }
      } else if (tool === 'phase') {
        if (!it.surface.data || !it.surface.data.phase) throw new Error('这个物体没有刻线相位');
        count = Math.max(2, n || 4);
        const ph = it.surface.data.phase;
        for (let f = 0; f < F; f++) {
          const p = (ph[2 * idx[3 * f]] + ph[2 * idx[3 * f + 1]] + ph[2 * idx[3 * f + 2]]) / 3;
          labels[f] = ((Math.floor(p) % count) + count) % count + 1;
        }
      } else {
        throw new Error('未知的分块方式 ' + tool);
      }
      return { labels: labels, count: count, tool: tool, n: n, palette: paletteOf(it), perFace: true };
    }

    function restoreBlocks(it, b) {
      try {
        const palette = Array.isArray(b.palette) && b.palette.length ? b.palette.slice() : app.palette.slice();
        if (b.tool === 'brush') {
          const md = it.surface.meshData, idx = md.indices, F = idx.length / 3;
          if (Array.isArray(b.strokes) && b.strokes.length) {      // 新版本：保存的是笔画
            let count = 0;
            for (const s of b.strokes) if (s.label > count) count = s.label;
            it.blocks = { labels: new Uint16Array(F), count: count, tool: 'brush', n: b.n, palette: palette, perFace: true,
              strokes: b.strokes.map(function (s) { return { c: s.c.slice(), r: s.r, label: s.label, add: !!s.add }; }) };
            paintStrokes(it);
            return;
          }
          if (!b.labels) return;
          // 旧版本保存的是逐顶点的块号：换算成逐面
          const pv = unb64(b.labels, Uint16Array), labels = new Uint16Array(F);
          if (pv.length !== md.positions.length / 3) return;
          let count = 0;
          for (let f = 0; f < F; f++) { labels[f] = pv[idx[3 * f]]; if (labels[f] > count) count = labels[f]; }
          it.blocks = { labels: labels, count: count, tool: 'brush', n: b.n, palette: palette, perFace: true, strokes: [] };
        } else {
          it.blocks = computeBlocks(it, b.tool, b.n || 4);
          it.blocks.palette = palette;
        }
        it.surface.setBlocks(it.blocks.labels, it.blocks.palette);
      } catch (e) { console.error(e); it.blocks = null; }
    }

    /**
     * 给选中的物体分块上色。
     * tool: 'components' 连通分量；'bands' 按高度分 n 层；'phase' 按刻线相位分 n 带（奶蛙）；'clear' 清除
     */
    app.applyBlocks = function (tool, params) {
      const it = app.items[app.selected];
      if (!it) throw new Error('先选中一个物体');
      params = params || {};
      const s = it.surface;
      if (tool === 'clear') {
        it.blocks = null;
        s.setBlocks(null);
        app._emit('blocks');
        return;
      }
      it.blocks = computeBlocks(it, tool, params.n);
      s.setBlocks(it.blocks.labels, it.blocks.palette);
      app._emit('blocks');
    };

    /** 点选分块：按笔画重算逐面的块号（面的重心落在笔画半径内就算） */
    function paintStrokes(it) {
      const b = it.blocks, md = it.surface.meshData, idx = md.indices, pos = md.positions, F = idx.length / 3;
      const labels = new Uint16Array(F);
      for (const s of b.strokes) {
        const r2 = s.r * s.r;
        for (let f = 0; f < F; f++) {
          if (s.add && labels[f]) continue;
          const a = 3 * idx[3 * f], c = 3 * idx[3 * f + 1], d = 3 * idx[3 * f + 2];
          const x = (pos[a] + pos[c] + pos[d]) / 3 - s.c[0];
          const y = (pos[a + 1] + pos[c + 1] + pos[d + 1]) / 3 - s.c[1];
          const z = (pos[a + 2] + pos[c + 2] + pos[d + 2]) / 3 - s.c[2];
          if (x * x + y * y + z * z < r2) labels[f] = s.label;
        }
      }
      b.labels = labels;
      it.surface.setBlocks(labels, b.palette);
    }

    /**
     * 点选分块：物体上某点附近 radius 范围内的面归入一块。
     * add 为 true 时加到最近的一块里（只填没分过的面），否则新建一块。
     */
    app.brushBlock = function (pointLocal, radius, add) {
      const it = app.items[app.selected];
      if (!it) throw new Error('先选中一个物体');
      if (!it.blocks || it.blocks.tool !== 'brush') {
        it.blocks = { labels: new Uint16Array(it.surface.meshData.indices.length / 3), count: 0, tool: 'brush', n: 0,
          palette: paletteOf(it), perFace: true, strokes: [] };
      }
      const b = it.blocks;
      const fill = !!(add && b.count > 0);
      const label = fill ? b.count : b.count + 1;
      b.strokes.push({ c: [pointLocal.x, pointLocal.y, pointLocal.z], r: radius, label: label, add: fill });
      b.count = Math.max(b.count, label);
      paintStrokes(it);
      let n = 0;
      for (let f = 0; f < b.labels.length; f++) if (b.labels[f] === label) n++;
      app._emit('blocks');
      return n;
    };

    /** 改一个物体第 k 块的颜色（k 从 0 起）；只影响这一个物体 */
    app.setBlockColor = function (it, k, hex) {
      if (!it || !it.blocks) return;
      it.blocks.palette[k] = hex;
      it.surface.setBlocks(it.blocks.labels, it.blocks.palette);
      app._emit('props');          // 不发 'blocks'：界面上的颜色框已经在拖动，重建列表会打断它
    };

    /* ---------- 面索引 ---------- */

    function selectedItem() { return app.items[app.selected] || null; }

    /** 全量面索引上色：mode 为 'rainbow'、'bands' 或 null（关） */
    app.setFaceColors = function (mode) {
      const it = selectedItem();
      if (!it) throw new Error('先选中一个物体');
      it.faceMode = mode || null;
      it.surface.getFaceOverlay().setFaceColors(mode ? MR.MeshPick.faceColors(it.surface.meshData, mode) : null);
      app._emit('faces');
    };

    /** 定位一个面：标红，并把它周围的面标成橙色。返回 { face, neighbors } */
    app.showFace = function (index) {
      const it = selectedItem();
      if (!it) throw new Error('先选中一个物体');
      const md = it.surface.meshData, F = md.indices.length / 3;
      if (!(index >= 0 && index < F)) throw new Error('面索引超出范围（0 … ' + (F - 1) + '）');
      const nb = MR.MeshPick.neighbors(md, index, 64);
      it.surface.getFaceOverlay().setHighlight([{ faces: nb, color: 0xffa94d }, { faces: [index], color: 0xe03131 }]);
      app._emit('faces');
      return { face: index, neighbors: nb };
    };

    /* ---------- 显示 ---------- */

    /** 把 app.display 里的显示选项应用到所有物体 */
    app.applyDisplay = function () {
      for (const it of app.items) applyItemDisplay(it);
      ground.mesh.visible = app.display.ground;
      stage.invalidate();
      app._emit('display');
    };

    /* ---------- 纹理接口（预留） ---------- */

    /** 给当前场景所有可贴纹理的物体装入纹理。source / options 见 Surface.setTexture。 */
    app.setTexture = function (slot, source, options) {
      for (const it of app.items) if (it.texturable && !it.texture) it.surface.setTexture(slot, source, options);
      app._emit('texture');
    };

    app.clearTexture = function (slot) {
      for (const it of app.items) if (it.texturable && !it.texture) it.surface.clearTexture(slot);
      app._emit('texture');
    };

    app.clearTextures = function () {
      for (const it of app.items) if (it.texturable && !it.texture) it.surface.clearTextures();
      app._emit('texture');
    };

    /* ---------- 保存与恢复 ---------- */

    function serializeItem(it) {
      const m = it.surface.mesh;
      const d = {
        kind: it.kind, label: it.label,
        position: m.position.toArray(), rotation: [m.rotation.x, m.rotation.y, m.rotation.z], scale: m.scale.x,
        color: it.color, roughness: it.roughness, metalness: it.metalness, grain: it.grain,
        colorOverridden: it.colorOverridden, roughnessOverridden: it.roughnessOverridden, metalnessOverridden: it.metalnessOverridden,
        doubleSided: it.doubleSided, castShadow: it.castShadow, creaseAngle: it.creaseAngle,
        texture: it.texture, pool: it.pool.slice(),
        look: it.look, render: it.render, matMode: it.matMode, mat: it.mat, material: it.material,
        polys: it.polys.map(function (p) { return { pids: p.pids.slice(), color: p.color, flip: p.flip }; }),
        blocks: it.blocks ? {
          tool: it.blocks.tool, n: it.blocks.n, palette: it.blocks.palette,
          strokes: it.blocks.strokes && it.blocks.strokes.length ? it.blocks.strokes : undefined
        } : null
      };
      if (it.kind === 'primitive') { d.primitive = it.primitive; d.params = Object.assign({}, it.params); }
      else if (it.kind === 'naiwa') { d.naiwa = true; d.exportId = it.exportId; d.lite = !!it.lite; }
      else if (it.kind === 'mesh') {
        if (!it._meshJson) {
          it._meshJson = {
            positions: { b64: b64(it.mesh.positions), dtype: 'float32' },
            indices: { b64: b64(it.mesh.indices), dtype: 'uint32' }
          };
        }
        d.mesh = it._meshJson;
      }
      return d;
    }

    /** 当前场景的完整描述（纯 JSON）：物体、相机、灯光、显示选项 */
    app.serialize = function () {
      return {
        mrScene: 1,
        sceneId: app.sceneId, sceneLabel: app.sceneLabel,
        display: Object.assign({}, app.display),
        stage: stage.snapshot(),
        helpers: { axes: stage.axes.visible, grid: stage.grid.visible, gizmos: stage.lightGizmosVisible },
        items: app.items.map(serializeItem)
      };
    };

    /** 场景文件的文本 */
    app.exportScene = function () { return JSON.stringify(app.serialize()); };

    /** 恢复 serialize() 得到的数据（异步）。返回被跳过的物体名；数据不对时抛错。 */
    app.restore = async function (data) {
      if (!data || data.mrScene !== 1 || !Array.isArray(data.items)) throw new Error('这不是渲染器保存的场景');
      const seq = ++app._loadSeq;
      app._loading = true;
      app.clearObjects();
      app.sceneId = data.sceneId || null;
      app.sceneLabel = data.sceneLabel || '';
      app.display = Object.assign({ shading: 'auto', creaseAngle: 40, wireframe: false, clay: false, doubleSided: false, ground: true }, data.display);
      const skipped = [];
      for (const d of data.items) {
        if (seq !== app._loadSeq) return null;       // 期间又发起了新的载入
        try {
          const spec = Object.assign({}, d);
          if (d.kind === 'mesh') {
            spec.mesh = MR.MeshData.create({
              positions: unb64(d.mesh.positions.b64, Float32Array),
              indices: unb64(d.mesh.indices.b64, Uint32Array)
            });
          }
          // 导出名可以是子目录（export/intrinsic、export/earth/waves），但不能往上级目录走
          if (d.kind === 'naiwa' && (!d.exportId || /(^|[\\/])\.\.($|[\\/])/.test(d.exportId) ||
              /^[\\/]/.test(d.exportId) || d.exportId.indexOf('\\') >= 0)) throw new Error('无效的导出名');
          await addSpec(spec, { exact: true });
        } catch (e) {
          console.error(e);
          skipped.push({ label: d.label || '?', message: e && e.message ? e.message : String(e) });
        }
      }
      if (seq !== app._loadSeq) return null;
      app.lastSkipped = skipped;
      if (data.stage) stage.restore(data.stage);
      if (data.helpers) {
        stage.setAxesVisible(data.helpers.axes !== false);
        stage.setGridVisible(!!data.helpers.grid);
        stage.setLightGizmosVisible(data.helpers.gizmos !== false);
      }
      app._loading = false;
      app.applyDisplay();
      updateBounds();                               // 不重新取景：相机用保存的
      app._emit('scene');
      return skipped;
    };

    app.importScene = function (text) {
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error('场景文件不是合法的 JSON'); }
      return app.restore(data);
    };

    /** 存到浏览器本地（关掉页面再开还在）。空间不够时返回 false。 */
    app.saveToStorage = function () {
      app._dirty = false;
      try {
        root.localStorage.setItem(STORAGE_KEY, app.exportScene());
        app._saveError = null;
        return true;
      } catch (e) {
        app._saveError = e;
        console.warn('场景自动保存失败：', e && e.message);
        return false;
      }
    };

    /** 读出浏览器本地保存的场景；没有或读不懂时返回 null */
    app.loadFromStorage = function () {
      try {
        const s = root.localStorage.getItem(STORAGE_KEY);
        if (!s) return null;
        const data = JSON.parse(s);
        return data && data.mrScene === 1 ? data : null;
      } catch (e) { return null; }
    };

    app.clearStorage = function () {
      try { root.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* 无痕模式等情况下没有本地存储 */ }
    };

    // 自动保存：场景变了之后 1.5 秒存一次；关页面时再存一次
    setInterval(function () { if (app._dirty && !app._loading) app.saveToStorage(); }, 1500);
    root.addEventListener('pagehide', function () { if (app._dirty && !app._loading) app.saveToStorage(); });

    /* ---------- 导出 ---------- */

    /**
     * 按给定分辨率渲染 PNG：返回 { blob, width, height, snapshot }。
     * 照片里不含坐标轴、网格、线框、选中框、光源图标和上色用的点与线。
     * options.samples > 1 时做抖动累积超采样（更慢；几何边缘和逐像素刻线都更干净）。
     */
    app.capturePNG = function (options) {
      options = options || {};
      return options.samples > 1 ? MR.captureAccumulated(stage, options) : MR.capture(stage, options);
    };

    /** 同 capturePNG，但分帧执行、不卡界面。onProgress(done, total)。 */
    app.captureAsync = function (options, onProgress) {
      options = options || {};
      return options.samples > 1 ? MR.captureAccumulatedAsync(stage, options, onProgress)
        : Promise.resolve(MR.capture(stage, options));
    };

    /** 把当前场景的所有物体合并后导出为 OBJ 文本 */
    app.exportOBJ = function () {
      const merged = MR.MeshData.merge(app.items.map(function (it) { return it.surface.meshData; }));
      return MR.MeshIO.toOBJ(merged, app.sceneId || 'scene');
    };

    /** 监听变化：fn(what, app)，what ∈ 'scene' | 'display' | 'texture' | 'select' | 'move' | 'props' | 'paint' | 'blocks' | 'faces' | 'loading'。返回取消函数。 */
    app.on = function (fn) {
      app._listeners.push(fn);
      return function () {
        const i = app._listeners.indexOf(fn);
        if (i >= 0) app._listeners.splice(i, 1);
      };
    };

    app._emit = function (what) {
      app._dirty = true;
      for (const fn of app._listeners.slice()) fn(what, app);
    };

    return app;
  }

  MR.createApp = createApp;

  // 页面错误收集：未捕获的脚本错误会显示在舞台上方，并记在 MR.errors 里
  MR.errors = [];
  function reportError(msg) {
    MR.errors.push(String(msg));
    if (MR.errors.length > 50) MR.errors.shift();
    const t = document.getElementById('toast');
    if (t) {
      t.textContent = '脚本错误：' + msg;
      t.classList.add('err');
      t.hidden = false;
    }
  }
  root.addEventListener('error', function (e) { reportError(e.message || '未知错误'); });
  root.addEventListener('unhandledrejection', function (e) {
    reportError(e.reason && e.reason.message ? e.reason.message : e.reason);
  });

  function boot() {
    let app;
    try {
      app = createApp(document.getElementById('stage'));
    } catch (e) {
      const f = document.getElementById('fatal');
      f.hidden = false;
      f.textContent = '初始化失败：' + e.message;
      console.error(e);
      return;
    }
    MR.app = app;
    MR.UI.init(app);
    app.stage.start();
    // 浏览器本地有上次保存的场景就恢复它，否则载入默认的小房间
    const saved = app.loadFromStorage();
    const fallback = function (e) {
      console.error(e);
      app.clearStorage();
      return app.loadScene('room');
    };
    if (saved) {
      app.restore(saved).then(function (skipped) {
        if (skipped && skipped.length) {
          MR.UI.toast('已恢复上次的场景，但有 ' + skipped.length + ' 个物体没能载入：' +
            skipped.map(function (s) { return s.label + '（' + s.message + '）'; }).join('、'), true);
        }
      }).catch(fallback);
    } else app.loadScene('room').catch(fallback);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof globalThis !== 'undefined' ? globalThis : this);
