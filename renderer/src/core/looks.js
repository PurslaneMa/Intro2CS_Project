/*
 * looks.js — 线条外观和材质预设（纯数据，不依赖 three.js；浏览器和 Node 都能用）
 *
 * 三层模型里的后两层：
 *   图案（纹理场）→ 线条外观（线长什么样）→ 本身的材质（表面是什么）
 * 界面、场景文件和生成场景的脚本都从这里取默认值，改一处就都跟着变。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};

  // 线条外观。p 里的每一项：[标签, 最小, 最大, 步长, 默认值]；colors 是默认的两种颜色
  MR.LOOKS = {
    none: { label: '无' },
    engrave: { label: '雕刻（刻槽）' },
    band: { label: '平滑色带', colors: [0xe9e2d6, 0x2f6fed], p: [['过渡', 0.02, 0.5, 0.01, 0.2], ['粗糙度', 0, 1, 0.01, 0.5]] },
    glow: { label: '自发光', colors: [0x4de3ff, 0x000000], p: [['强度', 0, 8, 0.05, 1.2], ['光晕', 0, 4, 0.05, 1], ['流速', 0, 3, 0.05, 0.6]] },
    metal: { label: '金属描线', colors: [0xd4af37, 0x000000], p: [['粗糙度', 0, 1, 0.01, 0.25], ['凸起', 0, 2, 0.05, 1]] },
    aurora: { label: '极光', colors: [0x39ff9a, 0x9a4dff], p: [['强度', 0, 8, 0.05, 1.2], ['光晕', 0, 4, 0.05, 1.5], ['丝粗细', 2, 60, 1, 14], ['流速', 0, 3, 0.05, 0.5]] },
    gem: { label: '宝石镶嵌', colors: [0xffffff, 0xd4af37], p: [['刻面大小', 2, 80, 1, 18], ['反射', 0, 6, 0.05, 2.5], ['色散', 0, 1, 0.01, 0.5]] }
  };

  /** 某种外观的默认设置：{ mode, a, b, p: [4 个数] } */
  MR.lookDefaults = function (mode) {
    const d = MR.LOOKS[mode] || MR.LOOKS.none;
    const p = [0, 0, 0, 0];
    (d.p || []).forEach(function (q, k) { p[k] = q[4]; });
    return { mode: MR.LOOKS[mode] ? mode : 'none', a: d.colors ? d.colors[0] : 0xffffff, b: d.colors ? d.colors[1] : 0x000000, p: p };
  };

  // 本身的材质。纯色预设给颜色、粗糙度、金属度；mode 开头的是逐像素的材质纹理（a、b 是两种颜色，p 是参数）
  MR.MATERIAL_PRESETS = {
    ceramic: { label: '黄色陶瓷', color: 0xf4c430, roughness: 0.45, metalness: 0 },
    bronze: { label: '青铜', color: 0xb48a55, roughness: 0.38, metalness: 0.85 },
    plaster: { label: '石膏', color: 0xd8d5cf, roughness: 0.92, metalness: 0 },
    black: { label: '黑釉（亮面黑）', color: 0x0b0b0d, roughness: 0.14, metalness: 0 },
    custom: { label: '自定义颜色' },
    wood: { label: '木纹', mode: 'wood', a: 0xc89b63, b: 0x6b4220, p: [1.0, 1.0, 0.62, 0.05] },
    marble: { label: '大理石', mode: 'marble', a: 0xf1eee8, b: 0x4a4f57, p: [1.0, 1.0, 0.35, 0.05] },
    glaze: { label: '陶瓷釉面（开片）', mode: 'glaze', a: 0xdfeee6, b: 0x6b5a48, p: [1.6, 1.0, 0.18, 0.05] },
    earth: { label: '地球（卫星影像）', naiwa: true }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
