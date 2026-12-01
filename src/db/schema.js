// D1(SQLite) 스키마 — 개발(node:sqlite)과 배포(D1)에서 동일한 SQL을 사용한다.
// - 휴가 수량은 0.25일 = 1 unit 정수로 저장한다 (0.25=1, 0.5=2, 1일=4).
// - 모든 테이블은 created_at / updated_at 을 가진다.
// - 자동 지급 중복 방지는 leave_ledger(user_id, auto_key) 유니크 인덱스로 보장한다.
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '🌱',
  onboarded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- 연차 지급 정책 (사용자별 현재 설정)
CREATE TABLE IF NOT EXISTS leave_policies (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  accrual_type TEXT NOT NULL DEFAULT 'monthly',
  monthly_units INTEGER NOT NULL DEFAULT 4,
  monthly_day INTEGER NOT NULL DEFAULT 1,
  yearly_units INTEGER NOT NULL DEFAULT 48,
  yearly_date TEXT NOT NULL DEFAULT '01-01',
  start_date TEXT,
  expiry_mode TEXT NOT NULL DEFAULT 'anniversary',
  allow_negative INTEGER NOT NULL DEFAULT 1,
  exclude_holidays INTEGER NOT NULL DEFAULT 1,
  -- 이월(미사용 연차 다음 해로 넘기기)
  carryover_enabled INTEGER NOT NULL DEFAULT 0,
  carryover_max_units INTEGER NOT NULL DEFAULT 0,   -- 0 = 한도 없음
  carryover_months INTEGER NOT NULL DEFAULT 12,     -- 이월분 소멸까지 개월 수
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 지급 정책 적용 기간 (지급 방식 변경 시 이력이 남는다)
CREATE TABLE IF NOT EXISTS leave_policy_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT,
  accrual_type TEXT NOT NULL,
  monthly_units INTEGER NOT NULL,
  monthly_day INTEGER NOT NULL,
  yearly_units INTEGER NOT NULL,
  yearly_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_policy_periods_user ON leave_policy_periods(user_id, start_date);

-- 지급 방식 변경 이력
CREATE TABLE IF NOT EXISTS leave_policy_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_type TEXT NOT NULL,
  to_type TEXT NOT NULL,
  effective_date TEXT NOT NULL,
  handling TEXT NOT NULL,
  granted_before INTEGER NOT NULL DEFAULT 0,
  used_before INTEGER NOT NULL DEFAULT 0,
  adjust_units INTEGER NOT NULL DEFAULT 0,
  balance_before INTEGER NOT NULL DEFAULT 0,
  balance_after INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_policy_history_user ON leave_policy_history(user_id, created_at);

-- 휴가 발생/지급 원장 (연차·보상·대체 공통)
CREATE TABLE IF NOT EXISTS leave_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  leave_type TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  auto_key TEXT,
  basis_date TEXT NOT NULL,
  amount_units INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  expires_on TEXT,
  memo TEXT NOT NULL DEFAULT '',
  work_date TEXT,
  work_hours REAL,
  -- 이월로 넘긴 수량 (원 발생건은 만료 상태로 남고, 이 수량만큼은 "만료"로 집계하지 않는다)
  carried_units INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leave_ledger_auto ON leave_ledger(user_id, auto_key) WHERE auto_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leave_ledger_user ON leave_ledger(user_id, basis_date);

-- 휴가 사용
CREATE TABLE IF NOT EXISTS leave_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'day',
  time_slot TEXT,
  units INTEGER NOT NULL,
  leave_type TEXT NOT NULL,
  allocation_mode TEXT NOT NULL DEFAULT 'manual',
  reason TEXT NOT NULL DEFAULT '',
  memo TEXT NOT NULL DEFAULT '',
  share_calendar INTEGER NOT NULL DEFAULT 1,
  working_dates TEXT NOT NULL DEFAULT '[]',
  excluded_weekend INTEGER NOT NULL DEFAULT 0,
  excluded_holiday INTEGER NOT NULL DEFAULT 0,
  is_summary INTEGER NOT NULL DEFAULT 0,
  ledger_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leave_usage_user ON leave_usage(user_id, start_date);

-- 사용 → 발생 배분 (잔여 계산 근거)
CREATE TABLE IF NOT EXISTS leave_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usage_id INTEGER NOT NULL REFERENCES leave_usage(id) ON DELETE CASCADE,
  ledger_id INTEGER NOT NULL REFERENCES leave_ledger(id) ON DELETE CASCADE,
  units INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alloc_usage ON leave_allocations(usage_id);
CREATE INDEX IF NOT EXISTS idx_alloc_ledger ON leave_allocations(ledger_id);

-- 초과근무 보상휴가 상세
CREATE TABLE IF NOT EXISTS compensatory_leaves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ledger_id INTEGER NOT NULL REFERENCES leave_ledger(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL,
  work_hours REAL NOT NULL DEFAULT 0,
  amount_units INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  expires_on TEXT,
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comp_user ON compensatory_leaves(user_id, work_date);

-- 주말근무 대체휴가 상세
CREATE TABLE IF NOT EXISTS substitute_leaves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ledger_id INTEGER NOT NULL REFERENCES leave_ledger(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL,
  work_hours REAL NOT NULL DEFAULT 0,
  amount_units INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  expires_on TEXT,
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sub_user ON substitute_leaves(user_id, work_date);

-- 친구 관계
CREATE TABLE IF NOT EXISTS friendships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_low INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'accepted',
  requested_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_low, user_high)
);

-- 친구 요청
CREATE TABLE IF NOT EXISTS friend_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_freq_to ON friend_requests(to_user, status);
CREATE INDEX IF NOT EXISTS idx_freq_from ON friend_requests(from_user, status);

-- 친구 초대 링크 / 6자리 코드
CREATE TABLE IF NOT EXISTS friend_invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  token TEXT NOT NULL UNIQUE,
  expires_at TEXT,
  used_at TEXT,
  used_by INTEGER,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_user ON friend_invites(user_id, created_at);

-- 친구별 공유 권한 (owner_id → friend_id)
CREATE TABLE IF NOT EXISTS sharing_permissions (
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  show_total INTEGER NOT NULL DEFAULT 1,
  show_by_type INTEGER NOT NULL DEFAULT 0,
  show_used_this_year INTEGER NOT NULL DEFAULT 0,
  show_next_vacation INTEGER NOT NULL DEFAULT 1,
  show_schedule INTEGER NOT NULL DEFAULT 1,
  show_leave_type INTEGER NOT NULL DEFAULT 0,
  show_reason INTEGER NOT NULL DEFAULT 0,
  show_past INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, friend_id)
);

-- 차단
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

-- 읽기 전용 공유 링크 (기본 비활성: 사용자가 만들 때만 생성)
CREATE TABLE IF NOT EXISTS readonly_share_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  expires_at TEXT,
  paused INTEGER NOT NULL DEFAULT 0,
  show_total INTEGER NOT NULL DEFAULT 1,
  show_next_vacation INTEGER NOT NULL DEFAULT 1,
  show_schedule INTEGER NOT NULL DEFAULT 1,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_share_links_user ON readonly_share_links(user_id);

-- 알림
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  dedupe_key TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notif_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at);

CREATE TABLE IF NOT EXISTS notification_settings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, type)
);

CREATE TABLE IF NOT EXISTS holidays (
  date TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

-- 앱 내부 메타 (1회성 시드 마커, 락 등)
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

/** 여러 문장을 개별 실행 목록으로 분리 (D1은 다중 DDL을 원자적으로 처리하지 않는다) */
export function splitStatements(sql) {
  return sql
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `${s};`);
}

/* 기존 DB에 뒤늦게 추가된 컬럼들 — ALTER TABLE 은 중복 시 실패하므로
 * "duplicate column name" 오류만 무시하고 실행한다 (개발·라이브 모두 자동 반영). */
export const COLUMN_PATCHES = [
  "ALTER TABLE leave_policies ADD COLUMN carryover_enabled INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE leave_policies ADD COLUMN carryover_max_units INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE leave_policies ADD COLUMN carryover_months INTEGER NOT NULL DEFAULT 12",
  "ALTER TABLE leave_ledger ADD COLUMN carried_units INTEGER NOT NULL DEFAULT 0",
];

/** 컬럼 패치를 순서대로 적용 (이미 있으면 건너뜀). 실패한 항목 수를 반환 */
export async function applyColumnPatches(execOne) {
  let failed = 0;
  for (const stmt of COLUMN_PATCHES) {
    try {
      await execOne(stmt);
    } catch (e) {
      const msg = String(e?.message || '');
      if (/duplicate column name|already exists/i.test(msg)) continue;
      failed += 1;
    }
  }
  return failed;
}

