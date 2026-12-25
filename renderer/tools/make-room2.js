#!/usr/bin/env node
/*
 * 在 room.json 的基础上生成 room2.json：把原来的球换成三个叠在一起的小球，
 * 每个球一种纹理、各自分块上色（按高度分层，每个球有自己的颜色表）。
 *
 *   node tools/make-room2.js [room.json 的路径] [room2.json 的路径]
 *
 * 默认读 ../scenes/room.json、写 ../scenes/room2.json。
 * 场景文件的格式见 docs/INTERFACE.md 的“保存与恢复”。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const [, , inArg, outArg] = process.argv;
const input = path.resolve(inArg || path.join(__dirname, '..', 'scenes', 'room.json'));
const output = path.resolve(outArg || path.join(__dirname, '..', 'scenes', 'room2.json'));
const scene = JSON.parse(fs.readFileSync(input, 'utf8'));
if (scene.mrScene !== 1 || !Array.isArray(scene.items)) throw new Error('不是渲染器保存的场景文件: ' + input);

const orig = scene.items.find(function (it) { return it.primitive === 'sphere'; });
if (!orig) throw new Error('场景里没有球');

// 三个小球：半径都比原来的球小，一个压着一个叠起来
const SPHERES = [
  { label: '小球 1', radius: 0.5, sink: 0,
    texture: { field: 'waves', frequency: 3, seed: 42, spacing: 0.06, width: 0.012, depth: 0.003, profile: 'cosine' },
    bands: 3, palette: [0xe4572e, 0xffc914, 0x2e86ab] },
  { label: '小球 2', radius: 0.4, sink: 0.08,
    texture: { field: 'perlin', frequency: 3, seed: 7, spacing: 0.05, width: 0.01, depth: 0.0025, profile: 'cosine' },
    bands: 4, palette: [0x17bebb, 0x76b041, 0xa55eea, 0xf78fb3] },
  { label: '小球 3', radius: 0.3, sink: 0.06,
    texture: { field: 'gabor', frequency: 3, seed: 21, spacing: 0.04, width: 0.008, depth: 0.002, profile: 'cosine' },
    bands: 3, palette: [0x4b7bec, 0xf5a623, 0x596275] }
];

const items = [];
let y = orig.position[1];
SPHERES.forEach(function (s, k) {
  if (k > 0) y += 2 * SPHERES[k - 1].radius - s.sink;      // 压进去一点，看起来是叠在一起的
  items.push({
    kind: 'primitive', label: s.label, primitive: 'sphere', params: { radius: s.radius },
    position: [orig.position[0], +y.toFixed(4), orig.position[2]], rotation: [0, 0, 0], scale: 1,
    color: 0xe8e2d6, roughness: 0.45, metalness: 0, grain: false,
    colorOverridden: false, roughnessOverridden: false, metalnessOverridden: false,
    doubleSided: false, castShadow: true, creaseAngle: 180,
    texture: s.texture, pool: [], polys: [],
    blocks: { tool: 'bands', n: s.bands, palette: s.palette }
  });
});

scene.items.splice(scene.items.indexOf(orig), 1, ...items);
scene.sceneId = 'room2';
scene.sceneLabel = 'room2';
fs.writeFileSync(output, JSON.stringify(scene));

console.log('已写入 ' + output);
console.log('  原来的球：半径 ' + orig.params.radius + '，位置 ' + orig.position.join(', '));
items.forEach(function (it) {
  console.log('  ' + it.label + '：半径 ' + it.params.radius + '，底面 y = ' + it.position[1] + '，纹理 ' + it.texture.field +
    '，分块 ' + it.blocks.n + ' 层');
});
console.log('  物体数 ' + scene.items.length);
