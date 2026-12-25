#!/usr/bin/env node
/*
 * 把队友的一份 naiwa/1 导出简化后打包成 JS 资源，这样双击 index.html（file://）
 * 也能看到奶蛙，不需要服务器。
 *
 *   node tools/pack-naiwa.js <导出目录> <输出文件.js> [资源名] [目标顶点数]
 *
 * 例：node tools/pack-naiwa.js ../export assets/naiwa/naiwa-lite-export.js
 *
 * 做法是顶点聚类：把顶点按边长 s 的立方体网格合并，位置和各个属性取平均，
 * 落在同一格里的三角形顶点合并后重复的面去掉。刻线仍由 phase 和梯度逐像素着色，
 * 所以简化后线条还在，只是三角形变大、线条边缘略粗。资源名默认是
 * naiwa-lite-<导出目录名>，渲染器在读不到服务器数据时按这个名字找它。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const [, , dirArg, outArg, nameArg, targetArg] = process.argv;
if (!dirArg || !outArg) {
  console.error('用法: node tools/pack-naiwa.js <导出目录> <输出文件.js> [资源名] [目标顶点数]');
  process.exit(1);
}
const dir = path.resolve(dirArg);
const target = Math.max(1000, parseInt(targetArg || '120000', 10));
const name = nameArg || ('naiwa-lite-' + path.basename(dir));

const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const graph = JSON.parse(fs.readFileSync(path.join(dir, manifest.graph), 'utf8'));
if (graph.version !== 'naiwa/1') throw new Error('不支持的导出版本: ' + graph.version);

function read(id, Type) {
  const item = manifest.buffers[id];
  const buf = fs.readFileSync(path.join(dir, item.file));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Type(ab, 0, ab.byteLength / Type.BYTES_PER_ELEMENT);
}
const V = read('V', Float32Array), F = read('F', Uint32Array), Q = read('Q', Float32Array);
const phase = read('phase', Float32Array), meters = read('meters', Float32Array), depth = read('depth', Float32Array);
const N = V.length / 3, M = F.length / 3;

// 包围盒与表面积 → 网格边长（均匀采样时，面积 / s² ≈ 顶点数）
const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < N; i++) {
  for (let k = 0; k < 3; k++) {
    const v = V[3 * i + k];
    if (v < min[k]) min[k] = v;
    if (v > max[k]) max[k] = v;
  }
}
let area = 0;
for (let f = 0; f < M; f++) {
  const a = 3 * F[3 * f], b = 3 * F[3 * f + 1], c = 3 * F[3 * f + 2];
  const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
  const vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
  area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}
const s = Math.sqrt(area / target);
const K = Math.floor(Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / s) + 2;
if (K * K * K > 2 ** 52) throw new Error('网格太细，放不下一个整数键');

// 聚类：格子键 → 规范编号，属性求和
const cell = new Map();
const pid = new Uint32Array(N);
let U = 0;
const sum = [];                       // 每个类：位置 3、Q 3、相位差、梯度、高程、深度、个数
const p0 = [];
for (let i = 0; i < N; i++) {
  const ix = Math.floor((V[3 * i] - min[0]) / s), iy = Math.floor((V[3 * i + 1] - min[1]) / s), iz = Math.floor((V[3 * i + 2] - min[2]) / s);
  const key = (ix * K + iy) * K + iz;
  let p = cell.get(key);
  if (p === undefined) {
    p = U++;
    cell.set(key, p);
    sum.push([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    p0.push(phase[2 * i]);
  }
  pid[i] = p;
  const a = sum[p];
  a[0] += V[3 * i]; a[1] += V[3 * i + 1]; a[2] += V[3 * i + 2];
  a[3] += Q[3 * i]; a[4] += Q[3 * i + 1]; a[5] += Q[3 * i + 2];
  const d = phase[2 * i] - p0[p];
  a[6] += d - Math.round(d);          // 相位差取整到 [-0.5, 0.5)，跨整数周期也不会平均错
  a[7] += phase[2 * i + 1];
  a[8] += meters[i]; a[9] += depth[i]; a[10] += 1;
}

const nV = new Float32Array(3 * U), nQ = new Float32Array(3 * U), nPhase = new Float32Array(2 * U);
const nMeters = new Float32Array(U), nDepth = new Float32Array(U);
for (let p = 0; p < U; p++) {
  const a = sum[p], n = a[10];
  for (let k = 0; k < 3; k++) { nV[3 * p + k] = a[k] / n; nQ[3 * p + k] = a[3 + k] / n; }
  nPhase[2 * p] = p0[p] + a[6] / n;
  nPhase[2 * p + 1] = a[7] / n;
  nMeters[p] = a[8] / n;
  nDepth[p] = a[9] / n;
}

// 面：合并顶点后去掉退化的和完全重复的
const seen = new Set(), faces = [];
for (let f = 0; f < M; f++) {
  const a = pid[F[3 * f]], b = pid[F[3 * f + 1]], c = pid[F[3 * f + 2]];
  if (a === b || b === c || a === c) continue;
  const lo = Math.min(a, b, c), hi = Math.max(a, b, c), mid = a + b + c - lo - hi;
  const key = (lo * U + mid) * U + hi;
  if (seen.has(key)) continue;
  seen.add(key);
  faces.push(a, b, c);
}
const nF = Uint32Array.from(faces);

const b64 = function (typed) {
  return Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength).toString('base64');
};
const arr = function (typed, dtype) { return { dtype: dtype, b64: b64(typed) }; };
const js = [
  '/* 由 tools/pack-naiwa.js 生成，请勿手改。',
  ' * 来源：' + path.basename(dir) + '/（顶点聚类简化：' + N + ' 顶点 → ' + U + '，' + M + ' 面 → ' + nF.length / 3 + '） */',
  '(function (root) {',
  "  'use strict';",
  '  const MR = root.MR = root.MR || {};',
  '  MR.assets.register(' + JSON.stringify(name) + ', {',
  '    naiwa: true,',
  '    source: ' + JSON.stringify(path.basename(dir) + '（内置简化版）') + ',',
  '    config: ' + JSON.stringify(graph.config) + ',',
  '    arrays: {',
  '      V: ' + JSON.stringify(arr(nV, 'f32')) + ',',
  '      F: ' + JSON.stringify(arr(nF, 'u32')) + ',',
  '      Q: ' + JSON.stringify(arr(nQ, 'f32')) + ',',
  '      phase: ' + JSON.stringify(arr(nPhase, 'f32')) + ',',
  '      meters: ' + JSON.stringify(arr(nMeters, 'f32')) + ',',
  '      depth: ' + JSON.stringify(arr(nDepth, 'f32')) + ',',
  '    }',
  '  });',
  '})(typeof globalThis !== \'undefined\' ? globalThis : this);',
  ''
].join('\n');

fs.mkdirSync(path.dirname(path.resolve(outArg)), { recursive: true });
fs.writeFileSync(outArg, js);

console.log('已打包 ' + name + ' → ' + outArg);
console.log('  顶点 ' + N + ' → ' + U + '，三角形 ' + M + ' → ' + nF.length / 3 + '，网格边长 ' + s.toFixed(5) +
  '，表面积 ' + area.toFixed(3));
console.log('  文件大小 ' + (fs.statSync(outArg).size / 1048576).toFixed(1) + ' MB');
