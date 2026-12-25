/*
 * assets.js — 打包好的网格资源
 * 资源以 JS 文件形式用 <script> 引入（见 tools/pack-mesh.js），
 * 这样双击 index.html（file://）也能加载，不依赖服务器。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const store = {};

  function decode(b64, Type) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Type(bytes.buffer, 0, bytes.length / Type.BYTES_PER_ELEMENT);
  }

  MR.assets = {
    /** 登记一份资源：{ positions, indices, uvs }（base64 字符串，float32 / uint32 / float32） */
    register: function (name, data) { store[name] = data; },

    has: function (name) { return !!store[name]; },

    names: function () { return Object.keys(store); },

    /** 内置的奶蛙数据（tools/pack-naiwa.js 生成）：返回与 MR.Naiwa.load 相同结构的对象，没有则返回 null */
    getNaiwa: function (name) {
      const d = store[name];
      if (!d || !d.naiwa) return null;
      const T = { f32: Float32Array, u32: Uint32Array };
      const out = { graph: { version: 'naiwa/1', config: d.config }, manifest: { embedded: true, source: d.source || '' } };
      for (const id of ['V', 'F', 'Q', 'phase', 'meters', 'depth']) {
        const a = d.arrays[id];
        out[id] = decode(a.b64, T[a.dtype]);
      }
      return out;
    },

    /** 取出 MeshData（每次解码一份新的，可随意修改） */
    get: function (name) {
      const d = store[name];
      if (!d) return null;
      return MR.MeshData.create({
        positions: decode(d.positions, Float32Array),
        indices: decode(d.indices, Uint32Array),
        uvs: d.uvs ? decode(d.uvs, Float32Array) : undefined
      });
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
