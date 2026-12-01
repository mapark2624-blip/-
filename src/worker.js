// Cloudflare Worker 엔트리 — 배포 런타임
// 바인딩: DB (D1), ASSETS (정적 자산)
import { setDriver } from './db/index.js';
import { createD1Driver } from './db/d1.js';
import { SCHEMA_SQL, splitStatements, applyColumnPatches } from './db/schema.js';
import { handleApi } from './app.js';
import { holidayRows } from './lib/seed.js';
import { runAutoAccrual } from './lib/engine.js';

// 부트스트랩 완료 표시 (Worker 인스턴스 단위 캐시 — 실패해도 매 요청 재시도)
let bootstrapped = false;

/** 최초 요청 시 스키마/기준 데이터 보장 (idempotent, migration과 중복 실행 안전) */
async function ensureBootstrapped(env) {
  if (bootstrapped) return;
  for (const stmt of splitStatements(SCHEMA_SQL)) {
    try {
      await env.DB.prepare(stmt).run();
    } catch (e) {
      if (!/already exists/i.test(String(e?.message || ''))) throw e;
    }
  }
  // 뒤늦게 추가된 컬럼(이월 설정) 반영 — 이미 있으면 건너뛴다
  await applyColumnPatches((stmt) => env.DB.prepare(stmt).run());
  const countRes = await env.DB.prepare('SELECT COUNT(*) AS c FROM holidays').all();
  const c = Number((countRes.results && countRes.results[0] && countRes.results[0].c) || 0);
  if (c === 0) {
    const rows = holidayRows();
    const CHUNK = 30;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      const ph = slice.map(() => '(?, ?)').join(', ');
      await env.DB.prepare(`INSERT OR REPLACE INTO holidays (date, name) VALUES ${ph}`)
        .bind(...slice.flatMap((r) => [r.date, r.name]))
        .run();
    }
  }
  bootstrapped = true;
}

export default {
  async fetch(request, env) {
    setDriver(createD1Driver(env.DB));
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      try {
        await ensureBootstrapped(env);
      } catch (e) {
        console.error('[bootstrap]', e);
      }
      const res = await handleApi(request);
      if (res) return res;
      return new Response(JSON.stringify({ error: '없는 API 입니다.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    // 정적 자산 (없으면 SPA fallback)
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.status !== 404) return assetRes;
    return env.ASSETS.fetch(new Request(new URL('/index.html', url.origin).toString(), { method: 'GET' }));
  },

  /**
   * Cron Trigger 훅 (선택).
   * 상시 서버가 없으므로 자동 지급은 요청 시점 catch-up 이 기본이고,
   * 이 핸들러는 향후 Cron Trigger 연결을 위한 진입점이다.
   */
  async scheduled(event, env) {
    setDriver(createD1Driver(env.DB));
    await ensureBootstrapped(env);
    const res = await env.DB.prepare('SELECT id FROM users').all();
    for (const u of res.results || []) {
      try {
        await runAutoAccrual(u.id);
      } catch (e) {
        console.error('[cron]', u.id, e);
      }
    }
  },
};
