/*
 * naiwa-surface.js — 奶蛙（Naiwa）网格物体
 *
 * 几何：保留 32 位索引缓冲。顶点只按“地形”那部分深度位移；刻槽比三角形边长还细
 *       （槽宽 0.015，三角形边长约 0.006），按顶点位移会欠采样，所以刻槽交给片元着色器。
 * 着色：逐像素由插值后的相位和梯度模算出刻槽剖面，做法线扰动、槽内自阴影和环境遮蔽；
 *       剖面按像素足迹解析预滤波，刻线在远处不会出摩尔纹。
 *
 * 依赖 three.js r128。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const THREE = root.THREE;

  const MATERIALS = {
    // 队友的导出里没有颜色数据，没有指定材质时默认用黄色
    ceramic: { label: '黄色陶瓷', color: 0xf4c430, roughness: 0.45, metalness: 0.0, earthMix: 0 },
    bronze: { label: '青铜', color: 0xb48a55, roughness: 0.38, metalness: 0.85, earthMix: 0 },
    plaster: { label: '石膏', color: 0xd8d5cf, roughness: 0.92, metalness: 0.0, earthMix: 0 },
    earth: { label: '地球', color: 0xffffff, roughness: 0.6, metalness: 0.0, earthMix: 1 }
  };

  /** 面积加权顶点法线 */
  function vertexNormals(P, F) {
    const n = new Float32Array(P.length);
    for (let f = 0; f < F.length; f += 3) {
      const a = 3 * F[f], b = 3 * F[f + 1], c = 3 * F[f + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      n[a] += nx; n[a + 1] += ny; n[a + 2] += nz;
      n[b] += nx; n[b + 1] += ny; n[b + 2] += nz;
      n[c] += nx; n[c + 1] += ny; n[c + 2] += nz;
    }
    for (let i = 0; i < n.length; i += 3) {
      const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
      n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
    }
    return n;
  }

  /**
   * 相位在表面上的梯度方向（逐顶点，已归一化）。
   * 片元着色器用它决定槽壁朝向；不用屏幕导数推方向，因为掠射角下屏幕导数不稳定。
   */
  function phaseGradient(P, F, phase) {
    const N = P.length / 3;
    const acc = new Float32Array(3 * N);
    for (let f = 0; f < F.length; f += 3) {
      const a = F[f], b = F[f + 1], c = F[f + 2];
      const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2];
      const e1x = P[3 * b] - ax, e1y = P[3 * b + 1] - ay, e1z = P[3 * b + 2] - az;
      const e2x = P[3 * c] - ax, e2y = P[3 * c + 1] - ay, e2z = P[3 * c + 2] - az;
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const nn = nx * nx + ny * ny + nz * nz;
      if (nn < 1e-24) continue;
      const dp1 = phase[2 * b] - phase[2 * a], dp2 = phase[2 * c] - phase[2 * a];
      // 面内线性函数 p = p0 + dp1·b1 + dp2·b2 的表面梯度
      const gx = (dp1 * (e2y * nz - e2z * ny) + dp2 * (ny * e1z - nz * e1y)) / nn;
      const gy = (dp1 * (e2z * nx - e2x * nz) + dp2 * (nz * e1x - nx * e1z)) / nn;
      const gz = (dp1 * (e2x * ny - e2y * nx) + dp2 * (nx * e1y - ny * e1x)) / nn;
      acc[3 * a] += gx; acc[3 * a + 1] += gy; acc[3 * a + 2] += gz;
      acc[3 * b] += gx; acc[3 * b + 1] += gy; acc[3 * b + 2] += gz;
      acc[3 * c] += gx; acc[3 * c + 1] += gy; acc[3 * c + 2] += gz;
    }
    for (let i = 0; i < acc.length; i += 3) {
      const l = Math.hypot(acc[i], acc[i + 1], acc[i + 2]);
      if (l > 1e-12) { acc[i] /= l; acc[i + 1] /= l; acc[i + 2] /= l; }
    }
    return acc;
  }

  const VERT_DECL = `
attribute vec2 aPhase;
attribute vec3 aGradP;
attribute vec3 aQ;
attribute float aMeters;
varying vec2 vPhase;
varying vec3 vGradP;
varying vec3 vQ;
varying float vMeters;
varying vec3 vObjPos;
varying vec3 vObjNormal;
`;

  const VERT_MAIN = `
vPhase = aPhase;
vGradP = aGradP;
vQ = aQ;
vMeters = aMeters;
vObjPos = position;
vObjNormal = normal;
`;

  const FRAG_DECL = `
uniform float uGrooveWidth;
uniform float uGrooveDepth;
uniform float uGrooveGain;
uniform float uGrooveTint;
uniform float uCavity;
uniform float uShadowSoft;
uniform float uEarthMix;
uniform float uLon;
uniform int uProfile;
uniform sampler2D uEarth;
uniform mat3 normalMatrix;

uniform float uDensity;      // 渲染倍率：密度（相位和梯度一起缩放，线宽不变）
uniform float uWidthScale;   // 渲染倍率：槽宽
uniform int uLook;           // 线条外观：-1 无 0 雕刻 1 色带 2 自发光 3 金属线 4 极光 5 宝石
uniform vec3 uLookA;
uniform vec3 uLookB;
uniform vec4 uLookP;         // 各外观自己的参数
uniform float uTime;
uniform int uMatMode;        // 本身的材质：0 无 1 木纹 2 大理石 3 陶瓷釉面
uniform vec3 uMatA;
uniform vec3 uMatB;
uniform vec4 uMatP;          // 尺度、对比度、粗糙度、裂纹宽度

varying vec2 vPhase;
varying vec3 vGradP;
varying vec3 vQ;
varying float vMeters;
varying vec3 vObjPos;
varying vec3 vObjNormal;

// 剖面：x = 0 在槽中心，x = 1 在槽边
float nwProfile(float x) {
  x = min(x, 1.0);
  if (uProfile == 1) return 1.0 - x;
  if (uProfile == 2) return 1.0 - x * x;
  return 0.5 + 0.5 * cos(3.141592653589793 * x);
}

float nwWrap(float s) { return s - floor(s + 0.5); }

// 剖面对相位距离 s（周期）的一阶原函数，a 为半宽（周期）。奇函数，按周期延拓。
float nwF1(float s, float a) {
  float n = floor(s + 0.5);
  float r = s - n;
  float ar = abs(r);
  float h;
  if (ar <= a) {
    if (uProfile == 1) h = ar - ar * ar / (2.0 * a);
    else if (uProfile == 2) h = ar - ar * ar * ar / (3.0 * a * a);
    else h = 0.5 * ar + a / 6.283185307179586 * sin(3.141592653589793 * ar / a);
  } else {
    h = (uProfile == 2) ? 2.0 * a / 3.0 : 0.5 * a;
  }
  float mean = (uProfile == 2) ? 4.0 * a / 3.0 : a;
  return sign(r) * h + n * mean;
}

// 刻槽量（主函数里赋值，自阴影函数要用）
float nwD, nwS, nwA, nwGl, nwL;
vec3 nwN, nwChat;
vec3 nwEmis;          // 线条发出的光
float nwRough;        // 线条的粗糙度（< 0 表示不改）
float nwMetal;        // 线条的金属度（< 0 表示不改）
float nwCover;        // 线条颜色盖住底色的比例
float nwMatRough;     // 材质纹理给的粗糙度（< 0 表示不改）
float nwBevel;        // 金属线的凸起程度
float nwAlong;        // 沿线方向的坐标（物体空间）

// ---- 噪声：材质纹理和宝石刻面用，逐像素在物体空间里算 ----
float nwHash(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 nwHash3(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
float nwNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(nwHash(i), nwHash(i + vec3(1.0, 0.0, 0.0)), f.x),
                 mix(nwHash(i + vec3(0.0, 1.0, 0.0)), nwHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(nwHash(i + vec3(0.0, 0.0, 1.0)), nwHash(i + vec3(1.0, 0.0, 1.0)), f.x),
                 mix(nwHash(i + vec3(0.0, 1.0, 1.0)), nwHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
float nwFbm(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * nwNoise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return v;
}
// Worley：返回 (到最近特征点的距离, 到次近特征点的距离)；两者之差很小的地方就是细胞边界
vec2 nwWorley(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  float d1 = 8.0, d2 = 8.0;
  for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) for (int c = -1; c <= 1; c++) {
    vec3 g = vec3(float(a), float(b), float(c));
    vec3 r = g + nwHash3(i + g) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  }
  return sqrt(vec2(d1, d2));
}

// 第 idx 个光源在刻槽里的自阴影：0 = 全挡，1 = 不挡。
// 光源直接取 three.js 的灯光数组，所以有几个光源就计算几个。
float nwLightShadow(int idx, vec3 viewPos) {
  vec3 Lv = vec3(0.0, 1.0, 0.0);
  #if NUM_DIR_LIGHTS > 0
  if (idx < NUM_DIR_LIGHTS) Lv = directionalLights[ idx ].direction;
  #endif
  #if NUM_POINT_LIGHTS > 0
  if (idx >= NUM_DIR_LIGHTS && idx < NUM_DIR_LIGHTS + NUM_POINT_LIGHTS) Lv = pointLights[ idx - NUM_DIR_LIGHTS ].position - viewPos;
  #endif
  vec3 L = normalize(transpose(normalMatrix) * normalize(Lv));   // 物体空间，指向光源
  float ln = dot(L, nwN);
  if (uLook != 0 || nwD <= 0.0 || ln <= 1e-3 || dot(nwChat, nwChat) < 0.5) return 1.0;
  float h0 = -nwD * nwProfile(abs(nwS) / nwA);
  float tMax = nwD / ln;
  float ds = dot(L, nwChat) * nwGl;
  float sh = 1.0;
  for (int i = 1; i <= 10; i++) {
    float u = float(i) / 10.0;
    float t = tMax * u * u;
    float hs = -nwD * nwProfile(abs(nwWrap(nwS + ds * t)) / nwA);
    float hr = h0 + ln * t;
    sh = min(sh, clamp(1.0 + (hr - hs) / (uShadowSoft * t + 1e-7), 0.0, 1.0));
  }
  // 刻线比像素还细时，逐点步进没有意义，退回到不遮挡
  return mix(sh, 1.0, smoothstep(0.5 * nwA, 2.0 * nwA, abs(nwL)));
}
`;

  // 刻槽量：像素内平均剖面值、平均斜率、槽内自阴影、环境遮蔽
  const FRAG_GROOVE = `
float nwP = vPhase.x * uDensity;
float nwG = max(vPhase.y, 1e-6) * uDensity;
float nwA = 0.5 * uGrooveWidth * uWidthScale * nwG;
float nwS = nwWrap(nwP);
nwD = uGrooveDepth * uGrooveGain;
nwN = normalize(vObjNormal);
float nwPx = dFdx(nwP), nwPy = dFdy(nwP);
nwChat = dot(vGradP, vGradP) > 1e-12 ? normalize(vGradP) : vec3(0.0);
nwGl = nwG;

// 像素足迹（相位/像素）：沿变化大的方向用原函数精确求平均，另一方向取中点
nwL = abs(nwPx) > abs(nwPy) ? nwPx : nwPy;
float nwSm = abs(nwPx) > abs(nwPy) ? nwPy : nwPx;
float nwAvg, nwSlope;
if (abs(nwL) < 1e-4) {
  nwAvg = nwProfile(abs(nwS) / nwA);
  nwSlope = (nwProfile(abs(nwWrap(nwS + 1e-3)) / nwA) - nwProfile(abs(nwWrap(nwS - 1e-3)) / nwA)) / 2e-3;
} else {
  float c = nwS + 0.5 * nwSm;
  nwAvg = (nwF1(c + nwL, nwA) - nwF1(c - nwL, nwA)) / nwL;
  nwSlope = (nwProfile(abs(nwWrap(c + nwL)) / nwA) - nwProfile(abs(nwWrap(c - nwL)) / nwA)) / (2.0 * nwL);
}

float nwAO = 1.0 - uCavity * nwAvg * uGrooveGain;
nwAlong = dot(vObjPos, normalize(cross(nwN, nwChat) + vec3(1e-5)));

// 底色：可选地球影像（按球面坐标做经纬度查找）
if (uEarthMix > 0.0) {
  vec3 q = normalize(vQ);
  float eu = fract(0.5 + atan(q.x, q.z) / 6.283185307179586 + uLon / 360.0);
  float ev = 0.5 - asin(clamp(q.y, -1.0, 1.0)) / 3.141592653589793;
  diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(uEarth, vec2(eu, 1.0 - ev)).rgb, uEarthMix);
}

// 本身的材质：逐像素在物体空间里算，不需要 UV；一个像素跨过很多条纹时退化成平均色，避免闪烁
nwMatRough = -1.0;
if (uMatMode == 1) {                       // 木纹：到生长轴（物体 Y 轴）的距离取年轮
  vec3 p = vObjPos * uMatP.x;
  vec2 w = vec2(nwFbm(p * 1.3), nwFbm(p * 1.3 + 7.3)) - 0.5;
  float rad = length(p.xz + w * 0.9) * 7.0;
  float ring = fract(rad);
  float g = smoothstep(0.1, 0.3, ring) - smoothstep(0.7, 0.95, ring);
  g = mix(g, 0.45, clamp(fwidth(rad) * 1.5, 0.0, 1.0));
  float fibre = nwNoise(vec3(p.x * 40.0, p.y * 2.5, p.z * 40.0));
  diffuseColor.rgb = mix(uMatA, uMatB, g) * (0.86 + 0.28 * fibre);
  nwMatRough = clamp(uMatP.z + 0.18 * (1.0 - g), 0.0, 1.0);
} else if (uMatMode == 2) {                // 大理石：正弦条纹加湍流
  vec3 p = vObjPos * uMatP.x;
  float t = nwFbm(p * 1.1);
  float ph = (p.x + p.y * 0.7 + p.z * 0.4) * 2.6 + t * uMatP.y * 8.0;
  float v = 0.5 + 0.5 * sin(ph);
  v = mix(v, 0.5, clamp(fwidth(ph) * 0.6, 0.0, 1.0));
  diffuseColor.rgb = mix(uMatA, uMatB, pow(v, 4.0));
  nwMatRough = uMatP.z;
} else if (uMatMode == 3) {                // 陶瓷釉面：底色、开片裂纹、细斑
  vec3 p = vObjPos * uMatP.x;
  vec2 w = nwWorley(p);
  float crack = 1.0 - smoothstep(0.0, max(0.01, uMatP.w), w.y - w.x);
  float speck = step(0.93, nwHash(floor(p * 9.0)));
  diffuseColor.rgb = mix(uMatA, uMatB, crack * 0.85) * (1.0 - 0.25 * speck);
  nwMatRough = mix(uMatP.z, 0.9, crack);
}

// 线条外观
nwEmis = vec3(0.0); nwRough = -1.0; nwMetal = -1.0; nwCover = 0.0; nwBevel = 0.0;
vec3 nwLineCol = diffuseColor.rgb;
if (uLook == 0) {                          // 雕刻：槽内略微压暗（法线、自阴影、环境遮蔽在后面的片段里）
  diffuseColor.rgb *= 1.0 - uGrooveTint * nwAvg * uGrooveGain;
} else if (uLook == 1) {                   // 平滑色带：按相位在两种颜色之间交替，没有深度
  float t = 0.5 + 0.5 * sin(6.283185307179586 * nwP);
  float e = clamp(uLookP.y, 0.02, 0.5);
  t = smoothstep(0.5 - e, 0.5 + e, t);
  t = mix(t, 0.5, clamp(fwidth(nwP) * 2.0, 0.0, 1.0));
  nwLineCol = mix(uLookA, uLookB, t);
  nwCover = 1.0; nwRough = uLookP.z;
} else if (uLook == 2) {                   // 自发光：线上发出带光晕的光，可沿线的方向流动
  float m = 1.0 - smoothstep(0.0, 1.0 + uLookP.y, abs(nwS) / nwA);
  float flow = 0.65 + 0.35 * sin(nwAlong * 6.0 - uTime * uLookP.w * 3.0);
  nwEmis = uLookA * uLookP.x * m * m * flow;
} else if (uLook == 3) {                   // 金属描线：线上是金属，略微凸起
  nwLineCol = uLookA; nwCover = nwAvg; nwMetal = 1.0; nwRough = uLookP.x; nwBevel = uLookP.y;
} else if (uLook == 4) {                   // 极光：线中心一种颜色、边缘另一种颜色，竖丝随时间流动
  float x = abs(nwS) / nwA / (1.0 + uLookP.y);
  float m = pow(clamp(1.0 - x, 0.0, 1.0), 1.5);
  vec3 col = mix(uLookA, uLookB, smoothstep(0.05, 0.85, x));
  float strands = nwNoise(vec3(nwAlong * uLookP.z, uTime * uLookP.w * 0.6, nwP * 0.37));
  nwEmis = col * uLookP.x * m * (0.3 + 0.7 * strands);
} else if (uLook == 5) {                   // 宝石镶嵌：每个刻面一个朝向，反射环境；红蓝通道的反射方向略偏（色散）
  vec3 rnd = nwHash3(floor(vObjPos * uLookP.x)) * 2.0 - 1.0;
  vec3 nf = normalize(nwN + rnd * 0.6);
  vec3 wv = inverseTransformDirection(normalize(vViewPosition), viewMatrix);
  vec3 wn = inverseTransformDirection(normalize(normalMatrix * nf), viewMatrix);
  vec3 t1 = normalize(cross(wn, vec3(0.31, 0.9, 0.22)) + vec3(1e-4));
  vec3 gem = vec3(0.4);
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
    float dd = 0.02 + 0.08 * uLookP.z;
    gem = vec3(textureCubeUV(envMap, reflect(-wv, normalize(wn + t1 * dd)), 0.03).r,
               textureCubeUV(envMap, reflect(-wv, wn), 0.03).g,
               textureCubeUV(envMap, reflect(-wv, normalize(wn - t1 * dd)), 0.03).b) * envMapIntensity;
  #endif
  float fres = 0.17 + 0.83 * pow(1.0 - clamp(dot(wv, wn), 0.0, 1.0), 5.0);
  nwEmis = gem * fres * uLookP.y * nwAvg;
  float xr = abs(nwS) / nwA;
  float rim = smoothstep(0.7, 0.85, xr) * (1.0 - smoothstep(0.98, 1.15, xr));   // 线边缘一圈金属包边
  nwLineCol = mix(uLookA * 0.3, uLookB, rim);
  nwCover = nwAvg; nwRough = mix(0.08, 0.35, rim); nwMetal = rim;
}
diffuseColor.rgb = mix(diffuseColor.rgb, nwLineCol, nwCover);
`;

  const FRAG_ROUGHNESS = `
roughnessFactor = mix(roughnessFactor, mix(0.22, 0.82, smoothstep(-30.0, 30.0, vMeters)), uEarthMix);
if (nwMatRough >= 0.0) roughnessFactor = nwMatRough;
if (uLook == 0) roughnessFactor = min(1.0, roughnessFactor + 0.25 * nwAvg * uGrooveGain);
if (nwRough >= 0.0) roughnessFactor = mix(roughnessFactor, nwRough, nwCover);
`;

  const FRAG_METAL = `
if (nwMetal >= 0.0) metalnessFactor = mix(metalnessFactor, nwMetal, nwCover);
`;

  const FRAG_EMISSIVE = `
totalEmissiveRadiance += nwEmis;
`;

  const FRAG_NORMAL = `
if (uLook == 0) normal = normalize(normalMatrix * normalize(nwN + nwD * (2.0 / (uGrooveWidth * uWidthScale)) * nwSlope * nwChat));
else if (uLook == 3) normal = normalize(normalMatrix * normalize(nwN - nwBevel * nwD * (2.0 / (uGrooveWidth * uWidthScale)) * nwSlope * nwChat));
`;

  const FRAG_LIGHT = `
if (uLook == 0) {
  reflectedLight.indirectDiffuse *= nwAO;
  reflectedLight.indirectSpecular *= nwAO;
}
`;

  class NaiwaSurface {
    /**
     * @param {object} data  MR.Naiwa.load() 的结果
     * @param {object} [options]  material: 'ceramic'（黄色，默认）| 'bronze' | 'plaster' | 'earth'
     */
    constructor(data, options) {
      options = options || {};
      this.data = data;
      this.name = 'naiwa';
      this.label = '奶蛙 Naiwa';
      const c = data.graph.config;
      this.config = c;



      this.uniforms = {
        uGrooveWidth: { value: c.tool.width },
        uGrooveDepth: { value: c.tool.depth },
        uGrooveGain: { value: 1.0 },
        uGrooveTint: { value: 0.22 },
        uCavity: { value: 0.45 },
        uShadowSoft: { value: 0.6 },
        uEarthMix: { value: 0 },
        uLon: { value: c.longitude !== undefined ? c.longitude : 0 },
        uProfile: { value: c.tool.profile === 'V' ? 1 : (c.tool.profile === 'U' ? 2 : 0) },
        uEarth: { value: null },
        uDensity: { value: 1 },
        uWidthScale: { value: 1 },
        uLook: { value: 0 },
        uLookA: { value: new THREE.Color(1, 1, 1) },
        uLookB: { value: new THREE.Color(0, 0, 0) },
        uLookP: { value: new THREE.Vector4(1, 0.5, 0.5, 0) },
        uTime: MR.timeUniform,
        uMatMode: { value: 0 },
        uMatA: { value: new THREE.Color(1, 1, 1) },
        uMatB: { value: new THREE.Color(0, 0, 0) },
        uMatP: { value: new THREE.Vector4(1, 1, 0.5, 0.05) }
      };

      const mat = this.material = new THREE.MeshStandardMaterial({ color: 0xf4c430, roughness: 0.45, metalness: 0 });
      mat.envMapIntensity = 0.6;
      const uniforms = this.uniforms;
      mat.onBeforeCompile = function (shader) {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace('void main() {', VERT_DECL + 'void main() {')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MAIN);
        shader.fragmentShader = shader.fragmentShader
          .replace('void main() {', FRAG_DECL + 'void main() {')
          .replace('#include <map_fragment>', '#include <map_fragment>\n' + FRAG_GROOVE)
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FRAG_ROUGHNESS)
          .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + FRAG_METAL)
          .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL)
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + FRAG_EMISSIVE)
          .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + FRAG_LIGHT);
        // 逐光源的槽内自阴影：改写 three 的光照循环，让每个光源的贡献乘上自己的遮挡
        const lights = THREE.ShaderChunk.lights_fragment_begin
          .replace('getDirectionalDirectLightIrradiance( directionalLight, geometry, directLight );',
            'getDirectionalDirectLightIrradiance( directionalLight, geometry, directLight );\n\t\tdirectLight.color *= nwLightShadow( UNROLLED_LOOP_INDEX, geometry.position );')
          .replace('getPointDirectLightIrradiance( pointLight, geometry, directLight );',
            'getPointDirectLightIrradiance( pointLight, geometry, directLight );\n\t\tdirectLight.color *= nwLightShadow( UNROLLED_LOOP_INDEX, geometry.position );');
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', lights);
      };
      mat.customProgramCacheKey = function () { return 'naiwa-groove-3'; };

      this.geometry = new THREE.BufferGeometry();
      this.mesh = new THREE.Mesh(this.geometry, mat);
      this.mesh.name = this.name;
      this.mesh.castShadow = true;
      this.mesh.receiveShadow = true;

      this.wire = new THREE.Mesh(this.geometry, new THREE.MeshBasicMaterial({
        color: MR.srgb(0x1b2430), wireframe: true, transparent: true, opacity: 0.3, depthWrite: false
      }));
      this.wire.visible = false;
      this.wire.userData.helper = true;        // 导出照片时隐藏
      this.mesh.add(this.wire);
      this._overlay = null;
      this._rebuild();

      this._listeners = [];
      this._blocks = null;

      this.setMaterial(options.material || 'ceramic');
    }

    /** 按当前数据重建几何和刻槽参数 */
    _rebuild() {
      const data = this.data, c = data.graph.config;
      const N = data.V.length / 3, M = data.F.length / 3;
      // 顶点只按地形位移。graph.displaced 为真时（队友的地球图层），地形和刻槽已经烘进 V，不再位移
      const P = new Float32Array(data.V);
      if (!data.graph.displaced) {
        const split = MR.Naiwa.splitDepth(data);
        const baseN = vertexNormals(data.V, data.F);
        for (let i = 0; i < N; i++) {
          const d = split.relief[i];
          P[3 * i] -= d * baseN[3 * i];
          P[3 * i + 1] -= d * baseN[3 * i + 1];
          P[3 * i + 2] -= d * baseN[3 * i + 2];
        }
      }
      const g = this.geometry;
      g.setAttribute('position', new THREE.BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(vertexNormals(P, data.F), 3));
      g.setAttribute('aPhase', new THREE.BufferAttribute(data.phase, 2));
      g.setAttribute('aGradP', new THREE.BufferAttribute(phaseGradient(data.V, data.F, data.phase), 3));
      g.setAttribute('aQ', new THREE.BufferAttribute(data.Q, 3));
      g.setAttribute('aMeters', new THREE.BufferAttribute(data.meters, 1));
      g.setIndex(new THREE.BufferAttribute(data.F, 1));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      this.config = c;
      this.meshData = { positions: P, indices: data.F };     // 供分块、面索引等通用工具使用（与画出来的表面一致）
      this.stats = { vertices: N, triangles: M, bounds: MR.MeshData.bounds({ positions: P }) };
      const u = this.uniforms;
      u.uGrooveWidth.value = c.tool.width;
      u.uGrooveDepth.value = c.tool.depth;
      u.uProfile.value = c.tool.profile === 'V' ? 1 : (c.tool.profile === 'U' ? 2 : 0);
      u.uLon.value = c.longitude !== undefined ? c.longitude : 0;
    }

    /** 换成另一份导出（同一个网格、不同的刻线），物体位置不变 */
    setData(data) {
      this.data = data;
      this._rebuild();
      this._emit();
    }

    /** 面索引上色、高亮、曲线用的叠加层（导出照片时隐藏） */
    getFaceOverlay() {
      if (!this._overlay) this._overlay = new MR.FaceOverlay(this.mesh, this.meshData);
      return this._overlay;
    }

    /** 材质预设：ceramic / bronze / plaster / earth */
    setMaterial(name) {
      const m = MATERIALS[name] || MATERIALS.ceramic;
      this.materialName = MATERIALS[name] ? name : 'ceramic';
      this._color = m.color; this._roughness = m.roughness; this._metalness = m.metalness; this._earthMix = m.earthMix;
      this._applyMaterial();
    }

    /** 把颜色、粗糙度、金属度、分块、黏土状态写到材质上 */
    _applyMaterial() {
      const mat = this.material;
      mat.color.copy(MR.srgb(this._clay ? 0xd8d4cc : (this._blocks ? 0xffffff : this._color)));
      mat.roughness = this._clay ? 0.82 : this._roughness;
      mat.metalness = this._clay ? 0 : this._metalness;
      this.uniforms.uEarthMix.value = this._clay ? 0 : this._earthMix;
      mat.vertexColors = !!this._blocks && !this._clay;
      mat.needsUpdate = true;
      this._emit();
    }

    /** 自定义颜色（会退出“地球”贴图材质） */
    setColor(hex) {
      this._color = hex; this._earthMix = 0; this.materialName = 'custom';
      this._applyMaterial();
    }

    setRoughness(v) { this._roughness = v; this._applyMaterial(); }
    setMetalness(v) { this._metalness = v; this._applyMaterial(); }

    /** 欧拉角旋转（弧度，XYZ 顺序） */
    setRotation(x, y, z) {
      this.mesh.rotation.set(x, y, z, 'XYZ');
      this.mesh.updateMatrixWorld(true);
      this._emit();
    }

    setScale(s) {
      this.mesh.scale.setScalar(s);
      this.mesh.updateMatrixWorld(true);
      this._emit();
    }

    /** 分块上色：labels 为逐顶点块号（0 = 不上色），palette 为各块颜色。传 null 清除。 */
    setBlocks(labels, palette) {
      const g = this.geometry;
      this._blocks = labels ? { labels: labels, palette: palette } : null;
      if (!labels) {
        if (g.attributes.color) g.deleteAttribute('color');
      } else {
        const N = this.data.V.length / 3, F = this.data.F.length / 3;
        const perFace = labels.length === F;               // 逐面的块号（索引几何：顶点取它所在的某个面的块号）
        let vface = null;
        if (perFace) {
          vface = new Uint32Array(N);
          for (let f = 0; f < F; f++) {
            vface[this.data.F[3 * f]] = f; vface[this.data.F[3 * f + 1]] = f; vface[this.data.F[3 * f + 2]] = f;
          }
        }
        const col = new Float32Array(3 * N);
        const pal = palette.map(function (h) { return MR.srgb(h); });
        for (let v = 0; v < N; v++) {
          const l = perFace ? labels[vface[v]] : labels[v];
          if (l > 0) {
            const c = pal[(l - 1) % pal.length];
            col[3 * v] = c.r; col[3 * v + 1] = c.g; col[3 * v + 2] = c.b;
          } else {
            col[3 * v] = col[3 * v + 1] = col[3 * v + 2] = 1;
          }
        }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      }
      this._applyMaterial();
    }

    /** 地球影像（等距圆柱投影，北在上），用于 earth 材质 */
    setEarthTexture(tex) {
      this.uniforms.uEarth.value = tex;
      this._emit();
    }

  /** 刻槽强度：1 = 导出值，0 = 关闭 */
  setGrooveGain(gain) {
    this.uniforms.uGrooveGain.value = gain;
    this._emit();
  }

  /** 线条外观：{ mode: 'none' | 'engrave' | 'band' | 'glow' | 'metal' | 'aurora' | 'gem', a, b, p: [4 个数] } */
  setLook(look) {
    const ids = { none: -1, engrave: 0, band: 1, glow: 2, metal: 3, aurora: 4, gem: 5 };
    const u = this.uniforms, p = look.p || [];
    u.uLook.value = ids[look.mode] !== undefined ? ids[look.mode] : 0;
    u.uLookA.value.copy(MR.srgb(look.a !== undefined ? look.a : 0xffffff));
    u.uLookB.value.copy(MR.srgb(look.b !== undefined ? look.b : 0x000000));
    u.uLookP.value.set(p[0] !== undefined ? p[0] : 1, p[1] !== undefined ? p[1] : 0.5,
      p[2] !== undefined ? p[2] : 0.5, p[3] !== undefined ? p[3] : 0);
    this.look = look;
    this._emit();
  }

  /** 渲染倍率：{ density, width, depth }，1 = 导出值 */
  setRender(r) {
    const u = this.uniforms;
    u.uDensity.value = r.density !== undefined ? r.density : 1;
    u.uWidthScale.value = r.width !== undefined ? r.width : 1;
    u.uGrooveGain.value = r.depth !== undefined ? r.depth : 1;
    this.render = r;
    this._emit();
  }

  /** 本身的材质纹理：mode '' | 'wood' | 'marble' | 'glaze'；mat: { a, b, p: [尺度, 对比度, 粗糙度, 裂纹宽度] } */
  setMatMode(mode, mat) {
    const ids = { wood: 1, marble: 2, glaze: 3 };
    const u = this.uniforms;
    mat = mat || {};
    const p = mat.p || [];
    u.uMatMode.value = ids[mode] || 0;
    u.uMatA.value.copy(MR.srgb(mat.a !== undefined ? mat.a : 0xffffff));
    u.uMatB.value.copy(MR.srgb(mat.b !== undefined ? mat.b : 0x000000));
    u.uMatP.value.set(p[0] !== undefined ? p[0] : 1, p[1] !== undefined ? p[1] : 1,
      p[2] !== undefined ? p[2] : 0.5, p[3] !== undefined ? p[3] : 0.05);
    this.matMode = mode || '';
    this._emit();
  }

    // ---- 与 Surface 一致的显示接口（app.js 的显示选项会调用） ----

    setCreaseAngle() { /* 法线是按顶点平滑的，没有折痕角 */ }
    setDoubleSided(on) {
      this.material.side = on ? THREE.DoubleSide : THREE.FrontSide;
      this.material.needsUpdate = true;
      this._emit();
    }
    setWireframe(on) { this.wire.visible = !!on; this._emit(); }
    setClay(on) {
      this._clay = !!on;
      this._applyMaterial();
    }

    onChange(fn) {
      this._listeners.push(fn);
      const ls = this._listeners;
      return function () {
        const i = ls.indexOf(fn);
        if (i >= 0) ls.splice(i, 1);
      };
    }

    _emit() {
      for (const fn of this._listeners.slice()) fn(this);
    }

    dispose() {
      this.geometry.dispose();
      this.material.dispose();
      this.wire.material.dispose();
      if (this._overlay) this._overlay.dispose();
      this._listeners.length = 0;
    }
  }

  NaiwaSurface.MATERIALS = MATERIALS;
  MR.NaiwaSurface = NaiwaSurface;
  // 所有带图案的表面共用一个时间量：舞台在“动画”打开时每帧更新它
  MR.timeUniform = MR.timeUniform || { value: 0 };
})(typeof globalThis !== 'undefined' ? globalThis : this);
