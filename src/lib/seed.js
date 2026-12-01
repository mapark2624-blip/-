// 테스트용 샘플 데이터 (개발 DB 전용 + 라이브 부트스트랩에 동일 이메일 사용)
// - 배포(라이브) 환경에서는 이 함수를 호출하지 않는다. 라이브 계정은 실제 API로 생성한다.
import { all, get, run } from '../db/index.js';
import { todayISO, nowISO, addDays } from './dates.js';
import { createUser, findUserByEmail } from './auth.js';
import * as engine from './engine.js';
import * as social from './social.js';

const HOLIDAYS = {
  '2025-01-01': '신정',
  '2025-01-27': '설날 연휴',
  '2025-01-28': '설날',
  '2025-01-29': '설날 연휴',
  '2025-01-30': '설날 연휴',
  '2025-03-01': '삼일절',
  '2025-03-03': '대체공휴일',
  '2025-05-05': '어린이날·부처님오신날',
  '2025-05-06': '대체공휴일',
  '2025-06-03': '대통령선거일',
  '2025-06-06': '현충일',
  '2025-08-15': '광복절',
  '2025-10-03': '개천절',
  '2025-10-05': '추석 연휴',
  '2025-10-06': '추석',
  '2025-10-07': '추석 연휴',
  '2025-10-08': '추석 연휴',
  '2025-10-09': '한글날',
  '2025-12-25': '성탄절',
  '2026-01-01': '신정',
  '2026-02-16': '설날 연휴',
  '2026-02-17': '설날',
  '2026-02-18': '설날 연휴',
  '2026-03-01': '삼일절',
  '2026-03-02': '대체공휴일',
  '2026-05-05': '어린이날',
  '2026-05-24': '부처님오신날',
  '2026-05-25': '대체공휴일',
  '2026-06-06': '현충일',
  '2026-08-15': '광복절',
  '2026-09-24': '추석 연휴',
  '2026-09-25': '추석',
  '2026-09-26': '추석 연휴',
  '2026-10-03': '개천절',
  '2026-10-09': '한글날',
  '2026-12-25': '성탄절',
};

/** 공휴일은 참조 데이터이므로 라이브 DB에도 반드시 있어야 한다 (migration 0002) */
export function holidayRows() {
  return Object.entries(HOLIDAYS).map(([date, name]) => ({ date, name }));
}

export async function seedHolidays() {
  const existing = await get('SELECT COUNT(*) AS c FROM holidays');
  if (existing && existing.c > 0) return;
  const rows = holidayRows();
  const CHUNK = 30;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const ph = slice.map(() => '(?, ?)').join(', ');
    await run(
      `INSERT OR REPLACE INTO holidays (date, name) VALUES ${ph}`,
      ...slice.flatMap((r) => [r.date, r.name])
    );
  }
}

async function applyPolicy(userId, s) {
  const t = nowISO();
  await run(
    `UPDATE leave_policies SET accrual_type = ?, monthly_units = ?, monthly_day = ?, yearly_units = ?,
      yearly_date = ?, start_date = ?, expiry_mode = ?, allow_negative = ?, exclude_holidays = ?, updated_at = ?
     WHERE user_id = ?`,
    s.accrual_type, s.monthly_units, s.monthly_day, s.yearly_units, s.yearly_date, s.start_date,
    s.expiry_mode, s.allow_negative ?? 1, s.exclude_holidays ?? 1, t, userId
  );
  await run('DELETE FROM leave_policy_periods WHERE user_id = ?', userId);
  await run(
    `INSERT INTO leave_policy_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
      yearly_units, yearly_date, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
    userId, s.start_date, s.accrual_type, s.monthly_units, s.monthly_day, s.yearly_units, s.yearly_date, t, t
  );
}

async function mkUser({ email, nickname, avatar, password = '1234', settings }) {
  const existing = await findUserByEmail(email);
  let id;
  if (existing) {
    id = existing.id;
  } else {
    id = await createUser({ email, password, nickname, avatar });
  }
  await run('UPDATE users SET onboarded = 1, nickname = ?, avatar = ?, updated_at = ? WHERE id = ?',
    nickname, avatar, nowISO(), id);
  await engine.ensureSettings(id);
  await applyPolicy(id, settings);
  return id;
}

async function addUsage(userId, u) {
  return engine.createUsage(userId, {
    start_date: u.start,
    end_date: u.end || u.start,
    kind: u.kind || 'day',
    time_slot: u.time_slot || null,
    leave_type: u.leave_type || 'annual',
    allocation_mode: u.mode || 'manual',
    reason: u.reason || '',
    memo: u.memo || '',
    share_calendar: u.share === false ? false : true,
    force: true,
  });
}

async function addGrant(userId, g) {
  // g.days 는 '일' 단위
  return engine.insertGrant(userId, {
    leave_type: g.leave_type,
    source: 'manual',
    basis_date: g.basis_date,
    amount_units: Math.round(Number(g.days) * 4),
    reason: g.reason || '',
    expires_on: g.expires_on || null,
    memo: g.memo || '',
    work_date: g.work_date || null,
    work_hours: g.work_hours ?? null,
  });
}

export async function ensureSeed() {
  const existing = await get('SELECT COUNT(*) AS c FROM users');
  if (existing && existing.c > 0) return false;

  await seedHolidays();
  const today = todayISO();
  const year = today.slice(0, 4);
  const yearStart = `${year}-01-01`;

  /* 1. 나 — 월별 지급 */
  const meId = await mkUser({
    email: 'me@yeoncha.app', nickname: '김연차', avatar: '🌱',
    settings: {
      accrual_type: 'monthly', monthly_units: 4, monthly_day: 1, yearly_units: 48, yearly_date: '01-01',
      start_date: '2021-03-02', expiry_mode: 'year_end', allow_negative: 1, exclude_holidays: 1,
    },
  });

  /* 2. 친구 A — 연초 일괄 지급 */
  const friend1Id = await mkUser({
    email: 'friend1@yeoncha.app', nickname: '박휴가', avatar: '🌊',
    settings: {
      accrual_type: 'yearly', monthly_units: 4, monthly_day: 1, yearly_units: 48, yearly_date: '01-01',
      start_date: '2019-04-01', expiry_mode: 'anniversary', allow_negative: 1, exclude_holidays: 1,
    },
  });

  /* 3. 친구 B — 연도 중간 지급 방식 변경 사례 */
  const friend2Id = await mkUser({
    email: 'friend2@yeoncha.app', nickname: '이쉼표', avatar: '🍊',
    settings: {
      accrual_type: 'monthly', monthly_units: 4, monthly_day: 1, yearly_units: 48, yearly_date: '01-01',
      start_date: `${year}-01-01`, expiry_mode: 'year_end', allow_negative: 1, exclude_holidays: 1,
    },
  });

  /* 4~6. 요청/차단 데모용 */
  const requesterId = await mkUser({
    email: 'waiting@yeoncha.app', nickname: '최대기', avatar: '🌻',
    settings: {
      accrual_type: 'monthly', monthly_units: 4, monthly_day: 1, yearly_units: 48, yearly_date: '01-01',
      start_date: `${year}-03-02`, expiry_mode: 'year_end', allow_negative: 1, exclude_holidays: 1,
    },
  });
  const pendingId = await mkUser({
    email: 'pending@yeoncha.app', nickname: '유보류', avatar: '🍀',
    settings: {
      accrual_type: 'monthly', monthly_units: 4, monthly_day: 1, yearly_units: 48, yearly_date: '01-01',
      start_date: `${year}-02-01`, expiry_mode: 'year_end', allow_negative: 1, exclude_holidays: 1,
    },
  });
  const blockedId = await mkUser({
    email: 'blocked@yeoncha.app', nickname: '강차단', avatar: '🌵',
    settings: {
      accrual_type: 'monthly', monthly_units: 4, monthly_day: 1, yearly_units: 48, yearly_date: '01-01',
      start_date: `${year}-01-02`, expiry_mode: 'year_end', allow_negative: 1, exclude_holidays: 1,
    },
  });

  /* 자동 지급 재현 */
  await engine.runAutoAccrual(meId, today, { from: yearStart, silent: true });
  await engine.runAutoAccrual(friend1Id, today, { from: yearStart, silent: true });
  await engine.runAutoAccrual(friend2Id, `${year}-06-30`, { from: yearStart, silent: true });
  await engine.applyAccrualChange(friend2Id, {
    to_type: 'yearly',
    effective_date: `${year}-07-01`,
    handling: 'auto',
    monthly_units: 4,
    monthly_day: 1,
    yearly_units: 48,
    yearly_date: '01-01',
    reason: '회사 규정 변경으로 연초 일괄 지급으로 전환',
    force: true,
  });
  for (const id of [requesterId, pendingId, blockedId]) {
    await engine.runAutoAccrual(id, today, { from: yearStart, silent: true });
  }

  /* 친구 연결 */
  await social.makeFriends(meId, friend1Id, friend1Id);
  await social.makeFriends(meId, friend2Id, friend2Id);
  await run(
    "INSERT INTO friend_requests (from_user, to_user, status, created_at) VALUES (?, ?, 'pending', ?)",
    requesterId, meId, nowISO()
  );
  await run(
    "INSERT INTO friend_requests (from_user, to_user, status, created_at) VALUES (?, ?, 'pending', ?)",
    meId, pendingId, nowISO()
  );
  await social.blockUser(meId, blockedId);

  /* 친구별 공유 범위 (서로 다르게) */
  await social.setShare(meId, friend1Id, social.defaultShare());
  await social.setShare(meId, friend2Id, {
    show_total: 1, show_by_type: 1, show_used_this_year: 1, show_next_vacation: 1,
    show_schedule: 1, show_leave_type: 1, show_reason: 0, show_past: 1,
  });
  await social.setShare(friend1Id, meId, social.defaultShare());
  await social.setShare(friend2Id, meId, {
    show_total: 1, show_by_type: 1, show_used_this_year: 1, show_next_vacation: 1,
    show_schedule: 1, show_leave_type: 1, show_reason: 1, show_past: 1,
  });

  /* 나: 보상휴가 / 대체휴가 발생 */
  const meSettings = await engine.ensureSettings(meId);
  await addGrant(meId, {
    leave_type: 'comp', basis_date: `${year}-06-12`, days: 2, work_date: `${year}-06-12`, work_hours: 4,
    reason: '야근 초과근무 (4시간)', memo: '분기 마감 대응',
    expires_on: engine.computeExpiry(`${year}-06-12`, 'year_end'),
  });
  await addGrant(meId, {
    leave_type: 'comp', basis_date: `${year}-07-03`, days: 4, work_date: `${year}-07-03`, work_hours: 8,
    reason: '주말 배포 대응 초과근무 (8시간)',
    expires_on: engine.computeExpiry(`${year}-07-03`, 'year_end'),
  });
  await addGrant(meId, {
    leave_type: 'comp', basis_date: `${year}-11-03`, days: 3, work_date: `${year}-11-03`, work_hours: 6,
    reason: '긴급 장애 대응 (6시간)',
    expires_on: engine.computeExpiry(`${year}-11-03`, 'year_end'),
  });
  await addGrant(meId, {
    leave_type: 'alt', basis_date: `${year}-05-16`, days: 4, work_date: `${year}-05-16`, work_hours: 8,
    reason: '주말 근무 대체휴가 (토요일 8시간)',
    expires_on: engine.computeExpiry(`${year}-05-16`, 'year_end'),
  });
  void meSettings;

  /* 나: 휴가 사용 (금~월 2일 / 1일 / 반차 / 반반차 / 공휴일 제외) */
  await addUsage(meId, {
    start: `${year}-07-10`, end: `${year}-07-13`, kind: 'day',
    reason: '여름휴가 (금요일~월요일)', memo: '주말 2일 제외 확인용',
  });
  await addUsage(meId, { start: `${year}-08-14`, kind: 'day', reason: '친구와 함께 쉬는 날' });
  await addUsage(meId, { start: `${year}-09-21`, kind: 'day', reason: '개인 사정' });
  await addUsage(meId, { start: `${year}-10-15`, kind: 'half', time_slot: 'pm', reason: '병원 방문 (오후 반차)' });
  await addUsage(meId, { start: `${year}-11-10`, kind: 'quarter', time_slot: 'am', reason: '은행 업무 (오전 반반차)' });
  await addUsage(meId, {
    start: `${year}-12-24`, end: `${year}-12-28`, kind: 'day',
    reason: '연말 휴가 (성탄절·주말 제외)', memo: '공휴일 제외 설정 확인용',
  });

  /* 친구 A: 사용 (나와 같은 날 포함) */
  await addUsage(friend1Id, { start: `${year}-08-14`, kind: 'day', reason: '친구와 함께 쉬는 날' });
  await addUsage(friend1Id, { start: `${year}-10-26`, end: `${year}-10-27`, kind: 'day', reason: '가을 여행' });
  await addUsage(friend1Id, { start: `${year}-12-24`, kind: 'day', reason: '연말 휴가' });

  /* 친구 B: 반차 + 보상휴가 사용 */
  await addGrant(friend2Id, {
    leave_type: 'comp', basis_date: `${year}-10-02`, days: 4, work_date: `${year}-10-02`, work_hours: 8,
    reason: '추석 연휴 근무 대체 (8시간)',
    expires_on: engine.computeExpiry(`${year}-10-02`, 'year_end'),
  });
  await addUsage(friend2Id, { start: `${year}-09-08`, kind: 'half', time_slot: 'am', reason: '오전 반차' });
  await addUsage(friend2Id, { start: `${year}-11-20`, kind: 'day', leave_type: 'comp', reason: '보상휴가 사용' });
  await addUsage(friend2Id, { start: `${year}-12-07`, end: `${year}-12-08`, kind: 'day', reason: '겨울 휴가' });

  /* 초대 (활성 / 만료 / 취소 / 사용됨) */
  await social.createInvite(meId, { expires_in_days: 7 });
  const expiredInvite = await social.createInvite(meId, { expires_in_days: 1 });
  await run('UPDATE friend_invites SET expires_at = ? WHERE id = ?', addDays(today, -3), expiredInvite.id);
  const revokedInvite = await social.createInvite(meId, { expires_in_days: 7 });
  await social.revokeInvite(meId, revokedInvite.id);
  const usedInvite = await social.createInvite(meId, { expires_in_days: 30 });
  await run('UPDATE friend_invites SET used_at = ?, used_by = ? WHERE id = ?', nowISO(), friend2Id, usedInvite.id);

  /* 읽기 전용 공유 링크 (기본 비활성 → 사용자가 만들 때만 생성) */
  await social.createShareLink(meId, {
    expires_at: addDays(today, 30), password: null,
    show_total: true, show_next_vacation: true, show_schedule: true,
  });
  await social.createShareLink(meId, {
    expires_at: addDays(today, 14), password: '1234',
    show_total: true, show_next_vacation: true, show_schedule: false,
  });
  const oldLink = await social.createShareLink(meId, { expires_at: addDays(today, 1), password: null });
  await run('UPDATE readonly_share_links SET expires_at = ? WHERE id = ?', addDays(today, -5), oldLink.id);

  for (const id of [meId, friend1Id, friend2Id, requesterId, pendingId, blockedId]) {
    await engine.reallocateAll(id);
  }

  return { meId, friend1Id, friend2Id, requesterId, pendingId, blockedId };
}

/** 로그인 화면의 샘플 계정 버튼 (개발/라이브 공통 이메일) */
export function demoAccounts() {
  return [
    { email: 'me@yeoncha.app', password: '1234', nickname: '김연차', role: '나 · 월별 지급', avatar: '🌱' },
    { email: 'friend1@yeoncha.app', password: '1234', nickname: '박휴가', role: '친구 · 연초 일괄 지급', avatar: '🌊' },
    { email: 'friend2@yeoncha.app', password: '1234', nickname: '이쉼표', role: '친구 · 지급 방식 변경 사례', avatar: '🍊' },
    { email: 'waiting@yeoncha.app', password: '1234', nickname: '최대기', role: '친구 요청을 보낸 사용자', avatar: '🌻' },
  ];
}
