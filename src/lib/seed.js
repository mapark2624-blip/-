// 테스트용 샘플 데이터 — 최초 기동 시 1회 생성된다.
import { all, get, run, tx } from '../db.js';
import { todayISO, nowISO, addDays, isValidISO } from './dates.js';
import { createUser, findUserByEmail } from './auth.js';
import * as engine from './engine.js';
import * as social from './social.js';
import { computeExpiry } from './engine.js';

const HOLIDAYS_2025 = {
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
};

const HOLIDAYS_2026 = {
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

function seedHolidays() {
  const existing = get('SELECT COUNT(*) AS c FROM holidays');
  if (existing.c > 0) return;
  const all2026 = { ...HOLIDAYS_2025, ...HOLIDAYS_2026 };
  for (const [date, name] of Object.entries(all2026)) {
    run('INSERT OR REPLACE INTO holidays (date, name) VALUES (?, ?)', date, name);
  }
}

function applySettings(userId, s) {
  const t = nowISO();
  run(
    `UPDATE user_settings SET accrual_type = ?, monthly_units = ?, monthly_day = ?, yearly_units = ?,
      yearly_date = ?, start_date = ?, expiry_mode = ?, allow_negative = ?, exclude_holidays = ?, updated_at = ?
     WHERE user_id = ?`,
    s.accrual_type, s.monthly_units, s.monthly_day, s.yearly_units, s.yearly_date, s.start_date,
    s.expiry_mode, s.allow_negative ?? 1, s.exclude_holidays ?? 1, t, userId
  );
  run('DELETE FROM accrual_periods WHERE user_id = ?', userId);
  run(
    `INSERT INTO accrual_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
      yearly_units, yearly_date, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
    userId, s.start_date, s.accrual_type, s.monthly_units, s.monthly_day, s.yearly_units, s.yearly_date, t
  );
}

function mkUser({ email, nickname, avatar, password = '1234', settings }) {
  let user = findUserByEmail(email);
  let id;
  if (user) {
    id = user.id;
  } else {
    id = createUser({ email, password, nickname, avatar });
  }
  run('UPDATE users SET onboarded = 1, nickname = ?, avatar = ? WHERE id = ?', nickname, avatar, id);
  engine.ensureSettings(id);
  applySettings(id, settings);
  return id;
}

function addUsage(userId, u) {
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
  });
}

function addGrant(userId, g) {
  // g.days 는 '일' 단위 (예: 2 => 2일), DB에는 4unit/1일 로 변환해 저장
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
  const existing = get('SELECT COUNT(*) AS c FROM users');
  if (existing.c > 0) return false;

  seedHolidays();
  const today = todayISO();
  const year = today.slice(0, 4);
  const yearStart = `${year}-01-01`;

  /* ---------------- 1. 나 (월별 지급) ---------------- */
  const meId = mkUser({
    email: 'me@yeoncha.app',
    nickname: '김연차',
    avatar: '🌱',
    settings: {
      accrual_type: 'monthly',
      monthly_units: 4,
      monthly_day: 1,
      yearly_units: 48,
      yearly_date: '01-01',
      start_date: '2021-03-02',
      expiry_mode: 'year_end',
      allow_negative: 1,
      exclude_holidays: 1,
    },
  });

  /* ---------------- 2. 친구 A (연초 일괄 지급) ---------------- */
  const friend1Id = mkUser({
    email: 'friend1@yeoncha.app',
    nickname: '박휴가',
    avatar: '🌊',
    settings: {
      accrual_type: 'yearly',
      monthly_units: 4,
      monthly_day: 1,
      yearly_units: 48,
      yearly_date: '01-01',
      start_date: '2019-04-01',
      expiry_mode: 'anniversary',
      allow_negative: 1,
      exclude_holidays: 1,
    },
  });

  /* ---------------- 3. 친구 B (연도 중간 지급 방식 변경) ---------------- */
  const friend2Id = mkUser({
    email: 'friend2@yeoncha.app',
    nickname: '이쉼표',
    avatar: '🍊',
    settings: {
      accrual_type: 'monthly',
      monthly_units: 4,
      monthly_day: 1,
      yearly_units: 48,
      yearly_date: '01-01',
      start_date: `${year}-01-01`,
      expiry_mode: 'year_end',
      allow_negative: 1,
      exclude_holidays: 1,
    },
  });

  /* ---------------- 4~6. 요청/차단 데모용 사용자 ---------------- */
  const requesterId = mkUser({
    email: 'waiting@yeoncha.app',
    nickname: '최대기',
    avatar: '🌻',
    settings: {
      accrual_type: 'monthly', monthly_units: 4, monthly_day: 1, yearly_units: 48, yearly_date: '01-01',
      start_date: `${year}-03-02`, expiry_mode: 'year_end', allow_negative: 1, exclude_holidays: 1,
    },
  });
  const pendingId = mkUser({
    email: 'pending@yeoncha.app',
    nickname: '유보류',
    avatar: '🍀',
    settings: {
      accrual_type: 'monthly', monthly_units: 4, monthly_day: 1, yearly_units: 48, yearly_date: '01-01',
      start_date: `${year}-02-01`, expiry_mode: 'year_end', allow_negative: 1, exclude_holidays: 1,
    },
  });
  const blockedId = mkUser({
    email: 'blocked@yeoncha.app',
    nickname: '강차단',
    avatar: '🌵',
    settings: {
      accrual_type: 'monthly', monthly_units: 4, monthly_day: 1, yearly_units: 48, yearly_date: '01-01',
      start_date: `${year}-01-02`, expiry_mode: 'year_end', allow_negative: 1, exclude_holidays: 1,
    },
  });

  /* ---------------- 자동 지급 재현 ---------------- */
  // 나: 올해 1월부터 월별 12회 (12일)
  engine.runAutoAccrual(meId, today, { from: yearStart, silent: true });
  // 친구 A: 연초 일괄 12일
  engine.runAutoAccrual(friend1Id, today, { from: yearStart, silent: true });
  // 친구 B: 6월까지 월별 6회 → 7월 1일부터 연초 일괄로 변경
  engine.runAutoAccrual(friend2Id, `${year}-06-30`, { from: yearStart, silent: true });
  engine.applyAccrualChange(friend2Id, {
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
  // 나머지 사용자도 올해 지급
  for (const id of [requesterId, pendingId, blockedId]) {
    engine.runAutoAccrual(id, today, { from: yearStart, silent: true });
  }

  /* ---------------- 친구 연결 ---------------- */
  social.makeFriends(meId, friend1Id, friend1Id);
  social.makeFriends(meId, friend2Id, friend2Id);
  // 받은 요청 (최대기 → 나)
  run(
    `INSERT INTO friend_requests (from_user, to_user, status, created_at) VALUES (?, ?, 'pending', ?)`,
    requesterId, meId, nowISO()
  );
  // 보낸 요청 (나 → 유보류)
  run(
    `INSERT INTO friend_requests (from_user, to_user, status, created_at) VALUES (?, ?, 'pending', ?)`,
    meId, pendingId, nowISO()
  );
  // 차단 (나 → 강차단)
  social.blockUser(meId, blockedId);

  /* ---------------- 친구별 공유 범위 (서로 다르게) ---------------- */
  // 나 → 친구 A : 기본값 (잔여/다음휴가/일정만 공개)
  social.setShare(meId, friend1Id, social.defaultShare());
  // 나 → 친구 B : 종류별 잔여까지 공개, 사유는 비공개
  social.setShare(meId, friend2Id, {
    show_total: 1, show_by_type: 1, show_used_this_year: 1, show_next_vacation: 1,
    show_schedule: 1, show_leave_type: 1, show_reason: 0, show_past: 1,
  });
  // 친구 A → 나 : 기본값
  social.setShare(friend1Id, meId, social.defaultShare());
  // 친구 B → 나 : 전부 공개
  social.setShare(friend2Id, meId, {
    show_total: 1, show_by_type: 1, show_used_this_year: 1, show_next_vacation: 1,
    show_schedule: 1, show_leave_type: 1, show_reason: 1, show_past: 1,
  });

  /* ---------------- 나: 보상휴가 / 대체휴가 발생 ---------------- */
  const meSettings = engine.ensureSettings(meId);
  addGrant(meId, {
    leave_type: 'comp', basis_date: `${year}-06-12`, days: 2,
    work_date: `${year}-06-12`, work_hours: 4,
    reason: '야근 초과근무 (4시간)',
    memo: '분기 마감 대응',
    expires_on: computeExpiry(`${year}-06-12`, 'year_end', meSettings.start_date),
  });
  addGrant(meId, {
    leave_type: 'comp', basis_date: `${year}-07-03`, days: 4,
    work_date: `${year}-07-03`, work_hours: 8,
    reason: '주말 배포 대응 초과근무 (8시간)',
    memo: '',
    expires_on: computeExpiry(`${year}-07-03`, 'year_end', meSettings.start_date),
  });
  addGrant(meId, {
    leave_type: 'comp', basis_date: `${year}-11-03`, days: 3,
    work_date: `${year}-11-03`, work_hours: 6,
    reason: '긴급 장애 대응 (6시간)',
    memo: '',
    expires_on: computeExpiry(`${year}-11-03`, 'year_end', meSettings.start_date),
  });
  addGrant(meId, {
    leave_type: 'alt', basis_date: `${year}-05-16`, days: 4,
    work_date: `${year}-05-16`, work_hours: 8,
    reason: '주말 근무 대체휴가 (토요일 8시간)',
    memo: '',
    expires_on: computeExpiry(`${year}-05-16`, 'year_end', meSettings.start_date),
  });

  /* ---------------- 나: 휴가 사용 (0.25 / 0.5 / 1일 / 금~월 / 공휴일 제외) ---------------- */
  addUsage(meId, {
    start: `${year}-07-10`, end: `${year}-07-13`, kind: 'day',
    reason: '여름휴가 (금요일~월요일)', memo: '주말 2일 제외 확인용',
  });
  addUsage(meId, {
    start: `${year}-08-14`, kind: 'day', reason: '친구와 함께 쉬는 날',
  });
  addUsage(meId, {
    start: `${year}-09-21`, kind: 'day', reason: '개인 사정',
  });
  addUsage(meId, {
    start: `${year}-10-15`, kind: 'half', time_slot: 'pm', reason: '병원 방문 (오후 반차)',
  });
  addUsage(meId, {
    start: `${year}-11-10`, kind: 'quarter', time_slot: 'am', reason: '은행 업무 (오전 반반차)',
  });
  addUsage(meId, {
    start: `${year}-12-24`, end: `${year}-12-28`, kind: 'day',
    reason: '연말 휴가 (성탄절·주말 제외)', memo: '공휴일 제외 설정 확인용',
  });

  /* ---------------- 친구 A: 사용 4일 (나와 같은 날 포함) ---------------- */
  addUsage(friend1Id, { start: `${year}-08-14`, kind: 'day', reason: '친구와 함께 쉬는 날' });
  addUsage(friend1Id, { start: `${year}-10-26`, end: `${year}-10-27`, kind: 'day', reason: '가을 여행' });
  addUsage(friend1Id, { start: `${year}-12-24`, kind: 'day', reason: '연말 휴가' });

  /* ---------------- 친구 B: 반차 + 보상휴가 사용 + 2일 ---------------- */
  addGrant(friend2Id, {
    leave_type: 'comp', basis_date: `${year}-10-02`, days: 4,
    work_date: `${year}-10-02`, work_hours: 8,
    reason: '추석 연휴 근무 대체 (8시간)',
    expires_on: computeExpiry(`${year}-10-02`, 'year_end', null),
  });
  addUsage(friend2Id, { start: `${year}-09-08`, kind: 'half', time_slot: 'am', reason: '오전 반차' });
  addUsage(friend2Id, {
    start: `${year}-11-20`, kind: 'day', leave_type: 'comp', reason: '보상휴가 사용',
  });
  addUsage(friend2Id, { start: `${year}-12-07`, end: `${year}-12-08`, kind: 'day', reason: '겨울 휴가' });

  /* ---------------- 초대 (활성 / 만료 / 취소) ---------------- */
  const activeInvite = social.createInvite(meId, { expires_in_days: 7 });
  const expiredInvite = social.createInvite(meId, { expires_in_days: 1 });
  run('UPDATE invites SET expires_at = ? WHERE id = ?', addDays(today, -3), expiredInvite.id);
  const revokedInvite = social.createInvite(meId, { expires_in_days: 7 });
  social.revokeInvite(meId, revokedInvite.id);
  void activeInvite;

  // 이미 사용된 초대 (친구 B 가 사용한 기록)
  const usedInvite = social.createInvite(meId, { expires_in_days: 30 });
  run(
    'UPDATE invites SET used_at = ?, used_by = ? WHERE id = ?',
    nowISO(), friend2Id, usedInvite.id
  );

  /* ---------------- 읽기 전용 공유 링크 ---------------- */
  const link = social.createShareLink(meId, {
    expires_at: addDays(today, 30),
    password: null,
    show_total: true,
    show_next_vacation: true,
    show_schedule: true,
  });
  void link;
  // 비밀번호가 걸린 링크
  const pwLink = social.createShareLink(meId, {
    expires_at: addDays(today, 14),
    password: '1234',
    show_total: true,
    show_next_vacation: true,
    show_schedule: false,
  });
  void pwLink;
  // 만료된 링크
  const oldLink = social.createShareLink(meId, { expires_at: addDays(today, 1), password: null });
  run('UPDATE share_links SET expires_at = ? WHERE id = ?', addDays(today, -5), oldLink.id);

  // 모든 사용자 재계산
  for (const id of [meId, friend1Id, friend2Id, requesterId, pendingId, blockedId]) {
    engine.reallocateAll(id);
  }

  return {
    meId, friend1Id, friend2Id, requesterId, pendingId, blockedId,
    accounts: [
      { email: 'me@yeoncha.app', password: '1234', nickname: '김연차', role: '나 (월별 지급)' },
      { email: 'friend1@yeoncha.app', password: '1234', nickname: '박휴가', role: '친구 A (연초 일괄 지급)' },
      { email: 'friend2@yeoncha.app', password: '1234', nickname: '이쉼표', role: '친구 B (지급 방식 변경)' },
    ],
  };
}

export function demoAccounts() {
  return [
    { email: 'me@yeoncha.app', password: '1234', nickname: '김연차', role: '나 · 월별 지급', avatar: '🌱' },
    { email: 'friend1@yeoncha.app', password: '1234', nickname: '박휴가', role: '친구 · 연초 일괄 지급', avatar: '🌊' },
    { email: 'friend2@yeoncha.app', password: '1234', nickname: '이쉼표', role: '친구 · 지급 방식 변경 사례', avatar: '🍊' },
    { email: 'waiting@yeoncha.app', password: '1234', nickname: '최대기', role: '친구 요청을 보낸 사용자', avatar: '🌻' },
  ];
}
