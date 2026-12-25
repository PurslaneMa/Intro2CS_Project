#!/usr/bin/env node
/*
 * 零依赖静态服务器（可选）。
 * index.html 直接双击就能打开；只有需要通过 http:// 访问时才用：
 *   node tools/serve.js [端口]                 默认 http://127.0.0.1:8080/
 *   node tools/serve.js 8080 --data <目录>     额外把该目录挂在 /@data/ 下（只读），
 *                                              用来读队友工程里的 export/ 等大数据
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HOST = process.env.HOST || '127.0.0.1';

// 参数：第一个数字是端口；--data <目录> 把外部目录挂在 /@data/ 下
let PORT = Number(process.env.PORT || 8080);
let DATA = null;
{
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--data') DATA = path.resolve(args[++i]);
    else if (!Number.isNaN(Number(args[i]))) PORT = Number(args[i]);
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.obj': 'text/plain; charset=utf-8',
  '.ply': 'application/octet-stream',
  '.stl': 'application/octet-stream'
};

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch (e) {
    res.writeHead(400);
    return res.end('Bad Request');
  }
  if (pathname.endsWith('/')) pathname += 'index.html';

  // /@data/ 映射到 --data 指定的目录，其余映射到项目目录；都只允许访问各自目录内的文件
  const underData = DATA !== null && pathname.startsWith('/@data/');
  const base = underData ? DATA : ROOT;
  const rel = underData ? pathname.slice('/@data'.length) : pathname;
  const file = path.resolve(base, '.' + rel);
  if (file !== base && !file.startsWith(base + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-store'
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Mesh renderer: http://${HOST}:${PORT}/`);
  if (DATA) console.log(`  data:  http://${HOST}:${PORT}/@data/  →  ${DATA}`);
});
