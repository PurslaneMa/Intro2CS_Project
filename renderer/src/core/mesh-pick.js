/*
 * mesh-pick.js — 按面索引上色、面的邻域、测地闭环（纯 JS，不依赖 three.js）
 *
 * “测地闭环”：给定曲面上的若干个点，沿网格边找相邻两点间的最短路径，
 * 拼成一条封闭曲线；曲线把网格分成两边，取面积较小的一边作为“围成的区域”。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const MeshData = MR.MeshData;

  const PALETTE = [
    [230, 87, 46], [23, 190, 187], [255, 201, 20], [118, 176, 65],
    [46, 134, 171], [165, 94, 234], [247, 143, 179], [89, 98, 117]
  ];

  function hsv(h, s, v) {
    const i = Math.floor(h * 6), f = h * 6 - i;
    const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    const r = [v, q, p, p, t, v][i % 6], g = [t, v, v, q, p, p][i % 6], b = [p, p, t, v, v, q][i % 6];
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
  }

  /** 面的重心 */
  function centroid(mesh, f) {
    const p = mesh.positions, i = mesh.indices;
    const a = 3 * i[3 * f], b = 3 * i[3 * f + 1], c = 3 * i[3 * f + 2];
    return [(p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3];
  }

  /** 与面 f 共享至少一个顶点的面（位置相同的顶点算同一个），升序，最多返回 max 个 */
  function neighbors(mesh, f, max) {
    const w = MeshData.weld(mesh), idx = mesh.indices, F = idx.length / 3;
    const pids = [w.pid[idx[3 * f]], w.pid[idx[3 * f + 1]], w.pid[idx[3 * f + 2]]];
    const out = [];
    for (let g = 0; g < F; g++) {
      if (g === f) continue;
      for (let e = 0; e < 3; e++) {
        const p = w.pid[idx[3 * g + e]];
        if (p === pids[0] || p === pids[1] || p === pids[2]) { out.push(g); break; }
      }
    }
    return max && out.length > max ? out.slice(0, max) : out;
  }

  /**
   * 逐面的颜色（sRGB 字节，3F 个）。
   * mode: 'rainbow' 按索引顺序的彩虹渐变（相邻面颜色接近）；'bands' 按索引模 k 轮换分色。
   */
  function faceColors(mesh, mode, k) {
    const F = mesh.indices.length / 3, out = new Uint8Array(3 * F);
    for (let f = 0; f < F; f++) {
      const c = mode === 'bands' ? PALETTE[f % (k || PALETTE.length)] : hsv(F > 1 ? f / (F - 1) : 0, 0.72, 1);
      out[3 * f] = c[0]; out[3 * f + 1] = c[1]; out[3 * f + 2] = c[2];
    }
    return out;
  }

  /**
   * 合并重复顶点后的“规范顶点”：pid（每个顶点 → 规范编号）、U（规范顶点数）、
   * pos（每个规范顶点取一个代表坐标，xyz 连续）。同一个网格对象的结果会缓存。
   */
  const infoCache = new WeakMap();
  function vertexInfo(mesh) {
    const hit = infoCache.get(mesh);
    if (hit) return hit;
    const pos = mesh.positions, N = pos.length / 3;
    const w = MeshData.weld(mesh), pid = w.pid, U = w.U;
    const pp = new Float32Array(3 * U), seen = new Uint8Array(U);
    for (let v = 0; v < N; v++) {
      const p = pid[v];
      if (!seen[p]) { seen[p] = 1; pp[3 * p] = pos[3 * v]; pp[3 * p + 1] = pos[3 * v + 1]; pp[3 * p + 2] = pos[3 * v + 2]; }
    }
    const info = { pid: pid, U: U, pos: pp };
    infoCache.set(mesh, info);
    return info;
  }

  /** 离给定点（物体局部坐标 [x, y, z]）最近的规范顶点编号 */
  function nearestVertex(mesh, point) {
    const info = vertexInfo(mesh), pp = info.pos;
    let best = -1, bd = Infinity;
    for (let p = 0; p < info.U; p++) {
      const d = Math.hypot(pp[3 * p] - point[0], pp[3 * p + 1] - point[1], pp[3 * p + 2] - point[2]);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  /**
   * 测地闭环。seeds: [{ pid }] 或 [{ face, point: [x, y, z] }]，至少 3 个，按给定顺序依次相连。
   * @returns {{points: Float32Array, faces: Uint32Array} | null}
   *   points  闭环经过的顶点坐标（首尾相接）
   *   faces   围成的面（面积较小的一侧）
   */
  function loopRegion(mesh, seeds) {
    if (!seeds || seeds.length < 3) throw new Error('至少需要 3 个点');
    const pos = mesh.positions, idx = mesh.indices;
    const F = idx.length / 3;
    const info = vertexInfo(mesh), pid = info.pid, U = info.U, pp = info.pos;
    const fp = new Uint32Array(3 * F), ok = new Uint8Array(F);
    for (let f = 0; f < F; f++) {
      const a = pid[idx[3 * f]], b = pid[idx[3 * f + 1]], c = pid[idx[3 * f + 2]];
      fp[3 * f] = a; fp[3 * f + 1] = b; fp[3 * f + 2] = c;
      ok[f] = (a !== b && b !== c && a !== c) ? 1 : 0;
    }
    const dist = function (a, b) {
      const dx = pp[3 * a] - pp[3 * b], dy = pp[3 * a + 1] - pp[3 * b + 1], dz = pp[3 * a + 2] - pp[3 * b + 2];
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    };

    // 规范位置 → 邻接位置（CSR）
    const start = new Uint32Array(U + 1);
    for (let f = 0; f < F; f++) {
      if (!ok[f]) continue;
      for (let e = 0; e < 3; e++) { start[fp[3 * f + e] + 1]++; start[fp[3 * f + (e + 1) % 3] + 1]++; }
    }
    for (let i = 0; i < U; i++) start[i + 1] += start[i];
    const cur = start.slice(0, U);
    const adj = new Uint32Array(start[U]);
    for (let f = 0; f < F; f++) {
      if (!ok[f]) continue;
      for (let e = 0; e < 3; e++) {
        const a = fp[3 * f + e], b = fp[3 * f + (e + 1) % 3];
        adj[cur[a]++] = b; adj[cur[b]++] = a;
      }
    }

    // A*：两点间的最短路径（沿网格边）。
    // g 必须用双精度：用单精度时同一个值会被存成略大一点的数，“更短”的判断永远成立，
    // 在等长路径很多的规整网格上会反复松弛、停不下来。
    const g = new Float64Array(U), stamp = new Int32Array(U), came = new Int32Array(U);
    let run = 0, popF = 0;
    const hf = [], hn = [];
    function push(f, n) {
      let i = hf.length;
      hf.push(f); hn.push(n);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (hf[p] <= f) break;
        hf[i] = hf[p]; hn[i] = hn[p]; i = p;
      }
      hf[i] = f; hn[i] = n;
    }
    function pop() {
      const top = hn[0], topF = hf[0], f = hf.pop(), n = hn.pop(), size = hf.length;
      popF = topF;                                 // 被取走的那个条目的 f 值
      if (size === 0) return top;                 // 堆里只剩一个元素，已经取走了
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= size) break;
        if (c + 1 < size && hf[c + 1] < hf[c]) c++;
        if (hf[c] >= f) break;
        hf[i] = hf[c]; hn[i] = hn[c]; i = c;
      }
      hf[i] = f; hn[i] = n;
      return top;
    }
    function astar(src, dst) {
      run++; hf.length = 0; hn.length = 0;
      g[src] = 0; stamp[src] = run; came[src] = -1;
      push(dist(src, dst), src);
      while (hf.length) {
        const n = pop();
        if (n === dst) break;
        const gn = g[n];
        if (popF > gn + dist(n, dst) + 1e-12) continue;       // 堆里过期的重复条目（后来找到了更短的路）
        for (let k = start[n]; k < start[n + 1]; k++) {
          const m = adj[k], d = dist(n, m);
          // 前面几段路径已经用过的边略贵一点：两条路一样长时走没走过的，闭环才不容易原路折返
          const ng = gn + (barrier.size && barrier.has(key(n, m)) ? d * 1.02 : d);
          if (stamp[m] !== run || ng < g[m]) {
            g[m] = ng; stamp[m] = run; came[m] = n;
            push(ng + dist(m, dst), m);
          }
        }
      }
      if (stamp[dst] !== run) return null;
      const path = [];
      for (let n = dst; n >= 0; n = came[n]) path.push(n);
      return path.reverse();
    }

    // 种子点 → 所在面里最近的规范位置；也可以直接给规范位置
    const nodes = seeds.map(function (s) {
      if (s.pid !== undefined) return s.pid;
      let best = -1, bd = Infinity;
      for (let e = 0; e < 3; e++) {
        const p = fp[3 * s.face + e];
        const d = Math.hypot(pp[3 * p] - s.point[0], pp[3 * p + 1] - s.point[1], pp[3 * p + 2] - s.point[2]);
        if (d < bd) { bd = d; best = p; }
      }
      return best;
    });

    const barrier = new Set();
    const key = function (a, b) { return a < b ? a * U + b : b * U + a; };
    const loop = [];
    let firstNext = nodes[1];                 // 第一条路径的第二个顶点（洪泛的起点边）
    for (let i = 0; i < nodes.length; i++) {
      const path = astar(nodes[i], nodes[(i + 1) % nodes.length]);
      if (!path) return null;
      if (i === 0 && path.length > 1) firstNext = path[1];
      for (let k = 0; k + 1 < path.length; k++) barrier.add(key(path[k], path[k + 1]));
      for (let k = 0; k < path.length - 1; k++) loop.push(path[k]);
    }
    loop.push(loop[0]);
    const points = new Float32Array(3 * loop.length);
    for (let i = 0; i < loop.length; i++) {
      points[3 * i] = pp[3 * loop[i]]; points[3 * i + 1] = pp[3 * loop[i] + 1]; points[3 * i + 2] = pp[3 * loop[i] + 2];
    }

    // 规范位置 → 面（CSR），用于洪泛
    const fs = new Uint32Array(U + 1);
    for (let f = 0; f < F; f++) if (ok[f]) for (let e = 0; e < 3; e++) fs[fp[3 * f + e] + 1]++;
    for (let i = 0; i < U; i++) fs[i + 1] += fs[i];
    const fc = fs.slice(0, U);
    const vf = new Uint32Array(fs[U]);
    for (let f = 0; f < F; f++) if (ok[f]) for (let e = 0; e < 3; e++) vf[fc[fp[3 * f + e]]++] = f;
    const has = function (f, p) { return fp[3 * f] === p || fp[3 * f + 1] === p || fp[3 * f + 2] === p; };

    // 从曲线第一条边旁边的一个面出发，跨过不在曲线上的边做洪泛
    const a0 = nodes[0], b0 = firstNext;
    let f0 = -1;
    for (let k = fs[a0]; k < fs[a0 + 1]; k++) if (has(vf[k], b0)) { f0 = vf[k]; break; }
    if (f0 < 0) return null;
    const visited = new Uint8Array(F), queue = new Int32Array(F);
    let qh = 0, qt = 0;
    visited[f0] = 1; queue[qt++] = f0;
    while (qh < qt) {
      const f = queue[qh++];
      for (let e = 0; e < 3; e++) {
        const x = fp[3 * f + e], y = fp[3 * f + (e + 1) % 3];
        if (barrier.has(key(x, y))) continue;
        for (let k = fs[x]; k < fs[x + 1]; k++) {
          const h = vf[k];
          if (!visited[h] && has(h, y)) { visited[h] = 1; queue[qt++] = h; }
        }
      }
    }

    // 面积较小的一侧算“围成的区域”
    function area(f) {
      const a = fp[3 * f], b = fp[3 * f + 1], c = fp[3 * f + 2];
      const ux = pp[3 * b] - pp[3 * a], uy = pp[3 * b + 1] - pp[3 * a + 1], uz = pp[3 * b + 2] - pp[3 * a + 2];
      const vx = pp[3 * c] - pp[3 * a], vy = pp[3 * c + 1] - pp[3 * a + 1], vz = pp[3 * c + 2] - pp[3 * a + 2];
      return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    }
    let inside = 0, total = 0;
    for (let f = 0; f < F; f++) {
      if (!ok[f]) continue;
      const ar = area(f);
      total += ar;
      if (visited[f]) inside += ar;
    }
    const takeVisited = inside <= total / 2;
    const faces = [];
    for (let f = 0; f < F; f++) if (ok[f] && (visited[f] === 1) === takeVisited) faces.push(f);
    return { points: points, faces: Uint32Array.from(faces) };
  }

  MR.MeshPick = {
    centroid: centroid, neighbors: neighbors, faceColors: faceColors, loopRegion: loopRegion,
    vertexInfo: vertexInfo, nearestVertex: nearestVertex,
    PALETTE: PALETTE
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
