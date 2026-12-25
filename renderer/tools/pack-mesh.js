#!/usr/bin/env node
/*
 * 把网格文件打包成可直接用 <script> 引入的 JS 资源。
 * 这样双击 index.html（file://）也能加载资源，不需要服务器。
 *
 *   node tools/pack-mesh.js <输入文件.obj|.ply|.stl|.json> <输出文件.js> [资源名]
 *
 * 生成的 JS 调用 MR.assets.register(name, { positions, indices, uvs })，
 * 页面里用 MR.assets.get(name) 取回 MeshData。
 */
'use strict';
const fs = require('fs');
const path = require('path');

require('../src/core/mesh-data.js');
require('../src/core/mesh-io.js');

const MR = globalThis.MR;
const [, , input, output, nameArg] = process.argv;
if (!input || !output) {
  console.error('用法: node tools/pack-mesh.js <输入文件> <输出文件.js> [资源名]');
  process.exit(1);
}

const mesh = MR.MeshIO.parse(fs.readFileSync(input), path.basename(input));
const stats = MR.MeshData.analyze(mesh).stats;
const name = nameArg || path.basename(input).replace(/\.[^.]+$/, '');

const b64 = function (typed) {
  return Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength).toString('base64');
};
const js = [
  '/* 由 tools/pack-mesh.js 生成，请勿手改。来源：' + path.basename(input) + ' */',
  '(function (root) {',
  "  'use strict';",
  '  const MR = root.MR = root.MR || {};',
  '  MR.assets.register(' + JSON.stringify(name) + ', {',
  '    positions: ' + JSON.stringify(b64(mesh.positions)) + ',',
  '    indices: ' + JSON.stringify(b64(mesh.indices)) + ',',
  '    uvs: ' + (mesh.uvs ? JSON.stringify(b64(mesh.uvs)) : 'null'),
  '  });',
  '})(typeof globalThis !== \'undefined\' ? globalThis : this);',
  ''
].join('\n');

fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
fs.writeFileSync(output, js);

const size = stats.bounds.size.map(function (v) { return v.toFixed(4); }).join(' × ');
console.log('已打包 ' + name + ' → ' + output);
console.log('  顶点 ' + stats.vertices + '，三角形 ' + stats.triangles +
  '，' + (stats.closed ? '封闭' : '有 ' + stats.boundaryEdges + ' 条边界边') +
  '，亏格 ' + (stats.genus === null ? '未知' : stats.genus) + '，包围盒 ' + size);
console.log('  文件大小 ' + (fs.statSync(output).size / 1024).toFixed(0) + ' KB');
