/*
 * stage.js — 舞台：渲染器、相机、灯光、阴影、地面、坐标轴
 * 依赖 three.js r128（全局 THREE）。
 *
 * 场景是静态的，所以只在相机、灯光、几何或材质发生变化时才重画（invalidate），
 * 阴影贴图也只在这些时刻重算。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const THREE = root.THREE;

  /** r128 没有自动色彩管理：十六进制颜色按 sRGB 理解，要手动转到线性空间 */
  function srgb(hex) { return new THREE.Color(hex).convertSRGBToLinear(); }
  MR.srgb = srgb;

  const LIGHT_DEFAULTS = { azimuth: 350, elevation: 46, intensity: 2.0, ambient: 0.3, shadows: true };
  const VIEW_PRESETS = {
    iso: { azimuth: 35, elevation: 24 },
    front: { azimuth: 0, elevation: 8 },
    side: { azimuth: 90, elevation: 8 },
    top: { azimuth: 0, elevation: 89 }
  };
  const UP = new THREE.Vector3(0, 1, 0);
  const _c1 = new THREE.Vector3(), _c2 = new THREE.Vector3();
  const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _move = new THREE.Vector3();

  /** 程序化摄影棚环境：几块发光板 → PMREM，给 PBR 材质提供柔和的环境光和反射 */
  function makeStudioEnvironment(renderer) {
    const env = new THREE.Scene();
    env.background = new THREE.Color(0.3, 0.32, 0.36);
    function panel(w, h, x, y, z, intensity, hex) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: srgb(hex).multiplyScalar(intensity), side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      env.add(m);
    }
    panel(10, 10, -12, 14, 10, 9, 0xffffff);       // 主柔光箱（左前上）
    panel(8, 14, 16, 4, -2, 2.5, 0xdde8ff);        // 侧面补光（右）
    panel(16, 4, 0, 6, -18, 4, 0xfff1dd);          // 背后轮廓光
    panel(40, 40, 0, -10, 0, 0.55, 0xb9b2a8);      // 地面反光
    const pmrem = new THREE.PMREMGenerator(renderer);
    const tex = pmrem.fromScene(env, 0.04).texture;
    pmrem.dispose();
    env.traverse(function (o) {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    return tex;
  }

  /** 坐标轴：X 红、Y 绿、Z 蓝，各带一个始终朝向相机的字母 */
  function buildAxes(size) {
    const g = new THREE.Group();
    function axis(dir, hex, label) {
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), dir.clone().multiplyScalar(size)]);
      g.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: srgb(hex) })));
      const cv = document.createElement('canvas');
      cv.width = cv.height = 64;
      const c = cv.getContext('2d');
      c.font = 'bold 48px sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#' + hex.toString(16).padStart(6, '0');
      c.fillText(label, 32, 34);
      const tex = new THREE.CanvasTexture(cv);
      tex.encoding = THREE.sRGBEncoding;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
      sp.position.copy(dir).multiplyScalar(size * 1.1);
      sp.scale.setScalar(size * 0.13);
      sp.renderOrder = 10;
      g.add(sp);
    }
    axis(new THREE.Vector3(1, 0, 0), 0xd64545, 'X');
    axis(new THREE.Vector3(0, 1, 0), 0x3a9d4b, 'Y');
    axis(new THREE.Vector3(0, 0, 1), 0x3b78d8, 'Z');
    g.traverse(function (o) { o.userData.helper = true; });
    return g;
  }

  function isTyping(el) {
    if (!el || !el.tagName) return false;
    const t = el.tagName;
    return t === 'TEXTAREA' || t === 'SELECT' ||
      (t === 'INPUT' && !/^(range|checkbox|color|file|button)$/.test(el.type)) || el.isContentEditable;
  }

  class Stage {
    /**
     * @param {HTMLElement} container  画布挂载的容器
     * @param {{background?: number, exposure?: number}} [options]
     */
    constructor(container, options) {
      options = options || {};
      this.container = container;

      let renderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true });
      } catch (e) {
        throw new Error('无法创建 WebGL 上下文：' + e.message);
      }
      this.renderer = renderer;
      renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2));
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = options.exposure !== undefined ? options.exposure : 0.72;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false;
      container.appendChild(renderer.domElement);

      const scene = this.scene = new THREE.Scene();
      // r128 的清屏色和雾色不做输出编码转换：直接填 sRGB 数值，显示出来才是设定的颜色
      const bgHex = options.background !== undefined ? options.background : 0xe4e7ec;
      scene.background = new THREE.Color(bgHex);
      scene.fog = new THREE.Fog(new THREE.Color(bgHex), 30, 70);
      scene.environment = makeStudioEnvironment(renderer);

      this.hemi = new THREE.HemisphereLight(srgb(0xffffff), srgb(0xc9c2b8), LIGHT_DEFAULTS.ambient);
      scene.add(this.hemi);

      this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
      const controls = this.controls = new THREE.OrbitControls(this.camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.maxPolarAngle = Math.PI;             // 可以转到地面以下看
      // 相机一被用户改动就标记重画（不依赖渲染循环里的轮询）
      controls.addEventListener('change', () => this.invalidate());

      // 辅助物：坐标轴和网格。userData.helper = true 的物体在导出照片时会被隐藏
      this.helpers = new THREE.Group();
      this.helpers.name = 'helpers';
      scene.add(this.helpers);
      this.axes = buildAxes(1.5);
      this.helpers.add(this.axes);
      this.grid = new THREE.GridHelper(40, 40, 0x8b93a0, 0xb4bac3);
      this.grid.position.y = 0.003;
      this.grid.visible = false;
      this.grid.userData.helper = true;
      this.helpers.add(this.grid);

      this.lights = [];                              // { light, type, color, intensity, azimuth, elevation, position, castShadow, gizmo, ray }
      this.bloom = { enabled: false, strength: 0.8, radius: 0.5, threshold: 1.0 };   // 泛光（后处理）
      this.animated = false;                         // 动画：每帧更新时间量并重画
      this.postfx = null;
      this._gizmoSize = 0.08;
      this.lightState = Object.assign({}, LIGHT_DEFAULTS);
      this._addLight({
        type: 'directional', color: 0xfff4e6, intensity: LIGHT_DEFAULTS.intensity,
        azimuth: LIGHT_DEFAULTS.azimuth, elevation: LIGHT_DEFAULTS.elevation, castShadow: true, mapSize: 4096
      });

      this.surfaces = [];
      this.ground = null;
      this.bounds = new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));
      this._points = null;                           // 取景用的采样点（世界坐标）
      this._dirty = true;
      this._raf = 0;
      this._timer = 0;
      this._last = 0;
      this._keys = Object.create(null);
      this._unsubscribes = [];

      this._onResize = () => this.resize();
      root.addEventListener('resize', this._onResize);
      // 页面从后台切回前台时重画一次
      document.addEventListener('visibilitychange', this._onVisibility = () => this.invalidate());
      // 键盘操控相机：W/A/S/D 前后左右，Q/E 下降/上升，Shift 加速
      root.addEventListener('keydown', this._onKeyDown = (e) => {
        if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
        this._keys[e.code] = true;
      });
      root.addEventListener('keyup', this._onKeyUp = (e) => { this._keys[e.code] = false; });
      root.addEventListener('blur', this._onBlur = () => { this._keys = Object.create(null); });

      this.resize();
      this._applyLights();
    }

    /** 主光（第一个光源） */
    get key() { return this.lights.length ? this.lights[0].light : null; }

    /* ---------- 物体 ---------- */

    /** 加入一个 Surface（见 surface.js）。ground = true 表示地面：不参与取景和阴影范围。 */
    add(surface, isGround) {
      this.scene.add(surface.mesh);
      const off = surface.onChange(() => this.invalidate());
      this._unsubscribes.push(off);
      surface._offStage = off;
      if (isGround) {
        this.ground = surface;
      } else {
        this.surfaces.push(surface);
      }
      this.invalidate();
      return surface;
    }

    /** 移除一个 Surface 并释放 GPU 资源 */
    remove(surface) {
      this.scene.remove(surface.mesh);
      const u = this._unsubscribes.indexOf(surface._offStage);
      if (u >= 0) this._unsubscribes.splice(u, 1);
      const i = this.surfaces.indexOf(surface);
      if (i >= 0) this.surfaces.splice(i, 1);
      if (this.ground === surface) this.ground = null;
      surface.dispose();
      this.invalidate();
    }

    /** 清空所有非地面物体 */
    clear() {
      for (const s of this.surfaces.slice()) this.remove(s);
    }

    /** 所有非地面物体的世界包围盒 */
    getBounds() {
      const box = new THREE.Box3();
      for (const s of this.surfaces) {
        s.mesh.updateMatrixWorld(true);
        if (!s.mesh.geometry.boundingBox) s.mesh.geometry.computeBoundingBox();
        box.union(s.mesh.geometry.boundingBox.clone().applyMatrix4(s.mesh.matrixWorld));
      }
      if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));
      return box;
    }

    /**
     * 设定取景与阴影范围所依据的包围盒。
     * @param {THREE.Box3} box
     * @param {Float32Array} [points]  可选：物体表面的采样点（世界坐标，xyz 连续）。
     *   给了就用它来取景，比包围盒 8 个角更紧（圆形或斜放的物体不会被 overestimate）。
     */
    setBounds(box, points) {
      this.bounds.copy(box);
      this._points = points && points.length >= 3 ? points : null;
      this.axes.scale.setScalar(Math.min(6, Math.max(0.4, box.getSize(_c1).length() * 0.18)));
      this._gizmoSize = Math.min(1.5, Math.max(0.04, box.getSize(_c1).length() * 0.02));
      this._applyLights();
      this.invalidate();
    }

    /* ---------- 相机 ---------- */

    /**
     * 把相机摆到能装下整个包围盒的位置。
     * @param {{azimuth?: number, elevation?: number, margin?: number}} [view]
     *   azimuth：绕 Y 轴的方位角（0 = 正前方 +Z，90 = 右侧 +X）；elevation：仰角
     */
    frame(view) {
      view = view || {};
      const box = this.bounds;
      const target = box.getCenter(new THREE.Vector3());
      const az = (view.azimuth !== undefined ? view.azimuth : VIEW_PRESETS.iso.azimuth) * Math.PI / 180;
      const el = (view.elevation !== undefined ? view.elevation : VIEW_PRESETS.iso.elevation) * Math.PI / 180;

      // 相机基：f 指向目标，r 向右，u 向上
      const f = new THREE.Vector3(-Math.cos(el) * Math.sin(az), -Math.sin(el), -Math.cos(el) * Math.cos(az));
      const r = new THREE.Vector3().crossVectors(f, UP).normalize();
      const u = new THREE.Vector3().crossVectors(r, f).normalize();
      const tanV = Math.tan(this.camera.fov * Math.PI / 360), tanH = tanV * this.camera.aspect;

      // 采样点（没有采样点时退回包围盒 8 个角）都要落在视锥里：
      //   d ≥ |c·r|/tanH − c·f，d ≥ |c·u|/tanV − c·f
      let d = 0;
      const p = this._points;
      if (p) {
        for (let i = 0; i < p.length; i += 3) {
          const x = p[i] - target.x, y = p[i + 1] - target.y, z = p[i + 2] - target.z;
          const need = Math.max(
            Math.abs(x * r.x + y * r.y + z * r.z) / tanH,
            Math.abs(x * u.x + y * u.y + z * u.z) / tanV) - (x * f.x + y * f.y + z * f.z);
          if (need > d) d = need;
        }
      } else {
        for (let i = 0; i < 8; i++) {
          const x = (i & 1 ? box.max.x : box.min.x) - target.x;
          const y = (i & 2 ? box.max.y : box.min.y) - target.y;
          const z = (i & 4 ? box.max.z : box.min.z) - target.z;
          const need = Math.max(
            Math.abs(x * r.x + y * r.y + z * r.z) / tanH,
            Math.abs(x * u.x + y * u.y + z * u.z) / tanV) - (x * f.x + y * f.y + z * f.z);
          if (need > d) d = need;
        }
      }
      if (view.withLights) {                 // 把光源图标也框进画面
        for (const e of this.lights) {
          if (!e.gizmo || !e.gizmo.visible) continue;
          const x = e.gizmo.position.x - target.x, y = e.gizmo.position.y - target.y, z = e.gizmo.position.z - target.z;
          const need = Math.max(
            Math.abs(x * r.x + y * r.y + z * r.z) / tanH,
            Math.abs(x * u.x + y * u.y + z * u.z) / tanV) - (x * f.x + y * f.y + z * f.z);
          if (need > d) d = need;
        }
      }
      d *= view.margin !== undefined ? view.margin : 1.15;

      const radius = box.getSize(new THREE.Vector3()).length() / 2;
      this.controls.target.copy(target);
      this.camera.position.copy(target).addScaledVector(f, -d);
      this.camera.near = Math.max(0.01, d * 0.005);
      this.camera.far = d * 40 + 300;
      this.camera.updateProjectionMatrix();
      this.controls.minDistance = Math.max(0.01, radius * 0.02);
      this.controls.maxDistance = Math.max(d * 20, 300);     // 可以拉得很远
      this.controls.update();
      this.invalidate();
    }

    setViewPreset(name) {
      const p = VIEW_PRESETS[name];
      if (p) this.frame({ azimuth: p.azimuth, elevation: p.elevation });
    }

    /** 当前相机相对目标的方位角和仰角（度）。配合 frame() 使用可以在不改变视角的情况下重新取景 */
    currentView() {
      const o = this.camera.position.clone().sub(this.controls.target);
      const len = o.length() || 1;
      return {
        azimuth: Math.atan2(o.x, o.z) * 180 / Math.PI,
        elevation: Math.asin(Math.max(-1, Math.min(1, o.y / len))) * 180 / Math.PI
      };
    }

    /** 按下方向键时移动相机（沿视线前后、左右平移、上下升降） */
    _applyKeys(dt) {
      const k = this._keys;
      const f = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
      const r = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
      const u = (k.KeyE ? 1 : 0) - (k.KeyQ ? 1 : 0);
      if (!f && !r && !u) return false;
      const cam = this.camera, ctr = this.controls;
      const dist = cam.position.distanceTo(ctr.target);
      const speed = Math.max(0.5, dist * 0.7) * ((k.ShiftLeft || k.ShiftRight) ? 3 : 1) * dt;
      cam.getWorldDirection(_fwd);
      _right.crossVectors(_fwd, UP);
      if (_right.lengthSq() < 1e-8) _right.set(1, 0, 0);
      _right.normalize();
      _move.set(0, 0, 0).addScaledVector(_fwd, f * speed).addScaledVector(_right, r * speed);
      _move.y += u * speed;
      cam.position.add(_move);
      ctr.target.add(_move);
      return true;
    }

    /* ---------- 灯光 ---------- */

    _addLight(o) {
      let light;
      if (o.type === 'point') {
        light = new THREE.PointLight(srgb(o.color), o.intensity, 0, 2);
        light.shadow.mapSize.set(1024, 1024);      // 点光源的阴影要渲染 6 个面
        light.shadow.camera.near = 0.05;
        light.shadow.bias = -0.004;
      } else {
        light = new THREE.DirectionalLight(srgb(o.color), o.intensity);
        light.shadow.mapSize.set(o.mapSize || 2048, o.mapSize || 2048);
        light.shadow.bias = -0.0002;
        light.shadow.normalBias = 0.02;
      }
      light.castShadow = !!o.castShadow;
      this.scene.add(light);
      if (light.target) this.scene.add(light.target);
      // 场景里的光源图标：平行光是一个小球加一条指向目标的线，点光源是小球加一圈线框
      const gizmo = new THREE.Group();
      gizmo.add(new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: srgb(o.color) })));
      let ray = null;
      if (o.type === 'point') {
        gizmo.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.9, 0)),
          new THREE.LineBasicMaterial({ color: srgb(o.color) })));
      } else {
        ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]),
          new THREE.LineBasicMaterial({ color: srgb(o.color) }));
        gizmo.add(ray);
      }
      gizmo.traverse(function (x) { x.userData.helper = true; });      // 导出照片时隐藏
      this.helpers.add(gizmo);
      const entry = {
        light: light, type: o.type, color: o.color, intensity: o.intensity,
        azimuth: o.azimuth, elevation: o.elevation,
        position: new THREE.Vector3().fromArray(o.position || [0, 0, 0]),
        castShadow: !!o.castShadow,
        gizmo: gizmo, ray: ray
      };
      this.lights.push(entry);
      return entry;
    }

    /**
     * 添加一个光源，返回它的序号。
     * @param {object} [options]
     *   type       'directional'（平行光：给 azimuth 方位角、elevation 仰角）或 'point'（点光源：给 position）
     *   color      十六进制颜色
     *   intensity  亮度。平行光 2 左右相当于普通主光；点光源随距离平方衰减，要给到几十
     *   castShadow 是否投射阴影（只有平行光支持）
     */
    addLight(options) {
      const o = Object.assign({
        type: 'directional', color: 0xffffff, intensity: 2.0, azimuth: 60, elevation: 50,
        position: [4, 5, 4], castShadow: false
      }, options);
      if (o.type === 'point' && o.intensity === 2.0) o.intensity = 60;
      this._addLight(o);
      this._applyLights();
      this.invalidate();
      return this.lights.length - 1;
    }

    /** 修改一个光源：color、intensity、azimuth、elevation、position、castShadow（只传要改的） */
    updateLight(index, patch) {
      const e = this.lights[index];
      if (!e) return;
      if (patch.color !== undefined) {
        e.color = patch.color;
        e.light.color.copy(srgb(patch.color));
        if (e.gizmo) e.gizmo.traverse(function (x) { if (x.material) x.material.color.copy(srgb(patch.color)); });
      }
      if (patch.intensity !== undefined) { e.intensity = patch.intensity; e.light.intensity = patch.intensity; }
      if (patch.azimuth !== undefined) e.azimuth = patch.azimuth;
      if (patch.elevation !== undefined) e.elevation = patch.elevation;
      if (patch.position) {
        e.position.fromArray(patch.position);
        if (e.type === 'point') e.light.position.copy(e.position);
      }
      if (patch.castShadow !== undefined) {
        e.castShadow = !!patch.castShadow;
        e.light.castShadow = e.castShadow;
      }
      this._applyLights();
      this.invalidate();
    }

    /** 删除一个光源（至少保留一个） */
    removeLight(index) {
      if (!this.lights[index] || this.lights.length <= 1) return false;
      this._disposeLight(index);
      return true;
    }

    /** 把第 index 盏灯从场景里拿掉（不检查“至少保留一个”） */
    _disposeLight(index) {
      const e = this.lights[index];
      this.scene.remove(e.light);
      if (e.light.target) this.scene.remove(e.light.target);
      if (e.light.dispose) e.light.dispose();
      if (e.gizmo) {
        this.helpers.remove(e.gizmo);
        e.gizmo.traverse(function (x) { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); });
      }
      this.lights.splice(index, 1);
      this._applyLights();
      this.invalidate();
    }

    /** 灯光列表（给界面用） */
    getLights() {
      return this.lights.map(function (e) {
        return {
          type: e.type, color: e.color, intensity: e.intensity, azimuth: e.azimuth, elevation: e.elevation,
          position: e.position.toArray(), castShadow: e.castShadow
        };
      });
    }

    /**
     * 设定主光（第一个光源）。azimuth / elevation 同相机；intensity 为主光强度；
     * ambient 为半球环境光强度；shadows 为主光是否投影。只传部分字段时其余保持不变。
     */
    setLight(state) {
      Object.assign(this.lightState, state);
      this.updateLight(0, {
        azimuth: this.lightState.azimuth, elevation: this.lightState.elevation,
        intensity: this.lightState.intensity, castShadow: this.lightState.shadows
      });
      this._applyLights();
    }

    _applyLights() {
      const box = this.bounds;
      const center = box.getCenter(_c1);
      const R = Math.max(0.5, box.getSize(_c2).length() / 2 * 1.05);
      for (const e of this.lights) {
        const l = e.light;
        if (e.type === 'point') {
          l.position.copy(e.position);
          l.shadow.camera.far = R * 10;
          if (e.gizmo) { e.gizmo.position.copy(l.position); e.gizmo.scale.setScalar(this._gizmoSize); }
          continue;
        }
        const az = e.azimuth * Math.PI / 180, el = e.elevation * Math.PI / 180;
        l.position.set(
          center.x + Math.cos(el) * Math.sin(az) * R * 3,
          center.y + Math.sin(el) * R * 3,
          center.z + Math.cos(el) * Math.cos(az) * R * 3);
        l.target.position.copy(center);
        l.target.updateMatrixWorld();
        if (e.gizmo) {                        // 图标放在物体外侧、贴近取景框的位置；光源本身仍在 3R 处
          e.gizmo.position.set(
            center.x + Math.cos(el) * Math.sin(az) * R * 1.3,
            center.y + Math.sin(el) * R * 1.3,
            center.z + Math.cos(el) * Math.cos(az) * R * 1.3);
          e.gizmo.scale.setScalar(this._gizmoSize);
          if (e.ray) {                        // 线的 +Z 指向目标；父节点有缩放，这里要除回去
            e.ray.scale.set(1, 1, R * 0.6 / this._gizmoSize);
            e.ray.lookAt(center);
          }
        }
        const sc = l.shadow.camera;
        sc.left = -R; sc.right = R; sc.top = R; sc.bottom = -R;
        sc.near = R * 0.5; sc.far = R * 6;
        sc.updateProjectionMatrix();
      }
      this.hemi.intensity = this.lightState.ambient;
    }

    /* ---------- 辅助物 ---------- */

    setAxesVisible(on) { this.axes.visible = !!on; this.invalidate(); }
    get lightGizmosVisible() { return this.lights.every(function (e) { return !e.gizmo || e.gizmo.visible; }); }
    setLightGizmosVisible(on) {
      for (const e of this.lights) if (e.gizmo) e.gizmo.visible = !!on;
      this.invalidate();
    }

    /** 泛光：{ enabled, strength, radius, threshold }，只传要改的 */
    setBloom(patch) {
      Object.assign(this.bloom, patch);
      if (this.bloom.enabled && !this.postfx) this.postfx = new MR.PostFX(this.renderer);
      if (this.postfx) {
        this.postfx.strength = this.bloom.strength;
        this.postfx.radius = this.bloom.radius;
        this.postfx.threshold = this.bloom.threshold;
      }
      this.invalidate(true);
    }

    /** 动画：打开后每帧更新时间量（流动效果），并持续重画 */
    setAnimated(on) {
      this.animated = !!on;
      this.invalidate(true);
    }
    setGridVisible(on) { this.grid.visible = !!on; this.invalidate(); }

    /** 隐藏所有辅助物（坐标轴、网格、线框、选中框），返回被隐藏的对象；导出照片时用 */
    hideHelpers() {
      const hidden = [];
      this.scene.traverse(function (o) {
        if (o.userData.helper && o.visible) { o.visible = false; hidden.push(o); }
      });
      return hidden;
    }

    restoreHelpers(hidden) {
      for (const o of hidden) o.visible = true;
    }

    /* ---------- 可复现设置 ---------- */

    /** 当前相机与灯光设置（纯 JSON，可随图片一起保存，用于公平对比） */
    snapshot() {
      return {
        camera: {
          position: this.camera.position.toArray(),
          target: this.controls.target.toArray(),
          fov: this.camera.fov
        },
        light: Object.assign({}, this.lightState),
        lights: this.getLights(),
        bloom: Object.assign({}, this.bloom),
        animated: this.animated
      };
    }

    /** 恢复 snapshot() 得到的设置 */
    restore(snap) {
      if (!snap) return;
      if (snap.camera) {
        this.camera.position.fromArray(snap.camera.position);
        this.controls.target.fromArray(snap.camera.target);
        if (snap.camera.fov) this.camera.fov = snap.camera.fov;
        // 远近裁剪面和缩放范围按保存的距离重算（换过场景后旧的范围可能不合适）
        const d = Math.max(0.1, this.camera.position.distanceTo(this.controls.target));
        this.camera.near = Math.max(0.01, d * 0.005);
        this.camera.far = d * 40 + 300;
        this.controls.minDistance = Math.max(0.01, d * 0.004);
        this.controls.maxDistance = Math.max(d * 20, 300);
        this.camera.updateProjectionMatrix();
        this.controls.update();
      }
      if (Array.isArray(snap.lights) && snap.lights.length) {
        while (this.lights.length > snap.lights.length) this.removeLight(this.lights.length - 1);
        snap.lights.forEach((d, i) => {
          const o = Object.assign({ mapSize: i === 0 ? 4096 : 2048 }, d, { type: d.type === 'point' ? 'point' : 'directional' });
          if (i >= this.lights.length) { this._addLight(o); return; }
          if (this.lights[i].type !== o.type) {
            // 种类和现有的不一样（比如文件里第一盏是点光源）：换一盏新的，放在原来的位置
            this._disposeLight(i);
            this._addLight(o);
            this.lights.splice(i, 0, this.lights.pop());
          } else this.updateLight(i, d);
        });
      }
      if (snap.light) Object.assign(this.lightState, snap.light);
      if (snap.bloom) this.setBloom(snap.bloom);
      if (snap.animated !== undefined) this.setAnimated(snap.animated);
      this._applyLights();
      this.invalidate();
    }

    /* ---------- 渲染 ---------- */

    /** 标记场景已变化，下一帧重画 */
    invalidate(keepShadows) {
      this._dirty = true;
      if (!keepShadows) this.renderer.shadowMap.needsUpdate = true;
      // 兜底：窗口被遮挡等情况下 requestAnimationFrame 可能不触发，改由定时器补画。
      // 正常情况下 rAF 已经先画完，这里到点时场景不脏，是空操作。
      if (!this._timer) {
        this._timer = setTimeout(() => {
          this._timer = 0;
          if (this._dirty) this.renderNow();
        }, 120);
      }
    }

    /** 立即同步渲染一帧 */
    renderNow() {
      this._dirty = false;
      if (this.bloom.enabled && this.postfx) this.postfx.render(this.scene, this.camera);
      else this.renderer.render(this.scene, this.camera);
    }

    /** 启动按需渲染循环 */
    start() {
      if (this._raf) return;
      this._last = root.performance.now();
      const loop = () => {
        this._raf = root.requestAnimationFrame(loop);
        const now = root.performance.now();
        const dt = Math.min(0.1, (now - this._last) / 1000);
        this._last = now;
        if (this._applyKeys(dt)) this.invalidate();
        if (this.animated) {                 // 流动效果：只有时间量在变，阴影不用重算
          MR.timeUniform.value = now / 1000;
          this.invalidate(true);
        }
        const moved = this.controls.update();
        if (moved || this._dirty) this.renderNow();
      };
      loop();
    }

    stop() {
      if (this._raf) root.cancelAnimationFrame(this._raf);
      this._raf = 0;
    }

    /** 按容器大小调整画布 */
    resize() {
      const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
      this.width = w; this.height = h;
      this.renderer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.invalidate();
    }

    dispose() {
      this.stop();
      if (this._timer) clearTimeout(this._timer);
      root.removeEventListener('resize', this._onResize);
      document.removeEventListener('visibilitychange', this._onVisibility);
      root.removeEventListener('keydown', this._onKeyDown);
      root.removeEventListener('keyup', this._onKeyUp);
      root.removeEventListener('blur', this._onBlur);
      for (const off of this._unsubscribes) off();
      this.clear();
      if (this.ground) this.remove(this.ground);
      this.renderer.dispose();
    }
  }

  Stage.VIEW_PRESETS = VIEW_PRESETS;
  Stage.LIGHT_DEFAULTS = LIGHT_DEFAULTS;
  MR.Stage = Stage;
})(typeof globalThis !== 'undefined' ? globalThis : this);
