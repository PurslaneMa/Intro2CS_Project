/*
 * scenes.js — 内置场景与可调尺寸的形体
 *
 * 形体（primitive）是一份参数表加一个生成函数：
 *   { id, label, color, roughness, metalness, creaseAngle, params, mesh(values) }
 *   params: [{ key, label, min, max, step, value }]
 *   mesh(values) 返回 MeshData：底面在 y = 0，水平居中，尺寸就是参数里的数值（世界单位）。
 *
 * 场景（room / assembly）是一组物体描述 spec：
 *   { primitive, params, position, rotation, scale, color, roughness, metalness,
 *     creaseAngle, doubleSided, castShadow, label }
 *   或 { naiwa: true, exportId, material, position, label }（奶蛙，异步载入）
 * position 是物体底面中心的位置，rotation 是欧拉角（弧度，XYZ）。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const THREE = root.THREE;
  const Gen = MR.MeshGen, MeshData = MR.MeshData;

  const BUNNY_YAW = 100 * Math.PI / 180;   // 兔子朝向（绕 Y 轴）：原始模型头朝 -X，转到大致面向默认相机

  /** 平移 + 欧拉角旋转（XYZ 顺序）+ 等比缩放 */
  function xform(mesh, pos, rot, scale) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ'));
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(pos[0], pos[1], pos[2]), q, new THREE.Vector3(scale, scale, scale));
    return MeshData.transformed(mesh, m.elements);
  }

  /** 先旋转 / 缩放，再把包围盒底面放到 y、水平中心放到 (x, z) */
  function rest(mesh, x, y, z, rot, scale) {
    const turned = xform(mesh, [0, 0, 0], rot || [0, 0, 0], scale === undefined ? 1 : scale);
    const b = MeshData.bounds(turned);
    return xform(turned, [x - b.center[0], y - b.min[1], z - b.center[2]], [0, 0, 0], 1);
  }

  /** 摆正并缩放到指定高度：底面落在 y = 0，水平居中 */
  function normalize(mesh, height, yaw) {
    const s = height / (MeshData.bounds(mesh).size[1] || 1);
    return rest(mesh, 0, 0, 0, [0, yaw || 0, 0], s);
  }

  function P(key, label, min, max, step, value) {
    return { key: key, label: label, min: min, max: max, step: step, value: value };
  }

  /* ---------- 可调尺寸的形体 ---------- */

  const PRIMS = {
    sphere: {
      label: '球体', color: 0xe8e2d6, roughness: 0.45, creaseAngle: 180,
      params: [P('radius', '半径', 0.1, 5, 0.05, 0.9)],
      mesh: function (v) { return rest(Gen.sphere({ radius: v.radius, segments: 256, rings: 128 }), 0, 0, 0); }
    },
    torus: {
      label: '圆环', color: 0x2f8f83, roughness: 0.45, creaseAngle: 180,
      params: [P('radius', '半径', 0.2, 4, 0.05, 1), P('tube', '管径', 0.05, 1.5, 0.01, 0.35)],
      mesh: function (v) { return rest(Gen.torus({ radius: v.radius, tube: v.tube, tubularSegments: 128, radialSegments: 48 }), 0, 0, 0); }
    },
    box: {
      label: '立方体', color: 0x4f6fa8, roughness: 0.55, creaseAngle: 30,
      params: [P('width', '长 X', 0.1, 30, 0.05, 1), P('height', '高 Y', 0.1, 30, 0.05, 1), P('depth', '宽 Z', 0.1, 30, 0.05, 1)],
      mesh: function (v) { return rest(Gen.box({ width: v.width, height: v.height, depth: v.depth }), 0, 0, 0); }
    },
    roundedBox: {
      label: '圆角立方体', color: 0x4f6fa8, roughness: 0.5, creaseAngle: 180,
      params: [P('width', '长 X', 0.1, 10, 0.05, 1), P('height', '高 Y', 0.1, 10, 0.05, 1), P('depth', '宽 Z', 0.1, 10, 0.05, 1),
        P('radius', '圆角', 0, 0.5, 0.01, 0.15)],
      mesh: function (v) {
        return rest(Gen.roundedBox({ width: v.width, height: v.height, depth: v.depth, radius: v.radius }), 0, 0, 0);
      }
    },
    cylinder: {
      label: '圆柱', color: 0xcfd3d9, roughness: 0.55, creaseAngle: 40,
      params: [P('radius', '半径', 0.1, 5, 0.05, 0.6), P('height', '高', 0.1, 10, 0.05, 1.2)],
      mesh: function (v) {
        return rest(Gen.lathe({ segments: 96, profile: [[0, 0], [v.radius, 0], [v.radius, v.height], [0, v.height]] }), 0, 0, 0);
      }
    },
    cone: {
      label: '圆锥', color: 0xd98c5f, roughness: 0.55, creaseAngle: 40,
      params: [P('radius', '半径', 0.1, 5, 0.05, 0.7), P('height', '高', 0.1, 10, 0.05, 1.4)],
      mesh: function (v) {
        return rest(Gen.lathe({ segments: 96, profile: [[0, 0], [v.radius, 0], [0, v.height]] }), 0, 0, 0);
      }
    },
    wall: {
      label: '墙', color: 0xcfd3d9, roughness: 0.9, creaseAngle: 0,
      // 竖直的矩形，底边在 y = 0，朝 +Z；单面渲染，从背面看是透明的（方便从外面看房间里）
      params: [P('width', '长', 0.2, 30, 0.1, 3), P('height', '高', 0.2, 20, 0.1, 2)],
      mesh: function (v) { return Gen.wall({ width: v.width, height: v.height }); }
    },
    knot: {
      label: '环面纽结', color: 0x2f8f83, roughness: 0.4, creaseAngle: 180,
      params: [P('radius', '大小', 0.2, 2, 0.05, 0.6)],
      mesh: function (v) { return rest(Gen.torusKnot({ radius: v.radius }), 0, 0, 0); }
    },
    amphora: {
      label: '双耳瓶', color: 0xc65b3c, roughness: 0.6, creaseAngle: 40,
      params: [P('scale', '大小', 0.2, 3, 0.05, 1)],
      mesh: function (v) { return rest(Gen.amphora(), 0, 0, 0, null, v.scale); }
    },
    gear: {
      label: '齿轮', color: 0x5a6472, roughness: 0.42, metalness: 0.55, creaseAngle: 30,
      params: [P('teeth', '齿数', 6, 24, 1, 12), P('thickness', '厚度', 0.05, 1, 0.01, 0.22), P('tipRadius', '外径', 0.2, 2, 0.01, 0.6)],
      mesh: function (v) {
        return rest(Gen.gear({ teeth: Math.round(v.teeth), thickness: v.thickness, tipRadius: v.tipRadius,
          rootRadius: v.tipRadius * 0.77, holeRadius: v.tipRadius * 0.33 }), 0, 0, 0);
      }
    },
    prism: {
      label: '扭曲星柱', color: 0xe3a83a, roughness: 0.5, creaseAngle: 30,
      params: [P('height', '高', 0.2, 5, 0.05, 1.6), P('twist', '扭曲', 0, 6.28, 0.05, Math.PI / 2), P('radius', '半径', 0.1, 2, 0.01, 0.5)],
      mesh: function (v) {
        return rest(Gen.starPrism({ height: v.height, twist: v.twist, radius: v.radius, innerRadius: v.radius * 0.52 }), 0, 0, 0);
      }
    },
    gem: {
      label: '宝石', color: 0x8b6bb0, roughness: 0.25, creaseAngle: 5,
      params: [P('scale', '大小', 0.2, 4, 0.05, 1.4)],
      mesh: function (v) { return rest(Gen.gem({ scale: v.scale }), 0, 0, 0); }
    },
    plinth: {
      label: '展台', color: 0xbfc3c9, roughness: 0.85, creaseAngle: 30,
      params: [P('radius', '半径', 0.5, 10, 0.05, 1.6), P('height', '高', 0.1, 3, 0.01, 0.5)],
      mesh: function (v) { return rest(Gen.plinth({ radius: v.radius, height: v.height }), 0, 0, 0); }
    },
    bunny: {
      label: 'Stanford Bunny', color: 0xe9e4da, roughness: 0.72, creaseAngle: 180,
      params: [P('height', '高度', 0.3, 6, 0.05, 1.9)],
      mesh: function (v) {
        const b = MR.assets.get('stanford-bunny');
        if (!b) return Gen.sphere({ radius: 0.5 });
        return rest(b, 0, 0, 0, [0, BUNNY_YAW, 0], v.height / (MeshData.bounds(b).size[1] || 1));
      }
    }
  };
  for (const id of Object.keys(PRIMS)) PRIMS[id].id = id;

  /* ---------- 场景 ---------- */

  /** 小房间：奶蛙站在展台上，四面墙（红 / 绿 / 白），房间里再放几个几何体 */
  function room() {
    const W = 9, D = 8, H = 6, PH = 0.5;
    const wall = { roughness: 0.9, castShadow: false };     // 墙不投影子，房间里面才亮
    return [
      { primitive: 'box', label: '地板', params: { width: W, height: 0.1, depth: D }, position: [0, -0.1, 0],
        color: 0xd9d6cf, roughness: 0.9, castShadow: false },
      { primitive: 'wall', label: '后墙', params: { width: W, height: H }, position: [0, 0, -D / 2], color: 0xe9e6df,
        roughness: wall.roughness, castShadow: wall.castShadow },
      { primitive: 'wall', label: '左墙', params: { width: D, height: H }, position: [-W / 2, 0, 0], rotation: [0, Math.PI / 2, 0],
        color: 0xb23a2e, roughness: wall.roughness, castShadow: wall.castShadow },
      { primitive: 'wall', label: '右墙', params: { width: D, height: H }, position: [W / 2, 0, 0], rotation: [0, -Math.PI / 2, 0],
        color: 0x4f8a4b, roughness: wall.roughness, castShadow: wall.castShadow },
      { primitive: 'wall', label: '前墙', params: { width: W, height: H }, position: [0, 0, D / 2], rotation: [0, Math.PI, 0],
        color: 0xe9e6df, roughness: wall.roughness, castShadow: wall.castShadow },
      { primitive: 'plinth', label: '展台', params: { radius: 1.6, height: PH }, position: [0, 0, 0], color: 0xbfc3c9 },
      { naiwa: true, exportId: 'export', material: 'ceramic', label: '奶蛙', position: [0, PH, 0] },
      { primitive: 'sphere', label: '球体', params: { radius: 0.75 }, position: [-2.9, 0, 2.0], color: 0xe8e2d6 },
      { primitive: 'box', label: '立方体', params: { width: 1.1, height: 1.1, depth: 1.1 }, position: [2.9, 0, 2.1],
        rotation: [0, 0.5, 0], color: 0x4f6fa8 },
      { primitive: 'torus', label: '圆环', params: { radius: 0.7, tube: 0.22 }, position: [-2.7, 0, -2.2], color: 0x2f8f83 },
      { primitive: 'cone', label: '圆锥', params: { radius: 0.7, height: 1.8 }, position: [2.8, 0, -2.3], color: 0xd98c5f },
      { primitive: 'bunny', label: 'Stanford Bunny', params: { height: 1.5 }, position: [0.3, 0, 2.9], color: 0xe9e4da }
    ];
  }

  /** 集合体：10 个物体，各自的拓扑和曲率都不同 */
  function assembly() {
    const top = 0.42, R = 0.4, r = 0.12, a = 0.5;
    return [
      { primitive: 'plinth', label: '展台', params: { radius: 3.3, height: top }, position: [0, 0, 0], color: 0xb9bec6,
        roughness: 0.85, creaseAngle: 30 },
      { primitive: 'bunny', label: 'Stanford Bunny', params: { height: 1.9 }, position: [0, top, -0.2], color: 0xe9e4da,
        roughness: 0.72, creaseAngle: 180 },
      { primitive: 'knot', label: '环面纽结', params: { radius: 0.6 }, position: [-1.75, top, 0.35], rotation: [Math.PI / 2, 0, 0],
        color: 0x2f8f83, roughness: 0.4, creaseAngle: 180 },
      { primitive: 'amphora', label: '双耳瓶', params: { scale: 1 }, position: [-2.0, top, -0.9], rotation: [0, 0.5, 0],
        color: 0xc65b3c, roughness: 0.6, creaseAngle: 40 },
      { primitive: 'prism', label: '扭曲星柱', params: { height: 1.6, twist: Math.PI / 2, radius: 0.5 }, position: [0.3, top, -2.3],
        rotation: [0, 0.3, 0], color: 0xe3a83a, roughness: 0.5, creaseAngle: 30 },
      { primitive: 'roundedBox', label: '圆角立方体', params: { width: 0.95, height: 0.95, depth: 0.95, radius: 0.14 },
        position: [1.9, top, 0.1], rotation: [0, 0.52, 0], color: 0x4f6fa8, roughness: 0.5, creaseAngle: 180 },
      { primitive: 'gem', label: '宝石', params: { scale: 1 }, position: [-1.5, top, 1.35], rotation: [0, 0.3, 0],
        color: 0x8b6bb0, roughness: 0.25, creaseAngle: 5 },
      { primitive: 'torus', label: '圆环', params: { radius: R, tube: r }, position: [1.64, top, 1.15], color: 0x3b4252,
        roughness: 0.45, creaseAngle: 180 },
      // 圆环上托着一个球：球心高度由相切条件 sqrt((a + r)² − R²) 决定
      { primitive: 'sphere', label: '球体', params: { radius: a }, position: [1.64, top + r + Math.sqrt((a + r) * (a + r) - R * R), 1.15],
        color: 0xf2efe9, roughness: 0.45, creaseAngle: 180 },
      { primitive: 'gear', label: '齿轮', params: { teeth: 12, thickness: 0.22, tipRadius: 0.6 }, position: [0, top, 2.05],
        rotation: [0, 0.2, 0], color: 0x5a6472, roughness: 0.42, metalness: 0.55, creaseAngle: 30 }
    ];
  }

  const DEFAULT_LIGHTS = { key: { azimuth: 350, elevation: 46, intensity: 2.0, ambient: 0.3 }, extra: [] };

  const STATIC = {
    room: {
      label: '小房间（奶蛙）', specs: room,
      // 默认从正前方略偏右、略俯视：相机在两面侧墙之间，左墙（红）、右墙（绿）、后墙都看得见；
      // 前墙从背面看是透明的
      view: { azimuth: 6, elevation: 24 },
      // 两盏平行光从左右前方照进去，侧墙才有颜色；环境光调高一点，墙不会太暗
      lights: {
        key: { azimuth: 320, elevation: 55, intensity: 2.0, ambient: 0.45 },
        extra: [{ type: 'directional', color: 0xffffff, intensity: 1.0, azimuth: 45, elevation: 50, castShadow: false }]
      }
    },
    assembly: { label: '集合体', specs: assembly, lights: DEFAULT_LIGHTS }
  };

  const LIST = [{ id: 'room', label: STATIC.room.label }, { id: 'assembly', label: STATIC.assembly.label }];
  for (const id of Object.keys(PRIMS)) LIST.push({ id: id, label: PRIMS[id].label });
  LIST.push({ id: 'naiwa', label: '奶蛙 Naiwa（队友导出）' });

  MR.Scenes = {
    list: LIST,
    get: function (id) {
      for (const s of LIST) if (s.id === id) return s;
      return null;
    },
    /** 形体的定义（参数表 + 生成函数）；不是形体时返回 null */
    primitive: function (id) { return PRIMS[id] || null; },
    /** 形体参数的默认值 */
    defaults: function (id) {
      const def = PRIMS[id];
      if (!def) return null;
      const v = {};
      for (const p of def.params) v[p.key] = p.value;
      return v;
    },
    /** 按参数生成网格：底面在 y = 0，水平居中 */
    build: function (id, values) {
      const def = PRIMS[id];
      if (!def) throw new Error('未知的形体: ' + id);
      const v = Object.assign(MR.Scenes.defaults(id), values || {});
      return def.mesh(v);
    },
    /** 场景的物体描述列表（room / assembly）；不是场景时返回 null */
    specs: function (id) { return STATIC[id] ? STATIC[id].specs() : null; },
    /** 场景的灯光：{ key: 主光与环境光, extra: 额外的光源 }；没有指定时用默认的 */
    lights: function (id) { return (STATIC[id] && STATIC[id].lights) || DEFAULT_LIGHTS; },
    /** 场景的默认视角 { azimuth, elevation }；没有指定时用等轴视角 */
    view: function (id) { return (STATIC[id] && STATIC[id].view) || null; },
    rest: rest,
    normalize: normalize
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
