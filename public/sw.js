/* 연차 PWA 서비스 워커
 * 원칙
 *  - 정적 자산(HTML/CSS/JS/아이콘)만 캐싱한다.
 *  - /api/ 응답(로그인·개인정보·연차 데이터)은 절대 캐싱하지 않는다.
 *  - 오프라인일 때 문서 요청은 offline.html 로 대체한다.
 */
const VERSION = 'yeoncha-v1';
const SHELL_CACHE = `${VERSION}-shell`;
const STATIC_CACHE = `${VERSION}-static`;

const PRECACHE = [
  '/',
  '/index.html',
  // Cloudflare 자산 처리는 .html 을 확장자 없는 경로로 정규화한다(307 → /offline)
  '/offline',
  '/css/style.css',
  '/js/app.js',
  '/js/api.js',
  '/js/ui.js',
  '/js/pages/index.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // 개별 실패가 전체 설치를 막지 않도록 하나씩 담는다
      await Promise.all(
        PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {}))
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

function isApiRequest(url) {
  return url.pathname.startsWith('/api/');
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/css/') ||
    url.pathname.startsWith('/js/') ||
    url.pathname.startsWith('/icons/') ||
    /\.(png|svg|ico|webmanifest|css|js)$/.test(url.pathname)
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 1) API — 항상 네트워크. 캐싱/대체 응답 금지.
  if (isApiRequest(url)) {
    return; // 기본 브라우저 동작 사용 (캐시 없음)
  }

  // 2) 문서 요청 — 네트워크 우선, 실패 시 오프라인 안내
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(request);
          if (res && res.ok) {
            const cache = await caches.open(SHELL_CACHE);
            cache.put('/index.html', res.clone()).catch(() => {});
          }
          return res;
        } catch {
          const cache = await caches.open(SHELL_CACHE);
          const cached =
            (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            (await cache.match('/offline')) ||
            (await caches.match('/offline'));
          return cached || Response.error();
        }
      })()
    );
    return;
  }

  // 3) 정적 자산 — 캐시 우선 + 백그라운드 갱신
  if (isStaticAsset(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC_CACHE);
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((res) => {
            if (res && res.ok) cache.put(request, res.clone()).catch(() => {});
            return res;
          })
          .catch(() => null);
        return cached || (await network) || Response.error();
      })()
    );
  }
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
