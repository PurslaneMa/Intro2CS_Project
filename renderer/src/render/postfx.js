/*
 * postfx.js — 泛光后处理
 *
 * 把场景画到一张高动态范围的贴图上，提取比阈值亮的部分，逐级降采样再模糊，
 * 然后叠回原图，最后统一做色调映射和 sRGB 编码。发光的线条、极光、宝石的高光
 * 靠它才有“发光”的感觉。
 *
 * 屏幕显示、单次导出、累积导出走的是同一条链，所以屏幕和照片的效果一致。
 * 依赖 three.js r128（ShaderMaterial 里直接用 three 的色调映射和编码片段）。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const THREE = root.THREE;

  const VERT = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

  // 亮部提取（同时降到一半分辨率）
  const BRIGHT = `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.5, -0.5)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.5, 0.5)).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(min(c * (max(l - uThreshold, 0.0) / max(l, 1e-4)), vec3(30.0)), 1.0);
}`;

  const DOWN = `
uniform sampler2D tSrc;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  gl_FragColor = vec4(c * 0.25, 1.0);
}`;

  // 逐级放大并和本级相加
  const UP = `
uniform sampler2D tSrc;
uniform sampler2D tAdd;
uniform vec2 uTexel;
uniform float uRadius;
varying vec2 vUv;
void main() {
  vec2 d = uTexel * (0.5 + uRadius);
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += (texture2D(tSrc, vUv + vec2(d.x, 0.0)).rgb + texture2D(tSrc, vUv - vec2(d.x, 0.0)).rgb
      + texture2D(tSrc, vUv + vec2(0.0, d.y)).rgb + texture2D(tSrc, vUv - vec2(0.0, d.y)).rgb) * 2.0;
  s += texture2D(tSrc, vUv + d).rgb + texture2D(tSrc, vUv - d).rgb
     + texture2D(tSrc, vUv + vec2(d.x, -d.y)).rgb + texture2D(tSrc, vUv + vec2(-d.x, d.y)).rgb;
  gl_FragColor = vec4(s / 16.0 + texture2D(tAdd, vUv).rgb, 1.0);
}`;

  const FINAL = `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uStrength;
uniform vec2 uSceneTexel;
uniform float uSuper;
varying vec2 vUv;
void main() {
  // 场景贴图按 2 倍分辨率画（uSuper = 2），这里 2×2 盒式降采样，相当于 4 倍超采样抗锯齿
  vec2 o = uSceneTexel * 0.5 * uSuper;
  vec3 c = texture2D(tScene, vUv + vec2(-o.x, -o.y)).rgb + texture2D(tScene, vUv + vec2(o.x, -o.y)).rgb
         + texture2D(tScene, vUv + vec2(-o.x, o.y)).rgb + texture2D(tScene, vUv + vec2(o.x, o.y)).rgb;
  gl_FragColor = vec4(c * 0.25 + texture2D(tBloom, vUv).rgb * uStrength, 1.0);
  #include <tonemapping_fragment>
  #include <encodings_fragment>
}`;

  const LEVELS = 5;
  const SUPER = 2;        // 泛光开启时场景按 2 倍分辨率画：这个版本的 three.js 渲染目标不支持多重采样

  class PostFX {
    constructor(renderer) {
      this.renderer = renderer;
      this.strength = 0.8;
      this.radius = 0.5;
      this.threshold = 1.0;
      this.w = 0; this.h = 0;
      this.scene = new THREE.Scene();
      this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
      this.quad.frustumCulled = false;
      this.scene.add(this.quad);
      const mk = function (frag, uniforms) {
        return new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: VERT, fragmentShader: frag, depthTest: false, depthWrite: false });
      };
      this.bright = mk(BRIGHT, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1 } });
      this.down = mk(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
      this.up = mk(UP, { tSrc: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 0.5 } });
      this.final = mk(FINAL, {
        tScene: { value: null }, tBloom: { value: null }, uStrength: { value: 1 },
        uSceneTexel: { value: new THREE.Vector2() }, uSuper: { value: 1 }
      });
      this.rtScene = null;
      this.downs = [];
      this.ups = [];
    }

    _rt(w, h, depth, samples) {
      return new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
        type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
        depthBuffer: !!depth, samples: samples || 0
      });
    }

    /** 按像素大小准备渲染目标（大小没变就什么都不做） */
    setSize(w, h) {
      if (w === this.w && h === this.h) return;
      this.dispose();
      this.w = w; this.h = h;
      this.rtScene = this._rt(w * SUPER, h * SUPER, true, 0);      // 场景先画到这里（2 倍分辨率，最后降采样抗锯齿）
      let lw = w, lh = h;
      for (let i = 0; i < LEVELS; i++) {
        lw = Math.max(1, lw >> 1); lh = Math.max(1, lh >> 1);
        this.downs.push(this._rt(lw, lh));
        this.ups.push(this._rt(lw, lh));
      }
    }

    _pass(mat, target) {
      this.quad.material = mat;
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.scene, this.camera);
    }

    _bloomOf(srcTex, srcW, srcH) {
      const b = this.bright.uniforms, d = this.down.uniforms, u = this.up.uniforms;
      b.tSrc.value = srcTex; b.uTexel.value.set(1 / srcW, 1 / srcH); b.uThreshold.value = this.threshold;
      this._pass(this.bright, this.downs[0]);
      for (let i = 1; i < LEVELS; i++) {
        const s = this.downs[i - 1];
        d.tSrc.value = s.texture; d.uTexel.value.set(1 / s.width, 1 / s.height);
        this._pass(this.down, this.downs[i]);
      }
      let add = this.downs[LEVELS - 1];
      for (let i = LEVELS - 2; i >= 0; i--) {
        u.tSrc.value = add.texture; u.tAdd.value = this.downs[i].texture;
        u.uTexel.value.set(1 / add.width, 1 / add.height); u.uRadius.value = this.radius;
        this._pass(this.up, this.ups[i]);
        add = this.ups[i];
      }
      return add.texture;
    }

    /** 场景 → 泛光 → 屏幕 */
    render(scene, camera) {
      const r = this.renderer, size = r.getDrawingBufferSize(new THREE.Vector2());
      this.setSize(size.x, size.y);
      r.setRenderTarget(this.rtScene);
      r.clear();
      r.render(scene, camera);
      this.present(this.rtScene.texture, this.rtScene.width, this.rtScene.height, true);
    }

    /**
     * 把一张已经画好的高动态范围贴图（累积平均后的结果）做泛光并画到屏幕上。
     * 调用前先 setSize 成这张贴图的大小。
     */
    present(srcTex, srcW, srcH, superSample) {
      const bloom = this._bloomOf(srcTex, srcW, srcH);
      const f = this.final.uniforms;
      f.tScene.value = srcTex; f.tBloom.value = bloom; f.uStrength.value = this.strength;
      f.uSceneTexel.value.set(1 / srcW, 1 / srcH);
      f.uSuper.value = superSample ? 1 : 0;          // 1：四个采样点落在相邻的四个源像素上；0：四次采样落在同一个像素里
      this._pass(this.final, null);
    }

    dispose() {
      if (this.rtScene) this.rtScene.dispose();
      for (const t of this.downs) t.dispose();
      for (const t of this.ups) t.dispose();
      this.rtScene = null;
      this.downs = [];
      this.ups = [];
      this.w = this.h = 0;
    }
  }

  MR.PostFX = PostFX;
})(typeof globalThis !== 'undefined' ? globalThis : this);
