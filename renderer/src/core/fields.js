/*
 * fields.js — 队友的刻线场在浏览器里的实现，对任意三角形网格都能用（纯 JS，不依赖 three.js）
 *
 * 队友的字段（generic.py / fields.py / balanced.py）都是“单位球面上一点 q → 一个数”的函数，
 * 奶蛙用球面坐标 Q 去取值。这里对任意网格取 q = 归一化的(顶点 − 包围盒中心)，在网格上算同一个场，
 * 再按队友的 bake / calibrate / table / cut 流程换算成逐顶点的相位、梯度模和槽深：
 *   1. y = field(q)                        场值
 *   2. g = 面积加权的逐顶点梯度模           gradients()
 *   3. interval = 平均 g × spacing          校准：让刻线平均间距等于 spacing
 *   4. phase = y / interval + offset，G = clip(g / interval, 0.12·中位数, 0.84 / width)
 *   5. depth = depth × profile(2·|phase − round(phase)| / (G·width))
 * 结果的结构与 MR.Naiwa.load() 的返回值相同，可以直接交给 MR.NaiwaSurface 逐像素画刻槽。
 *
 * 内蕴噪声和反应扩散（blocks.py）只依赖网格的邻接关系，在合并重复顶点后的图上迭代。
 * 随机数用 JS 自己的发生器，所以图案和队友 Python 生成的不会逐点相同，但定义和参数含义一致。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const MeshData = MR.MeshData;
  const TAU = Math.PI * 2;

  /* ---------- 随机数 ---------- */

  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    function next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    next.gauss = function () {                      // Box–Muller
      let u = 0;
      while (u === 0) u = next();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * next());
    };
    next.unit3 = function () {
      let x, y, z, l;
      do { x = next.gauss(); y = next.gauss(); z = next.gauss(); l = Math.hypot(x, y, z); } while (l < 1e-9);
      return [x / l, y / l, z / l];
    };
    next.shuffle = function (arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1)), t = arr[i];
        arr[i] = arr[j]; arr[j] = t;
      }
      return arr;
    };
    return next;
  }

  /* ---------- Perlin 噪声（队友 noise.py 的 perlin3） ---------- */

  const tableCache = new Map();
  function perlinTable(seed, octave) {
    const key = seed + ':' + octave;
    let t = tableCache.get(key);
    if (t) return t;
    const r = makeRng(seed * 7919 + octave * 104729 + 17);
    const perm = new Uint8Array(256);
    for (let i = 0; i < 256; i++) perm[i] = i;
    r.shuffle(perm);
    const G = new Float32Array(256 * 3);
    for (let i = 0; i < 256; i++) { const u = r.unit3(); G[3 * i] = u[0]; G[3 * i + 1] = u[1]; G[3 * i + 2] = u[2]; }
    // 随机旋转：三个随机方向做 Gram–Schmidt，再取叉积保证右手系
    const a = r.unit3(), b0 = r.unit3();
    const d = a[0] * b0[0] + a[1] * b0[1] + a[2] * b0[2];
    let b = [b0[0] - d * a[0], b0[1] - d * a[1], b0[2] - d * a[2]];
    const bl = Math.hypot(b[0], b[1], b[2]) || 1;
    b = [b[0] / bl, b[1] / bl, b[2] / bl];
    const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    t = { perm: perm, G: G, R: [a, b, c], T: [r() * 256, r() * 256, r() * 256] };
    tableCache.set(key, t);
    return t;
  }

  function perlin3(x, y, z, tab) {
    const R = tab.R, T = tab.T, P = tab.perm, G = tab.G;
    const X = x * R[0][0] + y * R[0][1] + z * R[0][2] + T[0];
    const Y = x * R[1][0] + y * R[1][1] + z * R[1][2] + T[1];
    const Z = x * R[2][0] + y * R[2][1] + z * R[2][2] + T[2];
    const ix = Math.floor(X), iy = Math.floor(Y), iz = Math.floor(Z);
    const tx = X - ix, ty = Y - iy, tz = Z - iz;
    const u = tx * tx * tx * (10 + tx * (-15 + 6 * tx));
    const v = ty * ty * ty * (10 + ty * (-15 + 6 * ty));
    const w = tz * tz * tz * (10 + tz * (-15 + 6 * tz));
    const x0 = ix & 255, x1 = (ix + 1) & 255, y0 = iy & 255, y1 = (iy + 1) & 255, z0 = iz & 255, z1 = (iz + 1) & 255;
    const j00 = P[(P[x0] + y0) & 255], j01 = P[(P[x0] + y1) & 255], j10 = P[(P[x1] + y0) & 255], j11 = P[(P[x1] + y1) & 255];
    const dot = function (j, cz, dx, dy, dz) {
      const o = 3 * P[(j + cz) & 255];
      return G[o] * dx + G[o + 1] * dy + G[o + 2] * dz;
    };
    const a00 = dot(j00, z0, tx, ty, tz), a10 = dot(j10, z0, tx - 1, ty, tz);
    const a01 = dot(j01, z0, tx, ty - 1, tz), a11 = dot(j11, z0, tx - 1, ty - 1, tz);
    const b00 = dot(j00, z1, tx, ty, tz - 1), b10 = dot(j10, z1, tx - 1, ty, tz - 1);
    const b01 = dot(j01, z1, tx, ty - 1, tz - 1), b11 = dot(j11, z1, tx - 1, ty - 1, tz - 1);
    const l0 = a00 + u * (a10 - a00), l1 = a01 + u * (a11 - a01), l2 = b00 + u * (b10 - b00), l3 = b01 + u * (b11 - b01);
    const m0 = l0 + v * (l1 - l0), m1 = l2 + v * (l3 - l2);
    return m0 + w * (m1 - m0);
  }

  /* ---------- Simplex 噪声（队友 fields.py 的 simplex） ---------- */

  function simplex3(x, y, z, perm, grad) {
    const s = (x + y + z) / 3;
    const ix = Math.floor(x + s), iy = Math.floor(y + s), iz = Math.floor(z + s);
    const s2 = (ix + iy + iz) / 6;
    const ax = x - ix + s2, ay = y - iy + s2, az = z - iz + s2;
    const rx = (ay < ax ? 1 : 0) + (az < ax ? 1 : 0);
    const ry = (ax < ay ? 1 : 0) + (az < ay ? 1 : 0);
    const rz = (ax < az ? 1 : 0) + (ay < az ? 1 : 0);
    let out = 0;
    for (let j = 0; j < 4; j++) {
      const kx = rx >= 3 - j ? 1 : 0, ky = ry >= 3 - j ? 1 : 0, kz = rz >= 3 - j ? 1 : 0;
      const tx = ax - kx + j / 6, ty = ay - ky + j / 6, tz = az - kz + j / 6;
      const d = tx * tx + ty * ty + tz * tz;
      if (d >= 0.5) continue;
      const X = ix + kx, Y = iy + ky, Z = iz + kz;
      const h = perm[(X + perm[(Y + perm[((Z % 256) + 256) % 256]) & 255]) & 255];
      const w = 0.5 - d;
      out += w * w * w * w * (grad[3 * h] * tx + grad[3 * h + 1] * ty + grad[3 * h + 2] * tz);
    }
    return 64 * out;
  }

  /** 勒让德多项式 P_l(x)，l ≥ 0，|x| ≤ 1 */
  function legendre(l, x) {
    if (l === 0) return 1;
    let p0 = 1, p1 = x;
    for (let n = 2; n <= l; n++) {
      const p = ((2 * n - 1) * x * p1 - (n - 1) * p0) / n;
      p0 = p1; p1 = p;
    }
    return p1;
  }

  /* ---------- 球面上的场：make(seed, frequency) → fn(qx, qy, qz, px, py, pz) ---------- */

  const FIELDS = {
    waves: {
      label: 'waves（波纹）',
      make: function (seed, f) {
        const r = makeRng(seed), K = [];
        for (let i = 0; i < 16; i++) {
          const u = r.unit3(), s = 0.7 + 0.6 * r();
          K.push([u[0] * s, u[1] * s, u[2] * s, r() * TAU]);
        }
        const k = TAU * f;
        return function (x, y, z) {
          let s = 0;
          for (const kk of K) s += Math.cos((x * kk[0] + y * kk[1] + z * kk[2]) * k + kk[3]);
          return s / Math.sqrt(8);
        };
      }
    },
    perlin: {
      label: 'perlin',
      make: function (seed, f) {
        const tab = perlinTable(seed, 0);
        return function (x, y, z) { return perlin3(x * f, y * f, z * f, tab); };
      }
    },
    fbm: {
      label: 'fbm（分形噪声）',
      make: function (seed, f) {
        const tabs = [0, 1, 2, 3, 4].map(function (o) { return perlinTable(seed, o); });
        return function (x, y, z) {
          let s = 0, a = 1, ff = f;
          for (let o = 0; o < 5; o++) { s += a * perlin3(x * ff, y * ff, z * ff, tabs[o]); a *= 0.53; ff *= 2; }
          return s;
        };
      }
    },
    cells: {
      label: 'cells（细胞）',
      make: function (seed, f) {
        const r = makeRng(seed), n = Math.max(4, Math.round(16 * f * f)), S = new Float32Array(3 * n);
        for (let i = 0; i < n; i++) { const u = r.unit3(); S[3 * i] = u[0]; S[3 * i + 1] = u[1]; S[3 * i + 2] = u[2]; }
        return function (x, y, z) {
          let best = Infinity;
          for (let i = 0; i < n; i++) {
            const dx = x - S[3 * i], dy = y - S[3 * i + 1], dz = z - S[3 * i + 2], d = dx * dx + dy * dy + dz * dz;
            if (d < best) best = d;
          }
          return Math.sqrt(best) * f;
        };
      }
    },
    simplex: {
      label: 'simplex',
      make: function (seed, f) {
        const r = makeRng(seed), perm = new Uint8Array(256), grad = new Float32Array(256 * 3);
        for (let i = 0; i < 256; i++) { perm[i] = i; const u = r.unit3(); grad[3 * i] = u[0]; grad[3 * i + 1] = u[1]; grad[3 * i + 2] = u[2]; }
        r.shuffle(perm);
        return function (x, y, z) { return simplex3(x * f, y * f, z * f, perm, grad); };
      }
    },
    gabor: {
      label: 'gabor',
      make: function (seed, f) {
        const r = makeRng(seed), n = Math.max(16, Math.round(12 * f * f));
        const S = new Float32Array(4 * n), kl = Math.hypot(1, 0.23, 0.08);
        const kx = 1 / kl, ky = 0.23 / kl, kz = 0.08 / kl;
        for (let i = 0; i < n; i++) { const u = r.unit3(); S[4 * i] = u[0]; S[4 * i + 1] = u[1]; S[4 * i + 2] = u[2]; S[4 * i + 3] = r() * TAU; }
        return function (x, y, z) {
          let s = 0;
          for (let i = 0; i < n; i++) {
            const dx = (x - S[4 * i]) * f, dy = (y - S[4 * i + 1]) * f, dz = (z - S[4 * i + 2]) * f;
            const d = dx * dx + dy * dy + dz * dz;
            if (d >= 2.25) continue;
            const w = 1 - d / 2.25;
            s += w * w * w * Math.cos(TAU * (dx * kx + dy * ky + dz * kz) * 1.8 + S[4 * i + 3]);
          }
          return s;
        };
      }
    },
    harmonic: {
      label: 'harmonic（球谐）',
      make: function (seed, f) {
        const r = makeRng(seed), D = [];
        for (let j = 0; j < 12; j++) D.push([r.unit3(), r.gauss(), Math.max(1, Math.round(4 * f) + j % 3)]);
        return function (x, y, z) {
          let s = 0;
          for (const d of D) s += d[1] * legendre(d[2], x * d[0][0] + y * d[0][1] + z * d[0][2]);
          return s;
        };
      }
    },
    contours: {
      label: 'contours（等高线）',
      make: function () { return function (qx, qy, qz, px, py) { return py; }; }     // 直接用世界坐标的高度，线间距均匀
    }
  };

  /* ---------- 只依赖网格的场：内蕴噪声、反应扩散（队友 surface.py 的 generate） ---------- */

  const MAX_GRAPH_WORK = 150e6;       // 迭代步数 × 边数 的上限，超过就降低步数

  function graphField(mesh, kind, seed, steps, spacing) {
    const pos = mesh.positions, idx = mesh.indices, N = pos.length / 3;
    const w = MeshData.weld(mesh), pid = w.pid, U = w.U;
    const pp = new Float32Array(3 * U), seen = new Uint8Array(U);
    for (let v = 0; v < N; v++) {
      const p = pid[v];
      if (!seen[p]) { seen[p] = 1; pp[3 * p] = pos[3 * v]; pp[3 * p + 1] = pos[3 * v + 1]; pp[3 * p + 2] = pos[3 * v + 2]; }
    }
    // 邻接表（CSR）：权重 1/距离²，逐行归一化
    const start = new Uint32Array(U + 1);
    const M = idx.length / 3;
    for (let f = 0; f < M; f++) {
      const a = pid[idx[3 * f]], b = pid[idx[3 * f + 1]], c = pid[idx[3 * f + 2]];
      if (a === b || b === c || a === c) continue;
      start[a + 1] += 2; start[b + 1] += 2; start[c + 1] += 2;
    }
    for (let i = 0; i < U; i++) start[i + 1] += start[i];
    const cur = start.slice(0, U), adj = new Uint32Array(start[U]), wgt = new Float32Array(start[U]);
    const len = new Float32Array(start[U]);
    for (let f = 0; f < M; f++) {
      const a = pid[idx[3 * f]], b = pid[idx[3 * f + 1]], c = pid[idx[3 * f + 2]];
      if (a === b || b === c || a === c) continue;
      const e = [[a, b], [b, c], [c, a]];
      for (const p of e) {
        const i = p[0], j = p[1];
        const dx = pp[3 * i] - pp[3 * j], dy = pp[3 * i + 1] - pp[3 * j + 1], dz = pp[3 * i + 2] - pp[3 * j + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        const wt = 1 / Math.max(1e-20, d2), d = Math.sqrt(d2);
        adj[cur[i]] = j; wgt[cur[i]] = wt; len[cur[i]++] = d;
        adj[cur[j]] = i; wgt[cur[j]] = wt; len[cur[j]++] = d;
      }
    }
    for (let i = 0; i < U; i++) {
      let s = 0;
      for (let k = start[i]; k < start[i + 1]; k++) s += wgt[k];
      if (s > 0) for (let k = start[i]; k < start[i + 1]; k++) wgt[k] /= s;
    }
    const E = start[U];
    const perStep = kind === 'reaction' ? 2 : 1;
    const maxSteps = Math.floor(MAX_GRAPH_WORK / Math.max(1, E * perStep));
    if (maxSteps < 24) throw new Error('网格太大（' + fmt(U) + ' 个顶点），' + (kind === 'reaction' ? '反应扩散' : '内蕴噪声') +
      '要在服务器上用队友的脚本生成');
    if (kind === 'intrinsic') {
      // 扩散距离 ≈ 边长 × sqrt(步数 × 0.65)。按“特征大小 = 2.5 倍线间距”反推步数，
      // 这样图案的大小由间距决定，而不是由网格疏密决定
      let sum = 0;
      for (let k = 0; k < E; k++) sum += len[k];
      const h = sum / Math.max(1, E);
      const want = Math.round(Math.pow(2.5 * spacing / Math.max(1e-9, h), 2) / 0.65);
      steps = Math.max(8, Math.min(steps, want, maxSteps));
    } else {
      steps = Math.min(steps, maxSteps);
    }

    const walk = function (x, out) {                 // out = 归一化邻接矩阵 × x
      for (let i = 0; i < U; i++) {
        let s = 0;
        for (let k = start[i]; k < start[i + 1]; k++) s += wgt[k] * x[adj[k]];
        out[i] = s;
      }
    };
    const smooth = function (x, n, rate) {           // x ← x + rate·(walk·x − x)
      const tmp = new Float32Array(U);
      for (let s = 0; s < n; s++) {
        walk(x, tmp);
        for (let i = 0; i < U; i++) x[i] += rate * (tmp[i] - x[i]);
      }
      return x;
    };

    const r = makeRng(seed);
    let x = new Float32Array(U);
    for (let i = 0; i < U; i++) x[i] = r.gauss();
    let out;
    if (kind === 'intrinsic') {
      // 两个尺度的热扩散相减，取出一个“网格频率”带
      const a = smooth(x, Math.max(1, steps >> 2), 0.65);
      const b = Float32Array.from(a);                   // smooth 是原地迭代的，要先留一份
      out = smooth(b, steps, 0.65);
      for (let i = 0; i < U; i++) out[i] = a[i] - out[i];
    } else {
      // Gray–Scott 反应扩散
      let b = smooth(x, 8, 0.65);
      const sorted = Float32Array.from(b).sort(), thr = sorted[Math.min(U - 1, Math.floor(0.84 * U))];
      for (let i = 0; i < U; i++) b[i] = b[i] > thr ? 0.28 : 0;
      let a = new Float32Array(U);
      for (let i = 0; i < U; i++) a[i] = 1 - 2 * b[i];
      const ta = new Float32Array(U), tb = new Float32Array(U);
      for (let s = 0; s < steps; s++) {
        walk(a, ta); walk(b, tb);
        for (let i = 0; i < U; i++) {
          const ab = a[i] * b[i] * b[i];
          const na = a[i] + 0.8 * (0.8 * (ta[i] - a[i]) - ab + 0.035 * (1 - a[i]));
          const nb = b[i] + 0.8 * (0.4 * (tb[i] - b[i]) + ab - 0.097 * b[i]);
          a[i] = na; b[i] = nb;
        }
      }
      out = b;
    }
    const y = new Float32Array(N);
    for (let v = 0; v < N; v++) y[v] = out[pid[v]];
    return y;
  }

  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  const GRAPH_FIELDS = {
    intrinsic: { label: '内蕴噪声', steps: 520 },
    reaction: { label: '反应扩散', steps: 240 }
  };

  /* ---------- 生成相位表 ---------- */

  /**
   * 给一个网格生成刻线数据。
   * @param {object} mesh  { positions, indices }
   * @param {object} [options]
   *   field      'waves' | 'perlin' | 'fbm' | 'cells' | 'simplex' | 'gabor' | 'harmonic' | 'contours' | 'intrinsic' | 'reaction'
   *   frequency  频率（球面场的波数），默认 3
   *   seed       随机种子，默认 42
   *   spacing    刻线平均间距（世界单位），默认 0.085，必须大于 width
   *   width      槽宽，默认 0.015；depth 槽深，默认 0.004；profile 'cosine' | 'V' | 'U'
   * @returns {object}  与 MR.Naiwa.load() 相同结构：{ graph, manifest, V, F, Q, phase, meters, depth }
   */
  function generate(mesh, options) {
    const o = Object.assign({
      field: 'waves', frequency: 3, seed: 42, spacing: 0.085, width: 0.015, depth: 0.004, profile: 'cosine', offset: 0.37
    }, options);
    if (!(o.spacing > o.width)) throw new Error('刻线间距要大于槽宽');
    const pos = mesh.positions, idx = mesh.indices, N = pos.length / 3, M = idx.length / 3;
    const b = MeshData.bounds(mesh);
    const Q = new Float32Array(3 * N), y = new Float32Array(N);

    if (GRAPH_FIELDS[o.field]) {
      const gy = graphField(mesh, o.field, o.seed, GRAPH_FIELDS[o.field].steps, o.spacing);
      for (let i = 0; i < N; i++) {
        const x = pos[3 * i] - b.center[0], yy = pos[3 * i + 1] - b.center[1], z = pos[3 * i + 2] - b.center[2];
        const l = Math.hypot(x, yy, z) || 1;
        Q[3 * i] = x / l; Q[3 * i + 1] = yy / l; Q[3 * i + 2] = z / l;
        y[i] = gy[i];
      }
    } else {
      const def = FIELDS[o.field];
      if (!def) throw new Error('未知的纹理场 ' + o.field);
      const fn = def.make(o.seed, o.frequency);
      for (let i = 0; i < N; i++) {
        const px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
        const x = px - b.center[0], yy = py - b.center[1], z = pz - b.center[2];
        const l = Math.hypot(x, yy, z) || 1;
        const qx = x / l, qy = yy / l, qz = z / l;
        Q[3 * i] = qx; Q[3 * i + 1] = qy; Q[3 * i + 2] = qz;
        y[i] = fn(qx, qy, qz, px, py, pz);
      }
    }

    // 逐面梯度模 → 面积加权到顶点
    const acc = new Float32Array(N), mass = new Float32Array(N);
    for (let f = 0; f < M; f++) {
      const a = idx[3 * f], bb = idx[3 * f + 1], c = idx[3 * f + 2];
      const ax = pos[3 * a], ay = pos[3 * a + 1], az = pos[3 * a + 2];
      const ux = pos[3 * bb] - ax, uy = pos[3 * bb + 1] - ay, uz = pos[3 * bb + 2] - az;
      const vx = pos[3 * c] - ax, vy = pos[3 * c + 1] - ay, vz = pos[3 * c + 2] - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const area = 0.5 * Math.hypot(nx, ny, nz);
      if (!(area > 0)) continue;
      const da = y[bb] - y[a], dc = y[c] - y[a];
      const gx = da * vx - dc * ux, gy = da * vy - dc * uy, gz = da * vz - dc * uz;
      const w = Math.hypot(gx, gy, gz) / area * area;       // |(da)(C−A) − (dc)(B−A)| / (2·area) × area
      acc[a] += w; acc[bb] += w; acc[c] += w;
      mass[a] += area; mass[bb] += area; mass[c] += area;       // 与队友 gradients() 相同：按面积加权
    }
    let num = 0, den = 0;
    const G = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (mass[i] > 0) { G[i] = acc[i] / mass[i]; num += G[i] * mass[i]; den += mass[i]; }
    }
    const interval = den > 0 ? num / den * o.spacing : 0;
    if (!(interval > 1e-12) || !isFinite(interval)) throw new Error('这个场在物体上没有变化，换一种纹理或参数');
    const sorted = Float32Array.from(G).sort();
    const lo = Math.max(1e-12, 0.12 * sorted[N >> 1]), hi = 0.84 / o.width;
    const phase = new Float32Array(2 * N), depth = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const p = y[i] / interval + o.offset;
      const g = Math.min(hi, Math.max(lo, G[i] / interval));
      phase[2 * i] = p; phase[2 * i + 1] = g;
      depth[i] = o.depth * MR.Naiwa.profile(2 * Math.abs(p - Math.round(p)) / (g * o.width), o.profile);
    }

    // 平均边长：间距小于它的两倍时，刻线比三角形还密，画出来会断断续续（界面会提示）
    const elen = function (a, b) {
      const dx = pos[3 * a] - pos[3 * b], dy = pos[3 * a + 1] - pos[3 * b + 1], dz = pos[3 * a + 2] - pos[3 * b + 2];
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    };
    let edgeSum = 0;
    for (let f = 0; f < M; f++) {
      const a = idx[3 * f], b = idx[3 * f + 1], c = idx[3 * f + 2];
      edgeSum += elen(a, b) + elen(b, c) + elen(c, a);
    }

    const config = {
      field: o.field, frequency: o.frequency, seed: o.seed, spacing: o.spacing, stage: 'linear', mode: 'sphere',
      widthFix: true, reliefDepth: 0, grooveWeight: 1, longitude: 0,
      tool: { width: o.width, depth: o.depth, profile: o.profile, offset: o.offset }
    };
    return {
      graph: { version: 'naiwa/1', config: config },
      manifest: { embedded: true, source: 'fields:' + o.field },
      interval: interval,
      meanEdge: M > 0 ? edgeSum / (3 * M) : 0,
      V: pos instanceof Float32Array ? pos : new Float32Array(pos),
      F: idx instanceof Uint32Array ? idx : new Uint32Array(idx),
      Q: Q, phase: phase, meters: new Float32Array(N), depth: depth
    };
  }

  /** 没有图案的数据（相位全为 0）：只想要材质纹理、不画线时用 */
  function emptyPattern(mesh) {
    const pos = mesh.positions, N = pos.length / 3;
    const config = {
      field: 'none', frequency: 1, seed: 0, spacing: 1, stage: 'none', mode: 'sphere', widthFix: true,
      reliefDepth: 0, grooveWeight: 0, longitude: 0, tool: { width: 0.015, depth: 0, profile: 'cosine', offset: 0 }
    };
    return {
      graph: { version: 'naiwa/1', config: config }, manifest: { embedded: true, source: 'none' },
      V: pos instanceof Float32Array ? pos : new Float32Array(pos),
      F: mesh.indices instanceof Uint32Array ? mesh.indices : new Uint32Array(mesh.indices),
      Q: new Float32Array(3 * N), phase: new Float32Array(2 * N), meters: new Float32Array(N), depth: new Float32Array(N),
      interval: 1, meanEdge: 0
    };
  }

  /** 界面上可选的纹理场：[{ id, label, graph }] */
  function list() {
    const out = [];
    for (const id of Object.keys(FIELDS)) out.push({ id: id, label: FIELDS[id].label, graph: false });
    for (const id of Object.keys(GRAPH_FIELDS)) out.push({ id: id, label: GRAPH_FIELDS[id].label, graph: true });
    return out;
  }

  MR.Fields = { generate: generate, emptyPattern: emptyPattern, list: list, FIELDS: FIELDS, GRAPH_FIELDS: GRAPH_FIELDS };
})(typeof globalThis !== 'undefined' ? globalThis : this);
