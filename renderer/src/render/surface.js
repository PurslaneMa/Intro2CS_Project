/*
 * surface.js — 网格物体：MeshData + 纹理槽位 → three.js 网格
 * 依赖 three.js r128。
 *
 * 纹理槽位（albedo / height / normal / roughness）是留给纹理生成算法的接口：
 * 槽位的内容由 MR.TextureSlots 记录，这里负责把它们接到材质上。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const THREE = root.THREE;
  const SLOT_NAMES = MR.TextureSlots.SLOTS.map(function (s) { return s.name; });

  /**
   * 把纹理来源转成 THREE.Texture。
   * 支持：URL 字符串、<img> / <canvas> / ImageBitmap、ImageData、
   *       { data, width, height }（Uint8，单通道或 RGBA；第 0 行对应 v = 0）、THREE.Texture。
   * @param {*} source
   * @param {string} slot     槽位名（决定色彩空间：albedo 用 sRGB，其余线性）
   * @param {object} [options]  wrap: 'repeat'（默认）| 'clamp'；repeat: [u, v] 重复次数
   */
  function toTexture(source, slot, options) {
    const o = options || {};
    let tex;
    if (source && source.isTexture) {
      tex = source;
    } else if (typeof source === 'string') {
      tex = new THREE.TextureLoader().load(source);
    } else if (source && typeof source === 'object' && source.data && source.width && source.height) {
      let data = source.data;
      if (data.length === source.width * source.height) {            // 单通道 → 扩成 RGBA
        const rgba = new Uint8Array(source.width * source.height * 4);
        for (let i = 0, j = 0; i < data.length; i++, j += 4) {
          rgba[j] = rgba[j + 1] = rgba[j + 2] = data[i];
          rgba[j + 3] = 255;
        }
        data = rgba;
      }
      tex = new THREE.DataTexture(data, source.width, source.height, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.flipY = false;
    } else if (root.ImageData && source instanceof root.ImageData) {
      tex = new THREE.DataTexture(new Uint8Array(source.data.buffer), source.width, source.height,
        THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.flipY = false;
    } else if (source && (source.tagName === 'CANVAS' || source.tagName === 'IMG' ||
      (root.ImageBitmap && source instanceof root.ImageBitmap))) {
      tex = new THREE.Texture(source);
    } else {
      throw new Error('不支持的纹理来源（可用：URL、图片、画布、ImageData、{data,width,height}、THREE.Texture）');
    }

    const wrap = o.wrap === 'clamp' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapS = tex.wrapT = wrap;
    tex.encoding = slot === 'albedo' ? THREE.sRGBEncoding : THREE.LinearEncoding;
    tex.anisotropy = 8;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    if (o.repeat) tex.repeat.set(o.repeat[0], o.repeat[1]);
    tex.needsUpdate = true;
    return tex;
  }

  class Surface {
    /**
     * @param {object} mesh  MeshData
     * @param {object} [options]
     *   name          名称
     *   color         底色（十六进制，sRGB）
     *   roughness / metalness
     *   creaseAngle   折痕角（度）：0 平直，180 平滑，默认 40
     *   doubleSided   双面渲染（开口曲面或朝向不明的导入网格）
     *   castShadow / receiveShadow   默认都为 true
     *   envMapIntensity             环境反射强度，默认 0.5
     */
    constructor(mesh, options) {
      options = options || {};
      this.name = options.name || 'mesh';
      this.creaseAngle = options.creaseAngle !== undefined ? options.creaseAngle : 40;
      this._color = options.color !== undefined ? options.color : 0xb9bec6;
      this._roughness = options.roughness !== undefined ? options.roughness : 0.55;
      this._metalness = options.metalness !== undefined ? options.metalness : 0;
      this._clay = false;
      this._blocks = null;
      this._grain = false;
      this._ownDouble = !!options.doubleSided;     // 物体自带“双面”（墙、导入的网格）：全局开关关掉时也保持
      this._overlay = null;
      this._textures = {};
      this._listeners = [];

      this.slots = new MR.TextureSlots();

      this.material = new THREE.MeshStandardMaterial({ side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide });
      this.material.envMapIntensity = options.envMapIntensity !== undefined ? options.envMapIntensity : 0.5;
      // 略微后移本体，让线框叠加层不被遮挡
      this.material.polygonOffset = true;
      this.material.polygonOffsetFactor = 1;
      this.material.polygonOffsetUnits = 1;
      // 阴影深度通道：带位移贴图时用它，保证刻槽的影子和几何一致
      this.depthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });

      this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
      this.mesh.name = this.name;
      this.mesh.customDepthMaterial = this.depthMaterial;
      this.mesh.castShadow = options.castShadow !== false;
      this.mesh.receiveShadow = options.receiveShadow !== false;

      this.wire = new THREE.Mesh(this.mesh.geometry, new THREE.MeshBasicMaterial({
        color: MR.srgb(0x1b2430), wireframe: true, transparent: true, opacity: 0.3, depthWrite: false
      }));
      this.wire.visible = false;
      this.wire.userData.helper = true;        // 导出照片时隐藏
      this.mesh.add(this.wire);

      this._applyMaterial();
      this.setMesh(mesh);
      this._offSlots = this.slots.onChange((name) => this._applySlots(name));
    }

    /* ---------- 几何 ---------- */

    /** 替换网格（例如换成刻槽后的版本）。几何缓冲会重建。 */
    setMesh(mesh) {
      const buf = MR.MeshData.buildRenderBuffers(mesh, { creaseAngle: this.creaseAngle });
      this.meshData = mesh;
      this.stats = buf.analysis.stats;

      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(buf.positions, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(buf.normals, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(buf.uvs, 2));
      g.computeBoundingBox();
      g.computeBoundingSphere();

      const old = this.mesh.geometry;
      this.mesh.geometry = g;
      this.wire.geometry = g;
      if (old) old.dispose();
      this._emit();
      return this.stats;
    }

    /** 折痕角（度）：0 平直，180 平滑 */
    setCreaseAngle(deg) {
      this.creaseAngle = deg;
      this.setMesh(this.meshData);
    }

    /* ---------- 外观 ---------- */

    setColor(hex) {
      this._color = hex;
      this._applyMaterial();
    }

    /** 黏土材质：统一颜色和粗糙度，忽略颜色贴图（看几何起伏时用） */
    setClay(on) {
      this._clay = !!on;
      this._applyMaterial();
    }

    setWireframe(on) {
      this.wire.visible = !!on;
      this._emit();
    }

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

    /** 粗糙度 0（镜面）到 1（完全漫反射） */
    setRoughness(v) {
      this._roughness = v;
      this._applyMaterial();
    }

    setMetalness(v) {
      this._metalness = v;
      this._applyMaterial();
    }

    /** 表面颗粒：用一层细噪声做凹凸，让表面不那么光滑 */
    setGrain(on) {
      this._grain = !!on;
      this._applyMaterial();
    }

    /** 面索引上色、高亮、曲线用的叠加层（导出照片时隐藏） */
    getFaceOverlay() {
      if (!this._overlay) this._overlay = new MR.FaceOverlay(this.mesh, this.meshData);
      return this._overlay;
    }

    setDoubleSided(on) {
      this.material.side = on ? THREE.DoubleSide : THREE.FrontSide;
      this.material.needsUpdate = true;
      this._emit();
    }

    _applyMaterial() {
      const m = this.material;
      m.color.copy(MR.srgb(this._clay ? 0xd8d4cc : (this._blocks ? 0xffffff : this._color)));
      m.roughness = this._clay ? 0.82 : this._roughness;
      m.metalness = this._metalness;
      this._applyBlocks();
      this._applySlots('*');
    }

    /**
     * 分块上色：labels 为逐顶点块号（0 = 不上色，用物体本色），palette 为各块的颜色（十六进制数组）。
     * 传 null 清除分块。黏土材质下不分块。
     */
    setBlocks(labels, palette) {
      this._blocks = labels ? { labels: labels, palette: palette } : null;
      this._applyMaterial();
    }

    _applyBlocks() {
      const g = this.mesh.geometry;
      const on = !!this._blocks && !this._clay;
      if (!on) {
        if (g.attributes.color) {
          g.deleteAttribute('color');
          this.material.vertexColors = false;
          this.material.needsUpdate = true;
        }
        return;
      }
      const idx = this.meshData.indices, n = g.attributes.position.count;
      const labels = this._blocks.labels;
      const perFace = labels.length === idx.length / 3;     // 逐面的块号：每个三角形一个颜色，块与块之间是硬边
      const col = new Float32Array(3 * n);
      const pal = this._blocks.palette.map(function (h) { return MR.srgb(h); });
      for (let i = 0; i < n; i++) {
        const l = perFace ? labels[Math.floor(i / 3)] : labels[idx[i]];
        if (l > 0) {
          const c = pal[(l - 1) % pal.length];
          col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b;
        } else {
          col[3 * i] = col[3 * i + 1] = col[3 * i + 2] = 1;
        }
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      this.material.vertexColors = true;
      this.material.needsUpdate = true;
    }

    /* ---------- 纹理槽位（预留接口） ---------- */

    /**
     * 给槽位装入纹理。
     * @param {'albedo'|'height'|'normal'|'roughness'} slot
     * @param {*} source  见 toTexture()
     * @param {object} [options]
     *   height:    depth 最大刻深（世界单位，默认 0.02）；bump: false 关闭凹凸
     *   normal:    strength 法线强度（默认 1）
     *   通用:      wrap、repeat
     */
    setTexture(slot, source, options) {
      if (!MR.TextureSlots.isSlot(slot)) throw new Error('未知纹理槽位: ' + slot);
      const tex = source === null ? null : toTexture(source, slot, options);
      this._disposeSlot(slot);
      this._textures[slot] = tex;
      this.slots.set(slot, source, options);
    }

    clearTexture(slot) {
      if (!MR.TextureSlots.isSlot(slot)) throw new Error('未知纹理槽位: ' + slot);
      this._disposeSlot(slot);
      this.slots.clear(slot);
    }

    clearTextures() {
      for (const n of SLOT_NAMES) this._disposeSlot(n);
      this.slots.clearAll();
    }

    _disposeSlot(slot) {
      const t = this._textures[slot];
      if (t) t.dispose();
      this._textures[slot] = null;
    }

    /** 把槽位内容接到材质上 */
    _applySlots(name) {
      const names = name === '*' ? SLOT_NAMES : [name];
      const m = this.material, dm = this.depthMaterial;
      for (const n of names) {
        const tex = this._textures[n] || null;
        const d = this.slots.get(n);
        const o = (d && d.options) || {};
        switch (n) {
          case 'albedo':
            m.map = this._clay ? null : tex;
            break;
          case 'height': {
            // 约定：高度 1 = 原始表面，0 = 凹槽最深处；沿法线向内位移 depth·(1 − h)
            const depth = o.depth !== undefined ? o.depth : 0.02;
            m.displacementMap = tex;
            m.displacementScale = tex ? -depth : 0;
            m.displacementBias = tex ? depth : 0;
            // 没有高度图时，用颗粒噪声做凹凸（“粗糙化”）
            m.bumpMap = (tex && o.bump !== false) ? tex : (this._grain ? MR.grainTexture() : null);
            m.bumpScale = (tex && o.bump !== false) ? depth : 1.5;
            dm.displacementMap = tex;
            dm.displacementScale = tex ? -depth : 0;
            dm.displacementBias = tex ? depth : 0;
            break;
          }
          case 'normal': {
            m.normalMap = tex;
            const k = o.strength !== undefined ? o.strength : 1;
            m.normalScale.set(k, k);
            break;
          }
          case 'roughness':
            m.roughnessMap = tex;
            break;
        }
        m.needsUpdate = true;
        dm.needsUpdate = true;
      }
      this._emit();
    }

    /* ---------- 事件与释放 ---------- */

    /** 监听变化（几何、外观、纹理）。返回取消函数。 */
    onChange(fn) {
      this._listeners.push(fn);
      return () => {
        const i = this._listeners.indexOf(fn);
        if (i >= 0) this._listeners.splice(i, 1);
      };
    }

    _emit() {
      for (const fn of this._listeners.slice()) fn(this);
    }

    dispose() {
      if (this._offSlots) this._offSlots();
      this.mesh.geometry.dispose();
      this.material.dispose();
      this.depthMaterial.dispose();
      this.wire.material.dispose();
      if (this._overlay) this._overlay.dispose();
      for (const n of SLOT_NAMES) this._disposeSlot(n);
      this._listeners.length = 0;
    }
  }

  /** 可平铺的细噪声贴图（灰度），给“表面颗粒”做凹凸用。全局只生成一次。 */
  let grainTex = null;
  function grainTexture() {
    if (grainTex) return grainTex;
    const S = 256, cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const g = cv.getContext('2d'), img = g.createImageData(S, S), d = img.data;
    let seed = 12345;
    const rnd = function () { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296; };
    const lattices = [8, 16, 32, 64].map(function (L) {
      const a = new Float32Array(L * L);
      for (let i = 0; i < a.length; i++) a[i] = rnd();
      return { L: L, a: a };
    });
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        let v = 0, amp = 0.5, tot = 0;
        for (const lat of lattices) {
          const L = lat.L, fx = x / S * L, fy = y / S * L;
          const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
          const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
          const x1 = (x0 + 1) % L, y1 = (y0 + 1) % L;
          const top = lat.a[y0 * L + x0] * (1 - sx) + lat.a[y0 * L + x1] * sx;
          const bot = lat.a[y1 * L + x0] * (1 - sx) + lat.a[y1 * L + x1] * sx;
          v += amp * (top * (1 - sy) + bot * sy);
          tot += amp; amp *= 0.55;
        }
        const c = Math.round(v / tot * 255), i = 4 * (y * S + x);
        d[i] = d[i + 1] = d[i + 2] = c; d[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    grainTex = new THREE.CanvasTexture(cv);
    grainTex.wrapS = grainTex.wrapT = THREE.RepeatWrapping;
    grainTex.repeat.set(6, 6);
    grainTex.anisotropy = 4;
    grainTex.needsUpdate = true;
    return grainTex;
  }
  MR.grainTexture = grainTexture;

  Surface.toTexture = toTexture;
  MR.Surface = Surface;
})(typeof globalThis !== 'undefined' ? globalThis : this);
