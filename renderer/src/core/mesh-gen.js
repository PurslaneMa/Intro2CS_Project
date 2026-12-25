/*
 * mesh-gen.js — 程序化网格生成器
 * 每个生成器返回带 UV 的 MeshData，三角形一律朝外。纯 JS，不依赖 three.js。
 * 约定：Y 轴朝上。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const TAU = Math.PI * 2;

  function make(P, I, UV) {
    return {
      positions: new Float32Array(P), indices: new Uint32Array(I), normals: null,
      uvs: UV ? new Float32Array(UV) : null
    };
  }

  /* ---------- 少量向量运算 ---------- */
  const sub = function (a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; };
  const dot = function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
  const cross = function (a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  };
  function norm(a) {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  }

  /* ---------- 通用：参数曲面 ---------- */

  /**
   * fn(u, v) → [x, y, z]，u、v ∈ [0, 1]，采样成 (nu+1)×(nv+1) 顶点网格。
   * ∂P/∂u × ∂P/∂v 朝外时正面朝外；否则传 flip: true。
   * uvRepeat: [ru, rv] 让 UV 落在 [0, ru] × [0, rv]（贴图需 RepeatWrapping）。
   */
  function gridSurface(nu, nv, fn, opts) {
    opts = opts || {};
    const rep = opts.uvRepeat || [1, 1];
    const count = (nu + 1) * (nv + 1);
    const P = new Float32Array(3 * count), UV = new Float32Array(2 * count);
    let k = 0;
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const p = fn(i / nu, j / nv);
        P[3 * k] = p[0]; P[3 * k + 1] = p[1]; P[3 * k + 2] = p[2];
        UV[2 * k] = i / nu * rep[0]; UV[2 * k + 1] = j / nv * rep[1];
        k++;
      }
    }
    const I = [];
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = j * (nu + 1) + i, b = a + 1, d = a + nu + 1, c = d + 1;
        if (opts.flip) I.push(a, d, b, b, d, c); else I.push(a, b, d, b, c, d);
      }
    }
    return make(P, I, UV);
  }

  /* ---------- 球、圆环、纽结 ---------- */

  /** UV 球。两极各收成一个扇形（没有退化三角形），经线接缝处顶点重复以保持 UV 连续。 */
  function sphere(o) {
    o = o || {};
    const r = o.radius !== undefined ? o.radius : 1;
    const seg = o.segments || 48, rings = o.rings || 24;
    const P = [], UV = [], I = [];
    function push(x, y, z, u, v) { P.push(x, y, z); UV.push(u, v); return P.length / 3 - 1; }
    function row(j) {
      const phi = Math.PI * j / rings, y = r * Math.cos(phi), s = r * Math.sin(phi), v = 1 - j / rings;
      const base = [];
      for (let i = 0; i <= seg; i++) {
        const th = TAU * i / seg;
        base.push(push(s * Math.cos(th), y, s * Math.sin(th), i / seg, v));
      }
      return base;
    }
    const north = [], south = [];
    for (let i = 0; i < seg; i++) {
      north.push(push(0, r, 0, (i + 0.5) / seg, 1));
      south.push(push(0, -r, 0, (i + 0.5) / seg, 0));
    }
    let prev = row(1);
    for (let i = 0; i < seg; i++) I.push(north[i], prev[i + 1], prev[i]);
    for (let j = 1; j < rings - 1; j++) {
      const cur = row(j + 1);
      for (let i = 0; i < seg; i++) {
        const a = prev[i], b = prev[i + 1], d = cur[i], c = cur[i + 1];
        I.push(a, b, d, b, c, d);
      }
      prev = cur;
    }
    for (let i = 0; i < seg; i++) I.push(prev[i], prev[i + 1], south[i]);
    return make(P, I, UV);
  }

  /** 圆环，轴为 Y 轴。 */
  function torus(o) {
    o = o || {};
    const R = o.radius !== undefined ? o.radius : 1, r = o.tube !== undefined ? o.tube : 0.35;
    const nu = o.tubularSegments || 64, nv = o.radialSegments || 24;
    return gridSurface(nu, nv, function (u, v) {
      const th = TAU * u, ph = TAU * v, w = R + r * Math.cos(ph);
      return [w * Math.cos(th), r * Math.sin(ph), w * Math.sin(th)];
    }, { flip: true });
  }

  /** (p, q) 环面纽结：沿纽结曲线扫掠的闭合圆管，轴为 Y 轴。 */
  function torusKnot(o) {
    o = o || {};
    const p = o.p || 2, q = o.q || 3, R = o.radius || 1;
    const path = function (t) {
      const a = TAU * p * t, b = TAU * q * t, w = 2 + Math.cos(b);
      return [R * w * Math.cos(a) * 0.5, R * w * Math.sin(a) * 0.5, R * Math.sin(b) * 0.5];
    };
    return tube({
      path: path, tube: o.tube !== undefined ? o.tube : 0.14 * R, closed: true,
      tubularSegments: o.tubularSegments || 256, radialSegments: o.radialSegments || 24
    });
  }

  /* ---------- 圆角立方体 ---------- */

  /**
   * 圆角立方体：6 个面各自成网格（面与面在棱上位置重合，由管线按位置合并）。
   * 平面部分 flatSegments 段，每个 45° 圆角 roundSegments 段。
   */
  function roundedBox(o) {
    o = o || {};
    const half = [(o.width || 1) / 2, (o.height || 1) / 2, (o.depth || 1) / 2];
    const r = Math.min(o.radius !== undefined ? o.radius : 0.15, half[0], half[1], half[2]);
    const flat = o.flatSegments !== undefined ? o.flatSegments : 6;
    const round = o.roundSegments || 6;

    function axis(h) {
      const a = [], inner = h - r;
      for (let k = round; k >= 1; k--) a.push(-inner - r * Math.tan((k / round) * Math.PI / 4));
      if (inner > 1e-9) for (let k = 0; k <= flat; k++) a.push(-inner + 2 * inner * k / flat);
      else a.push(0);
      for (let k = 1; k <= round; k++) a.push(inner + r * Math.tan((k / round) * Math.PI / 4));
      return a;
    }

    const P = [], UV = [], I = [];
    // [法线轴, u 轴, v 轴] 满足 e_u × e_v = e_法线
    const faces = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];
    for (const f of faces) {
      const na = f[0], ua = f[1], va = f[2];
      const au = axis(half[ua]), av = axis(half[va]);
      for (const s of [1, -1]) {
        const base = P.length / 3;
        const p = [0, 0, 0];
        for (let j = 0; j < av.length; j++) {
          for (let i = 0; i < au.length; i++) {
            p[na] = s * half[na]; p[ua] = au[i]; p[va] = av[j];
            // 投影到圆角盒表面：先夹到内盒，再沿方向推到半径 r
            const c = [0, 0, 0], d = [0, 0, 0];
            for (let k = 0; k < 3; k++) {
              const inner = half[k] - r;
              c[k] = Math.min(inner, Math.max(-inner, p[k]));
              d[k] = p[k] - c[k];
            }
            const len = Math.hypot(d[0], d[1], d[2]);
            for (let k = 0; k < 3; k++) P.push(len > 1e-12 ? c[k] + d[k] / len * r : p[k]);
            UV.push(i / (au.length - 1), j / (av.length - 1));
          }
        }
        const nu = au.length - 1, nv = av.length - 1;
        for (let j = 0; j < nv; j++) {
          for (let i = 0; i < nu; i++) {
            const a = base + j * (nu + 1) + i, b = a + 1, d = a + nu + 1, c = d + 1;
            if (s > 0) I.push(a, b, d, b, c, d); else I.push(a, d, b, b, d, c);
          }
        }
      }
    }
    return make(P, I, UV);
  }

  /* ---------- 旋转体 ---------- */

  /**
   * 旋转体：profile 为 [(r, y), …]，绕 Y 轴旋转。
   * 约定：沿轮廓前进时，外侧在右手边（r 向右、y 向上看）。
   *   实心柱： (0,0) → (R,0) → (R,H) → (0,H)
   *   空心瓶： 外壁自下而上 → 瓶口 → 内壁自上而下
   * r ≈ 0 的轮廓点落在轴上，自动收成扇形。
   * planarUV: true 时 UV 取俯视平面投影（默认是 u = 角度、v = 轮廓弧长）。
   */
  function lathe(o) {
    const prof = o.profile, seg = o.segments || 48;
    const P = [], UV = [], I = [];
    let len = 0;
    const acc = [0];
    for (let i = 1; i < prof.length; i++) {
      len += Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]);
      acc.push(len);
    }
    const rows = [];
    for (let j = 0; j < prof.length; j++) {
      const r = prof[j][0], y = prof[j][1], v = len > 0 ? acc[j] / len : 0;
      const onAxis = r < 1e-9, idx = [];
      for (let i = 0; i < (onAxis ? seg : seg + 1); i++) {
        const th = TAU * i / seg;
        idx.push(P.length / 3);
        P.push(r * Math.cos(th), y, r * Math.sin(th));
        UV.push(onAxis ? (i + 0.5) / seg : i / seg, v);
      }
      rows.push({ onAxis: onAxis, idx: idx });
    }
    for (let j = 0; j + 1 < rows.length; j++) {
      const A = rows[j], B = rows[j + 1];
      if (A.onAxis && B.onAxis) continue;
      for (let i = 0; i < seg; i++) {
        const a0 = A.idx[i], a1 = A.idx[i + 1], b0 = B.idx[i], b1 = B.idx[i + 1];
        if (A.onAxis) I.push(a0, b0, b1);
        else if (B.onAxis) I.push(a0, b0, a1);
        else I.push(a0, b0, a1, a1, b0, b1);
      }
    }
    if (o.planarUV) {
      let R = 0;
      for (let i = 0; i < P.length; i += 3) R = Math.max(R, Math.hypot(P[i], P[i + 2]));
      for (let i = 0, k = 0; i < P.length; i += 3, k += 2) {
        UV[k] = 0.5 + 0.5 * P[i] / R;
        UV[k + 1] = 0.5 + 0.5 * P[i + 2] / R;
      }
    }
    return make(P, I, UV);
  }

  /** 水平圆盘（朝上），可指定同心环数。 */
  function disc(o) {
    o = o || {};
    const R = o.radius || 1, rings = o.rings || 1;
    const profile = [];
    for (let k = rings; k >= 0; k--) profile.push([R * k / rings, 0]);
    return lathe({ profile: profile, segments: o.segments || 96, planarUV: true });
  }

  /* ---------- 沿曲线扫掠的圆管 ---------- */

  /**
   * 圆管：path(t) → [x, y, z]，t ∈ [0, 1]。用平行移动标架避免扭转。
   * closed: 曲线首尾相接（管子无端盖）；否则两端用扇形封口（caps: false 可关闭）。
   */
  function tube(o) {
    const path = o.path;
    const r = o.tube !== undefined ? o.tube : 0.1;
    const n = o.tubularSegments || 64, m = o.radialSegments || 16;
    const closed = !!o.closed;
    const caps = o.caps !== undefined ? o.caps : !closed;
    const rep = o.uvRepeat || [1, 1];

    const wrap = function (t) {
      if (closed) return ((t % 1) + 1) % 1;
      return Math.min(1, Math.max(0, t));
    };
    const C = new Array(n + 1), T = new Array(n + 1), N = new Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const t = i / n, e = 1e-4;
      C[i] = path(t);
      T[i] = norm(sub(path(wrap(t + e)), path(wrap(t - e))));
    }
    if (closed) C[n] = C[0].slice();

    // 初始法线：取与切线最不平行的坐标轴
    const t0 = T[0];
    const ax = Math.abs(t0[0]), ay = Math.abs(t0[1]), az = Math.abs(t0[2]);
    const ref = (ax <= ay && ax <= az) ? [1, 0, 0] : (ay <= az ? [0, 1, 0] : [0, 0, 1]);
    N[0] = norm(cross(t0, ref));
    for (let i = 1; i <= n; i++) {
      const a = T[i - 1], b = T[i];
      const axis = cross(a, b), s = Math.hypot(axis[0], axis[1], axis[2]), c = dot(a, b);
      let v = N[i - 1];
      if (s > 1e-12) {                                   // Rodrigues 旋转：把上一标架转到当前切线
        const k = [axis[0] / s, axis[1] / s, axis[2] / s];
        const ang = Math.atan2(s, c), cs = Math.cos(ang), sn = Math.sin(ang);
        const kv = dot(k, v), kxv = cross(k, v);
        v = [
          v[0] * cs + kxv[0] * sn + k[0] * kv * (1 - cs),
          v[1] * cs + kxv[1] * sn + k[1] * kv * (1 - cs),
          v[2] * cs + kxv[2] * sn + k[2] * kv * (1 - cs)
        ];
      }
      const d = dot(v, b);
      N[i] = norm([v[0] - d * b[0], v[1] - d * b[1], v[2] - d * b[2]]);
    }
    if (closed) {
      // 平行移动一圈后标架会差一个绕切线的扭转角，沿程均匀补回，使首尾严格重合
      const B0 = cross(T[0], N[0]);
      const ang = Math.atan2(dot(N[n], B0), dot(N[n], N[0]));
      for (let i = 1; i <= n; i++) {
        const a = -ang * i / n, cs = Math.cos(a), sn = Math.sin(a);
        const B = cross(T[i], N[i]);
        N[i] = [N[i][0] * cs + B[0] * sn, N[i][1] * cs + B[1] * sn, N[i][2] * cs + B[2] * sn];
      }
      N[n] = N[0].slice();
    }

    const P = [], UV = [], I = [];
    for (let i = 0; i <= n; i++) {
      const B = cross(T[i], N[i]);
      for (let j = 0; j <= m; j++) {
        const a = TAU * j / m, ca = Math.cos(a) * r, sa = Math.sin(a) * r;
        P.push(
          C[i][0] + ca * N[i][0] + sa * B[0],
          C[i][1] + ca * N[i][1] + sa * B[1],
          C[i][2] + ca * N[i][2] + sa * B[2]);
        UV.push(i / n * rep[0], j / m * rep[1]);
      }
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < m; j++) {
        const a = i * (m + 1) + j, b = a + 1, d = a + m + 1, c = d + 1;
        I.push(a, b, d, b, c, d);
      }
    }
    if (caps) {
      for (const end of [0, 1]) {
        const i = end ? n : 0;
        const center = P.length / 3;
        P.push(C[i][0], C[i][1], C[i][2]);
        UV.push(0.5, 0.5);
        const base = P.length / 3;
        for (let j = 0; j <= m; j++) {
          const src = 3 * (i * (m + 1) + j);
          P.push(P[src], P[src + 1], P[src + 2]);
          UV.push(0.5 + 0.5 * Math.cos(TAU * j / m), 0.5 + 0.5 * Math.sin(TAU * j / m));
        }
        for (let j = 0; j < m; j++) {
          if (end) I.push(center, base + j, base + j + 1); else I.push(center, base + j + 1, base + j);
        }
      }
    }
    return make(P, I, UV);
  }

  /* ---------- 拉伸体 ---------- */

  /**
   * 拉伸体：outline 为 (x, z) 平面内的闭合轮廓 [[x, z], …]（逆时针），沿 Y 从 y0 拉伸到 y1。
   * twist: 总扭转角（弧度）；heightSegments: 沿高度的分段数。
   * hole: { radius } 圆孔（与轮廓同顶点数的内圈）→ 上下端面为环形，整体亏格 1。
   * 无孔时端面用扇形（轮廓需相对原点星形）。
   */
  function extrude(o) {
    const outline = o.outline, n = outline.length;
    const y0 = o.y0 !== undefined ? o.y0 : 0, y1 = o.y1 !== undefined ? o.y1 : 1;
    const hs = o.heightSegments || 1, twist = o.twist || 0;
    const P = [], UV = [], I = [];

    const arc = [0];
    for (let i = 1; i <= n; i++) {
      const a = outline[i - 1], b = outline[i % n];
      arc.push(arc[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = arc[n] || 1;
    let R = 0;
    for (const p of outline) R = Math.max(R, Math.hypot(p[0], p[1]));

    function rot(p, s) {
      const a = twist * s, c = Math.cos(a), sn = Math.sin(a);
      return [p[0] * c - p[1] * sn, p[0] * sn + p[1] * c];
    }
    function wall(points, outward, uOf) {
      const base = P.length / 3;
      for (let j = 0; j <= hs; j++) {
        const s = j / hs, y = y0 + (y1 - y0) * s;
        for (let i = 0; i <= n; i++) {
          const q = rot(points[i % n], s);
          P.push(q[0], y, q[1]);
          UV.push(uOf(i), s);
        }
      }
      for (let j = 0; j < hs; j++) {
        for (let i = 0; i < n; i++) {
          const A = base + j * (n + 1) + i, B = A + 1, D = A + n + 1, C = D + 1;
          if (outward) I.push(A, D, B, B, D, C); else I.push(A, B, D, B, C, D);
        }
      }
    }

    wall(outline, true, function (i) { return arc[i] / total; });

    let holePts = null;
    if (o.hole) {
      holePts = outline.map(function (p) {
        const l = Math.hypot(p[0], p[1]) || 1;
        return [p[0] / l * o.hole.radius, p[1] / l * o.hole.radius];
      });
      wall(holePts, false, function (i) { return i / n; });
    }

    for (const top of [false, true]) {
      const s = top ? 1 : 0, y = top ? y1 : y0;
      const outer = P.length / 3;
      for (let i = 0; i <= n; i++) {
        const q = rot(outline[i % n], s);
        P.push(q[0], y, q[1]);
        UV.push(0.5 + 0.5 * q[0] / R, 0.5 + 0.5 * q[1] / R);
      }
      if (holePts) {
        const inner = P.length / 3;
        for (let i = 0; i <= n; i++) {
          const q = rot(holePts[i % n], s);
          P.push(q[0], y, q[1]);
          UV.push(0.5 + 0.5 * q[0] / R, 0.5 + 0.5 * q[1] / R);
        }
        for (let i = 0; i < n; i++) {
          const p0 = outer + i, p1 = outer + i + 1, q0 = inner + i, q1 = inner + i + 1;
          if (top) I.push(q1, p1, p0, q0, q1, p0); else I.push(p0, p1, q1, p0, q1, q0);
        }
      } else {
        const center = P.length / 3;
        P.push(0, y, 0);
        UV.push(0.5, 0.5);
        for (let i = 0; i < n; i++) {
          if (top) I.push(center, outer + i + 1, outer + i); else I.push(center, outer + i, outer + i + 1);
        }
      }
    }
    return make(P, I, UV);
  }

  /* ---------- 轮廓 ---------- */

  /** 星形轮廓：points 个尖，rOuter / rInner 为外、内半径。 */
  function starOutline(points, rOuter, rInner) {
    const out = [];
    for (let k = 0; k < points * 2; k++) {
      const a = Math.PI * k / points, r = k % 2 === 0 ? rOuter : rInner;
      out.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    return out;
  }

  /** 齿轮轮廓：teeth 个梯形齿，rRoot / rTip 为齿根、齿顶半径。 */
  function gearOutline(teeth, rRoot, rTip) {
    const out = [], pitch = TAU / teeth;
    const shape = [[0.00, rRoot], [0.22, rTip], [0.50, rTip], [0.72, rRoot], [0.86, rRoot]];
    for (let t = 0; t < teeth; t++) {
      for (const s of shape) {
        const a = (t + s[0]) * pitch;
        out.push([s[1] * Math.cos(a), s[1] * Math.sin(a)]);
      }
    }
    return out;
  }

  /** 二维 Catmull-Rom 样条：每段采样 per 个点（用于把少量轮廓控制点磨成光滑曲线）。 */
  function catmullRom2D(pts, per) {
    const out = [], n = pts.length;
    for (let i = 0; i < n - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(n - 1, i + 2)];
      for (let k = 0; k < per; k++) {
        const t = k / per, t2 = t * t, t3 = t2 * t;
        const f = function (a, b, c, d) {
          return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
        };
        out.push([Math.max(0, f(p0[0], p1[0], p2[0], p3[0])), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    out.push(pts[n - 1].slice());
    return out;
  }

  /** 折线上按下标比例取点（点列每段采样数相同时近似按弧长）。 */
  function samplePolyline(pts, t) {
    const x = Math.min(1, Math.max(0, t)) * (pts.length - 1);
    const i = Math.min(pts.length - 2, Math.floor(x)), f = x - i;
    return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
  }

  /* ---------- 组合形体 ---------- */

  /** 扭曲星柱：星形截面沿高度扭转。 */
  function starPrism(o) {
    o = o || {};
    return extrude({
      outline: starOutline(o.points || 5, o.radius || 0.5, o.innerRadius || 0.26),
      y0: 0, y1: o.height || 1.5,
      twist: o.twist !== undefined ? o.twist : Math.PI / 2,
      heightSegments: o.heightSegments || 24
    });
  }

  /** 带中心孔的齿轮。 */
  function gear(o) {
    o = o || {};
    return extrude({
      outline: gearOutline(o.teeth || 12, o.rootRadius || 0.44, o.tipRadius || 0.58),
      y0: 0, y1: o.thickness || 0.22,
      hole: { radius: o.holeRadius || 0.2 }
    });
  }

  /** 刻面宝石：少分段旋转体，配合小折痕角得到平直刻面。 */
  function gem(o) {
    o = o || {};
    const s = o.scale || 1;
    return lathe({
      segments: o.segments || 10,
      profile: [[0, 0], [0.5 * s, 0.42 * s], [0.5 * s, 0.5 * s], [0.26 * s, 0.72 * s], [0, 0.72 * s]]
    });
  }

  /** 双耳瓶：空心瓶身（旋转体，瓶口有真实内壁）+ 两个圆管把手，合并为一个网格。 */
  function amphora(o) {
    o = o || {};
    const per = o.spanSamples || 8;
    const outerWall = catmullRom2D(
      [[0.30, 0.04], [0.46, 0.30], [0.62, 0.80], [0.60, 1.20], [0.42, 1.55], [0.25, 1.75], [0.22, 1.92], [0.30, 2.05]], per);
    const innerWall = catmullRom2D(
      [[0.24, 2.05], [0.17, 1.92], [0.20, 1.75], [0.37, 1.55], [0.54, 1.20], [0.56, 0.80], [0.40, 0.32], [0, 0.14]], per);
    const body = lathe({ profile: [[0, 0], [0.26, 0]].concat(outerWall, innerWall), segments: o.segments || 48 });

    const handle = catmullRom2D([[0.20, 1.82], [0.50, 1.98], [0.78, 1.75], [0.72, 1.40], [0.56, 1.22]], per);
    const parts = [body];
    for (const phi of [0, Math.PI]) {
      const c = Math.cos(phi), s = Math.sin(phi);
      parts.push(tube({
        path: function (t) {
          const q = samplePolyline(handle, t);
          return [q[0] * c, q[1], q[0] * s];
        },
        tube: 0.055, tubularSegments: 40, radialSegments: 12
      }));
    }
    return MR.MeshData.merge(parts);
  }

  /** 展台：两级带倒角的圆台。 */
  function plinth(o) {
    o = o || {};
    const R = o.radius || 3, H = o.height || 0.42;
    return lathe({
      segments: o.segments || 96,
      profile: [[0, 0], [R, 0], [R, H * 0.38], [R - 0.08, H * 0.52], [R - 0.28, H * 0.52],
        [R - 0.28, H * 0.86], [R - 0.34, H], [0, H]]
    });
  }

  /** 长方体：六个面各自成网格，棱上的顶点重复（由管线按位置合并，按折痕角分开法线）。 */
  function box(o) {
    o = o || {};
    const half = [(o.width || 1) / 2, (o.height || 1) / 2, (o.depth || 1) / 2];
    const P = [], UV = [], I = [];
    // [法线轴, u 轴, v 轴, 该面在法线轴上的坐标]，满足 e_u × e_v = ±e_法线
    const faces = [[0, 1, 2, half[0]], [0, 2, 1, -half[0]], [1, 2, 0, half[1]], [1, 0, 2, -half[1]], [2, 0, 1, half[2]], [2, 1, 0, -half[2]]];
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const f of faces) {
      const base = P.length / 3;
      for (const c of corners) {
        const p = [0, 0, 0];
        p[f[0]] = f[3]; p[f[1]] = c[0] * half[f[1]]; p[f[2]] = c[1] * half[f[2]];
        P.push(p[0], p[1], p[2]);
        UV.push(c[0] * 0.5 + 0.5, c[1] * 0.5 + 0.5);
      }
      I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return make(P, I, UV);
  }

  /** 竖直的墙：位于 XY 平面、朝向 +Z 的矩形，底边在 y = 0，水平居中。 */
  function wall(o) {
    o = o || {};
    const w = (o.width || 2) / 2, h = o.height || 2;
    return make([-w, 0, 0, w, 0, 0, w, h, 0, -w, h, 0], [0, 1, 2, 0, 2, 3], [0, 0, 1, 0, 1, 1, 0, 1]);
  }

  MR.MeshGen = {
    sphere: sphere, torus: torus, torusKnot: torusKnot, roundedBox: roundedBox, box: box, wall: wall,
    lathe: lathe, disc: disc, tube: tube, extrude: extrude,
    starPrism: starPrism, gear: gear, gem: gem, amphora: amphora, plinth: plinth,
    starOutline: starOutline, gearOutline: gearOutline, catmullRom2D: catmullRom2D
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
