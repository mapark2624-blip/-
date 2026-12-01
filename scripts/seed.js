// 개발 DB 시드 CLI — node:sqlite 기반 개발 전용
// (배포/라이브 DB에는 이 스크립트를 사용하지 않는다. 라이브는 실제 API로 계정을 만든다.)
import { setDriver } from '../src/db/index.js';
import { createNodeDriver } from '../src/db/node.js';
import { SCHEMA_SQL, splitStatements } from '../src/db/schema.js';
import { ensureSeed, demoAccounts } from '../src/lib/seed.js';
import { all } from '../src/db/index.js';
import { fmtDays } from '../src/lib/units.js';
import * as engine from '../src/lib/engine.js';
import path from 'node:path';

const dbPath = process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'app.db');
const driver = createNodeDriver(dbPath);
setDriver(driver);

for (const stmt of splitStatements(SCHEMA_SQL)) {
  try {
    driver.raw.exec(stmt);
  } catch (e) {
    if (!/already exists/i.test(e.message)) throw e;
  }
}

const result = await ensureSeed();
console.log(result ? '샘플 데이터를 생성했습니다.\n' : '이미 데이터가 있습니다. (초기화: npm run db:reset)\n');

console.log('테스트 계정');
for (const a of demoAccounts()) {
  console.log(`  ${a.avatar} ${a.nickname.padEnd(6)} ${a.email.padEnd(24)} / ${a.password}  — ${a.role}`);
}

console.log('\n계산 확인');
for (const u of await all('SELECT id, nickname FROM users ORDER BY id')) {
  const b = await engine.computeBalances(u.id);
  console.log(
    `  ${u.nickname.padEnd(6)} 총 ${fmtDays(b.total).padEnd(8)} ` +
    `연차 ${fmtDays(b.byType.annual).padEnd(8)} 보상 ${fmtDays(b.byType.comp).padEnd(8)} 대체 ${fmtDays(b.byType.alt).padEnd(8)} ` +
    `(올해 지급 ${fmtDays(b.grantedThisYear)}, 사용 ${fmtDays(b.usedThisYear)})`
  );
}
