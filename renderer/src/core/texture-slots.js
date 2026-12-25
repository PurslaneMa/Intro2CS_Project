/*
 * texture-slots.js — 纹理槽位（预留接口）
 *
 * 纯状态容器：只记录每个槽位当前装了什么，不碰 three.js 和 DOM，
 * 所以可以在 Node 里直接测试。渲染层（render/surface.js）监听变化，
 * 把槽位内容接到材质上。
 *
 * 槽位约定：
 *   albedo     颜色贴图（sRGB），与物体底色相乘
 *   height     高度图：1 = 原始表面，0 = 凹槽最深处；options.depth = 最大刻深（世界单位）
 *   normal     切线空间法线贴图（可选；不设时由 height 推出凹凸）
 *   roughness  粗糙度贴图，取 G 通道
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};

  const SLOTS = [
    { name: 'albedo', label: '颜色', hint: 'sRGB 颜色贴图，与物体底色相乘' },
    { name: 'height', label: '高度', hint: '1 = 原始表面，0 = 凹槽最深处；options.depth 为最大刻深（世界单位）' },
    { name: 'normal', label: '法线', hint: '切线空间法线贴图（可选；不设时由高度图推出凹凸）' },
    { name: 'roughness', label: '粗糙度', hint: '粗糙度贴图，取 G 通道' }
  ];
  const NAMES = SLOTS.map(function (s) { return s.name; });

  function TextureSlots() {
    this._slots = {};
    this._listeners = [];
    for (const n of NAMES) this._slots[n] = null;
  }

  TextureSlots.SLOTS = SLOTS;
  TextureSlots.isSlot = function (name) { return NAMES.indexOf(name) >= 0; };

  /** 取槽位当前内容：{ source, options } 或 null */
  TextureSlots.prototype.get = function (name) {
    return this._slots[name] || null;
  };

  /** 装入纹理。source 的类型见 render/surface.js 的 toTexture()。 */
  TextureSlots.prototype.set = function (name, source, options) {
    if (!TextureSlots.isSlot(name)) throw new Error('未知纹理槽位: ' + name);
    this._slots[name] = { source: source, options: Object.assign({}, options) };
    this._emit(name);
  };

  TextureSlots.prototype.clear = function (name) {
    if (!TextureSlots.isSlot(name)) throw new Error('未知纹理槽位: ' + name);
    this._slots[name] = null;
    this._emit(name);
  };

  TextureSlots.prototype.clearAll = function () {
    for (const n of NAMES) this._slots[n] = null;
    this._emit('*');
  };

  /** 监听变化：fn(变化的槽位名，'*' 表示全部)。返回取消函数。 */
  TextureSlots.prototype.onChange = function (fn) {
    const ls = this._listeners;
    ls.push(fn);
    return function () {
      const i = ls.indexOf(fn);
      if (i >= 0) ls.splice(i, 1);
    };
  };

  /** 给界面用的摘要：每个槽位是否已设置、当前参数。 */
  TextureSlots.prototype.describe = function () {
    const self = this;
    return SLOTS.map(function (s) {
      const cur = self._slots[s.name];
      return {
        name: s.name, label: s.label, hint: s.hint, set: !!cur,
        options: cur ? cur.options : null
      };
    });
  };

  TextureSlots.prototype._emit = function (name) {
    for (const fn of this._listeners.slice()) fn(name);
  };

  MR.TextureSlots = TextureSlots;
})(typeof globalThis !== 'undefined' ? globalThis : this);
