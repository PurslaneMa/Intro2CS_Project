/*
 * naiwa.js — 读入队友的 naiwa/1 导出（manifest.json + 二进制数组）
 * 纯 JS，不依赖 three.js；浏览器和 Node 都能用。
 *
 * 导出内容（见队友 README 的“交接给渲染端”）：
 *   V       float32[N,3]  顶点坐标（右手系，Y 向上）
 *   F       uint32[M,3]   零基三角形下标
 *   Q       float32[N,3]  球面坐标（每顶点一个方向）
 *   phase   float32[N,2]  第 0 列是相位（刻线中心在整数处），第 1 列是相位梯度模
 *   meters  float32[N]    带符号高程（米）
 *   depth   float32[N]    最终向内深度，已含地形与刻线
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};

  async function sha256Hex(bytes) {
    const digest = await root.crypto.subtle.digest('SHA-256', bytes);
    const a = new Uint8Array(digest);
    let s = '';
    for (let i = 0; i < a.length; i++) s += a[i].toString(16).padStart(2, '0');
    return s;
  }

  /**
   * 按清单读入一份导出，逐个文件校验 SHA-256。
   * @param {(name: string) => Promise<ArrayBuffer>} read
   * @returns {Promise<{manifest: object, graph: object, V: Float32Array, F: Uint32Array, Q: Float32Array,
   *                    phase: Float32Array, meters: Float32Array, depth: Float32Array}>}
   */
  async function load(read) {
    const text = async (name) => new TextDecoder('utf-8').decode(await read(name));
    const manifest = JSON.parse(await text('manifest.json'));

    const graphBytes = new Uint8Array(await read(manifest.graph));
    if (await sha256Hex(graphBytes) !== manifest.graphHash) throw new Error(manifest.graph + ' 校验失败');
    const graph = JSON.parse(new TextDecoder('utf-8').decode(graphBytes));
    if (graph.version !== 'naiwa/1') throw new Error('不支持的导出版本: ' + graph.version);

    const out = { manifest: manifest, graph: graph };
    const TYPES = { '<u4': Uint32Array, '<f4': Float32Array };
    for (const id of Object.keys(manifest.buffers)) {
      const b = manifest.buffers[id];
      const bytes = new Uint8Array(await read(b.file));
      if (await sha256Hex(bytes) !== b.sha256) throw new Error(b.file + ' 校验失败');
      const T = TYPES[b.dtype];
      if (!T) throw new Error('不支持的数据类型 ' + b.dtype);
      const arr = new T(bytes.buffer, bytes.byteOffset, bytes.byteLength / T.BYTES_PER_ELEMENT);
      let expect = 1;
      for (const d of b.shape) expect *= d;
      if (arr.length !== expect) throw new Error(id + ' 长度与清单不符');
      out[id] = arr;
    }
    return out;
  }

  /** 从 URL 目录读入（需通过 http 访问，例如 /@data/export/） */
  function fromUrl(base) {
    return load(async (name) => {
      const r = await fetch(base + name);
      if (!r.ok) throw new Error(name + ' 读取失败（' + r.status + '）');
      return r.arrayBuffer();
    });
  }

  /** 从拖进来的文件读入（manifest.json、graph.json 和各个 .bin 一起拖） */
  function fromFiles(files) {
    const map = {};
    for (const f of files) map[f.name] = f;
    return load((name) => {
      if (!map[name]) throw new Error('缺少文件 ' + name);
      return map[name].arrayBuffer();
    });
  }

  /** 剖面：x = 0 在槽中心，x = 1 在槽边 */
  function profile(x, style) {
    x = Math.min(1, Math.max(0, x));
    if (style === 'V') return 1 - x;
    if (style === 'U') return 1 - x * x;
    if (style === 'cosine') return 0.5 + 0.5 * Math.cos(Math.PI * x);
    throw new Error('未知剖面 ' + style);
  }

  /** 第 i 个顶点处的刻槽深度（与队友 main.py 的 cut() 一致） */
  function grooveAt(data, i) {
    const t = data.graph.config.tool;
    const p = data.phase[2 * i], g = Math.max(data.phase[2 * i + 1], 1e-12);
    return t.depth * profile(2 * Math.abs(p - Math.round(p)) / (g * t.width), t.profile);
  }

  /**
   * 面 face、重心坐标 bary 处的值（与队友 loader.mjs 的 sample() 相同）：
   * 球面坐标先插值再归一化；相位、梯度模、深度按顶点线性插值；刻槽由插值后的相位和梯度算出。
   */
  function sample(data, face, bary) {
    const q = [0, 0, 0];
    let p = 0, g = 0, depth = 0;
    for (let j = 0; j < 3; j++) {
      const i = data.F[face * 3 + j], w = bary[j];
      q[0] += w * data.Q[3 * i]; q[1] += w * data.Q[3 * i + 1]; q[2] += w * data.Q[3 * i + 2];
      p += w * data.phase[2 * i];
      g += w * data.phase[2 * i + 1];
      depth += w * data.depth[i];
    }
    const len = Math.hypot(q[0], q[1], q[2]) || 1;
    const t = data.graph.config.tool;
    const groove = t.depth * profile(2 * Math.abs(p - Math.round(p)) / (t.width * Math.max(g, 1e-12)), t.profile);
    return { q: [q[0] / len, q[1] / len, q[2] / len], phase: p, gradient: g, groove: groove, depth: depth };
  }

  /**
   * 把逐顶点的 depth 拆成刻槽和地形两部分（depth = grooveWeight·groove + reliefDepth·(1 − height)）。
   * 几何位移只该用地形这部分；刻槽由片元着色器逐像素计算。
   */
  function splitDepth(data) {
    const N = data.depth.length, c = data.graph.config;
    const groove = new Float32Array(N), relief = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      groove[i] = grooveAt(data, i);
      relief[i] = data.depth[i] - c.grooveWeight * groove[i];
    }
    return { groove: groove, relief: relief };
  }

  MR.Naiwa = {
    load: load, fromUrl: fromUrl, fromFiles: fromFiles,
    sample: sample, grooveAt: grooveAt, splitDepth: splitDepth, profile: profile
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
