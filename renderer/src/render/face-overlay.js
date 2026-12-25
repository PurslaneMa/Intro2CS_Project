/*
 * face-overlay.js — 区域上色、点池、曲线：叠在物体表面的辅助层
 * 依赖 three.js r128。叠加层在导出照片时隐藏。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const THREE = root.THREE;

  let sharedMat = null;
  function material() {
    if (!sharedMat) {
      sharedMat = new THREE.MeshBasicMaterial({
        vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      });
    }
    return sharedMat;
  }

  // 顶点色按线性空间解释，sRGB 字节要先转换
  function toLinear(c) { return Math.round(255 * Math.pow(c / 255, 2.2)); }

  /** 把若干面展开成非索引三角形：positions（float32）和 colors（线性空间的 uint8） */
  function buildFaces(meshData, faceIds, colorOf) {
    const pos = meshData.positions, idx = meshData.indices;
    const n = faceIds.length;
    const positions = new Float32Array(9 * n), colors = new Uint8Array(9 * n);
    for (let k = 0; k < n; k++) {
      const f = faceIds[k], c = colorOf(f);
      for (let e = 0; e < 3; e++) {
        const v = 3 * idx[3 * f + e], o = 9 * k + 3 * e;
        positions[o] = pos[v]; positions[o + 1] = pos[v + 1]; positions[o + 2] = pos[v + 2];
        colors[o] = toLinear(c[0]); colors[o + 1] = toLinear(c[1]); colors[o + 2] = toLinear(c[2]);
      }
    }
    return { positions: positions, colors: colors };
  }

  function meshFrom(built) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(built.positions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(built.colors, 3, true));
    const m = new THREE.Mesh(g, material());
    m.userData.helper = true;
    m.renderOrder = 1;
    return m;
  }

  /** 圆点贴图：给点池的标记用 */
  let dotTex = null;
  function dotTexture() {
    if (dotTex) return dotTex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(32, 32, 28, 0, Math.PI * 2); g.fill();
    dotTex = new THREE.CanvasTexture(c);
    return dotTex;
  }

  function disposeTree(obj) {
    obj.traverse(function (o) {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }

  class FaceOverlay {
    /**
     * @param {THREE.Object3D} parent  叠加层挂在哪个物体下（跟随它的变换）
     * @param {object} meshData  { positions, indices }
     */
    constructor(parent, meshData) {
      this.parent = parent;
      this.meshData = meshData;
      this.group = new THREE.Group();
      this.group.userData.helper = true;
      parent.add(this.group);
      this.colorMesh = null;
      this.markMesh = null;
      this.highlight = null;
      this.curves = null;
      this.points = null;
    }

    _replace(slot, obj) {
      const old = this[slot];
      if (old) {
        this.group.remove(old);
        disposeTree(old);
      }
      this[slot] = obj;
      if (obj) this.group.add(obj);
    }

    /** 全部面按给定颜色上色。colors 为 Uint8Array(3F)（sRGB 字节），传 null 关闭 */
    setFaceColors(colors) {
      if (!colors) { this._replace('colorMesh', null); return; }
      const F = this.meshData.indices.length / 3;
      if (F > 2600000) throw new Error('面数太多（' + F + '），不做全量面索引上色');
      const all = new Uint32Array(F);
      for (let i = 0; i < F; i++) all[i] = i;
      const built = buildFaces(this.meshData, all, function (f) { return [colors[3 * f], colors[3 * f + 1], colors[3 * f + 2]]; });
      this._replace('colorMesh', meshFrom(built));
    }

    /**
     * 给若干面整片上色。marks: [{ faces: 面索引数组, color: 十六进制 }]，靠后的盖在靠前的上面。
     */
    setMarks(marks) { this._faces(marks, 'markMesh'); }

    /** 定位面用的高亮（和区域上色分开存，互不覆盖） */
    setHighlight(marks) { this._faces(marks, 'highlight'); }

    _faces(marks, slot) {
      if (!marks || !marks.length) { this._replace(slot, null); return; }
      let total = 0;
      for (const m of marks) total += m.faces.length;
      if (!total) { this._replace(slot, null); return; }
      const positions = new Float32Array(9 * total), colors = new Uint8Array(9 * total);
      let off = 0;
      for (const m of marks) {
        const c = [m.color >> 16 & 255, m.color >> 8 & 255, m.color & 255];
        const built = buildFaces(this.meshData, m.faces, function () { return c; });
        positions.set(built.positions, 9 * off);
        colors.set(built.colors, 9 * off);
        off += m.faces.length;
      }
      this._replace(slot, meshFrom({ positions: positions, colors: colors }));
    }

    /**
     * 画折线。list: [{ points: Float32Array（xyz 连续）, color: 十六进制 }]，传 null 清除。
     * 线画在最上层，不被表面遮挡。
     */
    setCurves(list) {
      if (!list || !list.length) { this._replace('curves', null); return; }
      const g = new THREE.Group();
      g.userData.helper = true;
      for (const c of list) {
        if (!c.points || c.points.length < 6) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(c.points), 3));
        const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: MR.srgb(c.color), depthTest: false }));
        line.userData.helper = true;
        line.renderOrder = 8;
        line.frustumCulled = false;
        g.add(line);
      }
      this._replace('curves', g);
    }

    /**
     * 画点池。groups: [{ points: Float32Array（xyz 连续）, color: 十六进制, size: 像素 }]，传 null 清除。
     * 每个点先画一个白底，再画彩色点，这样在任何背景上都看得见；点画在最上层。
     */
    setPoints(groups) {
      if (!groups || !groups.length) { this._replace('points', null); return; }
      const g = new THREE.Group();
      g.userData.helper = true;
      for (const grp of groups) {
        if (!grp.points || !grp.points.length) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(grp.points), 3));
        const size = grp.size || 12;
        [[0xffffff, size + 5, 9], [grp.color, size, 10]].forEach(function (layer) {
          const mat = new THREE.PointsMaterial({
            size: layer[1], sizeAttenuation: false, map: dotTexture(), color: MR.srgb(layer[0]),
            depthTest: false, depthWrite: false, transparent: true, alphaTest: 0.35
          });
          const pts = new THREE.Points(geo, mat);
          pts.userData.helper = true;
          pts.renderOrder = layer[2];
          pts.frustumCulled = false;
          g.add(pts);
        });
      }
      this._replace('points', g);
    }

    dispose() {
      this._replace('colorMesh', null);
      this._replace('markMesh', null);
      this._replace('highlight', null);
      this._replace('curves', null);
      this._replace('points', null);
      this.parent.remove(this.group);
    }
  }

  MR.FaceOverlay = FaceOverlay;
})(typeof globalThis !== 'undefined' ? globalThis : this);
