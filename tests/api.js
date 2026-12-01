/* 실제 Worker + D1 런타임 통합 테스트
 * 사용: BASE=http://127.0.0.1:8787 node tests/api.js
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8787';

let pass = 0, fail = 0;
const lines = [];
function ok(name, cond, extra = '') {
  if (cond) { pass++; lines.push(`  ✓ ${name}`); }
  else { fail++; lines.push(`  ✗ ${name} ${extra}`); }
}

function makeJar() {
  const jar = new Map();
  return {
    header: () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
    absorb: (res) => {
      const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      for (const c of raw) {
        const [pair] = c.split(';');
        const i = pair.indexOf('=');
        jar.set(pair.slice(0, i), pair.slice(i + 1));
      }
    },
    has: (k) => jar.has(k),
  };
}

async function call(jar, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(jar && jar.header() ? { Cookie: jar.header() } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  if (jar) jar.absorb(res);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data, headers: res.headers };
}

const stamp = Date.now();
const A = { email: `t${stamp}a@test.app`, password: 'pass1234', nickname: '테스트A' };
const B = { email: `t${stamp}b@test.app`, password: 'pass1234', nickname: '테스트B' };

console.log('\n== 1. 정적 자산 / PWA ==');
for (const p of ['/', '/manifest.webmanifest', '/sw.js', '/offline', '/icons/icon-192.png']) {
  const r = await fetch(BASE + p, { redirect: 'follow' });
  ok(`${p} 200`, r.status === 200, `→ ${r.status}`);
}
const man = await (await fetch(BASE + '/manifest.webmanifest')).json();
ok('manifest display=standalone', man.display === 'standalone');
ok('manifest 아이콘 192/512', man.icons.some((i) => i.sizes === '192x192') && man.icons.some((i) => i.sizes === '512x512'));
ok('manifest theme_color', !!man.theme_color);
ok('manifest maskable 아이콘', man.icons.some((i) => String(i.purpose).includes('maskable')));

console.log('\n== 2. 인증 (회원가입 / 로그인 / 세션 유지 / 로그아웃) ==');
const jarA = makeJar();
let r = await call(jarA, 'POST', '/api/auth/register', A);
ok('회원가입 200', r.status === 200 && r.data.ok);
const meA = (await call(jarA, 'GET', '/api/me')).data.user;
ok('A 사용자 id 확인', typeof meA.id === 'number', `→ ${meA.id}`);
ok('세션 쿠키 발급', jarA.has('yc_session'));
const rawCookie = r.headers.getSetCookie()[0];
ok('HttpOnly', /HttpOnly/i.test(rawCookie));
ok('SameSite', /SameSite=Lax/i.test(rawCookie));
ok('비밀번호 평문 미저장', !JSON.stringify(r.data).includes(A.password));

r = await call(jarA, 'GET', '/api/me');
ok('세션으로 /api/me 조회(새로고침 유지)', r.status === 200 && r.data.user.email === A.email);

const jarAnon = makeJar();
r = await call(jarAnon, 'GET', '/api/me');
ok('미로그인 /api/me 401', r.status === 401);

r = await call(null, 'POST', '/api/auth/login', { email: A.email, password: 'wrongpass' });
ok('틀린 비밀번호 401', r.status === 401);

console.log('\n== 3. 온보딩 + 연차 계산 ==');
r = await call(jarA, 'POST', '/api/onboarding', {
  mode: 'full', start_date: '2026-01-01', accrual_type: 'yearly', yearly_units: 12,
  yearly_date: '01-01', current_balance_days: 12, used_days: 0, expiry_mode: 'year_end',
});
ok('온보딩 후 잔여 12일', r.data.balances.total === 48, `→ ${r.data.balances.total}`);

r = await call(jarA, 'POST', '/api/usages', { start_date: '2026-12-11', end_date: '2026-12-14', kind: 'day', leave_type: 'annual' });
ok('금~월 4일 기간', r.data.computed.total_days === 4);
ok('금~월 주말 2일 제외', r.data.computed.excluded_weekend === 2);
ok('금~월 실제 2일 소진', r.data.computed.units === 8, `→ ${r.data.computed.units}`);
ok('잔여 10일로 차감', r.data.balances.total === 40, `→ ${r.data.balances.total}`);

r = await call(jarA, 'POST', '/api/usages', { start_date: '2026-12-15', kind: 'half', time_slot: 'pm' });
ok('반차 0.5일 차감', r.data.computed.units === 2);
r = await call(jarA, 'POST', '/api/usages', { start_date: '2026-12-16', kind: 'quarter', time_slot: 'am' });
ok('반반차 0.25일 차감', r.data.computed.units === 1);
ok('누적 잔여 9.25일', r.data.balances.total === 37, `→ ${r.data.balances.total}`);

r = await call(jarA, 'POST', '/api/usages', { start_date: '2026-12-12', end_date: '2026-12-13', kind: 'day' });
ok('주말만 선택 거부', r.status === 400 && r.data.code === 'NO_WORKING_DAYS');

console.log('\n== 4. 지급 방식 변경 ==');
r = await call(jarA, 'POST', '/api/accrual/preview', { to_type: 'monthly', effective_date: '2026-07-01', handling: 'auto' });
ok('미리보기 반환', r.status === 200 && typeof r.data.adjust_units === 'number');
ok('미리보기 전/후 잔여 포함', 'balance_before' in r.data && 'balance_after' in r.data);
r = await call(jarA, 'POST', '/api/accrual/change', { to_type: 'monthly', effective_date: '2026-07-01', handling: 'auto', reason: '테스트' });
ok('변경 적용', r.status === 200 && r.data.ok);
ok('설정 반영(monthly)', r.data.settings.accrual_type === 'monthly');
r = await call(jarA, 'GET', '/api/accrual/changes');
ok('변경 이력 저장', r.data.changes.length >= 1 && r.data.changes[0].to_type === 'monthly');

console.log('\n== 5. 보상/대체 휴가 ==');
r = await call(jarA, 'POST', '/api/grants', { leave_type: 'comp', basis_date: '2026-12-01', amount_days: 2, work_date: '2026-12-01', work_hours: 8, reason: '야근' });
ok('보상휴가 2일 등록', r.data.balances.byType.comp === 8);
r = await call(jarA, 'POST', '/api/grants', { leave_type: 'alt', basis_date: '2026-12-02', amount_days: 1, work_date: '2026-12-02', work_hours: 8 });
ok('대체휴가 1일 등록', r.data.balances.byType.alt === 4);

console.log('\n== 6. 친구 초대 / 권한 ==');
const jarB = makeJar();
r = await call(jarB, 'POST', '/api/auth/register', B);
ok('B 회원가입', r.data.ok);
await call(jarB, 'POST', '/api/onboarding', { mode: 'simple', current_balance_days: 5 });

r = await call(jarA, 'POST', '/api/invites', { expires_in_days: 7 });
const invite = r.data.invite;
ok('초대 코드 6자리', /^[A-Z0-9]{6}$/.test(invite.code), `→ ${invite.code}`);

r = await call(null, 'GET', `/api/public/invite/${invite.token}`);
ok('비로그인 초대 조회', r.data.ok && r.data.owner.nickname === A.nickname);

r = await call(jarB, 'POST', '/api/invites/accept', { token: invite.token });
ok('B가 초대 수락', r.data.ok);

r = await call(jarA, 'GET', `/api/invites/lookup?code=${invite.code}`);
ok('사용된 초대 재사용 차단', r.data.status === 'used', `→ ${r.status} ${JSON.stringify(r.data)}`);

r = await call(jarB, 'GET', '/api/friends');
const aView = r.data.friends.find((f) => f.id === r.data.friends[0].id);
ok('B가 A의 총잔여 확인', aView && typeof aView.total === 'number');
ok('기본 설정에서 종류별 잔여 비공개', aView.byType === null);
ok('메모는 절대 미노출', !JSON.stringify(r.data).includes('"memo"'));

const aId = aView.id;
const meB = (await call(jarB, 'GET', '/api/me')).data.user;
// A가 'B에게 보이는' 공유 범위를 끈다 → 대상 id는 B의 id
r = await call(jarA, 'PUT', `/api/friends/${meB.id}/share`, { show_total: false, show_schedule: false, show_next_vacation: false, show_by_type: false });
ok('공유 범위 저장 200', r.status === 200 && r.data.share.show_total === 0);
r = await call(jarB, 'GET', '/api/friends');
const aView2 = r.data.friends.find((f) => f.id === aId);
ok('공유 끄면 즉시 비공개', aView2.total === null && aView2.schedules.length === 0, `→ ${JSON.stringify(aView2 && { t: aView2.total, n: aView2.schedules && aView2.schedules.length })}`);

await call(jarB, 'DELETE', `/api/friends/${aId}`);
r = await call(jarB, 'GET', '/api/friends');
ok('친구 해제 반영', r.data.friends.length === 0);
r = await call(jarB, 'GET', `/api/friends/${aId}`);
ok('해제 후 직접 조회 차단', r.status === 404);

console.log('\n== 7. 읽기 전용 공유 링크 ==');
r = await call(jarA, 'GET', '/api/share-links');
const before = r.data.links.length;
ok('기본 상태에서 자동 생성 없음', before === 0, `→ ${before}`);
r = await call(jarA, 'POST', '/api/share-links', { expires_at: null, password: '1234', show_total: true, show_schedule: true });
ok('사용자 요청 시 링크 생성', r.data.ok && r.data.link.token);
const shareToken = r.data.link.token;
r = await call(null, 'GET', `/api/public/share/${shareToken}`);
ok('비밀번호 없으면 거부', r.data.status === 'password_required');
r = await call(null, 'POST', `/api/public/share/${shareToken}`, { password: '1234' });
ok('비밀번호 입력 시 조회', r.data.ok === true);
// 발급한 링크를 실제로 폐기할 수 있는지 확인
const linkId = (await call(jarA, 'GET', '/api/share-links')).data.links[0].id;
r = await call(jarA, 'DELETE', `/api/share-links/${linkId}`);
ok('읽기 전용 링크 폐기', r.status === 200 && r.data.ok);
r = await call(null, 'GET', `/api/public/share/${shareToken}`);
ok('폐기 후 링크 접근 차단', r.data.ok !== true);

console.log('\n== 8. 로그아웃 ==');
r = await call(jarA, 'POST', '/api/auth/logout');
ok('로그아웃 200', r.status === 200);
r = await call(jarA, 'GET', '/api/me');
ok('로그아웃 후 401', r.status === 401);

console.log(lines.join('\n'));
console.log(`\n결과: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
