import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'app.db');

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '🌱',
  onboarded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- 사용자 설정 (지급 방식 / 만료 / 마이너스 / 공휴일)
CREATE TABLE IF NOT EXISTS user_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  accrual_type TEXT NOT NULL DEFAULT 'monthly',       -- monthly | yearly
  monthly_units INTEGER NOT NULL DEFAULT 4,            -- 매월 지급 (1일 = 4unit)
  monthly_day INTEGER NOT NULL DEFAULT 1,              -- 1~28, 또는 0 = 입사일과 같은 날
  yearly_units INTEGER NOT NULL DEFAULT 48,            -- 연초 일괄 (12일 = 48unit)
  yearly_date TEXT NOT NULL DEFAULT '01-01',           -- MM-DD
  start_date TEXT,                                     -- 입사일 / 연차 계산 시작일
  expiry_mode TEXT NOT NULL DEFAULT 'anniversary',     -- year_end | anniversary | none
  allow_negative INTEGER NOT NULL DEFAULT 1,
  exclude_holidays INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 지급 방식 적용 기간 (변경 적용일 전후를 구분)
CREATE TABLE IF NOT EXISTS accrual_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT,                                        -- NULL = 현재까지
  accrual_type TEXT NOT NULL,
  monthly_units INTEGER NOT NULL,
  monthly_day INTEGER NOT NULL,
  yearly_units INTEGER NOT NULL,
  yearly_date TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_periods_user ON accrual_periods(user_id, start_date);

-- 휴가 발생 (연차/보상휴가/대체휴가)
CREATE TABLE IF NOT EXISTS grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  leave_type TEXT NOT NULL,                             -- annual | comp | alt
  source TEXT NOT NULL,                                 -- auto | manual
  auto_key TEXT,                                        -- monthly:2026-03 / yearly:2026 (중복 방지)
  basis_date TEXT NOT NULL,                             -- 발생 날짜
  amount_units INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  expires_on TEXT,
  memo TEXT NOT NULL DEFAULT '',
  work_date TEXT,                                       -- 초과근무 날짜 / 주말근무 날짜
  work_hours REAL,                                      -- 초과근무/주말근무 시간
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_grants_auto ON grants(user_id, auto_key) WHERE auto_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_grants_user ON grants(user_id, basis_date);

-- 휴가 사용
CREATE TABLE IF NOT EXISTS usages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'day',                     -- day | half | quarter
  time_slot TEXT,                                       -- am | pm
  units INTEGER NOT NULL,
  leave_type TEXT NOT NULL,                             -- 직접 선택한 종류 또는 실제 차감된 주 종류
  allocation_mode TEXT NOT NULL DEFAULT 'manual',       -- manual | auto
  reason TEXT NOT NULL DEFAULT '',
  memo TEXT NOT NULL DEFAULT '',
  share_calendar INTEGER NOT NULL DEFAULT 1,
  working_dates TEXT NOT NULL DEFAULT '[]',             -- 실제 사용일 (JSON)
  excluded_weekend INTEGER NOT NULL DEFAULT 0,
  excluded_holiday INTEGER NOT NULL DEFAULT 0,
  is_summary INTEGER NOT NULL DEFAULT 0,                -- 온보딩 시 '올해 이미 사용한 연차' 요약
  grant_id INTEGER,                                     -- 단일 발생건에 직접 연결(선택)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usages_user ON usages(user_id, start_date);

-- 사용 → 발생 배분 (잔여/내역 재계산의 근거)
CREATE TABLE IF NOT EXISTS allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usage_id INTEGER NOT NULL REFERENCES usages(id) ON DELETE CASCADE,
  grant_id INTEGER NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  units INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alloc_usage ON allocations(usage_id);
CREATE INDEX IF NOT EXISTS idx_alloc_grant ON allocations(grant_id);

-- 지급 방식 변경 이력
CREATE TABLE IF NOT EXISTS accrual_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_type TEXT NOT NULL,
  to_type TEXT NOT NULL,
  effective_date TEXT NOT NULL,
  handling TEXT NOT NULL,                               -- keep | auto | manual
  granted_before INTEGER NOT NULL DEFAULT 0,
  used_before INTEGER NOT NULL DEFAULT 0,
  adjust_units INTEGER NOT NULL DEFAULT 0,
  balance_before INTEGER NOT NULL DEFAULT 0,
  balance_after INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_changes_user ON accrual_changes(user_id, changed_at);

-- 친구 관계
CREATE TABLE IF NOT EXISTS friendships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_low INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_high INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'accepted',              -- accepted
  requested_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  accepted_at TEXT,
  UNIQUE(user_low, user_high)
);

-- 친구 요청 (보낸/받은)
CREATE TABLE IF NOT EXISTS friend_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',               -- pending | accepted | declined | canceled
  created_at TEXT NOT NULL,
  responded_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_freq_to ON friend_requests(to_user, status);
CREATE INDEX IF NOT EXISTS idx_freq_from ON friend_requests(from_user, status);

-- 친구별 공유 범위 (내가 친구에게 공개하는 범위: owner_id → friend_id)
CREATE TABLE IF NOT EXISTS share_settings (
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
  PRIMARY KEY (owner_id, friend_id)
);

-- 차단
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

-- 초대 링크 / 코드
CREATE TABLE IF NOT EXISTS invites (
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
CREATE INDEX IF NOT EXISTS idx_invites_user ON invites(user_id, created_at);

-- 읽기 전용 공유 링크
CREATE TABLE IF NOT EXISTS share_links (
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
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sharelinks_user ON share_links(user_id);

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

-- 알림 개별 on/off
CREATE TABLE IF NOT EXISTS notification_settings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, type)
);

-- 공휴일 (대한민국)
CREATE TABLE IF NOT EXISTS holidays (
  date TEXT PRIMARY KEY,
  name TEXT NOT NULL
);
`);

export function all(sql, ...params) {
  const stmt = db.prepare(sql);
  return stmt.all(...params);
}

export function get(sql, ...params) {
  const stmt = db.prepare(sql);
  return stmt.get(...params) ?? null;
}

export function run(sql, ...params) {
  const stmt = db.prepare(sql);
  return stmt.run(...params);
}

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/* ---------- 비밀번호 ---------- */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored) return false;
  const [algo, salt, hash] = String(stored).split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 64).toString('hex');
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(test, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function randomCode(len = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const buf = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) out += alphabet[buf[i] % alphabet.length];
  return out;
}

export function getHolidayMap() {
  const rows = all('SELECT date, name FROM holidays');
  const map = new Map();
  for (const r of rows) map.set(r.date, r.name);
  return map;
}
