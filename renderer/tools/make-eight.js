#!/usr/bin/env node
/*
 * 生成 eight.json：八个奶蛙并排，背后一面墙，脚下铺一面放平的墙当地板，
 * 每个奶蛙一种“材质 × 线条外观”的组合。
 *
 *   node tools/make-eight.js [输出路径，默认 ../scenes/eight.json] [--full]
 *
 * 默认用内置的简化版奶蛙（每个约 31 万个三角形）。八个完整版（各 223 万）很重，
 * 机器吃得消时加 --full 换成完整版。
 * 材质预设和线条外观的默认值取自 src/core/looks.js，和界面里用的是同一份。
 */
'use strict';
const fs = require('fs');
const path = require('path');

require('../src/core/looks.js');
const MR = globalThis.MR;

const renderer = path.resolve(__dirname, '..');
const project = path.resolve(renderer, '..');
const args = process.argv.slice(2);
const FULL = args.indexOf('--full') >= 0;
const output = path.resolve(args.find(function (a) { return a.indexOf('--') !== 0; }) || path.join(renderer, 'scenes', 'eight.json'));

/** 奶蛙的局部包围盒（优先读内置简化版，没有就读队友的 export/V.bin） */
function naiwaBounds() {
  let buf = null;
  const lite = path.join(renderer, 'assets', 'naiwa', 'naiwa-lite-export.js');
  if (fs.existsSync(lite)) {
    const m = /V: \{[^}]*"b64": "([^"]+)"/.exec(fs.readFileSync(lite, 'utf8'));
    if (m) buf = Buffer.from(m[1], 'base64');
  }
  if (!buf) {
    const full = path.join(project, 'export', 'V.bin');
    if (fs.existsSync(full)) buf = fs.readFileSync(full);
  }
  if (!buf) throw new Error('找不到奶蛙的顶点数据（内置简化版或队友的 export/V.bin）');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const V = new Float32Array(ab);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < V.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = V[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min: min, max: max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] };
}

const S = 0.45;                 // 每个奶蛙的缩放
const SPACING = 1.25;           // 相邻两个奶蛙中心的间距
const b = naiwaBounds();
const W = b.size[0] * S, H = b.size[1] * S, D = b.size[2] * S;
const ROW = 7 * SPACING + W;    // 一排的总宽度
const round1 = function (v) { return Math.ceil(v * 10) / 10; };
const WALL_W = round1(ROW + 1.6), WALL_H = round1(H + 1.0), FLOOR_D = round1(D + 1.8);

// 八个组合：材质各不相同，外观尽量各不相同。mat 改材质纹理的两种颜色，lookP 改外观的参数
const COMBOS = [
  { material: 'ceramic', look: 'engrave' },                                              // 黄色陶瓷 + 雕刻
  { material: 'bronze', look: 'engrave' },                                               // 青铜 + 雕刻
  { material: 'black', look: 'metal' },                                                  // 黑釉 + 金属描线
  { material: 'plaster', look: 'band' },                                                 // 石膏 + 平滑色带
  { material: 'wood', look: 'glow', lookP: [0.8, 1, 0.6, 0] },                           // 木纹 + 自发光
  { material: 'marble', look: 'aurora', mat: { a: 0x23272e, b: 0xd9d4c8 }, lookP: [0.9, 1.5, 14, 0.5] },   // 深色大理石 + 极光
  { material: 'glaze', look: 'gem', mat: { a: 0x8fbfb0, b: 0x3d342c } },                 // 青瓷釉面 + 宝石镶嵌
  { material: 'earth', look: 'engrave' }                                                 // 地球 + 雕刻
];

const EMPTY_MAT = { a: 0xffffff, b: 0x000000, p: [1, 1, 0.5, 0.05] };
const RENDER = { density: 1, width: 1, depth: 1 };

function naiwaItem(i, c) {
  const P = MR.MATERIAL_PRESETS[c.material];
  const X = (i - (COMBOS.length - 1) / 2) * SPACING;
  return {
    kind: 'naiwa', naiwa: true, exportId: 'export', lite: !FULL,
    label: '奶蛙 ' + (i + 1) + ' · ' + P.label + ' + ' + MR.LOOKS[c.look].label,
    // 位置是物体原点的位置；奶蛙的原点不在底面中心，这里换算成“底面中心在 (X, 0, 0)”
    position: [+(X - b.center[0] * S).toFixed(4), +(-b.min[1] * S).toFixed(4), +(-b.center[2] * S).toFixed(4)],
    rotation: [0, 0, 0], scale: S,
    color: P.color !== undefined ? P.color : 0xf4c430,
    roughness: P.roughness !== undefined ? P.roughness : 0.45,
    metalness: P.metalness !== undefined ? P.metalness : 0, grain: false,
    colorOverridden: false, roughnessOverridden: false, metalnessOverridden: false,
    doubleSided: false, castShadow: true, creaseAngle: 180, texture: null,
    look: c.lookP ? Object.assign(MR.lookDefaults(c.look), { p: c.lookP }) : MR.lookDefaults(c.look), render: RENDER,
    matMode: P.mode || '', mat: P.mode ? Object.assign({ a: P.a, b: P.b, p: P.p.slice() }, c.mat || {}) : EMPTY_MAT,
    material: c.material, pool: [], polys: [], blocks: null
  };
}

function wallItem(label, params, position, rotation, color) {
  return {
    kind: 'primitive', label: label, primitive: 'wall', params: params,
    position: position, rotation: rotation, scale: 1,
    color: color, roughness: 0.9, metalness: 0, grain: false,
    colorOverridden: false, roughnessOverridden: false, metalnessOverridden: false,
    doubleSided: false, castShadow: false, creaseAngle: 0, texture: null,
    look: MR.lookDefaults('none'), render: RENDER, matMode: '', mat: EMPTY_MAT, material: 'custom',
    pool: [], polys: [], blocks: null
  };
}

const items = [
  // 后墙：立在奶蛙身后，朝前
  wallItem('后墙', { width: WALL_W, height: WALL_H }, [0, 0, +(-(D / 2 + 0.5)).toFixed(3)], [0, 0, 0], 0xe9e6df),
  // 地板：把墙放平（绕 X 轴转 −90°，朝上），铺在脚下
  wallItem('地板（放平的墙）', { width: WALL_W, height: FLOOR_D }, [0, 0, +(FLOOR_D / 2).toFixed(3)], [-Math.PI / 2, 0, 0], 0xd9d6cf)
].concat(COMBOS.map(function (c, i) { return naiwaItem(i, c); }));

const scene = {
  mrScene: 1, sceneId: 'eight', sceneLabel: 'eight',
  display: { shading: 'auto', creaseAngle: 40, wireframe: false, clay: false, doubleSided: false, ground: false },
  stage: {
    camera: { position: [0, +(H / 2 + 1.6).toFixed(2), +(ROW * 1.3 + 1).toFixed(2)], target: [0, +(H * 0.45).toFixed(2), 0], fov: 32 },
    light: { azimuth: 350, elevation: 46, intensity: 2.0, ambient: 0.3, shadows: true },
    lights: [{ type: 'directional', color: 0xfff4e6, intensity: 2.0, azimuth: 350, elevation: 46, position: [0, 0, 0], castShadow: true }],
    bloom: { enabled: true, strength: 0.6, radius: 0.5, threshold: 1.0 },
    animated: false
  },
  helpers: { axes: true, grid: false, gizmos: true },
  items: items
};
fs.writeFileSync(output, JSON.stringify(scene));

console.log('已写入 ' + output + (FULL ? '（完整版奶蛙）' : '（内置简化版奶蛙）'));
console.log('  奶蛙局部包围盒 ' + b.size.map(function (v) { return v.toFixed(2); }).join(' × ') + '，缩放 ' + S +
  '，一排宽 ' + ROW.toFixed(2) + '；后墙 ' + WALL_W + ' × ' + WALL_H + '，地板 ' + WALL_W + ' × ' + FLOOR_D);
COMBOS.forEach(function (c, i) {
  console.log('  奶蛙 ' + (i + 1) + '：' + MR.MATERIAL_PRESETS[c.material].label + ' + ' + MR.LOOKS[c.look].label);
});
