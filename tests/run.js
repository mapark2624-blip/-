/* 연차 계산 규칙 자체 검증 (엔진/유틸 단위 테스트) */
import { computeUsageDates } from '../src/lib/engine.js';
import { toUnits, toDays, fmtDays } from '../src/lib/units.js';
import { diffDays, addDays, isWeekend } from '../src/lib/dates.js';

let pass = 0, fail = 0;
const out = [];

function ok(name, cond, extra = '') {
  if (cond) { pass++; out.push(`  ✓ ${name}`); }
  else { fail++; out.push(`  ✗ ${name} ${extra}`); }
}
function eq(name, actual, expected) {
  ok(name, actual === expected, `→ expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const calc = (s, e, kind = 'day', holidayMap = null, excludeHolidays = false) =>
  computeUsageDates({ start_date: s, end_date: e, kind, holidayMap, excludeHolidays });

const holMap = (arr) => new Set(arr);

console.log('\n== 1. 단위 변환 (DB 저장: 0.25일 = 1) ==');
eq('0.25일 → 1 unit', toUnits(0.25), 1);
eq('0.5일  → 2 unit', toUnits(0.5), 2);
eq('1일    → 4 unit', toUnits(1), 4);
eq('1 unit → 0.25일', toDays(1), 0.25);
eq('4 unit → 1일', toDays(4), 1);
eq('표시 8.25일', fmtDays(33), '8.25일');
eq('표시 9일', fmtDays(36), '9일');

console.log('== 2. 주말 제외 ==');
let r = calc('2026-12-11', '2026-12-14');           // 금~월
eq('금~월 전체 기간', r.total_days, 4);
eq('금~월 제외 주말', r.excluded_weekend, 2);
eq('금~월 실제 사용일', r.working_dates.length, 2);
eq('금~월 소진 unit(2일=8)', r.units, 8);

r = calc('2026-12-12', '2026-12-13');              // 토~일
eq('주말만 → 사용일 0', r.working_dates.length, 0);
eq('주말만 → unit 0', r.units, 0);
ok('주말만 → 안내 메시지', r.empty_reason.includes('주말'));

r = calc('2026-12-10', '2026-12-10');              // 평일 하루
eq('평일 하루 = 1일', r.working_dates.length, 1);
eq('평일 하루 = 4 unit', r.units, 4);

console.log('== 3. 사용 단위 (반반차/반차/연차) ==');
eq('반반차 0.25일 → 1 unit', calc('2026-12-10', '2026-12-10', 'quarter').units, 1);
eq('반차 0.5일 → 2 unit', calc('2026-12-10', '2026-12-10', 'half').units, 2);
eq('연차 1일 → 4 unit', calc('2026-12-10', '2026-12-10', 'day').units, 4);

console.log('== 4. 공휴일 제외 설정 ==');
eq('공휴일 제외 ON (24~28, 25일 크리스마스)', calc('2026-12-24', '2026-12-28', 'day', holMap(['2026-12-25']), true).working_dates.length, 2);
eq('공휴일 제외 OFF (공휴일 근무 인정)', calc('2026-12-24', '2026-12-28', 'day', holMap(['2026-12-25']), false).working_dates.length, 3);

console.log('== 5. 날짜 유틸 ==');
eq('diffDays 12/11→12/14', diffDays('2026-12-11', '2026-12-14'), 3);
eq('addDays 12/28 +4', addDays('2026-12-28', 4), '2027-01-01');
ok('2026-12-12 토요일', isWeekend('2026-12-12'));
ok('2026-12-14 평일', !isWeekend('2026-12-14'));

console.log('\n' + out.join('\n'));
console.log(`\n결과: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
