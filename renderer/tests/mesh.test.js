/*
 * 网格核心的测试：node --test tests/mesh.test.js
 * 覆盖 MeshData 管线、文件读写、程序化生成器、纹理槽位。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

require('../src/core/mesh-data.js');
require('../src/core/mesh-io.js');
require('../src/core/mesh-gen.js');
require('../src/core/texture-slots.js');

const MR = globalThis.MR;
const { MeshData, MeshIO, MeshGen, TextureSlots } = MR;
const TAU = Math.PI * 2;

/** 断言：封闭、可定向、无退化、朝外的流形网格 */
function expectClosed(mesh, genus, components) {
  const stats = MeshData.analyze(mesh).stats;
  assert.equal(stats.degenerate, 0, '不应有退化三角形');
  assert.equal(stats.boundaryEdges, 0, '不应有边界边');
  assert.equal(stats.nonManifoldEdges, 0, '不应有非流形边');
  assert.equal(stats.flippedEdges, 0, '相邻三角形绕向应一致');
  assert.equal(stats.closed, true);
  assert.equal(stats.orientable, true);
  assert.equal(stats.components, components === undefined ? 1 : components, '连通分量数');
  assert.equal(stats.genus, genus, '亏格');
  assert.ok(stats.volume > 0, '有向体积应为正（三角形朝外）');
  return stats;
}

function expectUVInUnitSquare(mesh) {
  assert.ok(mesh.uvs, '应带 UV');
  for (let i = 0; i < mesh.uvs.length; i++) {
    assert.ok(mesh.uvs[i] >= -1e-6 && mesh.uvs[i] <= 1 + 1e-6, 'UV 应落在 [0,1]，实际 ' + mesh.uvs[i]);
  }
}

function near(actual, expected, tol, msg) {
  assert.ok(Math.abs(actual - expected) <= tol, (msg || '') + ' 期望 ' + expected + ' ± ' + tol + '，实际 ' + actual);
}

/* ------------------------------ 生成器 ------------------------------ */

test('球：封闭、亏格 0、体积和面积接近解析值', () => {
  const r = 1.3;
  const mesh = MeshGen.sphere({ radius: r, segments: 96, rings: 48 });
  const stats = expectClosed(mesh, 0);
  near(stats.volume, 4 / 3 * Math.PI * r ** 3, 0.01 * r ** 3, '体积');
  near(stats.area, 4 * Math.PI * r ** 2, 0.01 * 4 * Math.PI * r ** 2, '面积');
  expectUVInUnitSquare(mesh);
});

test('圆环：封闭、亏格 1、体积接近解析值', () => {
  const R = 1.2, r = 0.4;
  const stats = expectClosed(MeshGen.torus({ radius: R, tube: r, tubularSegments: 128, radialSegments: 48 }), 1);
  near(stats.volume, 2 * Math.PI ** 2 * R * r * r, 0.01 * 2 * Math.PI ** 2 * R * r * r, '体积');
});

test('环面纽结：封闭、亏格 1', () => {
  expectClosed(MeshGen.torusKnot({ p: 2, q: 3, tubularSegments: 300, radialSegments: 24 }), 1);
  expectClosed(MeshGen.torusKnot({ p: 3, q: 2, tubularSegments: 300, radialSegments: 24 }), 1);
});

test('圆角立方体：封闭、亏格 0，体积介于内接球与外接立方体之间', () => {
  const mesh = MeshGen.roundedBox({ width: 2, height: 2, depth: 2, radius: 0.3 });
  const stats = expectClosed(mesh, 0);
  assert.ok(stats.volume > 6 && stats.volume < 8, '体积应在 (6, 8) 内，实际 ' + stats.volume);
  expectUVInUnitSquare(mesh);
  // 棱上的顶点应当与面网格重合（位置合并后无边界）
  assert.equal(stats.uniqueVertices < stats.vertices, true, '面与面之间应靠位置合并');
});

test('旋转体实心柱：体积 = πr²h', () => {
  const R = 0.8, H = 2.5;
  const mesh = MeshGen.lathe({ profile: [[0, 0], [R, 0], [R, H], [0, H]], segments: 128 });
  const stats = expectClosed(mesh, 0);
  near(stats.volume, Math.PI * R * R * H, 0.002 * Math.PI * R * R * H, '体积');
});

test('双耳瓶：瓶身 + 两个把手，3 个连通分量，亏格 0', () => {
  const stats = expectClosed(MeshGen.amphora(), 0, 3);
  near(stats.bounds.max[1], 2.05, 1e-6, '瓶高');
});

test('齿轮：带中心孔，亏格 1', () => {
  expectClosed(MeshGen.gear({ teeth: 12 }), 1);
  expectClosed(MeshGen.gear({ teeth: 7, holeRadius: 0.1 }), 1);
});

test('扭曲星柱、宝石、展台：封闭、亏格 0', () => {
  expectClosed(MeshGen.starPrism(), 0);
  expectClosed(MeshGen.gem(), 0);
  expectClosed(MeshGen.plinth(), 0);
});

test('开口圆管带端盖：封闭；不带端盖：有两个边界圈', () => {
  const path = (t) => [Math.cos(t * 3), t * 2, Math.sin(t * 3)];
  const capped = MeshGen.tube({ path, tube: 0.1, tubularSegments: 40, radialSegments: 12 });
  expectClosed(capped, 0);
  const open = MeshGen.tube({ path, tube: 0.1, tubularSegments: 40, radialSegments: 12, caps: false });
  const stats = MeshData.analyze(open).stats;
  assert.equal(stats.boundaryEdges, 2 * 12);
  assert.equal(stats.closed, false);
  assert.equal(stats.genus, null);
});

test('圆盘：朝上、面积为 πR²、只有一圈边界', () => {
  const R = 5;
  const mesh = MeshGen.disc({ radius: R, segments: 64, rings: 3 });
  const stats = MeshData.analyze(mesh).stats;
  near(stats.area, Math.PI * R * R, 0.005 * Math.PI * R * R, '面积');
  assert.equal(stats.boundaryEdges, 64);
  assert.equal(stats.volume, 0);
  // 朝上：面法线的 y 分量为正
  const buf = MeshData.buildRenderBuffers(mesh, { creaseAngle: 0 });
  for (let i = 1; i < buf.normals.length; i += 3) assert.ok(buf.normals[i] > 0.999);
});

/* ------------------------------ 法线 ------------------------------ */

test('平滑法线：球面上近似沿径向', () => {
  const mesh = MeshGen.sphere({ radius: 2, segments: 48, rings: 24 });
  const topo = MeshData.analyze(mesh);
  const cn = MeshData.cornerNormals(mesh, topo, 180);
  let worst = 1;
  for (let f = 0; f < topo.stats.triangles; f++) {
    for (let c = 0; c < 3; c++) {
      const v = mesh.indices[3 * f + c];
      const p = [mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]];
      const l = Math.hypot(p[0], p[1], p[2]);
      const d = (cn[9 * f + 3 * c] * p[0] + cn[9 * f + 3 * c + 1] * p[1] + cn[9 * f + 3 * c + 2] * p[2]) / l;
      worst = Math.min(worst, d);
    }
  }
  assert.ok(worst > 0.995, '最差法线与径向夹角余弦 ' + worst);
});

test('平直法线：每个三角形三个角相同，且等于面法线', () => {
  const mesh = MeshGen.starPrism({ heightSegments: 6 });
  const topo = MeshData.analyze(mesh);
  const cn = MeshData.cornerNormals(mesh, topo, 0);
  for (let f = 0; f < topo.stats.triangles; f++) {
    const o = 9 * f;
    for (let k = 0; k < 3; k++) {
      assert.equal(cn[o + k], cn[o + 3 + k]);
      assert.equal(cn[o + k], cn[o + 6 + k]);
    }
  }
});

test('折痕法线：圆角盒的平面内部保持轴向，圆角处平滑过渡', () => {
  const R = 0.4, inner = 1 - R;
  const mesh = MeshGen.roundedBox({ width: 2, height: 2, depth: 2, radius: R, flatSegments: 4, roundSegments: 6 });
  const topo = MeshData.analyze(mesh);
  const cn = MeshData.cornerNormals(mesh, topo, 40);
  let deepCorners = 0, rimCorners = 0, curvedCorners = 0;
  for (let f = 0; f < topo.stats.triangles; f++) {
    for (let c = 0; c < 3; c++) {
      const v = mesh.indices[3 * f + c];
      const p = [mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]];
      const atMax = p.map((a) => Math.abs(Math.abs(a) - 1) < 1e-6);
      const n = [cn[9 * f + 3 * c], cn[9 * f + 3 * c + 1], cn[9 * f + 3 * c + 2]];
      const axisAligned = Math.max(Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2]));
      if (atMax.filter(Boolean).length !== 1) {
        curvedCorners++;
        assert.ok(axisAligned < 0.999, '圆角上的法线不应沿坐标轴，实际 ' + n);
        continue;
      }
      const face = atMax.indexOf(true);
      // 平面内部：另外两个坐标都严格在平面范围内，邻面全是平面 → 法线严格沿轴
      if (p.every((a, k) => k === face || Math.abs(a) < inner - 1e-6)) {
        deepCorners++;
        assert.ok(axisAligned > 0.999999, '平面内部的法线应严格沿坐标轴，实际 ' + n);
      } else {
        // 平面与圆角的交界：会混入第一圈圆角面，允许轻微偏转
        rimCorners++;
        assert.ok(axisAligned > 0.99, '交界处法线应接近坐标轴，实际 ' + n);
      }
    }
  }
  assert.ok(deepCorners > 0 && rimCorners > 0 && curvedCorners > 0);
});

/* ------------------------------ 渲染缓冲 ------------------------------ */

test('渲染缓冲：逐角展开、法线为单位向量、退化三角形被丢弃', () => {
  const mesh = MeshGen.torus({ tubularSegments: 32, radialSegments: 16 });
  const buf = MeshData.buildRenderBuffers(mesh, { creaseAngle: 30 });
  assert.equal(buf.vertexCount, 3 * 32 * 16 * 2);
  assert.equal(buf.positions.length, 3 * buf.vertexCount);
  assert.equal(buf.normals.length, 3 * buf.vertexCount);
  assert.equal(buf.uvs.length, 2 * buf.vertexCount);
  for (let i = 0; i < buf.normals.length; i += 3) {
    near(Math.hypot(buf.normals[i], buf.normals[i + 1], buf.normals[i + 2]), 1, 1e-5);
  }
  // 人为加一个退化三角形（两个顶点同位置）
  const bad = MeshData.clone(mesh);
  bad.indices = new Uint32Array(bad.indices.length + 3);
  bad.indices.set(mesh.indices);
  bad.indices.set([0, 0, 1], mesh.indices.length);
  const topo = MeshData.analyze(bad);
  assert.equal(topo.stats.degenerate, 1);
  const buf2 = MeshData.buildRenderBuffers(bad, { creaseAngle: 30 });
  assert.equal(buf2.vertexCount, buf.vertexCount, '退化三角形不应进入渲染缓冲');
  assert.equal(buf2.analysis.stats.closed, true, '退化三角形不应被算成边界');
});

test('没有 UV 的网格：盒式投影兜底，UV 落在 [0,1]', () => {
  const mesh = MeshGen.sphere({ segments: 24, rings: 12 });
  mesh.uvs = null;
  const buf = MeshData.buildRenderBuffers(mesh);
  for (let i = 0; i < buf.uvs.length; i++) {
    assert.ok(buf.uvs[i] >= -1e-6 && buf.uvs[i] <= 1 + 1e-6);
  }
  // 每个三角形按面法线主轴选投影平面，UV = (坐标 − 包围盒最小值) / 最长边
  const b = MeshData.bounds(mesh);
  const s = Math.max(b.size[0], b.size[1], b.size[2]);
  const p = buf.positions;
  for (let t = 0; t < buf.vertexCount; t += 3) {
    const P = [0, 1, 2].map((k) => [p[3 * (t + k)], p[3 * (t + k) + 1], p[3 * (t + k) + 2]]);
    const u = [0, 1, 2].map((k) => P[1][k] - P[0][k]);
    const v = [0, 1, 2].map((k) => P[2][k] - P[0][k]);
    const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const axis = (Math.abs(nx) >= Math.abs(ny) && Math.abs(nx) >= Math.abs(nz)) ? 0 : (Math.abs(ny) >= Math.abs(nz) ? 1 : 2);
    const kept = axis === 0 ? [1, 2] : (axis === 1 ? [0, 2] : [0, 1]);
    for (let k = 0; k < 3; k++) {
      const q = [p[3 * (t + k)], p[3 * (t + k) + 1], p[3 * (t + k) + 2]];
      near(buf.uvs[2 * (t + k)], (q[kept[0]] - b.min[kept[0]]) / s, 1e-6);
      near(buf.uvs[2 * (t + k) + 1], (q[kept[1]] - b.min[kept[1]]) / s, 1e-6);
    }
  }
});

/* ------------------------------ 拓扑分析 ------------------------------ */

test('拓扑：单个四边形有 4 条边界边', () => {
  const mesh = MeshData.create({ positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], indices: [0, 1, 2, 0, 2, 3] });
  const s = MeshData.analyze(mesh).stats;
  assert.equal(s.edges, 5);
  assert.equal(s.boundaryEdges, 4);
  assert.equal(s.manifoldEdges, 1);
  assert.equal(s.euler, 1);
  assert.equal(s.components, 1);
  assert.equal(s.closed, false);
});

test('拓扑：重复顶点（位置相同）会被合并，绕向相反会被检出', () => {
  // 两个三角形拼成的四边形，但顶点全部重复一遍（STL 式）
  const mesh = MeshData.create({
    positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0],
    indices: [0, 1, 2, 4, 5, 6]
  });
  const s = MeshData.analyze(mesh).stats;
  assert.equal(s.vertices, 7);
  assert.equal(s.uniqueVertices, 4);
  assert.equal(s.flippedEdges, 0);
  // 把第二个三角形反过来 → 公共边的有向键重复
  mesh.indices = new Uint32Array([0, 1, 2, 4, 6, 5]);
  const s2 = MeshData.analyze(mesh).stats;
  assert.equal(s2.flippedEdges, 1);
  assert.equal(s2.orientable, false);
});

test('拓扑：三条边共用的非流形边会被检出', () => {
  const mesh = MeshData.create({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0],
    indices: [0, 1, 2, 0, 1, 3, 0, 1, 4]
  });
  const s = MeshData.analyze(mesh).stats;
  assert.equal(s.nonManifoldEdges, 1);
  assert.equal(s.orientable, false);
});

test('拓扑：未使用的顶点不计入连通分量', () => {
  const mesh = MeshData.create({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 9, 9, 9], indices: [0, 1, 2] });
  const s = MeshData.analyze(mesh).stats;
  assert.equal(s.components, 1);
  assert.equal(s.euler, 1);
});

/* ------------------------------ 变换与合并 ------------------------------ */

function mat4({ t = [0, 0, 0], s = [1, 1, 1], ry = 0 } = {}) {
  const c = Math.cos(ry), sn = Math.sin(ry);
  // 列主序：T · Ry · S
  return [c * s[0], 0, -sn * s[0], 0, 0, s[1], 0, 0, sn * s[2], 0, c * s[2], 0, t[0], t[1], t[2], 1];
}

test('变换：平移 + 缩放 + 旋转，体积按缩放比例变化', () => {
  const mesh = MeshGen.sphere({ radius: 1, segments: 48, rings: 24 });
  const v0 = MeshData.analyze(mesh).stats.volume;
  const moved = MeshData.transformed(mesh, mat4({ t: [3, 4, 5], s: [2, 2, 2], ry: 0.7 }));
  const s = MeshData.analyze(moved).stats;
  near(s.volume, v0 * 8, 1e-4 * v0 * 8);
  near(s.bounds.center[0], 3, 1e-6);
  near(s.bounds.center[1], 4, 1e-6);
  near(s.bounds.center[2], 5, 1e-6);
  assert.equal(s.genus, 0);
});

test('变换：非均匀缩放下法线按逆转置变换', () => {
  const mesh = MeshData.create({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1] });
  const out = MeshData.transformed(mesh, mat4({ s: [1, 2, 0.5] }));
  // 平面 z = 0 拉伸后法线仍是 ±z
  for (let i = 0; i < 9; i += 3) {
    near(Math.abs(out.normals[i + 2]), 1, 1e-6);
  }
});

test('变换：镜像会翻转三角形绕向，体积保持为正', () => {
  const mesh = MeshGen.sphere({ radius: 1, segments: 32, rings: 16 });
  const mirrored = MeshData.transformed(mesh, mat4({ s: [-1, 1, 1] }));
  const s = MeshData.analyze(mirrored).stats;
  assert.ok(s.volume > 0);
  assert.equal(s.flippedEdges, 0);
});

test('合并：顶点数相加、下标整体偏移、各自亏格相加', () => {
  const a = MeshGen.sphere({ segments: 16, rings: 8 });
  const b = MeshGen.torus({ tubularSegments: 16, radialSegments: 8 });
  const m = MeshData.merge([a, b]);
  assert.equal(m.positions.length, a.positions.length + b.positions.length);
  assert.equal(m.indices.length, a.indices.length + b.indices.length);
  assert.equal(m.uvs.length, a.uvs.length + b.uvs.length);
  const s = MeshData.analyze(m).stats;
  assert.equal(s.components, 2);
  assert.equal(s.genus, 1);
});

/* ------------------------------ 分块 ------------------------------ */

test('分块：连通分量', () => {
  // 两个互不相连的三角形；第 6 个顶点是第 3 个的重复（位置相同，未被引用）
  const mesh = MeshData.create({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 0, 0, 6, 0, 0, 5, 1, 0, 5, 0, 0],
    indices: [0, 1, 2, 3, 4, 5]
  });
  const c = MeshData.components(mesh);
  assert.equal(c.count, 2);
  assert.equal(c.labels[0], c.labels[1]);
  assert.equal(c.labels[0], c.labels[2]);
  assert.equal(c.labels[3], c.labels[4]);
  assert.equal(c.labels[3], c.labels[5]);
  assert.notEqual(c.labels[0], c.labels[3]);
  assert.equal(c.labels[6], c.labels[3], '位置相同的顶点归入同一块');
  // 球是连通的；合并两个球得到两块
  assert.equal(MeshData.components(MeshGen.sphere({ segments: 16, rings: 8 })).count, 1);
  assert.equal(MeshData.components(MeshData.merge([
    MeshGen.sphere({ segments: 16, rings: 8 }), MeshGen.torus({ tubularSegments: 16, radialSegments: 8 })
  ])).count, 2);
});

test('分块：高度分层', () => {
  const mesh = MeshGen.roundedBox({ width: 2, height: 2, depth: 2, radius: 0.2 });
  const labels = MeshData.bands(mesh, 1, 4);
  const b = MeshData.bounds(mesh);
  const seen = new Set();
  for (let v = 0; v < labels.length; v++) {
    assert.ok(labels[v] >= 0 && labels[v] < 4);
    const y = mesh.positions[3 * v + 1];
    assert.equal(labels[v], Math.min(3, Math.floor((y - b.min[1]) / b.size[1] * 4)));
    seen.add(labels[v]);
  }
  assert.equal(seen.size, 4);
});

test('分块：球形画笔', () => {
  const mesh = MeshGen.sphere({ radius: 1, segments: 32, rings: 16 });
  const labels = new Uint16Array(mesh.positions.length / 3);
  const n1 = MeshData.brush(mesh, [1, 0, 0], 0.3, labels, 1, false);
  assert.ok(n1 > 0);
  for (let v = 0; v < labels.length; v++) {
    const d = Math.hypot(mesh.positions[3 * v] - 1, mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]);
    assert.equal(labels[v] === 1, d <= 0.3);
  }
  const first = labels.indexOf(1);
  assert.ok(first >= 0);
  const n2 = MeshData.brush(mesh, [1, 0, 0], 0.5, labels, 2, true);      // 加选：只填未分块的
  assert.ok(n2 > 0);
  assert.equal(labels[first], 1, '已有的块不被覆盖');
  let n1After = 0, n2Count = 0;
  for (let v = 0; v < labels.length; v++) { if (labels[v] === 1) n1After++; if (labels[v] === 2) n2Count++; }
  assert.equal(n1After, n1);
  assert.equal(n2Count, n2);
});

/* ------------------------------ 文件读写 ------------------------------ */

const SAMPLE = MeshGen.sphere({ radius: 0.7, segments: 12, rings: 6 });

function expectSameMesh(a, b, label) {
  const sa = MeshData.analyze(a).stats, sb = MeshData.analyze(b).stats;
  assert.equal(sb.triangles, sa.triangles, label + '：三角形数');
  assert.equal(sb.closed, sa.closed, label + '：封闭性');
  assert.equal(sb.genus, sa.genus, label + '：亏格');
  near(sb.volume, sa.volume, 1e-5 * Math.abs(sa.volume), label + '：体积');
  near(sb.area, sa.area, 1e-5 * sa.area, label + '：面积');
}

test('OBJ：带 UV 往返一致', () => {
  const back = MeshIO.parseOBJ(MeshIO.toOBJ(SAMPLE, 'sample'));
  expectSameMesh(SAMPLE, back, 'OBJ');
  assert.ok(back.uvs, '应保留 UV');
  // 体积一致之外，UV 也要一致
  const before = MeshData.buildRenderBuffers(SAMPLE, { creaseAngle: 0 });
  const after = MeshData.buildRenderBuffers(back, { creaseAngle: 0 });
  for (let i = 0; i < before.uvs.length; i++) near(after.uvs[i], before.uvs[i], 1e-5, 'UV');
});

test('OBJ：不带 UV、负下标、多边形扇形三角化、CRLF', () => {
  const text = [
    '# comment', 'v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'v 0 1 0', 'v 0 0 1',
    'f 1 2 3 4', 'f -1 -2 -3', 'vn 0 0 1', 'vt 0 0'
  ].join('\r\n');
  const mesh = MeshIO.parseOBJ(text);
  assert.equal(mesh.positions.length, 15);
  assert.equal(mesh.indices.length, 9);
  assert.equal(mesh.uvs, null);
  assert.deepEqual(Array.from(mesh.indices.slice(0, 6)), [0, 1, 2, 0, 2, 3]);
  assert.deepEqual(Array.from(mesh.indices.slice(6)), [4, 3, 2]);
});

test('OBJ：带 vt 时按 (v, vt) 组合拆分顶点', () => {
  const text = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nvt 1 1\nf 1/1 2/2 3/3\nf 1/1 2/4 3/3\n';
  const mesh = MeshIO.parseOBJ(text);
  assert.equal(mesh.positions.length, 12, '顶点 2 在两个三角形里用了不同的 vt，应拆成两个');
  assert.equal(mesh.uvs.length, 8);
});

test('PLY：ASCII 往返一致；无 UV 的文件读入后没有 UV', () => {
  const back = MeshIO.parsePLY(new TextEncoder().encode(MeshIO.toPLY(SAMPLE)).buffer);
  expectSameMesh(SAMPLE, back, 'PLY ASCII');
  assert.ok(back.uvs);
  const plain = MeshData.clone(SAMPLE);
  plain.uvs = null;
  const back2 = MeshIO.parsePLY(new TextEncoder().encode(MeshIO.toPLY(plain)).buffer);
  expectSameMesh(plain, back2, 'PLY ASCII（无 UV）');
  assert.equal(back2.uvs, null);
});

test('PLY：二进制小端 / 大端，带额外顶点属性和无关元素', () => {
  function write(endian, withExtras) {
    const V = SAMPLE.positions.length / 3, F = SAMPLE.indices.length / 3;
    const header = ['ply', 'format binary_' + endian + '_endian 1.0', 'comment test',
      'element vertex ' + V, 'property float x', 'property float y', 'property float z',
      ...(withExtras ? ['property uchar red', 'property float confidence'] : []),
      'element face ' + F, 'property list uchar int vertex_indices',
      ...(withExtras ? ['property list uchar int other_indices'] : []),
      ...(withExtras ? ['element edge 1', 'property int v1', 'property int v2'] : []),
      'end_header\n'].join('\n');
    const hb = new TextEncoder().encode(header);
    const perV = 12 + (withExtras ? 5 : 0), perF = 13 + (withExtras ? 9 : 0);
    const body = new ArrayBuffer(V * perV + F * perF + (withExtras ? 8 : 0));
    const dv = new DataView(body);
    const le = endian === 'little';
    let o = 0;
    for (let v = 0; v < V; v++) {
      for (let k = 0; k < 3; k++) { dv.setFloat32(o, SAMPLE.positions[3 * v + k], le); o += 4; }
      if (withExtras) { dv.setUint8(o, 200); o += 1; dv.setFloat32(o, 0.5, le); o += 4; }
    }
    for (let f = 0; f < F; f++) {
      dv.setUint8(o, 3); o += 1;
      for (let k = 0; k < 3; k++) { dv.setInt32(o, SAMPLE.indices[3 * f + k], le); o += 4; }
      if (withExtras) { dv.setUint8(o, 2); o += 1; dv.setInt32(o, 0, le); o += 4; dv.setInt32(o, 1, le); o += 4; }
    }
    const out = new Uint8Array(hb.length + body.byteLength);
    out.set(hb, 0);
    out.set(new Uint8Array(body), hb.length);
    return out.buffer;
  }
  for (const endian of ['little', 'big']) {
    for (const extras of [false, true]) {
      const back = MeshIO.parsePLY(write(endian, extras));
      expectSameMesh(SAMPLE, back, 'PLY binary ' + endian + (extras ? ' +extras' : ''));
      assert.equal(back.uvs, null);
    }
  }
});

test('STL：二进制与 ASCII 往返一致（顶点重复，靠位置合并）', () => {
  const F = SAMPLE.indices.length / 3;
  const buf = new ArrayBuffer(84 + F * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, F, true);
  let o = 84;
  for (let f = 0; f < F; f++) {
    for (let k = 0; k < 3; k++) { dv.setFloat32(o, 0, true); o += 4; }
    for (let c = 0; c < 3; c++) {
      const v = SAMPLE.indices[3 * f + c];
      for (let k = 0; k < 3; k++) { dv.setFloat32(o, SAMPLE.positions[3 * v + k], true); o += 4; }
    }
    dv.setUint16(o, 0, true); o += 2;
  }
  const bin = MeshIO.parseSTL(buf);
  expectSameMesh(SAMPLE, bin, 'STL 二进制');
  assert.equal(bin.positions.length, SAMPLE.indices.length * 3, 'STL 每个三角形 3 个独立顶点');
  assert.equal(MeshData.analyze(bin).stats.uniqueVertices, MeshData.analyze(SAMPLE).stats.uniqueVertices);

  const lines = ['solid sample'];
  for (let f = 0; f < F; f++) {
    lines.push('facet normal 0 0 0', 'outer loop');
    for (let c = 0; c < 3; c++) {
      const v = SAMPLE.indices[3 * f + c];
      lines.push('vertex ' + SAMPLE.positions[3 * v] + ' ' + SAMPLE.positions[3 * v + 1] + ' ' + SAMPLE.positions[3 * v + 2]);
    }
    lines.push('endloop', 'endfacet');
  }
  lines.push('endsolid sample');
  expectSameMesh(SAMPLE, MeshIO.parseSTL(new TextEncoder().encode(lines.join('\n')).buffer), 'STL ASCII');
});

test('JSON：普通数组与 base64 两种写法', () => {
  const plain = MeshIO.parseJSON(JSON.stringify({
    positions: Array.from(SAMPLE.positions), indices: Array.from(SAMPLE.indices), uvs: Array.from(SAMPLE.uvs)
  }));
  expectSameMesh(SAMPLE, plain, 'JSON');
  const b64 = (typed) => {
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    return Buffer.from(bytes).toString('base64');
  };
  const packed = MeshIO.parseJSON(JSON.stringify({
    positions: { b64: b64(SAMPLE.positions), dtype: 'float32' },
    indices: { b64: b64(SAMPLE.indices), dtype: 'uint32' },
    uvs: { b64: b64(SAMPLE.uvs), dtype: 'float32' }
  }));
  expectSameMesh(SAMPLE, packed, 'JSON base64');
  assert.deepEqual(Array.from(packed.uvs.slice(0, 20)), Array.from(SAMPLE.uvs.slice(0, 20)));
});

test('JSON：接受对接方的 vertices / faces 命名', () => {
  const mesh = MeshIO.parseJSON(JSON.stringify({
    vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
    faces: [[0, 1, 2]]
  }));
  assert.equal(mesh.positions.length, 9);
  assert.deepEqual(Array.from(mesh.indices), [0, 1, 2]);
  assert.equal(mesh.uvs, null);
  // 这类文件里的索引是普通数组（非 3 的倍数时也按原样交给 create 校验）
  assert.throws(() => MeshIO.parseJSON('{"faces": [[0, 1, 2]]}'), /缺少 positions/);
});

test('分派：按扩展名；扩展名不认识时按内容猜', () => {
  const obj = new TextEncoder().encode(MeshIO.toOBJ(SAMPLE)).buffer;
  const ply = new TextEncoder().encode(MeshIO.toPLY(SAMPLE)).buffer;
  const json = new TextEncoder().encode(JSON.stringify({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0] })).buffer;
  expectSameMesh(SAMPLE, MeshIO.parse(obj, 'a.obj'), 'a.obj');
  expectSameMesh(SAMPLE, MeshIO.parse(ply, 'A.PLY'), 'A.PLY');
  assert.equal(MeshIO.parse(json, 'mesh.json').indices.length, 3);
  expectSameMesh(SAMPLE, MeshIO.parse(obj, 'noext'), '无扩展名 → OBJ');
  expectSameMesh(SAMPLE, MeshIO.parse(ply, 'noext'), '无扩展名 → PLY');
  assert.equal(MeshIO.parse(json, 'noext').indices.length, 3);
  assert.throws(() => MeshIO.parse(new TextEncoder().encode('hello world').buffer, 'x.txt'), /无法识别/);
});

test('错误输入会抛出明确的中文错误', () => {
  assert.throws(() => MeshData.create({ positions: [0, 0] }), /3 的正整数倍/);
  assert.throws(() => MeshData.create({ positions: [0, 0, 0], indices: [0, 1, 2] }), /超出顶点范围/);
  assert.throws(() => MeshData.create({ positions: [0, 0, NaN] }), /不是有限数/);
  assert.throws(() => MeshData.create({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], uvs: [0, 0] }), /uvs/);
  assert.throws(() => MeshIO.parseOBJ('# nothing\n'), /没有顶点/);
  assert.throws(() => MeshIO.parsePLY(new TextEncoder().encode('ply\nformat ascii 1.0\n').buffer), /文件头不完整/);
  assert.throws(() => MeshIO.parseJSON('{"a":1}'), /缺少 positions/);
});

/* ------------------------------ 纹理槽位 ------------------------------ */

test('纹理槽位：设置 / 读取 / 清除 / 监听', () => {
  const slots = new TextureSlots();
  const events = [];
  const off = slots.onChange((name) => events.push(name));

  assert.deepEqual(slots.describe().map((s) => s.set), [false, false, false, false]);
  slots.set('height', 'pattern.png', { depth: 0.02 });
  assert.equal(slots.get('height').source, 'pattern.png');
  assert.equal(slots.get('height').options.depth, 0.02);
  assert.deepEqual(slots.describe().map((s) => s.set), [false, true, false, false]);

  slots.set('albedo', 'color.png');
  slots.clear('albedo');
  assert.equal(slots.get('albedo'), null);
  slots.clearAll();
  assert.equal(slots.get('height'), null);
  assert.deepEqual(events, ['height', 'albedo', 'albedo', '*']);

  off();
  slots.set('normal', 'n.png');
  assert.equal(events.length, 4, '取消监听后不再收到通知');

  assert.throws(() => slots.set('bogus', 'x'), /未知纹理槽位/);
  assert.throws(() => slots.clear('bogus'), /未知纹理槽位/);

  // options 必须是副本：外部改动不影响槽位
  const opts = { depth: 1 };
  slots.set('height', 'h', opts);
  opts.depth = 99;
  assert.equal(slots.get('height').options.depth, 1);
});

/* ------------------------------ 规模 ------------------------------ */

test('规模：30 万三角形的网格管线在几秒内完成', () => {
  const mesh = MeshGen.sphere({ segments: 600, rings: 250 });
  const t0 = Date.now();
  const buf = MeshData.buildRenderBuffers(mesh, { creaseAngle: 40 });
  const dt = Date.now() - t0;
  assert.equal(buf.vertexCount, 3 * 2 * 600 * 249);
  assert.equal(buf.analysis.stats.genus, 0);
  assert.ok(dt < 15000, '耗时 ' + dt + ' ms');
});
