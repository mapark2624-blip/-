// 개발용 Node 어댑터 — node:sqlite (개발/테스트 전용, 배포 번들에는 포함되지 않는다)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function createNodeDriver(dbPath) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  // 개발 서버에서 트랜잭션이 겹치지 않도록 직렬화
  let chain = Promise.resolve();
  function lock(fn) {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  }

  return {
    kind: 'node',
    raw: db,
    async all(sql, params) {
      return db.prepare(sql).all(...params);
    },
    async get(sql, params) {
      return db.prepare(sql).get(...params) ?? null;
    },
    async run(sql, params) {
      const r = db.prepare(sql).run(...params);
      return { lastInsertRowid: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    async exec(sql) {
      db.exec(sql);
    },
    async transaction(fn) {
      return lock(async () => {
        db.exec('BEGIN');
        try {
          const out = await fn();
          db.exec('COMMIT');
          return out;
        } catch (e) {
          try { db.exec('ROLLBACK'); } catch { /* ignore */ }
          throw e;
        }
      });
    },
  };
}
