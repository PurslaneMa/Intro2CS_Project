/*
 * 浏览器版刻线场（队友算法的 JS 实现）的测试：node --test tests/fields.test.js
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

require('../src/core/mesh-data.js');
require('../src/core/mesh-gen.js');
require('../src/core/naiwa.js');
require('../src/core/fields.js');

const { MeshGen, Fields, Naiwa } = globalThis.MR;

const sphere = MeshGen.sphere({ radius: 1, segments: 192, rings: 96 });
const N = sphere.positions.length / 3, M = sphere.indices.length / 3;
const OPTS = { spacing: 0.2, width: 0.02, depth: 0.004 };

/** 面积加权的平均梯度模（与生成时同一种算法，独立再算一遍） */
function meanGradient(data, mesh) {
  const pos = data.V, idx = data.F, n = mesh.positions.length / 3, m = mesh.indices.length / 3;
  const g = new Float32Array(n), mass = new Float32Array(n);
  for (let f = 0; f < m; f++) {
    const a = idx[3 * f], b = idx[3 * f + 1], c = idx[3 * f + 2];
    const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2];
    const vx = pos[3 * c] - pos[3 * a], vy = pos[3 * c + 1] - pos[3 * a + 1], vz = pos[3 * c + 2] - pos[3 * a + 2];
    const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const da = data.phase[2 * b] - data.phase[2 * a], dc = data.phase[2 * c] - data.phase[2 * a];
    const w = Math.hypot(da * vx - dc * ux, da * vy - dc * uy, da * vz - dc * uz);     // 梯度模 × 面积
    g[a] += w; g[b] += w; g[c] += w;
    mass[a] += area; mass[b] += area; mass[c] += area;
  }
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += g[i] / mass[i] * mass[i]; den += mass[i]; }
  return num / den;
}

test('纹理场列表：球面场和网格场都在', () => {
  const ids = Fields.list().map((f) => f.id);
  for (const id of ['waves', 'perlin', 'fbm', 'cells', 'simplex', 'gabor', 'harmonic', 'contours', 'intrinsic', 'reaction']) {
    assert.ok(ids.includes(id), '缺少 ' + id);
  }
});

for (const f of Fields.list()) {
  // 内蕴噪声和反应扩散依赖网格的邻接关系：UV 球的极点处三角形极细，图案会堆在一起，所以用规整的圆环来测
  const mesh = f.graph ? MeshGen.torus({ radius: 1, tube: 0.35, tubularSegments: 128, radialSegments: 48 }) : sphere;
  const n = mesh.positions.length / 3, m = mesh.indices.length / 3;
  test('纹理场 ' + f.id + '：相位连续、间距校准、槽深在范围内、结果可复现', () => {
    const data = Fields.generate(mesh, Object.assign({ field: f.id }, OPTS));
    assert.equal(data.graph.version, 'naiwa/1');
    assert.equal(data.phase.length, 2 * n);
    assert.equal(data.depth.length, n);
    assert.equal(data.Q.length, 3 * n);
    for (let i = 0; i < n; i++) {
      assert.ok(Number.isFinite(data.phase[2 * i]) && Number.isFinite(data.phase[2 * i + 1]), '相位和梯度应是有限数');
      assert.ok(data.phase[2 * i + 1] > 0, '梯度模应为正');
      assert.ok(data.depth[i] >= 0 && data.depth[i] <= OPTS.depth + 1e-9, '槽深应在 0 到 depth 之间');
    }
    // 相位没有取模：相邻顶点的差应该远小于半个周期，否则逐像素插值会画出错误的槽。
    // 反应扩散的场本身有陡峭的边缘（斑纹边界），相邻顶点可以差好几个周期，不查这一条。
    if (f.id !== 'reaction') {
      let maxJump = 0;
      for (let k = 0; k < mesh.indices.length; k += 3) {
        const a = mesh.indices[k], b = mesh.indices[k + 1], c = mesh.indices[k + 2];
        for (const p of [[a, b], [b, c], [c, a]]) maxJump = Math.max(maxJump, Math.abs(data.phase[2 * p[0]] - data.phase[2 * p[1]]));
      }
      assert.ok(maxJump < 0.45, '相邻顶点相位差过大：' + maxJump.toFixed(3));
    }
    // 校准后平均梯度 ≈ 1 / 间距
    const mean = meanGradient(data, mesh);
    assert.ok(mean > 0.6 / OPTS.spacing && mean < 1.3 / OPTS.spacing, '平均梯度 ' + mean.toFixed(3) + '，期望约 ' + (1 / OPTS.spacing).toFixed(3));
    // 地形部分为 0：几何不位移，刻槽全部由片元着色器画
    const split = Naiwa.splitDepth(data);
    for (let i = 0; i < n; i++) assert.ok(Math.abs(split.relief[i]) < 1e-6);
    // 同样的参数再算一次，结果逐位相同
    const again = Fields.generate(mesh, Object.assign({ field: f.id }, OPTS));
    assert.deepEqual(Array.from(again.phase.subarray(0, 200)), Array.from(data.phase.subarray(0, 200)));
    // 换一个种子，图案不同
    const other = Fields.generate(mesh, Object.assign({ field: f.id, seed: 7 }, OPTS));
    let diff = 0;
    for (let i = 0; i < 200; i++) diff += Math.abs(other.phase[2 * i] - data.phase[2 * i]);
    if (f.id !== 'contours') assert.ok(diff > 1e-3, '换种子后图案应该不同');
  });
}

test('contours：相位随高度单调递增', () => {
  const data = Fields.generate(sphere, Object.assign({ field: 'contours' }, OPTS));
  for (let i = 0; i < N; i++) {
    const h = (data.phase[2 * i] - 0.37) * data.interval;
    assert.ok(Math.abs(h - sphere.positions[3 * i + 1]) < 1e-4, '（相位 − 偏移）× 校准系数应等于高度');
  }
});

test('参数检查：间距要大于槽宽；未知的场报错', () => {
  assert.throws(() => Fields.generate(sphere, { field: 'waves', spacing: 0.01, width: 0.02 }), /间距/);
  assert.throws(() => Fields.generate(sphere, { field: 'nope' }), /未知/);
});

test('网格太大时，内蕴噪声和反应扩散给出明确提示', () => {
  const big = MeshGen.sphere({ radius: 1, segments: 1600, rings: 800 });      // 约 128 万个顶点
  assert.throws(() => Fields.generate(big, { field: 'intrinsic' }), /网格太大/);
  assert.throws(() => Fields.generate(big, { field: 'reaction' }), /网格太大/);
});

test('有边界的网格（墙）和亏格 1 的网格（圆环）也能生成', () => {
  for (const mesh of [MeshGen.wall({ width: 3, height: 2 }), MeshGen.torus({ radius: 1, tube: 0.35 })]) {
    const data = Fields.generate(mesh, { field: 'perlin', spacing: 0.15, width: 0.02 });
    const n = mesh.positions.length / 3;
    assert.equal(data.phase.length, 2 * n);
    for (let i = 0; i < 2 * n; i++) assert.ok(Number.isFinite(data.phase[i]));
  }
});
