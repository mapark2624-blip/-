// 로컬 개발 전용 서버 (배포에는 사용되지 않는다)
// - Cloudflare Worker(src/worker.js)와 완전히 같은 API 코드(src/app.js)를 실행한다.
// - fs / http 는 정적 파일 제공을 위해서만 사용한다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { setDriver } from './db/index.js';
import { createNodeDriver } from './db/node.js';
import { SCHEMA_SQL, splitStatements, applyColumnPatches } from './db/schema.js';
import { handleApi } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'app.db');

const driver = createNodeDriver(DB_PATH);
setDriver(driver);

// 스키마 적용 (개발 DB)
for (const stmt of splitStatements(SCHEMA_SQL)) {
  try {
    driver.raw.exec(stmt);
  } catch (e) {
    if (!/already exists/i.test(e.message)) throw e;
  }
}
// 뒤늦게 추가된 컬럼(이월 설정) 반영 — 이미 있으면 건너뛴다
await applyColumnPatches((stmt) => {
  try { driver.raw.exec(stmt); } catch (e) {
    if (!/duplicate column name|already exists/i.test(String(e?.message || ''))) throw e;
  }
});

if (process.env.SEED_ON_START !== '0') {
  const { ensureSeed } = await import('./lib/seed.js');
  const created = await ensureSeed();
  if (created) console.log('샘플 데이터를 생성했습니다.');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function toRequest(req) {
  const url = `http://${req.headers.host || 'localhost'}${req.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) headers.set(k, v.join(', '));
    else if (v !== undefined) headers.set(k, String(v));
  }
  const method = req.method || 'GET';
  const hasBody = method !== 'GET' && method !== 'HEAD';
  return new Request(url, {
    method,
    headers,
    body: hasBody ? req : undefined,
    duplex: 'half',
  });
}

async function sendResponse(res, response) {
  const headers = {};
  response.headers.forEach((v, k) => {
    if (k.toLowerCase() === 'set-cookie') return;
    headers[k] = v;
  });
  const cookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

function serveStatic(req, res, pathname) {
  if (pathname === '/' ) pathname = '/index.html';
  const clean = decodeURIComponent(pathname);
  const target = path.join(PUBLIC_DIR, path.normalize(clean).replace(/^(\.\.[/\\])+/, ''));
  if (!target.startsWith(PUBLIC_DIR)) return false;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) return false;
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(res);
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname.startsWith('/api/')) {
    try {
      await sendResponse(res, await handleApi(toRequest(req)));
    } catch (err) {
      console.error(err);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '서버 오류' }));
    }
    return;
  }

  if (pathname !== '/' && serveStatic(req, res, pathname)) return;
  if (serveStatic(req, res, '/index.html')) return;
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`연차 개발 서버: http://0.0.0.0:${PORT}`);
});
