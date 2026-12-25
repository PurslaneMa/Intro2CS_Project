/*
 * 队友导出（naiwa/1）的读取测试：node --test tests/naiwa.test.js
 * 需要仓库根目录下已有 export/（或 export_waves/）；没有就跳过。
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

require('../src/core/naiwa.js');
const { Naiwa } = globalThis.MR;

const PKG = path.resolve(__dirname, '../..');
const dir = ['export', 'export_waves'].map((d) => path.join(PKG, d)).find((d) => fs.existsSync(path.join(d, 'manifest.json')));
const skip = dir ? false : '没有找到队友的 export/';
const read = (name) => fs.promises.readFile(path.join(dir, name))
  .then((b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

test('导出：清单校验通过，数组形状正确，下标在范围内', { skip }, async () => {
  const data = await Naiwa.load(read);
  const N = data.V.length / 3, M = data.F.length / 3;
  assert.equal(data.graph.version, 'naiwa/1');
  assert.equal(N, 1118935);
  assert.equal(M, 2237866);
  assert.equal(data.Q.length, 3 * N);
  assert.equal(data.phase.length, 2 * N);
  assert.equal(data.meters.length, N);
  assert.equal(data.depth.length, N);
  let maxIndex = 0;
  for (let i = 0; i < data.F.length; i++) if (data.F[i] > maxIndex) maxIndex = data.F[i];
  assert.ok(maxIndex < N, '面下标应在顶点范围内');
  assert.ok(Number.isFinite(data.V[0]) && Number.isFinite(data.depth[0]));
  assert.ok(data.graph.config.tool.width > 0 && data.graph.config.tool.depth > 0);
});

test('导出：meshHash 等于“顶点数、面数（uint32）+ V.bin + F.bin”的 SHA-256', { skip }, async () => {
  const data = await Naiwa.load(read);
  const v = new Uint8Array(await read('V.bin')), f = new Uint8Array(await read('F.bin'));
  const all = new Uint8Array(8 + v.length + f.length);
  new DataView(all.buffer).setUint32(0, v.length / 12, true);      // 顶点数 N
  new DataView(all.buffer).setUint32(4, f.length / 12, true);      // 面数 F
  all.set(v, 8); all.set(f, 8 + v.length);
  const digest = await crypto.subtle.digest('SHA-256', all);
  const hex = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  assert.equal(hex, data.manifest.meshHash);
});

test('导出：数据被改动一个字节会被校验拦下', { skip }, async () => {
  await assert.rejects(
    Naiwa.load(async (name) => {
      const buf = await read(name);
      if (name === 'depth.bin') new Uint8Array(buf)[100] ^= 1;
      return buf;
    }),
    /depth\.bin 校验失败/
  );
});

test('depth = grooveWeight·刻槽 + reliefDepth·(1 − 高度)，高度来自 meters', { skip }, async () => {
  const data = await Naiwa.load(read);
  const c = data.graph.config;
  const { groove, relief } = Naiwa.splitDepth(data);
  let worst = 0, minR = Infinity, maxR = -Infinity, maxG = 0;
  for (let i = 0; i < relief.length; i++) {
    const h = Math.min(1, Math.max(0, data.meters[i] / 5600));
    const expect = c.reliefDepth * (1 - Math.pow(h, 0.65));
    worst = Math.max(worst, Math.abs(relief[i] - expect));
    minR = Math.min(minR, relief[i]); maxR = Math.max(maxR, relief[i]);
    maxG = Math.max(maxG, groove[i]);
  }
  assert.ok(worst < 2e-6, '地形部分应等于 reliefDepth·(1 − (meters/5600)^0.65)，最大偏差 ' + worst);
  assert.ok(minR > -1e-6 && maxR < c.reliefDepth + 1e-6, '地形部分应在 [0, reliefDepth] 内');
  assert.ok(maxG <= c.tool.depth + 1e-9, '刻槽深度不应超过 tool.depth');
});

test('sample()：在顶点处与逐顶点值一致；重心坐标为 1/3 时给出三者的平均', { skip }, async () => {
  const data = await Naiwa.load(read);
  for (const face of [0, 12345, 1000000, 2237865]) {
    for (let k = 0; k < 3; k++) {
      const b = [0, 0, 0]; b[k] = 1;
      const s = Naiwa.sample(data, face, b);
      const i = data.F[face * 3 + k];
      assert.ok(Math.abs(s.phase - data.phase[2 * i]) < 1e-4);
      assert.ok(Math.abs(s.gradient - data.phase[2 * i + 1]) < 1e-4);
      assert.ok(Math.abs(s.depth - data.depth[i]) < 1e-6);
      assert.ok(Math.abs(s.groove - Naiwa.grooveAt(data, i)) < 1e-6);
      assert.ok(Math.abs(Math.hypot(s.q[0], s.q[1], s.q[2]) - 1) < 1e-6);
    }
    const mid = Naiwa.sample(data, face, [1 / 3, 1 / 3, 1 / 3]);
    const a = data.F[face * 3], b = data.F[face * 3 + 1], c = data.F[face * 3 + 2];
    assert.ok(Math.abs(mid.depth - (data.depth[a] + data.depth[b] + data.depth[c]) / 3) < 1e-6);
  }
});
