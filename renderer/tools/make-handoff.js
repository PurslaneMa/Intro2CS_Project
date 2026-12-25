#!/usr/bin/env node
/*
 * 生成交接文件夹：渲染器整目录 + 队友工程的源码（不含 cache、export、study 和生成的网页）。
 *
 *   node tools/make-handoff.js [目标目录，默认 ../../handoff]
 *
 * 只复制，不改动原文件夹。目标目录已存在时，只有它确实是本脚本生成的（README 带标记）才会被覆盖。
 * 依据：队友 README 的“不要提交 cache、export 或生成的网页”，以及 docs/HANDOFF.md 的交接清单。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const renderer = path.resolve(__dirname, '..');
const project = path.resolve(renderer, '..');
const pkg = project;
const target = path.resolve(process.argv[2] || path.join(project, 'handoff'));
const MARK = '<!-- handoff -->';
const GENERATED_HTML = ['Naiwa.html', 'Earth.html', 'Study.html'];

/** 递归复制。skip(相对路径, 文件名) 返回 true 的条目跳过。返回 { files, bytes } */
function copyDir(src, dst, skip) {
  fs.mkdirSync(dst, { recursive: true });
  let files = 0, bytes = 0;
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    const rel = path.relative(src, s).split(path.sep).join('/');
    if (skip(rel, e.name)) continue;
    if (e.isDirectory()) {
      const r = copyDir(s, d, function (r2, n) { return skip(rel + '/' + r2, n); });
      files += r.files; bytes += r.bytes;
    } else if (e.isFile()) {
      fs.copyFileSync(s, d);
      files++; bytes += fs.statSync(s).size;
    }
  }
  return { files: files, bytes: bytes };
}

const skipRenderer = function (rel, name) {
  return name === 'node_modules' || name === '.DS_Store' || name === 'Thumbs.db';
};
const skipPkg = function (rel, name) {
  if (name === '__pycache__' || /\.pyc$/.test(name)) return true;
  if (rel.indexOf('/') < 0) {                       // 只在包根目录判断
    if (name === 'cache' || name === 'export' || name === 'study' || name.indexOf('export_') === 0) return true;
    if (GENERATED_HTML.indexOf(name) >= 0) return true;
  }
  return false;
};

if (!fs.existsSync(pkg)) throw new Error('找不到队友的工程目录：' + pkg);
if (fs.existsSync(target)) {
  const readme = path.join(target, 'README.md');
  const mine = fs.existsSync(readme) && fs.readFileSync(readme, 'utf8').startsWith(MARK);
  if (!mine) throw new Error('目标目录已存在，而且不是本脚本生成的，不覆盖：' + target);
  for (const name of ['renderer', 'Intro2CS_Project-main']) fs.rmSync(path.join(target, name), { recursive: true, force: true });
}

const a = copyDir(renderer, path.join(target, 'renderer'), skipRenderer);
const b = copyDir(pkg, path.join(target, 'Intro2CS_Project-main'), skipPkg);
const mb = function (n) { return (n / 1048576).toFixed(1) + ' MB'; };

const readme = [
  MARK,
  '# 交接文件夹',
  '',
  '按队友 README 的要求（“不要提交 cache、export 或生成的网页”）和 `renderer/docs/HANDOFF.md` 的交接清单整理。',
  '由 `node tools/make-handoff.js` 生成，只复制，没有改动原文件夹。',
  '',
  '## 里面有什么',
  '',
  '| 路径 | 内容 | 大小 |',
  '|---|---|---|',
  '| `renderer/` | 渲染模块：网页渲染器、接口说明、交接说明、测试、工具、示例图、内置的简化版奶蛙 | ' + mb(a.bytes) + '，' + a.files + ' 个文件 |',
  '| `Intro2CS_Project-main/` | 队友的工程源码（不含 cache、export、study 和生成的网页） | ' + mb(b.bytes) + '，' + b.files + ' 个文件 |',
  '',
  '## 怎么用',
  '',
  '- 双击 `renderer/index.html`：不需要服务器，也不需要队友的数据。默认的小房间里，奶蛙用内置的简化版。',
  '- 看完整版奶蛙和全部刻线：',
  '  1. 在 `Intro2CS_Project-main/` 里生成导出（需要 Python 3.12、numpy、scipy、Pillow）：先 `python main.py project.json`，',
  '     其余刻线和地球图层的命令见 `renderer/docs/HANDOFF.md` 第 4 节。',
  '  2. `cd renderer`，`node tools/serve.js 8080 --data ../Intro2CS_Project-main`，打开 <http://127.0.0.1:8080/>。',
  '- 跑测试：`cd renderer`，依次运行 `node --test tests/mesh.test.js`、`tests/mesh-pick.test.js`、`tests/naiwa.test.js`、`tests/fields.test.js`。',
  '',
  '## 没有放进来的东西',
  '',
  '- 队友包里的 `cache/`、`export/`、`export_*/`、`study/` 和生成的网页：都是脚本生成的，按队友 README 不提交；生成命令见 `renderer/docs/HANDOFF.md` 第 4 节。',
  '- 场景文件 `room.json`、`room2.json` 和截图（`poster1.png` 等）：还在 `project/` 根目录，原位置没动。场景文件可以在渲染器里用“打开场景…”读入。',
  ''
].join('\n');
fs.writeFileSync(path.join(target, 'README.md'), readme);

console.log('已生成 ' + target);
console.log('  renderer/                ' + a.files + ' 个文件，' + mb(a.bytes));
console.log('  Intro2CS_Project-main/   ' + b.files + ' 个文件，' + mb(b.bytes));
