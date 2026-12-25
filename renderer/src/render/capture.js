/*
 * capture.js — 按固定分辨率导出图片
 * 不依赖屏幕显示：导出分辨率和相机宽高比可以与窗口不同。
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};

  function dataURLToBlob(url) {
    const bin = atob(url.split(',')[1]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  }

  /**
   * 渲染一张 PNG，并返回当时的相机 / 灯光设置。
   * 整个过程同步完成，不会让画面闪烁。
   * @param {object} stage  MR.Stage
   * @param {{width?: number, height?: number}} [options]  默认 1920×1080
   * @returns {{blob: Blob, width: number, height: number, snapshot: object}}
   */
  function capture(stage, options) {
    const o = Object.assign({ width: 1920, height: 1080 }, options);
    const r = stage.renderer, cam = stage.camera;
    const prevPixelRatio = r.getPixelRatio();

    r.setPixelRatio(1);
    r.setSize(o.width, o.height, false);          // false：不改画布的显示尺寸
    cam.aspect = o.width / o.height;
    cam.updateProjectionMatrix();
    const hidden = stage.hideHelpers();          // 照片里不要坐标轴、网格、线框和选中框
    stage.renderNow();
    stage.restoreHelpers(hidden);
    const blob = dataURLToBlob(r.domElement.toDataURL('image/png'));

    r.setPixelRatio(prevPixelRatio);
    stage.resize();
    stage.renderNow();
    return { blob: blob, width: o.width, height: o.height, snapshot: stage.snapshot() };
  }

  /** 触发浏览器下载 */
  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  MR.capture = capture;
  MR.download = download;
})(typeof globalThis !== 'undefined' ? globalThis : this);
