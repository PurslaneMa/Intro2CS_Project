/*
 * mesh-io.js — 网格文件读写（OBJ / PLY / STL / JSON）
 * 纯 JS，不依赖 three.js 和 DOM。
 *
 * 读入的文件法线一律不保留：统一交给 MeshData 管线按折痕角重算。
 * UV 会保留（OBJ 的 vt、PLY 的 s/t 或 u/v）。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const MeshData = MR.MeshData;

  function toArrayBuffer(input) {
    if (input instanceof ArrayBuffer) return input;
    if (ArrayBuffer.isView(input)) {
      return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
    }
    throw new Error('需要 ArrayBuffer 或 TypedArray');
  }

  function decodeText(buffer) {
    return new TextDecoder('utf-8').decode(toArrayBuffer(buffer));
  }

  /* ------------------------------ OBJ ------------------------------ */

  function parseOBJ(text) {
    const P = [], UV = [], I = [], T = [];
    const lines = text.split(/\r?\n/);
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li].trim();
      if (line.length < 2 || line.charCodeAt(0) === 35) continue;        // 空行 / # 注释
      const c0 = line.charCodeAt(0), c1 = line.charCodeAt(1);
      if (c0 === 118 && (c1 === 32 || c1 === 9)) {                      // v x y z
        const t = line.split(/\s+/);
        if (t.length < 4) throw new Error('OBJ 第 ' + (li + 1) + ' 行：顶点格式不对');
        P.push(+t[1], +t[2], +t[3]);
      } else if (c0 === 118 && c1 === 116 && (line.charCodeAt(2) === 32 || line.charCodeAt(2) === 9)) {
        const t = line.split(/\s+/);                                     // vt u v
        if (t.length < 3) throw new Error('OBJ 第 ' + (li + 1) + ' 行：vt 格式不对');
        UV.push(+t[1], +t[2]);
      } else if (c0 === 102 && (c1 === 32 || c1 === 9)) {                // f v/vt/vn …
        const t = line.split(/\s+/);
        const np = P.length / 3, nt = UV.length / 2;
        const vi = [], ti = [];
        for (let k = 1; k < t.length; k++) {
          if (!t[k]) continue;
          const parts = t[k].split('/');
          let v = parseInt(parts[0], 10);
          if (!(v > 0 || v < 0)) throw new Error('OBJ 第 ' + (li + 1) + ' 行：顶点下标无效');
          v = v > 0 ? v - 1 : np + v;                                    // 负下标相对当前末尾
          let tv = -1;
          if (parts.length > 1 && parts[1] !== '') {
            tv = parseInt(parts[1], 10);
            if (!(tv > 0 || tv < 0)) throw new Error('OBJ 第 ' + (li + 1) + ' 行：vt 下标无效');
            tv = tv > 0 ? tv - 1 : nt + tv;
          }
          vi.push(v); ti.push(tv);
        }
        for (let k = 1; k + 1 < vi.length; k++) {                        // 多边形 → 扇形三角化
          I.push(vi[0], vi[k], vi[k + 1]);
          T.push(ti[0], ti[k], ti[k + 1]);
        }
      }
      // 其余（vn、o、g、s、usemtl、mtllib…）忽略
    }
    if (P.length === 0) throw new Error('OBJ: 没有顶点');

    const nt = UV.length / 2;
    let allUV = T.length > 0;
    for (let i = 0; i < T.length && allUV; i++) if (!(T[i] >= 0 && T[i] < nt)) allUV = false;
    if (!allUV) return MeshData.create({ positions: P, indices: I });

    // 把 (v, vt) 组合去重成紧凑顶点表
    const map = new Map();
    const remap = new Uint32Array(I.length);
    const outP = [], outUV = [];
    for (let i = 0; i < I.length; i++) {
      const key = I[i] * nt + T[i];
      let n = map.get(key);
      if (n === undefined) {
        n = outP.length / 3;
        map.set(key, n);
        outP.push(P[3 * I[i]], P[3 * I[i] + 1], P[3 * I[i] + 2]);
        outUV.push(UV[2 * T[i]], UV[2 * T[i] + 1]);
      }
      remap[i] = n;
    }
    return MeshData.create({ positions: outP, indices: remap, uvs: outUV });
  }

  function toOBJ(mesh, name) {
    const p = mesh.positions, uv = mesh.uvs, idx = mesh.indices;
    const lines = ['# Mesh Renderer export', 'o ' + (name || 'mesh')];
    for (let v = 0; v < p.length; v += 3) lines.push('v ' + p[v] + ' ' + p[v + 1] + ' ' + p[v + 2]);
    if (uv) for (let v = 0; v < uv.length; v += 2) lines.push('vt ' + uv[v] + ' ' + uv[v + 1]);
    for (let f = 0; f < idx.length; f += 3) {
      const a = idx[f] + 1, b = idx[f + 1] + 1, c = idx[f + 2] + 1;
      lines.push(uv ? 'f ' + a + '/' + a + ' ' + b + '/' + b + ' ' + c + '/' + c
        : 'f ' + a + ' ' + b + ' ' + c);
    }
    return lines.join('\n') + '\n';
  }

  /* ------------------------------ PLY ------------------------------ */

  const PLY_TYPES = {
    char: [1, 'getInt8'], int8: [1, 'getInt8'],
    uchar: [1, 'getUint8'], uint8: [1, 'getUint8'],
    short: [2, 'getInt16'], int16: [2, 'getInt16'],
    ushort: [2, 'getUint16'], uint16: [2, 'getUint16'],
    int: [4, 'getInt32'], int32: [4, 'getInt32'],
    uint: [4, 'getUint32'], uint32: [4, 'getUint32'],
    float: [4, 'getFloat32'], float32: [4, 'getFloat32'],
    double: [8, 'getFloat64'], float64: [8, 'getFloat64']
  };

  function parsePLY(input) {
    const buffer = toArrayBuffer(input);
    const bytes = new Uint8Array(buffer);
    const probe = new TextDecoder('ascii').decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
    const m = /end_header\r?\n/.exec(probe);
    if (!/^ply\r?\n/.test(probe) || !m) throw new Error('PLY: 文件头不完整');
    const header = probe.slice(0, m.index);
    const bodyStart = m.index + m[0].length;

    let format = null;
    const elements = [];
    for (const raw of header.split(/\r?\n/)) {
      const t = raw.trim().split(/\s+/);
      if (t[0] === 'format') format = t[1];
      else if (t[0] === 'element') elements.push({ name: t[1], count: parseInt(t[2], 10), props: [] });
      else if (t[0] === 'property' && elements.length) {
        const el = elements[elements.length - 1];
        if (t[1] === 'list') el.props.push({ list: true, countType: t[2], type: t[3], name: t[4] });
        else el.props.push({ list: false, type: t[1], name: t[2] });
      }
    }
    if (format !== 'ascii' && format !== 'binary_little_endian' && format !== 'binary_big_endian') {
      throw new Error('PLY: 不支持的格式 ' + format);
    }

    // 三种读取器：标量、列表长度、列表元素
    let scalar, listCount, listItem;
    if (format === 'ascii') {
      const toks = new TextDecoder('ascii').decode(bytes.subarray(bodyStart)).split(/\s+/);
      let ti = toks[0] === '' ? 1 : 0;
      scalar = function () { return parseFloat(toks[ti++]); };
      listCount = function () { return parseInt(toks[ti++], 10); };
      listItem = scalar;
    } else {
      const dv = new DataView(buffer, bodyStart);
      const le = format === 'binary_little_endian';
      let off = 0;
      scalar = function (type) {
        const info = PLY_TYPES[type];
        if (!info) throw new Error('PLY: 未知数据类型 ' + type);
        const v = dv[info[1]](off, le);
        off += info[0];
        return v;
      };
      listCount = scalar;
      listItem = scalar;
    }

    const P = [], UV = [], I = [];
    let uvCount = 0;
    for (const el of elements) {
      for (let r = 0; r < el.count; r++) {
        if (el.name === 'vertex') {
          let x = 0, y = 0, z = 0, u = NaN, v = NaN;
          for (const p of el.props) {
            if (p.list) {
              const n = listCount(p.countType);
              for (let k = 0; k < n; k++) listItem(p.type);
              continue;
            }
            const val = scalar(p.type);
            switch (p.name) {
              case 'x': x = val; break;
              case 'y': y = val; break;
              case 'z': z = val; break;
              case 's': case 'u': case 'texture_u': u = val; break;
              case 't': case 'v': case 'texture_v': v = val; break;
            }
          }
          P.push(x, y, z);
          if (u === u && v === v) { UV.push(u, v); uvCount++; }
        } else if (el.name === 'face') {
          let poly = null;
          for (const p of el.props) {
            if (!p.list) { scalar(p.type); continue; }
            const n = listCount(p.countType);
            if (p.name === 'vertex_indices' || p.name === 'vertex_index') {
              poly = new Array(n);
              for (let k = 0; k < n; k++) poly[k] = listItem(p.type);
            } else {
              for (let k = 0; k < n; k++) listItem(p.type);
            }
          }
          if (poly) for (let k = 1; k + 1 < poly.length; k++) I.push(poly[0], poly[k], poly[k + 1]);
        } else {
          for (const p of el.props) {
            if (p.list) {
              const n = listCount(p.countType);
              for (let k = 0; k < n; k++) listItem(p.type);
            } else scalar(p.type);
          }
        }
      }
    }
    if (P.length === 0) throw new Error('PLY: 没有顶点');
    const hasUV = uvCount === P.length / 3;
    return MeshData.create(hasUV ? { positions: P, indices: I, uvs: UV } : { positions: P, indices: I });
  }

  function toPLY(mesh) {
    const p = mesh.positions, uv = mesh.uvs, idx = mesh.indices;
    const lines = ['ply', 'format ascii 1.0', 'element vertex ' + p.length / 3,
      'property float x', 'property float y', 'property float z'];
    if (uv) lines.push('property float s', 'property float t');
    lines.push('element face ' + idx.length / 3, 'property list uchar int vertex_indices', 'end_header');
    for (let v = 0; v < p.length; v += 3) {
      lines.push(p[v] + ' ' + p[v + 1] + ' ' + p[v + 2] + (uv ? ' ' + uv[2 * v / 3] + ' ' + uv[2 * v / 3 + 1] : ''));
    }
    for (let f = 0; f < idx.length; f += 3) lines.push('3 ' + idx[f] + ' ' + idx[f + 1] + ' ' + idx[f + 2]);
    return lines.join('\n') + '\n';
  }

  /* ------------------------------ STL ------------------------------ */

  function parseSTL(input) {
    const buffer = toArrayBuffer(input);
    const bytes = new Uint8Array(buffer);
    const head = new TextDecoder('ascii').decode(bytes.subarray(0, Math.min(bytes.length, 512)));
    const looksText = /^\s*solid\b/.test(head) && head.indexOf('\0') < 0;

    if (!looksText) {
      if (bytes.length < 84) throw new Error('STL: 文件太短');
      const dv = new DataView(buffer);
      const n = Math.min(dv.getUint32(80, true), Math.floor((bytes.length - 84) / 50));
      const pos = new Float32Array(n * 9);
      let off = 84;
      for (let t = 0; t < n; t++) {
        off += 12;                                                      // 面法线，不用
        for (let k = 0; k < 9; k++) { pos[t * 9 + k] = dv.getFloat32(off, true); off += 4; }
        off += 2;                                                       // 属性字节
      }
      if (n === 0) throw new Error('STL: 没有三角形');
      const idx = new Uint32Array(n * 3);
      for (let i = 0; i < idx.length; i++) idx[i] = i;
      return MeshData.create({ positions: pos, indices: idx });
    }

    const P = [];
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    const text = new TextDecoder('ascii').decode(bytes);
    let m;
    while ((m = re.exec(text))) {
      P.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
    }
    if (P.length === 0) throw new Error('STL: 没有三角形');
    const idx = new Uint32Array(P.length / 3);
    for (let i = 0; i < idx.length; i++) idx[i] = i;
    return MeshData.create({ positions: P, indices: idx });
  }

  /* ------------------------------ JSON ----------------------------- */

  /** 数组可以是普通 JSON 数组，也可以是 { b64: "...", dtype: "float32" | "uint32" }。
   *  键名：positions / indices（或 vertices / faces），可选 uvs、normals。 */
  function decodeArray(v, Type, defaultDtype) {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.b64 === 'string') {
      const dtype = v.dtype || defaultDtype;
      if (dtype !== defaultDtype) throw new Error('JSON: dtype 应为 ' + defaultDtype + '，实际为 ' + dtype);
      const bin = atob(v.b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Type(bytes.buffer, 0, bytes.length / Type.BYTES_PER_ELEMENT);
    }
    // 允许按行嵌套：[[x, y, z], …]、[[a, b, c], …]（对接方的网格文件就是这样写的）
    if (Array.isArray(v) && Array.isArray(v[0])) return new Type(v.flat());
    return v;
  }

  function parseJSON(text) {
    const o = JSON.parse(text);
    // 对接方（Engrave 2.0）的网格文件用 vertices / faces 命名，这里一并接受
    const positions = o && (o.positions || o.vertices);
    const indices = o && (o.indices || o.faces);
    if (!positions) throw new Error('JSON: 缺少 positions（或 vertices）');
    return MeshData.create({
      positions: decodeArray(positions, Float32Array, 'float32'),
      indices: indices ? decodeArray(indices, Uint32Array, 'uint32') : undefined,
      uvs: o.uvs ? decodeArray(o.uvs, Float32Array, 'float32') : undefined,
      normals: o.normals ? decodeArray(o.normals, Float32Array, 'float32') : undefined
    });
  }

  /* ------------------------------ 分派 ----------------------------- */

  /**
   * 按文件名扩展名解析网格文件。
   * @param {ArrayBuffer|ArrayBufferView} buffer
   * @param {string} filename  用于选择解析器（.obj / .ply / .stl / .json）
   * @returns {object} MeshData
   */
  function parse(buffer, filename) {
    const ext = String(filename || '').toLowerCase().split('.').pop();
    if (ext === 'obj') return parseOBJ(decodeText(buffer));
    if (ext === 'ply') return parsePLY(buffer);
    if (ext === 'stl') return parseSTL(buffer);
    if (ext === 'json') return parseJSON(decodeText(buffer));

    // 扩展名不认识：看内容猜
    const head = new TextDecoder('ascii').decode(new Uint8Array(toArrayBuffer(buffer)).subarray(0, 256));
    if (/^\s*\{/.test(head)) return parseJSON(decodeText(buffer));
    if (/^ply\r?\n/.test(head)) return parsePLY(buffer);
    if (/^\s*(?:#|v\s|o\s|mtllib|usemtl)/.test(head)) return parseOBJ(decodeText(buffer));
    if (/^\s*solid\b/.test(head) || head.indexOf('\0') >= 0) return parseSTL(buffer);
    throw new Error('无法识别的网格文件格式');
  }

  MR.MeshIO = {
    parse: parse,
    parseOBJ: parseOBJ, parsePLY: parsePLY, parseSTL: parseSTL, parseJSON: parseJSON,
    toOBJ: toOBJ, toPLY: toPLY
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
