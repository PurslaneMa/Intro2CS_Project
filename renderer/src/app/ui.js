/*
 * ui.js — 侧边栏、画布交互与拖放导入的界面逻辑
 */
(function (root) {
  'use strict';
  const MR = root.MR = root.MR || {};
  const THREE = root.THREE;
  const $ = function (id) { return document.getElementById(id); };
  const fmt = function (n) { return Number(n).toLocaleString('en-US'); };
  const hex = function (n) { return '#' + (n >>> 0).toString(16).padStart(6, '0'); };
  const el = function (tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const isTyping = function (e) {
    if (!e || !e.tagName) return false;
    const t = e.tagName;
    return t === 'TEXTAREA' || t === 'SELECT' ||
      (t === 'INPUT' && !/^(range|checkbox|color|file|button)$/.test(e.type)) || e.isContentEditable;
  };
  /** 按步长决定显示几位小数 */
  const decimals = function (step) { return step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3; };

  const POLY_COLORS = [0xe4572e, 0x17bebb, 0xffc914, 0x76b041, 0x2e86ab, 0xa55eea, 0xf78fb3, 0x596275];

  /* ---------- 示例图案（给纹理槽位做接口自检用） ---------- */
  const Patterns = {
    canvas: function (draw) {
      const c = document.createElement('canvas');
      c.width = c.height = 512;
      draw(c.getContext('2d'));
      return c;
    },
    // 8 条竖直刻槽：白 = 原始表面，黑 = 槽底
    height: function () {
      return this.canvas(function (g) {
        g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 512);
        g.fillStyle = '#000';
        for (let k = 0; k < 8; k++) g.fillRect(k * 64 + 25, 0, 14, 512);
      });
    },
    // 同样的线条，但只是画上去的颜色（“画暗线”而不是真凹槽）
    albedo: function () {
      return this.canvas(function (g) {
        g.fillStyle = '#f3efe6'; g.fillRect(0, 0, 512, 512);
        g.fillStyle = '#33302c';
        for (let k = 0; k < 8; k++) g.fillRect(k * 64 + 25, 0, 14, 512);
      });
    },
    // 由高度图求切线空间法线贴图
    normal: function () {
      const src = this.height().getContext('2d').getImageData(0, 0, 512, 512).data;
      const H = function (x, y) { return src[4 * (((y + 512) % 512) * 512 + ((x + 512) % 512))] / 255; };
      return this.canvas(function (g) {
        const out = g.createImageData(512, 512), d = out.data;
        for (let y = 0; y < 512; y++) {
          for (let x = 0; x < 512; x++) {
            const nx = -(H(x + 1, y) - H(x - 1, y)) * 2;
            const ny = -(H(x, y + 1) - H(x, y - 1)) * 2;        // 画布向下 = v 减小
            const l = Math.hypot(nx, ny, 1), i = 4 * (y * 512 + x);
            d[i] = (nx / l * 0.5 + 0.5) * 255;
            d[i + 1] = (ny / l * 0.5 + 0.5) * 255;
            d[i + 2] = (1 / l * 0.5 + 0.5) * 255;
          }
        }
        g.putImageData(out, 0, 0);
      });
    },
    roughness: function () {
      return this.canvas(function (g) {
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            const v = (x + y) % 2 ? 90 : 170;
            g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
            g.fillRect(x * 64, y * 64, 64, 64);
          }
        }
      });
    }
  };

  let toastFn = null;

  function init(app) {
    const stage = app.stage;
    const canvas = stage.renderer.domElement;
    let toastTimer = 0;

    function toast(msg, isError) {
      const t = $('toast');
      t.textContent = msg;
      t.classList.toggle('err', !!isError);
      t.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { t.hidden = true; }, isError ? 6000 : 3000);
    }
    toastFn = toast;

    function sliderRow(label, min, max, step, value, onInput) {
      const row = el('div', 'row');
      row.appendChild(el('label', null, label));
      const input = el('input');
      input.type = 'range'; input.min = min; input.max = max; input.step = step; input.value = value;
      const out = el('output', null, String(value));
      input.addEventListener('input', function () { out.textContent = input.value; onInput(+input.value); });
      row.appendChild(input); row.appendChild(out);
      return row;
    }

    function checkRow(label, checked, onChange) {
      const l = el('label', 'check');
      const input = el('input');
      input.type = 'checkbox'; input.checked = checked;
      input.addEventListener('change', function () { onChange(input.checked); });
      l.appendChild(input); l.appendChild(document.createTextNode(' ' + label));
      return l;
    }

    function numberRow(label, value, onChange) {
      const row = el('div', 'row');
      row.appendChild(el('label', null, label));
      const input = el('input');
      input.type = 'number'; input.step = '0.5'; input.value = value;
      input.addEventListener('change', function () { onChange(+input.value); });
      row.appendChild(input); row.appendChild(el('output'));
      return row;
    }

    /** 执行一个可能异步的操作，失败时提示并把场景下拉恢复成当前场景 */
    function run(promise, what) {
      Promise.resolve(promise).catch(function (e) {
        console.error(e);
        toast(what + '失败：' + e.message, true);
        if (sel.querySelector('option[value="' + app.sceneId + '"]')) sel.value = app.sceneId;
      });
    }

    /* ---------- 场景：预设切换、添加物体、导入、保存 ---------- */
    const sel = $('scene-select'), addSel = $('add-select');
    // 预设下拉：切换会清空现有物体；添加下拉：把选中的物体加进当前场景
    for (const s of MR.Scenes.list) {
      for (const target of [sel, addSel]) {
        const o = el('option', null, s.label);
        o.value = s.id;
        target.appendChild(o);
      }
    }
    sel.addEventListener('change', function () {
      if (sel.value === 'naiwa') { loadNaiwa(true); return; }
      run(Promise.resolve().then(function () { return app.loadScene(sel.value); }), '载入场景');
    });
    $('btn-add').addEventListener('click', function () {
      if (addSel.value === 'naiwa') { loadNaiwa(false); return; }
      run(Promise.resolve().then(function () { return app.addPrimitive(addSel.value); }), '添加');
    });

    $('btn-scene-save').addEventListener('click', function () {
      try {
        MR.download(new Blob([app.exportScene()], { type: 'application/json' }), (app.sceneId || 'scene') + '.json');
        toast('已保存场景文件');
      } catch (e) {
        toast('保存失败：' + e.message, true);
      }
    });
    $('scene-file').addEventListener('change', function (e) {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) openSceneFile(f);
    });
    $('btn-scene-reset').addEventListener('click', function () {
      if (!root.confirm('重置会清空当前场景和浏览器里保存的场景，恢复默认的小房间。继续？')) return;
      app.clearStorage();
      run(app.loadScene('room'), '重置');
    });

    function skippedText(skipped) {
      return skipped.map(function (s) { return s.label + (s.message ? '（' + s.message + '）' : ''); }).join('、');
    }

    function openSceneFile(file) {
      file.text().then(function (text) { return app.importScene(text); }).then(function (skipped) {
        if (skipped && skipped.length) toast('已打开场景，但有 ' + skipped.length + ' 个物体没能载入：' + skippedText(skipped), true);
        else toast('已打开场景');
      }).catch(function (e) {
        console.error(e);
        toast('打开场景失败：' + e.message, true);
      });
    }

    function refreshSaveNote() {
      $('save-note').textContent = app._saveError
        ? '场景太大，浏览器里存不下；请用“保存场景”导出文件。'
        : '场景会自动存在这个浏览器里，关掉再打开还在。';
    }

    /* ---------- 奶蛙（队友的 naiwa/1 导出） ---------- */
    const expSel = $('naiwa-export');
    const EXPORTS = [
      ['export', 'waves（默认）'], ['export_perlin', 'perlin'], ['export_fbm', 'fbm'], ['export_cells', 'cells'],
      ['export_simplex', 'simplex'], ['export_gabor', 'gabor'], ['export_harmonic', 'harmonic'],
      ['export_contours', 'contours（等高线）'], ['export/surface', '曲率平滑 + 清理小环'],
      ['export/intrinsic', '内蕴噪声'], ['export/reaction', '反应扩散'],
      ['study/gabor/export', 'gabor（密度）'], ['study/harmonic/export', 'harmonic（非线性）'],
      ['export/earth/waves', '地球 · waves'], ['export/earth/multi', '地球 · 多尺度'],
      ['export/earth/principal', '地球 · 主曲率引导'], ['export/earth/maze', '地球 · 迷宫'],
      ['export/earth/coral', '地球 · 珊瑚']
    ];
    for (const e of EXPORTS) {
      const o = el('option', null, e[1]);
      o.value = e[0];
      expSel.appendChild(o);
    }

    function selectedItem() { return app.items[app.selected] || null; }
    function selectedNaiwa() {
      const it = selectedItem();
      return it && it.kind === 'naiwa' ? it : null;
    }

    /** 地球图层默认配“地球”材质（卫星影像）；其它导出不动材质 */
    function applyEarthDefault(it, id) {
      if (!it || it.kind !== 'naiwa' || id.indexOf('export/earth/') !== 0 || it.material === 'earth') return;
      app.setItemMaterial(it, 'earth');
    }

    function loadNaiwa(replace) {
      const id = expSel.value;
      const label = expSel.options[expSel.selectedIndex].textContent;
      toast('正在读取 ' + label + ' …');
      const fn = replace ? app.loadNaiwa : app.addNaiwa;
      Promise.resolve().then(function () {
        return fn.call(app, app.naiwaBase + id + '/', { material: 'ceramic', label: '奶蛙 · ' + label });
      }).then(function (it) {
        if (!it) return;
        applyEarthDefault(it, id);
        toast('已载入 ' + label + '：' + fmt(it.surface.stats.triangles) + ' 个三角形' + (it.embedded ? '（内置简化版）' : ''));
      }).catch(function (e) {
        console.error(e);
        toast('读取失败：' + e.message + '。需要用 node tools/serve.js 8080 --data <队友工程目录> 启动', true);
        if (sel.querySelector('option[value="' + app.sceneId + '"]')) sel.value = app.sceneId;
      });
    }

    // 只列出读得到的导出：服务器上有完整版，或有内置的简化版
    (async function () {
      const embedded = MR.assets.names().filter(function (n) { return n.indexOf('naiwa-lite-') === 0; })
        .map(function (n) { return n.slice('naiwa-lite-'.length); });
      for (const o of expSel.options) {
        const key = o.value.replace(/\//g, '-');
        const lite = embedded.indexOf(key) >= 0;
        let full = false;
        if (root.location.protocol.indexOf('http') === 0) {
          try { full = (await fetch(app.naiwaBase + o.value + '/manifest.json', { method: 'HEAD' })).ok; } catch (e) { full = false; }
        }
        o.disabled = !lite && !full;
        if (lite && !full) o.textContent += '（内置简化版）';
      }
      if (expSel.selectedOptions[0] && expSel.selectedOptions[0].disabled) {
        const first = Array.prototype.find.call(expSel.options, function (o) { return !o.disabled; });
        if (first) expSel.value = first.value;
      }
    })();

    // 选中的是奶蛙时，换刻线立即生效
    expSel.addEventListener('change', function () {
      const it = selectedNaiwa();
      if (!it) return;                                   // 没选中奶蛙：下次添加时生效
      const label = expSel.options[expSel.selectedIndex].textContent;
      toast('正在换成 ' + label + ' …');
      app.setNaiwaExport(it, expSel.value).then(function (kind) {
        applyEarthDefault(it, expSel.value);
        it.label = '奶蛙 · ' + label;
        app._emit('scene');
        toast('已换成 ' + label + (kind === 'embedded' ? '（内置简化版）' : ''));
      }).catch(function (e) {
        console.error(e);
        toast('读取失败：' + e.message, true);
      });
    });

    function importFile(file) {
      file.arrayBuffer().then(function (buffer) {
        if (/\.json$/i.test(file.name)) {                 // 场景文件还是网格文件？
          const text = new TextDecoder('utf-8').decode(buffer);
          let data = null;
          try { data = JSON.parse(text); } catch (e) { data = null; }
          if (data && data.mrScene === 1) return app.importScene(text).then(function (skipped) {
            toast('已打开场景' + (skipped && skipped.length ? '，有 ' + skipped.length + ' 个物体没能载入：' + skippedText(skipped) : ''),
              !!(skipped && skipped.length));
          });
        }
        const mesh = MR.MeshIO.parse(buffer, file.name);
        return app.addMesh(mesh, { label: file.name }).then(function (it) {
          toast('已导入 ' + file.name + '：' + fmt(it.surface.stats.triangles) + ' 个三角形');
        });
      }).catch(function (e) {
        console.error(e);
        toast('导入失败：' + e.message, true);
      });
    }
    $('file-input').addEventListener('change', function (e) {
      const f = e.target.files[0];
      if (f) importFile(f);
      e.target.value = '';
    });

    const drop = $('drop');
    let dragDepth = 0;
    root.addEventListener('dragenter', function (e) { e.preventDefault(); dragDepth++; drop.hidden = false; });
    root.addEventListener('dragover', function (e) { e.preventDefault(); });
    root.addEventListener('dragleave', function () {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) drop.hidden = true;
    });
    root.addEventListener('drop', function (e) {
      e.preventDefault();
      dragDepth = 0;
      drop.hidden = true;
      const f = e.dataTransfer && e.dataTransfer.files[0];
      if (f) importFile(f);
    });

    /* ---------- 物体列表、选中、属性、尺寸 ---------- */
    const sizeList = $('size-list');

    function refreshObjects() {
      const list = $('object-list');
      list.textContent = '';
      app.items.forEach(function (it, i) {
        const li = el('li', i === app.selected ? 'sel' : '');
        li.dataset.index = i;
        li.appendChild(el('b', null, it.label));
        li.appendChild(el('span', null, fmt(it.surface.stats.triangles) + ' 面'));
        const del = el('button', null, '×');
        del.title = '移除';
        del.dataset.del = i;
        li.appendChild(del);
        list.appendChild(li);
      });
      refreshPositions();
      refreshProps();
      refreshPaint();
    }

    function refreshPositions() {
      const it = selectedItem();
      for (const ax of ['x', 'y', 'z']) {
        const input = $('pos-' + ax);
        input.disabled = !it;
        if (it && document.activeElement !== input) input.value = it.surface.mesh.position[ax].toFixed(2);
      }
    }

    // 选中物体的颜色、欧拉角（度）、粗糙度、缩放、尺寸参数
    function refreshProps() {
      const it = selectedItem(), s = it ? it.surface : null;
      const has = !!s;
      const plain = has && it.kind !== 'naiwa' && !it.texture;      // 只有普通网格有“表面颗粒”
      $('prop-color').disabled = !has;
      $('prop-rx').disabled = !has; $('prop-ry').disabled = !has; $('prop-rz').disabled = !has;
      $('prop-rough').disabled = !has; $('prop-scale').disabled = !has;
      $('prop-grain').disabled = !plain;
      sizeList.textContent = '';
      if (!has) { refreshTexturePanel(null); refreshLookPanel(null); return; }
      const active = document.activeElement;
      if (active !== $('prop-color')) $('prop-color').value = hex(s._color !== undefined ? s._color : it.color);
      const r = s.mesh.rotation, k = 180 / Math.PI;
      for (const ax of ['rx', 'ry', 'rz']) {
        if (active !== $('prop-' + ax)) $('prop-' + ax).value = (r[ax === 'rx' ? 'x' : ax === 'ry' ? 'y' : 'z'] * k).toFixed(0);
      }
      $('prop-rough').value = s._roughness !== undefined ? s._roughness : it.roughness;
      $('v-rough').textContent = (+$('prop-rough').value).toFixed(2);
      if (active !== $('prop-scale')) $('prop-scale').value = s.mesh.scale.x;
      $('v-scale').textContent = s.mesh.scale.x.toFixed(2);
      $('prop-grain').checked = plain && !!it.grain;

      // 尺寸参数：每个形体不一样（球的半径、墙的长和高……）
      if (it.kind === 'primitive') {
        const def = MR.Scenes.primitive(it.primitive);
        for (const p of def.params) {
          const row = el('div', 'row');
          row.appendChild(el('label', null, p.label));
          const input = el('input');
          input.type = 'range'; input.min = p.min; input.max = p.max; input.step = p.step; input.value = it.params[p.key];
          const out = el('output', null, (+it.params[p.key]).toFixed(decimals(p.step)));
          input.addEventListener('input', function () { out.textContent = (+input.value).toFixed(decimals(p.step)); });
          input.addEventListener('change', function () {
            try { app.setItemParam(it, p.key, +input.value); } catch (e) { toast(e.message, true); }
          });
          row.appendChild(input); row.appendChild(out);
          sizeList.appendChild(row);
        }
      }
      refreshTexturePanel(it);
      refreshLookPanel(it);
      $('sel-facecolor').value = it.faceMode || '';
      $('in-face').max = it.surface.meshData.indices.length / 3 - 1;
    }

    $('prop-color').addEventListener('input', function () {
      const it = selectedItem();
      if (it) app.setItemColor(it, parseInt(this.value.slice(1), 16));
    });
    ['rx', 'ry', 'rz'].forEach(function (ax) {
      $('prop-' + ax).addEventListener('change', function () {
        const it = selectedItem();
        if (!it) return;
        const k = Math.PI / 180;
        app.setItemRotation(it, +$('prop-rx').value * k, +$('prop-ry').value * k, +$('prop-rz').value * k);
      });
    });
    $('prop-rough').addEventListener('input', function () {
      const it = selectedItem();
      if (it) app.setItemRoughness(it, +this.value);
      $('v-rough').textContent = (+this.value).toFixed(2);
    });
    $('prop-scale').addEventListener('input', function () {
      const it = selectedItem();
      if (it) app.setItemScale(it, +this.value);
      $('v-scale').textContent = (+this.value).toFixed(2);
    });
    $('prop-grain').addEventListener('change', function () {
      const it = selectedItem();
      if (it) app.setItemGrain(it, this.checked);
    });

    $('object-list').addEventListener('click', function (e) {
      const del = e.target.closest('[data-del]');
      if (del) { app.removeItem(+del.dataset.del); return; }
      const li = e.target.closest('li[data-index]');
      if (li) app.select(+li.dataset.index);
    });
    for (const ax of ['x', 'y', 'z']) {
      $('pos-' + ax).addEventListener('change', function () {
        if (app.selected < 0) return;
        app.setSelectedPosition([+$('pos-x').value, +$('pos-y').value, +$('pos-z').value]);
      });
    }
    $('btn-frame').addEventListener('click', function () { app.refit(); });
    $('btn-clear').addEventListener('click', function () {
      app.clearObjects();
      app.refit();
      app._emit('scene');
    });

    /* ---------- 纹理（刻线）：每个物体单独选 ---------- */
    const texField = $('tex-field');
    texField.appendChild(new Option('无', ''));
    for (const f of MR.Fields.list()) texField.appendChild(new Option(f.label, f.id));
    const TEX_DEFAULTS = { frequency: 3, seed: 42, spacing: 0.085, width: 0.015, depth: 0.004, profile: 'cosine' };
    const TEX_IDS = ['tex-field', 'tex-freq', 'tex-seed', 'btn-tex-random', 'tex-spacing', 'tex-width', 'tex-depth', 'tex-profile'];

    function textureNote(it) {
      if (!it.texture) return '这个物体没有纹理。选一种纹理场就会加上去。';
      const edge = it.surface.data && it.surface.data.meanEdge;
      const warn = edge && it.texture.spacing < 2 * edge
        ? '这个网格的边长约 ' + edge.toFixed(3) + '，间距小于它的两倍（' + (2 * edge).toFixed(3) + '）时刻线会断断续续。'
        : '';
      return '这个物体已加纹理。改参数后松开滑块生效。' + warn;
    }

    function refreshTexturePanel(it) {
      const on = !!it && it.kind !== 'naiwa';
      for (const id of TEX_IDS) $(id).disabled = !on;
      if (!it) { $('tex-note').textContent = '先选中一个物体。'; return; }
      if (it.kind === 'naiwa') {
        $('tex-note').textContent = '奶蛙的刻线来自队友的导出，在上面“奶蛙刻线”里换。';
        return;
      }
      const t = it.texture || TEX_DEFAULTS;
      texField.value = t.field || '';
      $('tex-freq').value = t.frequency; $('v-tex-freq').textContent = (+t.frequency).toFixed(1);
      $('tex-seed').value = t.seed;
      $('tex-spacing').value = t.spacing; $('v-tex-spacing').textContent = (+t.spacing).toFixed(3);
      $('tex-width').value = t.width; $('v-tex-width').textContent = (+t.width).toFixed(3);
      $('tex-depth').value = t.depth; $('v-tex-depth').textContent = (+t.depth).toFixed(4);
      $('tex-profile').value = t.profile || 'cosine';
      if (MR.Fields.GRAPH_FIELDS[t.field]) $('tex-freq').disabled = true;      // 内蕴噪声和反应扩散不用频率
      $('tex-note').textContent = textureNote(it);
    }

    function applyTexture() {
      const it = selectedItem();
      if (!it || it.kind === 'naiwa') return;
      const field = texField.value;
      if (!field) {
        if (it.texture) { app.setItemTexture(it, null); toast('已去掉纹理'); }
        return;
      }
      const tex = {
        field: field, frequency: +$('tex-freq').value, seed: Math.max(0, Math.round(+$('tex-seed').value || 0)),
        spacing: +$('tex-spacing').value, width: +$('tex-width').value,
        depth: +$('tex-depth').value, profile: $('tex-profile').value
      };
      if (!(tex.spacing > tex.width)) { toast('间距要大于槽宽', true); return; }
      try {
        app.setItemTexture(it, tex);
        const label = texField.options[texField.selectedIndex].textContent;
        toast('已加纹理：' + label + '（频率 ' + tex.frequency + '，种子 ' + tex.seed + '）');
      } catch (e) {
        console.error(e);
        toast('加纹理失败：' + e.message, true);
      }
    }
    texField.addEventListener('change', applyTexture);
    $('tex-profile').addEventListener('change', applyTexture);
    $('tex-seed').addEventListener('change', applyTexture);
    $('btn-tex-random').addEventListener('click', function () {
      $('tex-seed').value = Math.floor(Math.random() * 100000);     // 换一个随机种子，图案重新生成
      applyTexture();
    });
    [['tex-freq', 'v-tex-freq', 1], ['tex-spacing', 'v-tex-spacing', 3], ['tex-width', 'v-tex-width', 3], ['tex-depth', 'v-tex-depth', 4]].forEach(function (p) {
      $(p[0]).addEventListener('input', function () { $(p[1]).textContent = (+this.value).toFixed(p[2]); });
      $(p[0]).addEventListener('change', applyTexture);
    });

    /* ---------- 外观与材质：线条外观、渲染倍率、本身的材质 ---------- */
    const LOOKS = MR.LOOKS;        // 外观表和材质预设都在 src/core/looks.js 里
    const lookSel = $('look-mode'), lookParams = $('look-params'), matSel = $('mat-preset');
    for (const id of Object.keys(LOOKS)) lookSel.appendChild(new Option(LOOKS[id].label, id));
    for (const id of Object.keys(app.materialPresets)) matSel.appendChild(new Option(app.materialPresets[id].label, id));
    const MAT_IDS = ['mat-a', 'mat-b', 'mat-scale', 'mat-contrast', 'mat-rough', 'mat-crack'];

    function refreshLookPanel(it) {
      const has = !!it, patterned = has && (it.kind === 'naiwa' || !!it.texture);
      lookSel.disabled = !patterned;
      lookParams.textContent = '';
      for (const id of ['look-a', 'look-b', 'rend-density', 'rend-width', 'rend-depth', 'mat-preset']) $(id).disabled = !has;
      if (!has) {
        for (const id of MAT_IDS) $(id).disabled = true;
        $('look-note').textContent = '先选中一个物体。';
        return;
      }
      const look = it.look, def = LOOKS[look.mode] || LOOKS.none;
      lookSel.value = look.mode;
      const colored = patterned && !!def.colors;
      $('look-a').disabled = !colored; $('look-b').disabled = !colored;
      if (def.colors) { $('look-a').value = hex(look.a); $('look-b').value = hex(look.b); }
      (def.p || []).forEach(function (q, k) {
        const row = el('div', 'row');
        row.appendChild(el('label', null, q[0]));
        const input = el('input');
        input.type = 'range'; input.min = q[1]; input.max = q[2]; input.step = q[3];
        const v = look.p[k] !== undefined ? look.p[k] : q[4];
        input.value = v;
        const out = el('output', null, (+v).toFixed(decimals(q[3])));
        input.addEventListener('input', function () { out.textContent = (+input.value).toFixed(decimals(q[3])); });
        input.addEventListener('change', function () {
          const p = [0, 0, 0, 0];
          Array.prototype.forEach.call(lookParams.querySelectorAll('input'), function (x, i) { p[i] = +x.value; });
          app.setItemLook(it, { p: p });
        });
        row.appendChild(input); row.appendChild(out);
        lookParams.appendChild(row);
      });
      ['density', 'width', 'depth'].forEach(function (k) {
        const input = $('rend-' + k);
        input.disabled = !patterned;
        input.value = it.render[k];
        $('v-rend-' + k).textContent = (+it.render[k]).toFixed(2);
      });
      matSel.value = app.materialPresets[it.material] ? it.material : 'custom';
      const earth = matSel.querySelector('option[value="earth"]');
      if (earth) earth.disabled = it.kind !== 'naiwa';
      const matOn = !!it.matMode;
      for (const id of MAT_IDS) $(id).disabled = !matOn;
      if (matOn) {
        $('mat-a').value = hex(it.mat.a); $('mat-b').value = hex(it.mat.b);
        ['scale', 'contrast', 'rough', 'crack'].forEach(function (k, i) {
          $('mat-' + k).value = it.mat.p[i];
          $('v-mat-' + k).textContent = (+it.mat.p[i]).toFixed(k === 'crack' ? 3 : 2);
        });
      }
      $('look-note').textContent = !patterned ? '这个物体没有图案，不画线。选一种纹理场后可以换线条外观。'
        : matOn ? '材质纹理会盖住物体的颜色；颜色 A、B 和下面四个参数是材质自己的。'
        : '线条外观和渲染倍率只影响这个物体。';
    }

    lookSel.addEventListener('change', function () {
      const it = selectedItem();
      if (it) app.setItemLook(it, MR.lookDefaults(this.value));
    });
    $('look-a').addEventListener('input', function () {
      const it = selectedItem();
      if (it) app.setItemLook(it, { a: parseInt(this.value.slice(1), 16) });
    });
    $('look-b').addEventListener('input', function () {
      const it = selectedItem();
      if (it) app.setItemLook(it, { b: parseInt(this.value.slice(1), 16) });
    });
    ['density', 'width', 'depth'].forEach(function (k) {
      $('rend-' + k).addEventListener('input', function () { $('v-rend-' + k).textContent = (+this.value).toFixed(2); });
      $('rend-' + k).addEventListener('change', function () {
        const it = selectedItem();
        if (!it) return;
        const r = {};
        r[k] = +this.value;
        app.setItemRender(it, r);
      });
    });
    matSel.addEventListener('change', function () {
      const it = selectedItem();
      if (it) app.setItemMaterial(it, this.value);
    });
    $('mat-a').addEventListener('input', function () {
      const it = selectedItem();
      if (it) app.setItemMat(it, { a: parseInt(this.value.slice(1), 16) });
    });
    $('mat-b').addEventListener('input', function () {
      const it = selectedItem();
      if (it) app.setItemMat(it, { b: parseInt(this.value.slice(1), 16) });
    });
    [['scale', 0], ['contrast', 1], ['rough', 2], ['crack', 3]].forEach(function (q) {
      $('mat-' + q[0]).addEventListener('input', function () { $('v-mat-' + q[0]).textContent = (+this.value).toFixed(q[0] === 'crack' ? 3 : 2); });
      $('mat-' + q[0]).addEventListener('change', function () {
        const it = selectedItem();
        if (!it) return;
        const p = it.mat.p.slice();
        p[q[1]] = +this.value;
        app.setItemMat(it, { p: p });
      });
    });

    /* ---------- 区域上色：点池与多边形 ---------- */
    let paintMode = 'off';
    const paintSeg = $('paint-mode');
    paintSeg.addEventListener('click', function (e) {
      const b = e.target.closest('button');
      if (!b) return;
      paintMode = b.dataset.paint;
      paintSeg.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); });
      if (paintMode !== 'off') $('ck-brush').checked = false;       // 两种点选模式互斥
      canvas.style.cursor = paintMode === 'off' ? '' : 'crosshair';
    });

    function refreshPaint() {
      const list = $('poly-list'), info = $('paint-info');
      list.textContent = '';
      const it = selectedItem();
      if (!it) { info.textContent = '先选中一个物体。'; return; }
      it.polys.forEach(function (p, k) {
        const li = el('li');
        const c = el('input');
        c.type = 'color'; c.value = hex(p.color);
        c.title = '改颜色';
        c.addEventListener('input', function () { app.polyColor(it, p.id, parseInt(c.value.slice(1), 16)); });
        li.appendChild(c);
        li.appendChild(el('span', null, '多边形 ' + (k + 1) + '（' + p.pids.length + ' 点，' + (p.faces ? p.faces.length : 0) + ' 面）'));
        const flip = el('button', null, '翻转');
        flip.title = '换成另一侧的面';
        flip.addEventListener('click', function () { app.polyFlip(it, p.id); });
        const del = el('button', null, '×');
        del.title = '删除';
        del.addEventListener('click', function () { app.polyRemove(it, p.id); });
        li.appendChild(flip); li.appendChild(del);
        list.appendChild(li);
      });
      const draft = it.draft.map(function (k) { return '#' + (k + 1); }).join(' → ');
      info.textContent = '点池 ' + it.pool.length + ' 个点' + (it.draft.length ? ' · 正在连 ' + it.draft.length + ' 个：' + draft : '');
    }

    $('btn-poly-commit').addEventListener('click', function () {
      const it = selectedItem();
      if (!it) { toast('先选中一个物体', true); return; }
      try {
        const color = parseInt($('paint-color').value.slice(1), 16);
        const poly = app.polyCommit(it, color);
        if (!poly.faces.length) toast('曲线没有把表面分成两半，所以围不住任何面；可以试试点“翻转”', true);
        else toast('已上色：围住 ' + fmt(poly.faces.length) + ' 个面');
        $('paint-color').value = hex(POLY_COLORS[(it.polys.length) % POLY_COLORS.length]);     // 下一个换一种颜色
      } catch (e) { toast(e.message, true); }
    });
    $('btn-draft-cancel').addEventListener('click', function () {
      const it = selectedItem();
      if (it) app.draftCancel(it);
    });
    $('btn-pool-clear').addEventListener('click', function () {
      const it = selectedItem();
      if (it) app.poolClear(it);
    });

    /** 鼠标位置离点池里哪个点最近（屏幕距离小于 14 像素算点中）；没有返回 -1 */
    const pv = new THREE.Vector3();
    function nearestPoolPoint(it, clientX, clientY) {
      const mesh = it.surface.mesh, info = MR.MeshPick.vertexInfo(it.surface.meshData);
      const r = canvas.getBoundingClientRect();
      let best = -1, bd = 14;
      for (let k = 0; k < it.pool.length; k++) {
        const p = it.pool[k];
        pv.set(info.pos[3 * p], info.pos[3 * p + 1], info.pos[3 * p + 2]).applyMatrix4(mesh.matrixWorld).project(stage.camera);
        const sx = r.left + (pv.x + 1) / 2 * r.width, sy = r.top + (1 - pv.y) / 2 * r.height;
        const d = Math.hypot(sx - clientX, sy - clientY);
        if (d < bd) { bd = d; best = k; }
      }
      return best;
    }

    // 方向键移动选中的物体：左右 = X，前后 = Z，PageUp/PageDown = Y；Shift 加快，Delete 删除，Esc 取消选中
    root.addEventListener('keydown', function (e) {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Escape') { app.select(-1); return; }
      if (app.selected < 0) return;
      const it = selectedItem();
      const bb = it.surface.mesh.geometry.boundingBox;
      const step = Math.max(0.02, 0.02 * Math.hypot(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z)) *
        (e.shiftKey ? 5 : 1);
      let d = null;
      if (e.code === 'ArrowLeft') d = [-step, 0, 0];
      else if (e.code === 'ArrowRight') d = [step, 0, 0];
      else if (e.code === 'ArrowUp') d = [0, 0, -step];
      else if (e.code === 'ArrowDown') d = [0, 0, step];
      else if (e.code === 'PageUp') d = [0, step, 0];
      else if (e.code === 'PageDown') d = [0, -step, 0];
      else if (e.code === 'Delete') { app.removeItem(app.selected); e.preventDefault(); return; }
      if (d) { app.moveSelected(d[0], d[1], d[2]); e.preventDefault(); }
    });

    // 在画布上点一下：选中物体；或按当前模式选点 / 连多边形 / 点选分块
    let down = null;
    canvas.addEventListener('pointerdown', function (e) {
      if (e.button === 0) down = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointerup', function (e) {
      if (!down || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4;
      down = null;
      if (moved) return;
      const r = canvas.getBoundingClientRect();
      const hit = app.pick((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      if (paintMode !== 'off') {
        if (!hit) return;
        if (app.selected !== hit.index) { app.select(hit.index); return; }       // 第一下只选中
        const it = app.items[hit.index];
        const k = nearestPoolPoint(it, e.clientX, e.clientY);
        try {
          if (paintMode === 'pool') {
            if (k >= 0) app.poolRemove(it, k); else app.poolAdd(hit);
          } else {
            const idx = k >= 0 ? k : app.poolAdd(hit).index;
            app.draftAdd(it, idx);
          }
        } catch (err) { toast(err.message, true); }
        return;
      }
      if (!$('ck-brush').checked) { app.select(hit ? hit.index : -1); return; }
      if (!hit) return;
      if (app.selected !== hit.index) { app.select(hit.index); return; }       // 第一下只选中
      const it = app.items[hit.index], bb = it.surface.mesh.geometry.boundingBox;
      const radius = Math.hypot(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z) * (+$('sl-brush').value) / 100;
      try { app.brushBlock(hit.pointLocal, radius, e.shiftKey); } catch (err) { toast(err.message, true); }
    });
    $('ck-brush').addEventListener('change', function () {
      if (this.checked) {
        paintMode = 'off';
        paintSeg.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x.dataset.paint === 'off'); });
        canvas.style.cursor = '';
      }
    });

    /* ---------- 面索引 ---------- */
    $('sel-facecolor').addEventListener('change', function () {
      try { app.setFaceColors(this.value || null); } catch (e) { toast(e.message, true); }
    });
    $('btn-face-show').addEventListener('click', function () {
      try {
        const r = app.showFace(+$('in-face').value);
        const nb = r.neighbors, more = nb.length > 8 ? ' …' : '';
        const c = MR.MeshPick.centroid(selectedItem().surface.meshData, r.face);
        $('face-info').textContent = '面 #' + r.face + ' · 重心 (' + c.map(function (v) { return v.toFixed(3); }).join(', ') +
          ') · 周围 ' + nb.length + ' 个面：' + nb.slice(0, 8).map(function (n) { return '#' + n; }).join(' ') + more;
      } catch (e) { toast(e.message, true); }
    });

    /* ---------- 网格信息 ---------- */
    function refreshStats() {
      const dl = $('stats');
      dl.textContent = '';
      let V = 0, T = 0, E = 0, B = 0, NM = 0, FL = 0, G = 0, C = 0, genusKnown = true, topoKnown = true;
      for (const it of app.items) {
        const s = it.surface.stats;
        V += s.vertices; T += s.triangles;
        if (s.edges === undefined) {
          topoKnown = false;                    // 大网格只给顶点数和三角形数
        } else {
          E += s.edges; B += s.boundaryEdges; NM += s.nonManifoldEdges; FL += s.flippedEdges; C += s.components;
        }
        const hasGenus = s.genus !== null && s.genus !== undefined;
        if (!hasGenus) genusKnown = false; else G += s.genus;
      }
      const size = stage.bounds.getSize(new THREE.Vector3());
      const rows = [
        ['物体', app.items.length], ['顶点', fmt(V)], ['三角形', fmt(T)],
        ['边', topoKnown ? fmt(E) : '—'], ['边界边', topoKnown ? fmt(B) : '—'],
        ['非流形边', topoKnown ? fmt(NM) : '—'], ['绕向不一致', topoKnown ? fmt(FL) : '—'],
        ['亏格', genusKnown ? G : '—'], ['连通分量', topoKnown ? C : '—'],
        ['包围盒', size.x.toFixed(2) + ' × ' + size.y.toFixed(2) + ' × ' + size.z.toFixed(2)]
      ];
      for (const r of rows) {
        dl.appendChild(el('dt', null, r[0]));
        dl.appendChild(el('dd', null, String(r[1])));
      }
    }

    /* ---------- 显示 ---------- */
    const shadeSeg = $('shade-seg');
    function syncDisplay() {
      const d = app.display;
      shadeSeg.querySelectorAll('button').forEach(function (b) {
        b.classList.toggle('on', b.dataset.shade === d.shading);
      });
      const crease = $('sl-crease');
      crease.disabled = d.shading !== 'crease';
      crease.value = d.creaseAngle;
      $('v-crease').textContent = d.shading === 'crease' ? d.creaseAngle + '°' : '—';
      $('ck-wire').checked = d.wireframe;
      $('ck-clay').checked = d.clay;
      $('ck-double').checked = d.doubleSided;
      $('ck-ground').checked = d.ground;
      $('ck-bloom').checked = stage.bloom.enabled;
      $('sl-bloom-s').value = stage.bloom.strength; $('v-bloom-s').textContent = (+stage.bloom.strength).toFixed(2);
      $('sl-bloom-r').value = stage.bloom.radius; $('v-bloom-r').textContent = (+stage.bloom.radius).toFixed(2);
      $('sl-bloom-t').value = stage.bloom.threshold; $('v-bloom-t').textContent = (+stage.bloom.threshold).toFixed(2);
      $('ck-anim').checked = stage.animated;
    }
    shadeSeg.addEventListener('click', function (e) {
      const b = e.target.closest('button');
      if (!b) return;
      app.display.shading = b.dataset.shade;
      app.applyDisplay();
    });
    // 折痕角要重建所有几何，拖动时只更新数字，松手后再应用
    $('sl-crease').addEventListener('input', function () { $('v-crease').textContent = this.value + '°'; });
    $('sl-crease').addEventListener('change', function () {
      app.display.creaseAngle = +this.value;
      app.applyDisplay();
    });
    [['ck-wire', 'wireframe'], ['ck-clay', 'clay'], ['ck-double', 'doubleSided'], ['ck-ground', 'ground']]
      .forEach(function (p) {
        $(p[0]).addEventListener('change', function () {
          app.display[p[1]] = this.checked;
          app.applyDisplay();
        });
      });
    $('ck-axes').addEventListener('change', function () { stage.setAxesVisible(this.checked); });
    $('ck-grid').addEventListener('change', function () { stage.setGridVisible(this.checked); });
    $('ck-bloom').addEventListener('change', function () { stage.setBloom({ enabled: this.checked }); });
    [['s', 'strength'], ['r', 'radius'], ['t', 'threshold']].forEach(function (p) {
      $('sl-bloom-' + p[0]).addEventListener('input', function () {
        $('v-bloom-' + p[0]).textContent = (+this.value).toFixed(2);
        const o = {};
        o[p[1]] = +this.value;
        stage.setBloom(o);
      });
    });
    $('ck-anim').addEventListener('change', function () { stage.setAnimated(this.checked); });

    /* ---------- 光源 ---------- */
    function refreshLights() {
      const list = $('light-list');
      list.textContent = '';
      stage.getLights().forEach(function (L, i) {
        const li = el('li', 'light');
        const head = el('div', 'light-head');
        head.appendChild(el('b', null, (L.type === 'point' ? '点光源 ' : '平行光 ') + (i + 1)));
        const color = el('input');
        color.type = 'color'; color.value = hex(L.color);
        color.addEventListener('input', function () { stage.updateLight(i, { color: parseInt(color.value.slice(1), 16) }); });
        head.appendChild(color);
        const del = el('button', null, '×');
        del.title = '删除';
        del.disabled = stage.lights.length <= 1;
        del.addEventListener('click', function () { stage.removeLight(i); refreshLights(); });
        head.appendChild(del);
        li.appendChild(head);
        const point = L.type === 'point';
        li.appendChild(sliderRow('亮度', 0, point ? 200 : 6, point ? 2 : 0.1, L.intensity,
          function (v) { stage.updateLight(i, { intensity: v }); }));
        if (point) {
          ['x', 'y', 'z'].forEach(function (ax, k) {
            li.appendChild(numberRow('位置 ' + ax.toUpperCase(), L.position[k], function (v) {
              const p = L.position.slice();
              p[k] = v;
              stage.updateLight(i, { position: p });
            }));
          });
        } else {
          li.appendChild(sliderRow('方位', 0, 360, 1, L.azimuth, function (v) { stage.updateLight(i, { azimuth: v }); }));
          li.appendChild(sliderRow('仰角', 5, 85, 1, L.elevation, function (v) { stage.updateLight(i, { elevation: v }); }));
        }
        li.appendChild(checkRow('投射阴影', L.castShadow, function (v) { stage.updateLight(i, { castShadow: v }); }));
        list.appendChild(li);
      });
      $('v-amb').textContent = stage.lightState.ambient.toFixed(2);
      $('sl-amb').value = stage.lightState.ambient;
      $('ck-gizmos').checked = stage.lightGizmosVisible;
    }
    $('sl-amb').addEventListener('input', function () {
      const v = +this.value;
      $('v-amb').textContent = v.toFixed(2);
      stage.setLight({ ambient: v });
    });
    $('ck-gizmos').addEventListener('change', function () { stage.setLightGizmosVisible(this.checked); });
    $('btn-add-dir').addEventListener('click', function () {
      stage.addLight({ type: 'directional', color: 0xffffff, intensity: 1.2, azimuth: 60, elevation: 50, castShadow: false });
      refreshLights();
    });
    $('btn-add-point').addEventListener('click', function () {
      const c = stage.bounds.getCenter(new THREE.Vector3());
      stage.addLight({ type: 'point', color: 0xffffff, intensity: 20, position: [c.x + 3, c.y + 3, c.z + 3], castShadow: true });
      refreshLights();
      stage.frame(Object.assign(stage.currentView(), { withLights: true }));   // 拉远一点，把新加的光源图标框进画面
    });

    /* ---------- 分块上色 ---------- */
    function refreshBlocks() {
      const list = $('block-list');
      list.textContent = '';
      const it = selectedItem();
      if (!it) { list.appendChild(el('li', 'hint', '先选中一个物体')); return; }
      if (!it.blocks) { list.appendChild(el('li', 'hint', '还没有分块')); return; }
      const counts = new Array(it.blocks.count + 1).fill(0);
      for (let v = 0; v < it.blocks.labels.length; v++) counts[it.blocks.labels[v]]++;
      for (let k = 1; k <= it.blocks.count; k++) {
        const li = el('li');
        const c = el('input');
        c.type = 'color';
        c.value = hex(it.blocks.palette[(k - 1) % it.blocks.palette.length]);
        c.addEventListener('input', function () { app.setBlockColor(it, k - 1, parseInt(c.value.slice(1), 16)); });
        li.appendChild(c);
        li.appendChild(el('span', null, '第 ' + k + ' 块'));
        li.appendChild(el('span', 'count', fmt(counts[k]) + (it.blocks.perFace ? ' 面' : ' 顶点')));
        list.appendChild(li);
      }
    }
    $('block-tools').addEventListener('click', function (e) {
      const b = e.target.closest('button');
      if (!b) return;
      try { app.applyBlocks(b.dataset.block, { n: +$('sl-bands').value }); } catch (err) { toast(err.message, true); }
    });
    $('sl-bands').addEventListener('input', function () { $('v-bands').textContent = this.value; });
    $('sl-brush').addEventListener('input', function () { $('v-brush').textContent = this.value + '%'; });
    $('btn-block-clear').addEventListener('click', function () {
      try { app.applyBlocks('clear'); } catch (err) { toast(err.message, true); }
    });

    /* ---------- 相机 ---------- */
    $('cam-seg').addEventListener('click', function (e) {
      const b = e.target.closest('button');
      if (b) stage.setViewPreset(b.dataset.cam);
    });

    /* ---------- 纹理槽位 ---------- */
    const slotList = $('slot-list');
    for (const s of MR.TextureSlots.SLOTS) {
      const li = el('li');
      li.dataset.slotRow = s.name;
      li.title = s.hint;
      li.appendChild(el('span', 'slot-name', s.label));
      li.appendChild(el('span', 'state', '未设置'));
      const sample = el('button', null, '示例');
      sample.dataset.slot = s.name; sample.dataset.act = 'sample';
      const clear = el('button', null, '清除');
      clear.dataset.slot = s.name; clear.dataset.act = 'clear';
      li.appendChild(sample);
      li.appendChild(clear);
      slotList.appendChild(li);
    }
    slotList.addEventListener('click', function (e) {
      const b = e.target.closest('button');
      if (!b) return;
      const slot = b.dataset.slot;
      if (b.dataset.act === 'sample') {
        app.setTexture(slot, Patterns[slot](), slot === 'height' ? { depth: 0.03 } : undefined);
      } else {
        app.clearTexture(slot);
      }
    });
    $('btn-clear-tex').addEventListener('click', function () { app.clearTextures(); });

    function refreshSlots() {
      let first = null;
      for (const it of app.items) if (it.texturable && !it.texture) { first = it; break; }
      const desc = first ? first.surface.slots.describe() : [];
      for (const d of desc) {
        const li = slotList.querySelector('[data-slot-row="' + d.name + '"]');
        const state = li.querySelector('.state');
        state.textContent = !d.set ? '未设置'
          : (d.name === 'height' && d.options && d.options.depth !== undefined)
            ? '已设置 · 刻深 ' + d.options.depth : '已设置';
        state.classList.toggle('set', d.set);
        li.querySelector('[data-act="clear"]').disabled = !d.set;
      }
    }

    /* ---------- 导出（照片里不含坐标轴和辅助线） ---------- */
    $('btn-png').addEventListener('click', function () {
      const parts = $('sel-res').value.split('x').map(Number);
      const shot = app.capturePNG({ width: parts[0], height: parts[1] });
      MR.download(shot.blob, (app.sceneId || 'render') + '_' + parts[0] + 'x' + parts[1] + '.png');
      toast('已导出 ' + parts[0] + ' × ' + parts[1] + ' PNG（不含坐标轴和辅助线）');
    });
    $('btn-obj').addEventListener('click', function () {
      try {
        MR.download(new Blob([app.exportOBJ()], { type: 'text/plain' }), (app.sceneId || 'scene') + '.obj');
        toast('已导出 OBJ');
      } catch (e) {
        toast('导出失败：' + e.message, true);
      }
    });

    /* ---------- 同步 ---------- */
    function syncScene() {
      if (app.sceneId === 'imported') {
        let o = sel.querySelector('option[value="imported"]');
        if (!o) {
          o = el('option');
          o.value = 'imported';
          sel.appendChild(o);
        }
        o.textContent = '导入：' + app.sceneLabel;
      }
      if (app.sceneId && sel.querySelector('option[value="' + app.sceneId + '"]')) sel.value = app.sceneId;
      refreshStats();
      refreshObjects();
      refreshBlocks();
      refreshSlots();
      refreshSaveNote();
    }
    app.on(function (what) {
      if (what === 'scene') { syncScene(); syncDisplay(); refreshLights(); }
      else if (what === 'select') { refreshObjects(); refreshBlocks(); }
      else if (what === 'move') refreshPositions();
      else if (what === 'props') refreshProps();
      else if (what === 'paint') refreshPaint();
      else if (what === 'blocks') refreshBlocks();
      else if (what === 'display') syncDisplay();
      else if (what === 'texture') refreshSlots();
      else if (what === 'loading') toast('正在载入场景…');
    });

    syncScene();
    syncDisplay();
    refreshLights();
    $('v-bands').textContent = $('sl-bands').value;
    $('v-brush').textContent = $('sl-brush').value + '%';
    setInterval(refreshSaveNote, 3000);
  }

  MR.UI = {
    init: init,
    Patterns: Patterns,
    toast: function (msg, isError) { if (toastFn) toastFn(msg, isError); }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
