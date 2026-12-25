/*
 * mesh-data.js — 网格数据容器与几何管线
 * 纯 JS：不依赖 three.js 和 DOM，浏览器与 Node 都能直接加载（测试见 tests/）。
 *
 * MeshData 约定：
 *   positions  Float32Array(3V)   顶点坐标
 *   indices    Uint32Array(3F)    三角形顶点下标，逆时针为正面（朝外）
 *   normals    Float32Array(3V)   可选；管线默认不使用，改为按折痕角重算
 *   uvs        Float32Array(2V)   可选；缺省时渲染缓冲里用盒式投影兜底
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};

  const MeshData = {};

  /* ------------------------------------------------------------------ */
  /*  构造与基本运算                                                      */
  /* ------------------------------------------------------------------ */

  /**
   * 由原始数组构造 MeshData（全部复制一份，不与调用方共享内存）。
   * @param {object} o
   * @param {ArrayLike<number>} o.positions  长度 3V
   * @param {ArrayLike<number>} [o.indices]  长度 3F；省略时按顶点顺序每 3 个一组
   * @param {ArrayLike<number>} [o.normals]  长度 3V
   * @param {ArrayLike<number>} [o.uvs]      长度 2V
   */
  MeshData.create = function (o) {
    if (!o || !o.positions) throw new Error('MeshData.create: 缺少 positions');
    const positions = new Float32Array(o.positions);
    if (positions.length === 0 || positions.length % 3 !== 0) {
      throw new Error('MeshData.create: positions 长度必须是 3 的正整数倍');
    }
    for (let i = 0; i < positions.length; i++) {
      if (!Number.isFinite(positions[i])) {
        throw new Error('MeshData.create: positions[' + i + '] 不是有限数');
      }
    }
    const V = positions.length / 3;

    let indices;
    if (o.indices) {
      indices = new Uint32Array(o.indices);
      if (indices.length % 3 !== 0) throw new Error('MeshData.create: indices 长度必须是 3 的整数倍');
      for (let i = 0; i < indices.length; i++) {
        const v = indices[i];
        if (!(v >= 0 && v < V) || Math.floor(v) !== v) {
          throw new Error('MeshData.create: indices[' + i + '] = ' + v + ' 超出顶点范围 [0, ' + V + ')');
        }
      }
    } else {
      indices = new Uint32Array(V);
      for (let i = 0; i < V; i++) indices[i] = i;
    }

    let normals = null, uvs = null;
    if (o.normals) {
      normals = new Float32Array(o.normals);
      if (normals.length !== 3 * V) throw new Error('MeshData.create: normals 长度应为 3V');
    }
    if (o.uvs) {
      uvs = new Float32Array(o.uvs);
      if (uvs.length !== 2 * V) throw new Error('MeshData.create: uvs 长度应为 2V');
    }
    return { positions: positions, indices: indices, normals: normals, uvs: uvs };
  };

  MeshData.clone = function (mesh) {
    return {
      positions: new Float32Array(mesh.positions),
      indices: new Uint32Array(mesh.indices),
      normals: mesh.normals ? new Float32Array(mesh.normals) : null,
      uvs: mesh.uvs ? new Float32Array(mesh.uvs) : null
    };
  };

  /** 包围盒：{ min, max, size, center, diagonal } */
  MeshData.bounds = function (mesh) {
    const p = mesh.positions;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = p[i + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    }
    if (p.length === 0) { min[0] = min[1] = min[2] = 0; max[0] = max[1] = max[2] = 0; }
    const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    return {
      min: min, max: max, size: size,
      center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
      diagonal: Math.hypot(size[0], size[1], size[2])
    };
  };

  /**
   * 仿射变换后返回新网格。m 为列主序 4×4 数组（与 THREE.Matrix4.elements 相同）。
   * 法线按逆转置变换；行列式为负（镜像）时同时翻转三角形绕向。
   */
  MeshData.transformed = function (mesh, m) {
    const pos = mesh.positions, n = mesh.normals;
    const m0 = m[0], m1 = m[1], m2 = m[2], m4 = m[4], m5 = m[5], m6 = m[6],
      m8 = m[8], m9 = m[9], m10 = m[10], tx = m[12], ty = m[13], tz = m[14];

    const outPos = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      outPos[i] = m0 * x + m4 * y + m8 * z + tx;
      outPos[i + 1] = m1 * x + m5 * y + m9 * z + ty;
      outPos[i + 2] = m2 * x + m6 * y + m10 * z + tz;
    }

    // 代数余子式矩阵 C：法线变换为 C·n / det
    const c00 = m5 * m10 - m9 * m6, c01 = -(m1 * m10 - m9 * m2), c02 = m1 * m6 - m5 * m2;
    const c10 = -(m4 * m10 - m8 * m6), c11 = m0 * m10 - m8 * m2, c12 = -(m0 * m6 - m4 * m2);
    const c20 = m4 * m9 - m8 * m5, c21 = -(m0 * m9 - m8 * m1), c22 = m0 * m5 - m4 * m1;
    const det = m0 * c00 + m4 * c01 + m8 * c02;

    let outN = null;
    if (n) {
      outN = new Float32Array(n.length);
      const s = det !== 0 ? 1 / det : 1;
      for (let i = 0; i < n.length; i += 3) {
        const x = n[i], y = n[i + 1], z = n[i + 2];
        const nx = (c00 * x + c10 * y + c20 * z) * s;
        const ny = (c01 * x + c11 * y + c21 * z) * s;
        const nz = (c02 * x + c12 * y + c22 * z) * s;
        const len = Math.hypot(nx, ny, nz) || 1;
        outN[i] = nx / len; outN[i + 1] = ny / len; outN[i + 2] = nz / len;
      }
    }

    const outIdx = new Uint32Array(mesh.indices);
    if (det < 0) {
      for (let i = 0; i < outIdx.length; i += 3) {
        const t = outIdx[i + 1]; outIdx[i + 1] = outIdx[i + 2]; outIdx[i + 2] = t;
      }
    }
    return {
      positions: outPos, indices: outIdx, normals: outN,
      uvs: mesh.uvs ? new Float32Array(mesh.uvs) : null
    };
  };

  /** 合并多个网格为一个（各自保持原坐标系）。任一网格缺 UV / 法线时，合并结果也缺。 */
  MeshData.merge = function (meshes) {
    let V = 0, F = 0;
    for (const m of meshes) { V += m.positions.length / 3; F += m.indices.length / 3; }
    const hasUV = meshes.every(function (m) { return !!m.uvs; });
    const hasN = meshes.every(function (m) { return !!m.normals; });
    const pos = new Float32Array(3 * V), idx = new Uint32Array(3 * F);
    const uv = hasUV ? new Float32Array(2 * V) : null;
    const nor = hasN ? new Float32Array(3 * V) : null;
    let vo = 0, fo = 0;
    for (const m of meshes) {
      const v = m.positions.length / 3;
      pos.set(m.positions, 3 * vo);
      if (uv) uv.set(m.uvs, 2 * vo);
      if (nor) nor.set(m.normals, 3 * vo);
      for (let i = 0; i < m.indices.length; i++) idx[fo + i] = m.indices[i] + vo;
      vo += v; fo += m.indices.length;
    }
    return { positions: pos, indices: idx, normals: nor, uvs: uv };
  };

  /** 按位置合并重复顶点：返回 { pid, U }，pid[v] 是顶点 v 的规范位置编号 */
  function weld(mesh) {
    const pos = mesh.positions;
    const V = pos.length / 3;
    const b = MeshData.bounds(mesh);
    const q = b.diagonal > 0 ? 1e6 / b.diagonal : 1;
    const ox = b.min[0], oy = b.min[1], oz = b.min[2];

    // 开放寻址哈希：量化坐标 → 规范编号
    let cap = 16;
    while (cap < V * 2) cap <<= 1;
    const table = new Int32Array(cap).fill(-1);
    const qx = new Int32Array(V), qy = new Int32Array(V), qz = new Int32Array(V);
    const pid = new Uint32Array(V);
    let U = 0;
    for (let v = 0; v < V; v++) {
      const x = Math.round((pos[3 * v] - ox) * q);
      const y = Math.round((pos[3 * v + 1] - oy) * q);
      const z = Math.round((pos[3 * v + 2] - oz) * q);
      let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (cap - 1);
      for (;;) {
        const p = table[h];
        if (p < 0) {
          table[h] = U; qx[U] = x; qy[U] = y; qz[U] = z; pid[v] = U; U++;
          break;
        }
        if (qx[p] === x && qy[p] === y && qz[p] === z) { pid[v] = p; break; }
        h = (h + 1) & (cap - 1);
      }
    }

    return { pid: pid, U: U };
  }

  /* ------------------------------------------------------------------ */
  /*  拓扑分析                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * 按位置合并重复顶点并统计拓扑。
   * 位置量化到包围盒对角线的 1e-6，因此 UV 接缝、STL 式重复顶点都会被认作同一位置。
   * @returns {{pid: Uint32Array, faces: Uint32Array, valid: Uint8Array, stats: object}}
   *   pid[v]   顶点 v 的规范位置编号
   *   faces    每个三角形三个角的规范位置编号（与 indices 同序）
   *   valid[f] 1 = 非退化三角形（三个角落在不同位置）
   */
  MeshData.analyze = function (mesh) {
    const pos = mesh.positions, idx = mesh.indices;
    const V = pos.length / 3, F = idx.length / 3;
    const b = MeshData.bounds(mesh);
    const q = b.diagonal > 0 ? 1e6 / b.diagonal : 1;
    const ox = b.min[0], oy = b.min[1], oz = b.min[2];

    const welded = weld(mesh);
    const pid = welded.pid, U = welded.U;

    const faces = new Uint32Array(3 * F);
    const valid = new Uint8Array(F);
    let validCount = 0;
    for (let f = 0; f < F; f++) {
      const a = pid[idx[3 * f]], c1 = pid[idx[3 * f + 1]], c2 = pid[idx[3 * f + 2]];
      faces[3 * f] = a; faces[3 * f + 1] = c1; faces[3 * f + 2] = c2;
      if (a !== c1 && c1 !== c2 && a !== c2) { valid[f] = 1; validCount++; }
    }

    // 边：有向键 a*U+b（检查绕向一致性），无向键 min*U+max（检查流形 / 边界）
    const nE = validCount * 3;
    const dkeys = new Float64Array(nE), ukeys = new Float64Array(nE);
    let k = 0;
    for (let f = 0; f < F; f++) {
      if (!valid[f]) continue;
      for (let e = 0; e < 3; e++) {
        const a = faces[3 * f + e], c = faces[3 * f + (e + 1) % 3];
        dkeys[k] = a * U + c;
        ukeys[k] = a < c ? a * U + c : c * U + a;
        k++;
      }
    }
    dkeys.sort();
    ukeys.sort();

    let edges = 0, boundary = 0, manifold = 0, nonManifold = 0, flipped = 0;
    for (let i = 0; i < nE;) {
      let j = i + 1;
      while (j < nE && ukeys[j] === ukeys[i]) j++;
      const cnt = j - i;
      edges++;
      if (cnt === 1) boundary++; else if (cnt === 2) manifold++; else nonManifold++;
      i = j;
    }
    for (let i = 0; i < nE;) {
      let j = i + 1;
      while (j < nE && dkeys[j] === dkeys[i]) j++;
      if (j - i > 1) flipped += j - i - 1;
      i = j;
    }

    // 连通分量（并查集，只统计被有效三角形用到的位置）
    const parent = new Uint32Array(U);
    const used = new Uint8Array(U);
    for (let i = 0; i < U; i++) parent[i] = i;
    function find(x) {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    }
    for (let f = 0; f < F; f++) {
      if (!valid[f]) continue;
      const a = find(faces[3 * f]), c1 = find(faces[3 * f + 1]), c2 = find(faces[3 * f + 2]);
      parent[c1] = a; parent[c2] = a;
      used[faces[3 * f]] = used[faces[3 * f + 1]] = used[faces[3 * f + 2]] = 1;
    }
    let usedCount = 0, components = 0;
    for (let i = 0; i < U; i++) {
      if (!used[i]) continue;
      usedCount++;
      if (parent[i] === i) components++;
    }

    // 面积与有向体积（体积只对封闭网格有意义；> 0 表示三角形朝外）
    let area = 0, vol6 = 0;
    for (let f = 0; f < F; f++) {
      if (!valid[f]) continue;
      const i0 = 3 * idx[3 * f], i1 = 3 * idx[3 * f + 1], i2 = 3 * idx[3 * f + 2];
      const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
      const bx = pos[i1] - ax, by = pos[i1 + 1] - ay, bz = pos[i1 + 2] - az;
      const cx = pos[i2] - ax, cy = pos[i2 + 1] - ay, cz = pos[i2 + 2] - az;
      const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
      area += 0.5 * Math.hypot(nx, ny, nz);
      vol6 += ax * nx + ay * ny + az * nz;
    }

    const closed = boundary === 0 && validCount > 0;
    const orientable = closed && nonManifold === 0 && flipped === 0;
    const euler = usedCount - edges + validCount;
    const stats = {
      vertices: V,
      uniqueVertices: U,
      triangles: F,
      degenerate: F - validCount,
      edges: edges,
      boundaryEdges: boundary,
      manifoldEdges: manifold,
      nonManifoldEdges: nonManifold,
      flippedEdges: flipped,
      components: components,
      closed: closed,
      orientable: orientable,
      euler: euler,
      // 封闭可定向曲面：χ = 2c − 2g
      genus: orientable ? components - euler / 2 : null,
      area: area,
      volume: vol6 / 6,
      bounds: b
    };
    return { pid: pid, faces: faces, valid: valid, stats: stats };
  };

  /* ------------------------------------------------------------------ */
  /*  法线与渲染缓冲                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * 逐角法线：每个三角形 3 个，共 9F 个数。
   *   creaseAngle = 0    平直着色（面法线）
   *   creaseAngle = 180  完全平滑
   *   其余：只有与当前面夹角不超过阈值的邻面才参与平均（面积加权）
   */
  MeshData.cornerNormals = function (mesh, topo, creaseAngle) {
    const F = topo.stats.triangles;
    const faces = topo.faces, valid = topo.valid;
    const pos = mesh.positions, idx = mesh.indices;
    const U = topo.stats.uniqueVertices;

    // 面法线：fn 长度 = 2×面积（面积加权用），fu 为单位向量（夹角判断用）
    const fn = new Float32Array(3 * F), fu = new Float32Array(3 * F);
    for (let f = 0; f < F; f++) {
      if (!valid[f]) continue;
      const i0 = 3 * idx[3 * f], i1 = 3 * idx[3 * f + 1], i2 = 3 * idx[3 * f + 2];
      const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
      const bx = pos[i1] - ax, by = pos[i1 + 1] - ay, bz = pos[i1 + 2] - az;
      const cx = pos[i2] - ax, cy = pos[i2 + 1] - ay, cz = pos[i2 + 2] - az;
      const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
      const len = Math.hypot(nx, ny, nz);
      fn[3 * f] = nx; fn[3 * f + 1] = ny; fn[3 * f + 2] = nz;
      if (len > 0) { fu[3 * f] = nx / len; fu[3 * f + 1] = ny / len; fu[3 * f + 2] = nz / len; }
    }

    // 规范位置 → 邻接面（CSR 压缩）
    const start = new Uint32Array(U + 1);
    for (let f = 0; f < F; f++) {
      if (!valid[f]) continue;
      for (let c = 0; c < 3; c++) start[faces[3 * f + c] + 1]++;
    }
    for (let i = 0; i < U; i++) start[i + 1] += start[i];
    const cursor = start.slice(0, U);
    const adj = new Uint32Array(start[U]);
    for (let f = 0; f < F; f++) {
      if (!valid[f]) continue;
      for (let c = 0; c < 3; c++) adj[cursor[faces[3 * f + c]]++] = f;
    }

    const mode = creaseAngle >= 180 ? 2 : (creaseAngle <= 0 ? 0 : 1);
    const cosT = mode === 1 ? Math.cos(creaseAngle * Math.PI / 180) - 1e-6 : 0;
    const out = new Float32Array(9 * F);
    for (let f = 0; f < F; f++) {
      if (!valid[f]) continue;
      const ux = fu[3 * f], uy = fu[3 * f + 1], uz = fu[3 * f + 2];
      for (let c = 0; c < 3; c++) {
        const p = faces[3 * f + c];
        let sx = 0, sy = 0, sz = 0;
        if (mode === 0) {
          sx = fn[3 * f]; sy = fn[3 * f + 1]; sz = fn[3 * f + 2];
        } else {
          for (let k = start[p]; k < start[p + 1]; k++) {
            const g = adj[k];
            if (mode === 1 && ux * fu[3 * g] + uy * fu[3 * g + 1] + uz * fu[3 * g + 2] < cosT) continue;
            sx += fn[3 * g]; sy += fn[3 * g + 1]; sz += fn[3 * g + 2];
          }
        }
        let len = Math.hypot(sx, sy, sz);
        if (len < 1e-20) {            // 面积为 0 的面：退回面法线，再不行给个默认方向
          sx = ux; sy = uy; sz = uz;
          len = Math.hypot(sx, sy, sz);
          if (len < 1e-20) { sx = 0; sy = 0; sz = 1; len = 1; }
        }
        const o = 9 * f + 3 * c;
        out[o] = sx / len; out[o + 1] = sy / len; out[o + 2] = sz / len;
      }
    }
    return out;
  };

  /** 网格没有 UV 时的兜底：按面法线主轴做盒式投影，1 个 UV 单位 = 包围盒最长边。 */
  function boxProjectUVs(mesh, topo) {
    const F = topo.stats.triangles, idx = mesh.indices, pos = mesh.positions, valid = topo.valid;
    const b = topo.stats.bounds;
    const s = Math.max(b.size[0], b.size[1], b.size[2]) || 1;
    const out = new Float32Array(6 * F);
    for (let f = 0; f < F; f++) {
      if (!valid[f]) continue;
      const i0 = 3 * idx[3 * f], i1 = 3 * idx[3 * f + 1], i2 = 3 * idx[3 * f + 2];
      const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
      const bx = pos[i1] - ax, by = pos[i1 + 1] - ay, bz = pos[i1 + 2] - az;
      const cx = pos[i2] - ax, cy = pos[i2 + 1] - ay, cz = pos[i2 + 2] - az;
      const nx = Math.abs(by * cz - bz * cy), ny = Math.abs(bz * cx - bx * cz), nz = Math.abs(bx * cy - by * cx);
      const axis = (nx >= ny && nx >= nz) ? 0 : (ny >= nz ? 1 : 2);
      for (let c = 0; c < 3; c++) {
        const i = 3 * idx[3 * f + c];
        let u, v;
        if (axis === 0) { u = pos[i + 1] - b.min[1]; v = pos[i + 2] - b.min[2]; }
        else if (axis === 1) { u = pos[i] - b.min[0]; v = pos[i + 2] - b.min[2]; }
        else { u = pos[i] - b.min[0]; v = pos[i + 1] - b.min[1]; }
        out[6 * f + 2 * c] = u / s; out[6 * f + 2 * c + 1] = v / s;
      }
    }
    return out;
  }

  /**
   * 生成渲染用的逐角缓冲（非索引三角形），直接可喂给 three.js。
   * 退化三角形被丢弃；UV 接缝、重复顶点都不影响结果。
   * @param {object} mesh
   * @param {{creaseAngle?: number}} [options]  折痕角（度），默认 180
   * @returns {{positions: Float32Array, normals: Float32Array, uvs: Float32Array, vertexCount: number, analysis: object}}
   */
  MeshData.buildRenderBuffers = function (mesh, options) {
    const creaseAngle = (options && options.creaseAngle !== undefined) ? options.creaseAngle : 180;
    const topo = MeshData.analyze(mesh);
    const F = topo.stats.triangles;
    const n = F - topo.stats.degenerate;
    const positions = new Float32Array(9 * n), normals = new Float32Array(9 * n), uvs = new Float32Array(6 * n);
    const cn = MeshData.cornerNormals(mesh, topo, creaseAngle);
    const fallback = mesh.uvs ? null : boxProjectUVs(mesh, topo);
    let o = 0;
    for (let f = 0; f < F; f++) {
      if (!topo.valid[f]) continue;
      for (let c = 0; c < 3; c++) {
        const v = mesh.indices[3 * f + c];
        positions[3 * o] = mesh.positions[3 * v];
        positions[3 * o + 1] = mesh.positions[3 * v + 1];
        positions[3 * o + 2] = mesh.positions[3 * v + 2];
        normals[3 * o] = cn[9 * f + 3 * c];
        normals[3 * o + 1] = cn[9 * f + 3 * c + 1];
        normals[3 * o + 2] = cn[9 * f + 3 * c + 2];
        if (mesh.uvs) { uvs[2 * o] = mesh.uvs[2 * v]; uvs[2 * o + 1] = mesh.uvs[2 * v + 1]; }
        else { uvs[2 * o] = fallback[6 * f + 2 * c]; uvs[2 * o + 1] = fallback[6 * f + 2 * c + 1]; }
        o++;
      }
    }
    return { positions: positions, normals: normals, uvs: uvs, vertexCount: 3 * n, analysis: topo };
  };

  /* ------------------------------------------------------------------ */
  /*  分块（给几何体分区上色用）                                           */
  /* ------------------------------------------------------------------ */

  /** 逐顶点的连通分量编号（0 起）。位置相同的重复顶点得到同一编号。返回 { labels, count } */
  MeshData.components = function (mesh) {
    const pos = mesh.positions, idx = mesh.indices;
    const F = idx.length / 3;
    const w = weld(mesh), U = w.U;
    const parent = new Uint32Array(U);
    for (let i = 0; i < U; i++) parent[i] = i;
    function find(x) {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    }
    for (let f = 0; f < F; f++) {
      const a = find(w.pid[idx[3 * f]]), b = find(w.pid[idx[3 * f + 1]]), c = find(w.pid[idx[3 * f + 2]]);
      if (a !== b) parent[b] = a;
      if (a !== c) parent[c] = a;
    }
    const id = new Int32Array(U).fill(-1);
    const labels = new Uint16Array(pos.length / 3);
    let count = 0;
    for (let v = 0; v < labels.length; v++) {
      const r = find(w.pid[v]);
      if (id[r] < 0) id[r] = count++;
      labels[v] = id[r];
    }
    return { labels: labels, count: count };
  };

  /** 沿某一轴（0 = x，1 = y，2 = z）把包围盒等分成 n 层，返回逐顶点的层号（0 … n−1） */
  MeshData.bands = function (mesh, axis, n) {
    const p = mesh.positions, b = MeshData.bounds(mesh);
    const lo = b.min[axis], size = b.size[axis] || 1;
    const labels = new Uint16Array(p.length / 3);
    for (let v = 0; v < labels.length; v++) {
      labels[v] = Math.min(n - 1, Math.max(0, Math.floor((p[3 * v + axis] - lo) / size * n)));
    }
    return labels;
  };

  /**
   * 球形画笔：把与 center 距离不超过 radius 的顶点标成 label。
   * additive 为 true 时只填充尚未分块（值为 0）的顶点，不覆盖已有的块。
   * @returns {number} 被标上的顶点数
   */
  MeshData.brush = function (mesh, center, radius, labels, label, additive) {
    const p = mesh.positions, r2 = radius * radius;
    let count = 0;
    for (let v = 0; v < labels.length; v++) {
      if (additive && labels[v] !== 0) continue;
      const dx = p[3 * v] - center[0], dy = p[3 * v + 1] - center[1], dz = p[3 * v + 2] - center[2];
      if (dx * dx + dy * dy + dz * dz <= r2) { labels[v] = label; count++; }
    }
    return count;
  };

  MeshData.weld = weld;

  MR.MeshData = MeshData;
})(typeof globalThis !== 'undefined' ? globalThis : this);
