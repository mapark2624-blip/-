// Cloudflare D1 어댑터 (배포 환경)
export function createD1Driver(d1) {
  return {
    kind: 'd1',
    raw: d1,
    async all(sql, params) {
      const res = await d1.prepare(sql).bind(...params).all();
      return res.results || [];
    },
    async get(sql, params) {
      const res = await d1.prepare(sql).bind(...params).all();
      return (res.results && res.results[0]) || null;
    },
    async run(sql, params) {
      const res = await d1.prepare(sql).bind(...params).run();
      const meta = res.meta || {};
      return { lastInsertRowid: Number(meta.last_row_id || 0), changes: Number(meta.changes || 0) };
    },
    async exec(sql) {
      await d1.exec(sql);
    },
    // D1은 인터랙티브 트랜잭션을 지원하지 않는다.
    // 각 작업은 개별적으로 원자적이고, 실패 시 재계산(reallocate)으로 일관성을 복구한다.
    async transaction(fn) {
      return fn();
    },
  };
}
