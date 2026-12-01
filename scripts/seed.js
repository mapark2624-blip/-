import { ensureSeed, demoAccounts } from '../src/lib/seed.js';
import { all } from '../src/db.js';
import { fmtDays } from '../src/lib/units.js';
import * as engine from '../src/lib/engine.js';

const result = await ensureSeed();
if (!result) {
  console.log('이미 데이터가 있습니다. (초기화하려면 npm run reset)');
} else {
  console.log('샘플 데이터를 생성했습니다.\n');
}

console.log('테스트 계정');
for (const a of demoAccounts()) {
  console.log(`  ${a.avatar} ${a.nickname.padEnd(6)} ${a.email.padEnd(24)} / ${a.password}  — ${a.role}`);
}

console.log('\n계산 확인');
for (const u of all('SELECT id, nickname FROM users ORDER BY id')) {
  const b = engine.computeBalances(u.id);
  console.log(
    `  ${u.nickname.padEnd(6)} 총 ${fmtDays(b.total).padEnd(8)} ` +
    `연차 ${fmtDays(b.byType.annual).padEnd(8)} 보상 ${fmtDays(b.byType.comp).padEnd(8)} 대체 ${fmtDays(b.byType.alt).padEnd(8)} ` +
    `(올해 지급 ${fmtDays(b.grantedThisYear)}, 사용 ${fmtDays(b.usedThisYear)})`
  );
}
