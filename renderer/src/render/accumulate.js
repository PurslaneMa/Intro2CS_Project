/*
 * accumulate.js — 抖动累积超采样导出
 *
 * 场景是静态的，所以可以把同一个画面渲染很多次：每次把相机偏移不到一个像素，
 * 累积起来再求平均。几何边缘、逐像素刻槽、阴影都会一起被超采样，
 * 效果比 MSAA 单独抗锯齿好得多。
 *
 * 累积在线性空间里做（先关掉色调映射），最后统一做色调映射和 sRGB 编码。
 * 需要 WebGL2 和浮点渲染目标；不支持时退回单次渲染。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const THREE = root.THREE;

  function halton(i, base) {
    let f = 1, r = 0;
    while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base); }
    return r;
  }

  function dataURLToBlob(url) {
    const bin = atob(url.split(',')[1]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  }

  const QUAD_VERT = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const RESOLVE_FRAG = `
uniform sampler2D uAcc;
uniform vec3 uBg;
uniform float uScale;
varying vec2 vUv;
void main() {
  vec4 a = texture2D(uAcc, vUv) * uScale;
  gl_FragColor = vec4(a.rgb + (1.0 - a.a) * uBg, 1.0);
  #include <tonemapping_fragment>
  #include <encodings_fragment>
}`;

  let active = false;      // 同一时间只允许一个累积导出

  function floatTargetSupported(stage) {
    const r = stage.renderer;
    return r.capabilities.isWebGL2 && !!r.getContext().getExtension('EXT_color_buffer_float');
  }

  /** 开始累积：接管渲染器状态，返回本次累积的状态对象 */
  function begin(stage, options) {
    const o = Object.assign({ width: 1920, height: 1080, samples: 32 }, options);
    const r = stage.renderer, cam = stage.camera, scene = stage.scene;
    const W = o.width, H = o.height, count = W * H * 4;
    const frameRT = new THREE.WebGLRenderTarget(W, H, {
      type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true
    });
    const bgColor = scene.background && scene.background.isColor ? scene.background.clone() : null;
    const s = {
      stage: stage, o: o, W: W, H: H, count: count, i: 0,
      frameRT: frameRT,
      acc: new Float32Array(count), buf: new Float32Array(count),
      bgLinear: bgColor ? MR.srgb(bgColor.getHex()) : new THREE.Color(0, 0, 0),
      saved: {
        pixelRatio: r.getPixelRatio(),
        toneMapping: r.toneMapping,
        background: scene.background,
        fog: scene.fog ? scene.fog.color.clone() : null
      }
    };

    s.hidden = stage.hideHelpers();              // 照片里不要坐标轴、网格、线框和选中框
    r.setPixelRatio(1);
    r.setSize(W, H, false);
    cam.aspect = W / H;
    cam.updateProjectionMatrix();
    r.toneMapping = THREE.NoToneMapping;          // 先在线性空间累积
    scene.background = null;                      // 背景留到合成时再加：未被覆盖的像素 alpha 为 0
    if (scene.fog) scene.fog.color.copy(s.bgLinear);
    r.setClearColor(0x000000, 0);
    r.shadowMap.needsUpdate = true;               // 灯光没变，阴影贴图只需算一次
    return s;
  }

  /** 再累积 n 个采样，返回已完成的采样数 */
  function step(s, n) {
    const r = s.stage.renderer, cam = s.stage.camera, scene = s.stage.scene;
    const end = Math.min(s.o.samples, s.i + n);
    for (; s.i < end; s.i++) {
      cam.setViewOffset(s.W, s.H, halton(s.i + 1, 2) - 0.5, halton(s.i + 1, 3) - 0.5, s.W, s.H);
      r.setRenderTarget(s.frameRT);
      r.clear();
      r.render(scene, cam);
      r.readRenderTargetPixels(s.frameRT, 0, 0, s.W, s.H, s.buf);
      const acc = s.acc, buf = s.buf, count = s.count;
      for (let p = 0; p < count; p++) acc[p] += buf[p];
    }
    return s.i;
  }

  /** 结束累积：合成并恢复渲染器状态 */
  function finish(s) {
    const r = s.stage.renderer, cam = s.stage.camera, scene = s.stage.scene;
    cam.clearViewOffset();
    r.setRenderTarget(null);

    // 合成：线性平均 + 背景 + 色调映射 + sRGB
    const tex = new THREE.DataTexture(s.acc, s.W, s.H, THREE.RGBAFormat, THREE.FloatType);
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uAcc: { value: tex }, uBg: { value: s.bgLinear }, uScale: { value: 1 / s.o.samples } },
      vertexShader: QUAD_VERT, fragmentShader: RESOLVE_FRAG, depthTest: false, depthWrite: false
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    const quadScene = new THREE.Scene();
    quadScene.add(quad);
    r.toneMapping = s.saved.toneMapping;
    const fx = s.stage.bloom.enabled ? s.stage.postfx : null;
    if (fx) {
      // 开了泛光：先把累积结果（线性）合成到一张高动态范围的贴图上，再做泛光和色调映射
      const rt = new THREE.WebGLRenderTarget(s.W, s.H, {
        type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false
      });
      r.setRenderTarget(rt);
      r.render(quadScene, new THREE.Camera());
      fx.setSize(s.W, s.H);
      fx.present(rt.texture, s.W, s.H);
      rt.dispose();
    } else {
      r.render(quadScene, new THREE.Camera());
    }
    const blob = dataURLToBlob(r.domElement.toDataURL('image/png'));

    tex.dispose();
    mat.dispose();
    quad.geometry.dispose();
    s.frameRT.dispose();
    s.stage.restoreHelpers(s.hidden);
    scene.background = s.saved.background;
    if (scene.fog && s.saved.fog) scene.fog.color.copy(s.saved.fog);
    r.setPixelRatio(s.saved.pixelRatio);
    s.stage.resize();
    s.stage.renderNow();
    return { blob: blob, width: s.W, height: s.H, samples: s.o.samples, snapshot: s.stage.snapshot() };
  }

  /** 中途出错时恢复渲染器状态 */
  function abort(s) {
    const r = s.stage.renderer, scene = s.stage.scene;
    s.stage.camera.clearViewOffset();
    r.setRenderTarget(null);
    s.frameRT.dispose();
    s.stage.restoreHelpers(s.hidden);
    scene.background = s.saved.background;
    if (scene.fog && s.saved.fog) scene.fog.color.copy(s.saved.fog);
    r.toneMapping = s.saved.toneMapping;
    r.setPixelRatio(s.saved.pixelRatio);
    s.stage.resize();
    s.stage.renderNow();
  }

  /**
   * 同步累积导出（会阻塞一段时间）。
   * @param {object} stage  MR.Stage
   * @param {{width?: number, height?: number, samples?: number}} [options]  默认 1920×1080、32 次
   * @returns {{blob: Blob, width: number, height: number, samples: number, snapshot: object}}
   */
  function captureAccumulated(stage, options) {
    const o = Object.assign({ width: 1920, height: 1080, samples: 32 }, options);
    if (!floatTargetSupported(stage)) {
      const one = MR.capture(stage, o);
      one.samples = 1;
      return one;
    }
    if (active) throw new Error('已有累积导出在进行');
    active = true;
    const s = begin(stage, o);
    try {
      step(s, o.samples);
      active = false;
      return finish(s);
    } catch (e) {
      abort(s);
      active = false;
      throw e;
    }
  }

  /**
   * 分帧累积导出：每帧做一小段，界面不会卡住。
   * @param {(done: number, total: number) => void} [onProgress]
   * @returns {Promise<{blob: Blob, width: number, height: number, samples: number, snapshot: object}>}
   */
  function captureAccumulatedAsync(stage, options, onProgress) {
    const o = Object.assign({ width: 1920, height: 1080, samples: 32 }, options);
    if (!floatTargetSupported(stage)) {
      return new Promise(function (resolve) {
        const one = MR.capture(stage, o);
        one.samples = 1;
        resolve(one);
      });
    }
    return new Promise(function (resolve, reject) {
      if (active) { reject(new Error('已有累积导出在进行')); return; }
      active = true;
      let s;
      try { s = begin(stage, o); } catch (e) { active = false; reject(e); return; }
      const done = function (fn, value) { active = false; fn(value); };
      let budget = 120, last = 0;      // 每段最多占用主线程的毫秒数；定时器被节流时放宽
      const tick = function () {
        try {
          const now = root.performance.now();
          if (last && now - last > 250) budget = 1500;     // 窗口在后台，定时器被节流：每段多做几帧
          const t0 = now;
          while (s.i < o.samples && root.performance.now() - t0 < budget) step(s, 1);
          last = root.performance.now();
          if (onProgress) onProgress(s.i, o.samples);
          if (s.i < o.samples) root.setTimeout(tick, 0);
          else done(resolve, finish(s));
        } catch (e) {
          abort(s);
          done(reject, e);
        }
      };
      tick();
    });
  }

  MR.captureAccumulated = captureAccumulated;
  MR.captureAccumulatedAsync = captureAccumulatedAsync;
})(typeof globalThis !== 'undefined' ? globalThis : this);
