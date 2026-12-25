/*
 * 面索引、邻域、测地闭环的测试：node --test tests/mesh-pick.test.js
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

require('../src/core/mesh-data.js');
require('../src/core/mesh-gen.js');
require('../src/core/mesh-pick.js');

const MR = globalThis.MR;
const { MeshGen, MeshPick } = MR;
const TAU = Math.PI * 2;

const F = (mesh) => mesh.indices.length / 3;

/** 离给定点最近的面（按重心） */
function nearestFace(mesh, p) {
  let best = -1, bd = Infinity;
  for (let f = 0; f < F(mesh); f++) {
    const c = MeshPick.centroid(mesh, f);
    const d = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]);
    if (d < bd) { bd = d; best = f; }
  }
  return best;
}

/** 以面上的重心为种子点 */
function seed(mesh, p) {
  const f = nearestFace(mesh, p);
  return { face: f, point: MeshPick.centroid(mesh, f) };
}

test('重心：等于三个顶点的平均', () => {
  const box = MeshGen.box({ width: 2, height: 4, depth: 6 });
  for (let f = 0; f < F(box); f++) {
    const c = MeshPick.centroid(box, f);
    for (let k = 0; k < 3; k++) {
      let s = 0;
      for (let e = 0; e < 3; e++) s += box.positions[3 * box.indices[3 * f + e] + k];
      assert.ok(Math.abs(c[k] - s / 3) < 1e-6);
    }
  }
});

test('邻域：立方体一个三角形与 8 个三角形共顶点（顶点按位置合并）', () => {
  const box = MeshGen.box({});
  assert.equal(F(box), 12);
  const nb = MeshPick.neighbors(box, 0);
  // 同一个面上的另一个三角形 1 个；相邻的 4 个面各出 1～2 个三角形
  assert.equal(nb.length, 8, '正方体一个三角形与 8 个三角形共顶点');
  assert.ok(!nb.includes(0));
  assert.deepEqual(nb, nb.slice().sort((a, b) => a - b), '应按升序');
  assert.ok(nb.includes(1), '同一个面上的另一个三角形');
  assert.equal(nb.filter((n) => Math.floor(n / 2) === 0).length, 1, '自己所在的面只贡献另一个三角形');
  const all = MeshPick.neighbors(box, 0, 2);
  assert.equal(all.length, 2, 'max 参数应截断');
});

test('邻域：UV 球中间一圈的面，邻居的索引都在它附近', () => {
  const seg = 24, rings = 16;
  const sphere = MeshGen.sphere({ radius: 1, segments: seg, rings: rings });
  assert.equal(F(sphere), seg + 2 * seg * (rings - 2) + seg);
  const f = seg + 2 * seg * 5 + 8;                 // 第 5 圈、靠近中间的一个面
  const nb = MeshPick.neighbors(sphere, f);
  assert.ok(nb.length >= 8, '内部的面应与至少 8 个面共顶点，实际 ' + nb.length);
  for (const n of nb) {
    assert.ok(Math.abs(n - f) <= 2 * seg + 2, '邻居 #' + n + ' 离 #' + f + ' 太远');
  }
});

test('面上色：长度 3F；分色按 8 循环；彩虹随索引渐变', () => {
  const sphere = MeshGen.sphere({ segments: 8, rings: 6 });
  const n = F(sphere);
  const bands = MeshPick.faceColors(sphere, 'bands');
  assert.equal(bands.length, 3 * n);
  const seen = new Set();
  for (let f = 0; f < n; f++) {
    const key = bands[3 * f] + ',' + bands[3 * f + 1] + ',' + bands[3 * f + 2];
    seen.add(key);
    if (f + 8 < n) assert.deepEqual(Array.from(bands.subarray(3 * f, 3 * f + 3)), Array.from(bands.subarray(3 * (f + 8), 3 * (f + 8) + 3)));
  }
  assert.equal(seen.size, 8, '分色应正好 8 种颜色');

  const rainbow = MeshPick.faceColors(sphere, 'rainbow');
  assert.equal(rainbow.length, 3 * n);
  for (let f = 0; f + 1 < n; f++) {
    const d = Math.abs(rainbow[3 * f] - rainbow[3 * f + 3]) + Math.abs(rainbow[3 * f + 1] - rainbow[3 * f + 4]) +
      Math.abs(rainbow[3 * f + 2] - rainbow[3 * f + 5]);
    assert.ok(d < 60, '相邻面的颜色应接近，差 ' + d);
  }
});

test('闭环：球面上绕北极的三个点围出一个小区域', () => {
  const sphere = MeshGen.sphere({ radius: 1, segments: 48, rings: 24 });
  const n = F(sphere);
  const seeds = [0, 1, 2].map((k) => {
    const az = TAU * k / 3, th = Math.PI / 6;
    return seed(sphere, [Math.sin(th) * Math.cos(az), Math.cos(th), Math.sin(th) * Math.sin(az)]);
  });
  const r = MeshPick.loopRegion(sphere, seeds);
  assert.ok(r, '应能连通');
  assert.equal(r.points.length % 3, 0);
  assert.ok(r.points.length / 3 > 6, '曲线应经过若干顶点');
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(r.points[k] - r.points[r.points.length - 3 + k]) < 1e-6, '曲线应首尾相接');
  }
  for (let i = 0; i < r.points.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(r.points[i], r.points[i + 1], r.points[i + 2]) - 1) < 1e-5, '曲线上的点应在球面上');
  }
  assert.ok(r.faces.length > 0.03 * n && r.faces.length < 0.5 * n, '应取面积较小的一侧：' + r.faces.length + ' / ' + n);
  const set = new Set(r.faces);
  assert.ok(set.has(0), '北极附近的面应在区域内');
  assert.ok(!set.has(n - 1), '南极附近的面不应在区域内');
  for (const f of r.faces) {
    assert.ok(MeshPick.centroid(sphere, f)[1] > 0.75, '区域内的面都应在北极附近');
  }
});

test('闭环：圆环外侧的一个小三角形围出一小片', () => {
  const torus = MeshGen.torus({ radius: 1, tube: 0.35, tubularSegments: 48, radialSegments: 24 });
  const n = F(torus);
  const at = (u, v) => [(1 + 0.35 * Math.cos(v)) * Math.cos(u), 0.35 * Math.sin(v), (1 + 0.35 * Math.cos(v)) * Math.sin(u)];
  const r = MeshPick.loopRegion(torus, [seed(torus, at(-0.3, 0)), seed(torus, at(0.3, 0.3)), seed(torus, at(0.3, -0.3))]);
  assert.ok(r);
  assert.ok(r.faces.length > 4 && r.faces.length < 0.2 * n, '应是一小片：' + r.faces.length + ' / ' + n);
  for (const f of r.faces) {
    const c = MeshPick.centroid(torus, f);
    assert.ok(c[0] > 1.1 && Math.abs(c[1]) < 0.2 && Math.abs(c[2]) < 0.5, '区域应在外侧赤道附近');
  }
});

test('闭环：圆环上绕管身一圈的曲线不把表面分成两半，区域为空', () => {
  const torus = MeshGen.torus({ radius: 1, tube: 0.35, tubularSegments: 48, radialSegments: 24 });
  const seeds = [0, 1, 2].map((k) => {
    const v = TAU * k / 3;
    return seed(torus, [1 + 0.35 * Math.cos(v), 0.35 * Math.sin(v), 0]);
  });
  const r = MeshPick.loopRegion(torus, seeds);
  assert.ok(r, '曲线本身是连通的');
  assert.equal(r.points.length / 3, 25, '正好绕管身一圈');
  assert.equal(r.faces.length, 0, '环面上这样的曲线围不住任何面');
});

test('闭环：相距很远的三个点也能很快算完（规整网格上等长路径很多）', () => {
  const s = MeshGen.sphere({ radius: 0.75, segments: 96, rings: 48 });
  const info = MeshPick.vertexInfo(s);
  // 这三个规范顶点两两相距约 1.2（球的直径是 1.5）；之前用单精度存路径长度时这里会算不完
  const pids = [1194, 1527, 3085];
  for (const p of pids) assert.ok(p >= 0 && p < info.U);
  const t0 = Date.now();
  const r = MeshPick.loopRegion(s, pids.map((pid) => ({ pid: pid })));
  const ms = Date.now() - t0;
  assert.ok(r, '应能连通');
  assert.ok(ms < 2000, '耗时 ' + ms + ' ms');
  assert.ok(r.faces.length > 100 && r.faces.length < 0.5 * F(s), '应取面积较小的一侧：' + r.faces.length);
  assert.ok(r.points.length / 3 > 30, '曲线应经过很多顶点');
});

test('闭环：少于 3 个点时报错；不连通时返回 null', () => {
  const sphere = MeshGen.sphere({ segments: 12, rings: 8 });
  assert.throws(() => MeshPick.loopRegion(sphere, [{ face: 0, point: [0, 1, 0] }]), /至少/);
  const a = MeshGen.box({});
  const b = MeshGen.box({});
  const two = MeshDataMerge(a, b);
  const s0 = seed(two, [0, 0, 0.5]), s1 = seed(two, [5, 0, 0.5]), s2 = seed(two, [5, 0.4, 0.5]);
  assert.equal(MeshPick.loopRegion(two, [s0, s1, s2]), null, '两个不相连的立方体之间没有路径');
});

function MeshDataMerge(a, b) {
  const m = MR.MeshData.merge([a, MR.MeshData.transformed(b, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1])]);
  return m;
}
