// src/db/index.js
var driver = null;
function setDriver(next) {
  driver = next;
}
function getDriver() {
  if (!driver) throw new Error("DB \uB4DC\uB77C\uC774\uBC84\uAC00 \uC124\uC815\uB418\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4.");
  return driver;
}
async function all(sql, ...params) {
  return getDriver().all(sql, params);
}
async function get(sql, ...params) {
  const row = await getDriver().get(sql, params);
  return row ?? null;
}
async function run(sql, ...params) {
  return getDriver().run(sql, params);
}
async function tx(fn) {
  return getDriver().transaction(fn);
}

// src/db/d1.js
function createD1Driver(d1) {
  return {
    kind: "d1",
    raw: d1,
    async all(sql, params) {
      const res = await d1.prepare(sql).bind(...params).all();
      return res.results || [];
    },
    async get(sql, params) {
      const res = await d1.prepare(sql).bind(...params).all();
      return res.results && res.results[0] || null;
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
    }
  };
}

// src/db/schema.js
var SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '\u{1F331}',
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

-- \uC5F0\uCC28 \uC9C0\uAE09 \uC815\uCC45 (\uC0AC\uC6A9\uC790\uBCC4 \uD604\uC7AC \uC124\uC815)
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- \uC9C0\uAE09 \uC815\uCC45 \uC801\uC6A9 \uAE30\uAC04 (\uC9C0\uAE09 \uBC29\uC2DD \uBCC0\uACBD \uC2DC \uC774\uB825\uC774 \uB0A8\uB294\uB2E4)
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

-- \uC9C0\uAE09 \uBC29\uC2DD \uBCC0\uACBD \uC774\uB825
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

-- \uD734\uAC00 \uBC1C\uC0DD/\uC9C0\uAE09 \uC6D0\uC7A5 (\uC5F0\uCC28\xB7\uBCF4\uC0C1\xB7\uB300\uCCB4 \uACF5\uD1B5)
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leave_ledger_auto ON leave_ledger(user_id, auto_key) WHERE auto_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leave_ledger_user ON leave_ledger(user_id, basis_date);

-- \uD734\uAC00 \uC0AC\uC6A9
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

-- \uC0AC\uC6A9 \u2192 \uBC1C\uC0DD \uBC30\uBD84 (\uC794\uC5EC \uACC4\uC0B0 \uADFC\uAC70)
CREATE TABLE IF NOT EXISTS leave_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usage_id INTEGER NOT NULL REFERENCES leave_usage(id) ON DELETE CASCADE,
  ledger_id INTEGER NOT NULL REFERENCES leave_ledger(id) ON DELETE CASCADE,
  units INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alloc_usage ON leave_allocations(usage_id);
CREATE INDEX IF NOT EXISTS idx_alloc_ledger ON leave_allocations(ledger_id);

-- \uCD08\uACFC\uADFC\uBB34 \uBCF4\uC0C1\uD734\uAC00 \uC0C1\uC138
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

-- \uC8FC\uB9D0\uADFC\uBB34 \uB300\uCCB4\uD734\uAC00 \uC0C1\uC138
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

-- \uCE5C\uAD6C \uAD00\uACC4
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

-- \uCE5C\uAD6C \uC694\uCCAD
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

-- \uCE5C\uAD6C \uCD08\uB300 \uB9C1\uD06C / 6\uC790\uB9AC \uCF54\uB4DC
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

-- \uCE5C\uAD6C\uBCC4 \uACF5\uC720 \uAD8C\uD55C (owner_id \u2192 friend_id)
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

-- \uCC28\uB2E8
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

-- \uC77D\uAE30 \uC804\uC6A9 \uACF5\uC720 \uB9C1\uD06C (\uAE30\uBCF8 \uBE44\uD65C\uC131: \uC0AC\uC6A9\uC790\uAC00 \uB9CC\uB4E4 \uB54C\uB9CC \uC0DD\uC131)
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

-- \uC54C\uB9BC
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

-- \uC571 \uB0B4\uBD80 \uBA54\uD0C0 (1\uD68C\uC131 \uC2DC\uB4DC \uB9C8\uCEE4, \uB77D \uB4F1)
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;
function splitStatements(sql) {
  return sql.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean).map((s) => `${s};`);
}

// src/lib/dates.js
var KST_OFFSET_MS = 9 * 60 * 60 * 1e3;
var DAY_MS = 864e5;
function todayISO() {
  const d = new Date(Date.now() + KST_OFFSET_MS);
  return d.toISOString().slice(0, 10);
}
function nowISO() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
function isValidISO(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + "T00:00:00Z");
  if (Number.isNaN(t)) return false;
  return new Date(t).toISOString().slice(0, 10) === s;
}
function iso(y, m, d) {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function toUTC(s) {
  return /* @__PURE__ */ new Date(s + "T00:00:00Z");
}
function addDays(s, n) {
  const d = toUTC(s);
  return new Date(d.getTime() + n * DAY_MS).toISOString().slice(0, 10);
}
function addMonths(s, n) {
  const { y, m, d } = parts(s);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12 + 1;
  return iso(ny, nm, Math.min(d, lastDayOfMonth(ny, nm)));
}
function diffDays(a, b) {
  return Math.round((toUTC(b).getTime() - toUTC(a).getTime()) / DAY_MS);
}
function parts(s) {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m, d };
}
function lastDayOfMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function weekday(s) {
  return toUTC(s).getUTCDay();
}
function isWeekend(s) {
  const w = weekday(s);
  return w === 0 || w === 6;
}
function eachDate(start, end) {
  const out = [];
  if (!isValidISO(start) || !isValidISO(end)) return out;
  if (diffDays(start, end) < 0) return out;
  let cur = start;
  let guard = 0;
  while (diffDays(cur, end) >= 0 && guard++ < 1200) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}
function maxDate(a, b) {
  if (!a) return b;
  if (!b) return a;
  return diffDays(a, b) >= 0 ? b : a;
}
function minDate(a, b) {
  if (!a) return b;
  if (!b) return a;
  return diffDays(a, b) <= 0 ? a : b;
}
function yearOf(s) {
  return Number(s.slice(0, 4));
}
function monthOf(s) {
  return Number(s.slice(5, 7));
}

// src/lib/units.js
var UNITS_PER_DAY = 4;
var LEAVE_TYPES = ["annual", "comp", "alt"];
function toDays(units) {
  return Number(units || 0) / UNITS_PER_DAY;
}
function kindToUnits(kind) {
  if (kind === "quarter") return 1;
  if (kind === "half") return 2;
  return UNITS_PER_DAY;
}

// src/lib/notify.js
var NOTIFICATION_TYPES = [
  { type: "accrual_monthly", label: "\uC6D4\uBCC4 \uC5F0\uCC28 \uC790\uB3D9 \uC9C0\uAE09", desc: "\uB9E4\uC6D4 \uC5F0\uCC28\uAC00 \uC790\uB3D9 \uC9C0\uAE09\uB420 \uB54C \uC54C\uB824\uB4DC\uB824\uC694." },
  { type: "accrual_yearly", label: "\uC5F0\uCD08 \uC5F0\uCC28 \uC77C\uAD04 \uC9C0\uAE09", desc: "\uC5F0\uCD08\uC5D0 \uC5F0\uCC28\uAC00 \uD55C \uBC88\uC5D0 \uC9C0\uAE09\uB420 \uB54C \uC54C\uB824\uB4DC\uB824\uC694." },
  { type: "accrual_change", label: "\uC9C0\uAE09 \uBC29\uC2DD \uBCC0\uACBD \uC801\uC6A9", desc: "\uC5F0\uCC28 \uC9C0\uAE09 \uBC29\uC2DD \uBCC0\uACBD\uC774 \uC801\uC6A9\uB420 \uB54C \uC54C\uB824\uB4DC\uB824\uC694." },
  { type: "expiry_soon", label: "\uD734\uAC00 \uB9CC\uB8CC \uC784\uBC15", desc: "\uD734\uAC00 \uB9CC\uB8CC\uC77C\uC774 \uAC00\uAE4C\uC6CC\uC9C0\uBA74 \uC54C\uB824\uB4DC\uB824\uC694." },
  { type: "friend_request", label: "\uCE5C\uAD6C \uC694\uCCAD \uB3C4\uCC29", desc: "\uC0C8\uB85C\uC6B4 \uCE5C\uAD6C \uC694\uCCAD\uC744 \uBC1B\uC73C\uBA74 \uC54C\uB824\uB4DC\uB824\uC694." },
  { type: "friend_accepted", label: "\uCE5C\uAD6C \uC694\uCCAD \uC218\uB77D", desc: "\uCE5C\uAD6C\uAC00 \uB0B4 \uC694\uCCAD\uC744 \uC218\uB77D\uD558\uBA74 \uC54C\uB824\uB4DC\uB824\uC694." },
  { type: "friend_schedule", label: "\uCE5C\uAD6C \uD734\uAC00 \uC77C\uC815 \uACF5\uAC1C", desc: "\uCE5C\uAD6C\uAC00 \uC0C8\uB85C\uC6B4 \uD734\uAC00 \uC77C\uC815\uC744 \uACF5\uAC1C\uD558\uBA74 \uC54C\uB824\uB4DC\uB824\uC694." },
  { type: "friend_same_day", label: "\uD568\uAED8 \uC26C\uB294 \uB0A0", desc: "\uCE5C\uAD6C\uC640 \uAC19\uC740 \uB0A0 \uD734\uAC00\uAC00 \uACB9\uCE58\uBA74 \uC54C\uB824\uB4DC\uB824\uC694." }
];
async function isEnabled(userId, type) {
  const row = await get("SELECT enabled FROM notification_settings WHERE user_id = ? AND type = ?", userId, type);
  if (!row) return true;
  return !!row.enabled;
}
async function notify(userId, type, title, body = "", dedupeKey = null) {
  if (!await isEnabled(userId, type)) return null;
  if (dedupeKey) {
    const dup = await get("SELECT id FROM notifications WHERE user_id = ? AND dedupe_key = ?", userId, dedupeKey);
    if (dup) return dup.id;
  }
  try {
    const res = await run(
      `INSERT INTO notifications (user_id, type, title, body, dedupe_key, read_at, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      userId,
      type,
      title,
      body,
      dedupeKey,
      nowISO()
    );
    return Number(res.lastInsertRowid);
  } catch {
    return null;
  }
}
async function notifyExpiringSoon(userId, expiringSoon, asOf = todayISO()) {
  for (const g of expiringSoon || []) {
    if (!g.expires_on || !(g.available_units > 0)) continue;
    const remain = diffDays(asOf, g.expires_on);
    if (remain < 0 || remain > 30) continue;
    await notify(
      userId,
      "expiry_soon",
      "\uD734\uAC00 \uB9CC\uB8CC\uAC00 \uAC00\uAE4C\uC6CC\uC694",
      `${g.expires_on} \uC5D0 ${toDays(g.available_units)}\uC77C \uD734\uAC00\uAC00 \uB9CC\uB8CC\uB429\uB2C8\uB2E4.`,
      `expiry:${g.id}:${g.expires_on}`
    );
  }
}
async function markAllRead(userId) {
  await run("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL", nowISO(), userId);
}
async function listNotificationSettings(userId) {
  const rows = await all("SELECT type, enabled FROM notification_settings WHERE user_id = ?", userId);
  const map = new Map(rows.map((r) => [r.type, !!r.enabled]));
  return NOTIFICATION_TYPES.map((t) => ({ ...t, enabled: map.has(t.type) ? map.get(t.type) : true }));
}

// src/lib/engine.js
var DEFAULT_POLICY = {
  accrual_type: "monthly",
  monthly_units: 4,
  monthly_day: 1,
  yearly_units: 48,
  yearly_date: "01-01",
  expiry_mode: "anniversary",
  allow_negative: 1,
  exclude_holidays: 1
};
async function ensureSettings(userId) {
  const s = await get("SELECT * FROM leave_policies WHERE user_id = ?", userId);
  if (s) return s;
  const t = nowISO();
  await run(
    `INSERT INTO leave_policies (user_id, accrual_type, monthly_units, monthly_day, yearly_units, yearly_date,
      start_date, expiry_mode, allow_negative, exclude_holidays, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO NOTHING`,
    userId,
    DEFAULT_POLICY.accrual_type,
    DEFAULT_POLICY.monthly_units,
    DEFAULT_POLICY.monthly_day,
    DEFAULT_POLICY.yearly_units,
    DEFAULT_POLICY.yearly_date,
    todayISO(),
    DEFAULT_POLICY.expiry_mode,
    DEFAULT_POLICY.allow_negative,
    DEFAULT_POLICY.exclude_holidays,
    t,
    t
  );
  return get("SELECT * FROM leave_policies WHERE user_id = ?", userId);
}
async function ensureCurrentPeriod(userId) {
  const s = await ensureSettings(userId);
  const periods = await all(
    "SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date DESC, id DESC",
    userId
  );
  if (periods.length) return periods[0];
  const t = nowISO();
  await run(
    `INSERT INTO leave_policy_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
      yearly_units, yearly_date, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
    userId,
    s.start_date || todayISO(),
    s.accrual_type,
    s.monthly_units,
    s.monthly_day,
    s.yearly_units,
    s.yearly_date,
    t,
    t
  );
  return get("SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY id DESC LIMIT 1", userId);
}
function computeExpiry(basisDate, mode) {
  if (mode === "none") return null;
  const { y } = parts(basisDate);
  if (mode === "year_end") return iso(y, 12, 31);
  return addDays(addMonths(basisDate, 12), -1);
}
function periodDayForMonthly(p, settings) {
  const d = Number(p.monthly_day) || 0;
  if (d > 0) return Math.min(d, 28);
  const anchor = settings?.start_date || p.start_date;
  return Math.min(parts(anchor).d, 28);
}
function monthlyDueDate(p, settings, y, m) {
  const day = Math.min(periodDayForMonthly(p, settings), lastDayOfMonth(y, m));
  return iso(y, m, day);
}
function yearlyDueDate(p, y) {
  const [mm, dd] = String(p.yearly_date || "01-01").split("-").map(Number);
  const m = Math.min(Math.max(mm || 1, 1), 12);
  const d = Math.min(Math.max(dd || 1, 1), lastDayOfMonth(y, m));
  return iso(y, m, d);
}
function dueDatesForPeriod(p, settings, from, to) {
  const out = [];
  const rangeStart = maxDate(from, p.start_date);
  const rangeEnd = p.end_date ? minDate(to, p.end_date) : to;
  if (!rangeStart || !rangeEnd || diffDays(rangeStart, rangeEnd) < 0) return out;
  if (p.accrual_type === "monthly") {
    let { y, m } = parts(rangeStart);
    const endY = yearOf(rangeEnd);
    const endM = monthOf(rangeEnd);
    let guard = 0;
    while ((y < endY || y === endY && m <= endM) && guard++ < 600) {
      const due = monthlyDueDate(p, settings, y, m);
      if (diffDays(rangeStart, due) >= 0 && diffDays(due, rangeEnd) >= 0) {
        out.push({ date: due, key: `monthly:${y}-${String(m).padStart(2, "0")}`, units: p.monthly_units });
      }
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
  } else {
    for (let y = yearOf(rangeStart); y <= yearOf(rangeEnd) && y <= yearOf(rangeStart) + 60; y++) {
      const due = yearlyDueDate(p, y);
      if (diffDays(rangeStart, due) >= 0 && diffDays(due, rangeEnd) >= 0) {
        out.push({ date: due, key: `yearly:${y}`, units: p.yearly_units });
      }
    }
  }
  return out;
}
async function nextAccrualDate(userId, asOf = todayISO()) {
  const settings = await ensureSettings(userId);
  await ensureCurrentPeriod(userId);
  const periods = await all(
    "SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date ASC, id ASC",
    userId
  );
  const active = periods.filter((p) => diffDays(p.start_date, asOf) >= 0 || !p.end_date || diffDays(asOf, p.end_date) >= 0);
  const list = active.length ? active : periods.slice(-1);
  for (const p of list) {
    const horizon = addMonths(asOf, 26);
    const dues = dueDatesForPeriod(p, settings, addDays(asOf, 1), horizon);
    if (dues.length) {
      const next = dues[0];
      return {
        date: next.date,
        units: next.units,
        type: p.accrual_type,
        label: p.accrual_type === "monthly" ? `\uC6D4\uBCC4 ${toDays(next.units)}\uC77C \uC9C0\uAE09` : `\uC5F0\uCD08 \uC77C\uAD04 ${toDays(next.units)}\uC77C \uC9C0\uAE09`
      };
    }
  }
  return null;
}
function autoAccrualFloor(asOf = todayISO()) {
  return `${yearOf(asOf)}-01-01`;
}
async function runAutoAccrual(userId, asOf = todayISO(), opts = {}) {
  const { from = null, silent = false } = typeof opts === "string" ? { from: opts } : opts;
  const settings = await ensureSettings(userId);
  await ensureCurrentPeriod(userId);
  const floor = autoAccrualFloor(asOf);
  const periods = await all(
    "SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date ASC, id ASC",
    userId
  );
  const created = [];
  for (const p of periods) {
    const lower = from || maxDate(p.start_date, floor);
    const dues = dueDatesForPeriod(p, settings, lower, asOf);
    for (const d of dues) {
      const exists = await get("SELECT id FROM leave_ledger WHERE user_id = ? AND auto_key = ?", userId, d.key);
      if (exists) continue;
      const expires = computeExpiry(d.date, settings.expiry_mode);
      const reason = p.accrual_type === "monthly" ? "\uC6D4\uBCC4 \uC790\uB3D9 \uC9C0\uAE09" : "\uC5F0\uCD08 \uC77C\uAD04 \uC790\uB3D9 \uC9C0\uAE09";
      const id = await insertGrant(userId, {
        leave_type: "annual",
        source: "auto",
        auto_key: d.key,
        basis_date: d.date,
        amount_units: d.units,
        reason,
        expires_on: expires,
        memo: ""
      });
      if (id === null) continue;
      created.push({ id, ...d, expires_on: expires });
      if (!silent) {
        await notify(
          userId,
          p.accrual_type === "monthly" ? "accrual_monthly" : "accrual_yearly",
          p.accrual_type === "monthly" ? "\uC6D4\uBCC4 \uC5F0\uCC28\uAC00 \uC9C0\uAE09\uB410\uC5B4\uC694" : "\uC5F0\uCD08 \uC5F0\uCC28\uAC00 \uC9C0\uAE09\uB410\uC5B4\uC694",
          `${toDays(d.units)}\uC77C\uC774 \uC790\uB3D9\uC73C\uB85C \uC9C0\uAE09\uB418\uC5C8\uC2B5\uB2C8\uB2E4. (${d.date})`,
          `grant:${d.key}`
        );
      }
    }
  }
  if (created.length) await reallocateAll(userId);
  return created;
}
async function catchUpAccrual(userId, asOf = todayISO()) {
  return runAutoAccrual(userId, asOf);
}
async function insertGrant(userId, g) {
  const t = nowISO();
  let res;
  try {
    res = await run(
      `INSERT INTO leave_ledger (user_id, leave_type, source, auto_key, basis_date, amount_units, reason, expires_on,
        memo, work_date, work_hours, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId,
      g.leave_type,
      g.source || "manual",
      g.auto_key || null,
      g.basis_date,
      g.amount_units,
      g.reason || "",
      g.expires_on || null,
      g.memo || "",
      g.work_date || null,
      g.work_hours == null ? null : Number(g.work_hours),
      t,
      t
    );
  } catch (e) {
    if (String(e?.message || "").includes("UNIQUE")) return null;
    throw e;
  }
  const id = Number(res.lastInsertRowid);
  if (g.leave_type === "comp" || g.leave_type === "alt") {
    const table = g.leave_type === "comp" ? "compensatory_leaves" : "substitute_leaves";
    await run(
      `INSERT INTO ${table} (user_id, ledger_id, work_date, work_hours, amount_units, reason, expires_on, memo,
        created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId,
      id,
      g.work_date || g.basis_date,
      Number(g.work_hours || 0),
      g.amount_units,
      g.reason || "",
      g.expires_on || null,
      g.memo || "",
      t,
      t
    );
  }
  return id;
}
function grantSort(a, b) {
  const ae = a.expires_on || "9999-12-31";
  const be = b.expires_on || "9999-12-31";
  if (ae !== be) return ae < be ? -1 : 1;
  if (a.basis_date !== b.basis_date) return a.basis_date < b.basis_date ? -1 : 1;
  return a.id - b.id;
}
function allocateOneUsage(usage, grants, allocatedByGrant) {
  const out = [];
  if (!usage.units) return out;
  let remainingNeed = usage.units;
  const usable = grants.filter((g) => {
    const avail = g.amount_units - (allocatedByGrant.get(g.id) || 0);
    if (avail <= 0) return false;
    if (g.expires_on && diffDays(usage.start_date, g.expires_on) < 0) return false;
    return true;
  }).sort(grantSort);
  const pool = usage.ledger_id ? grants.filter((g) => g.id === usage.ledger_id) : usage.allocation_mode === "auto" ? usable : usable.filter((g) => g.leave_type === usage.leave_type);
  for (const g of pool) {
    if (remainingNeed <= 0) break;
    const avail = g.amount_units - (allocatedByGrant.get(g.id) || 0);
    if (avail <= 0) continue;
    const take = Math.min(avail, remainingNeed);
    out.push({ grant_id: g.id, units: take });
    allocatedByGrant.set(g.id, (allocatedByGrant.get(g.id) || 0) + take);
    remainingNeed -= take;
  }
  if (remainingNeed > 0) {
    const fallback = pool[0] || grants.filter((g) => g.leave_type === usage.leave_type).sort(grantSort)[0];
    if (fallback) {
      out.push({ grant_id: fallback.id, units: remainingNeed });
      allocatedByGrant.set(fallback.id, (allocatedByGrant.get(fallback.id) || 0) + remainingNeed);
      remainingNeed = 0;
    }
  }
  return out;
}
async function reallocateAll(userId) {
  const grants = await all("SELECT * FROM leave_ledger WHERE user_id = ? ORDER BY basis_date ASC, id ASC", userId);
  const usages = await all(
    "SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 ORDER BY start_date ASC, id ASC",
    userId
  );
  await run("DELETE FROM leave_allocations WHERE usage_id IN (SELECT id FROM leave_usage WHERE user_id = ?)", userId);
  const allocatedByGrant = /* @__PURE__ */ new Map();
  const rows = [];
  const t = nowISO();
  for (const u of usages) {
    const plan = allocateOneUsage(u, grants, allocatedByGrant);
    for (const p of plan) rows.push([u.id, p.grant_id, p.units, t]);
  }
  const CHUNK = 40;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const placeholders = slice.map(() => "(?, ?, ?, ?)").join(", ");
    await run(
      `INSERT INTO leave_allocations (usage_id, ledger_id, units, created_at) VALUES ${placeholders}`,
      ...slice.flat()
    );
  }
  return computeBalances(userId);
}
async function computeBalances(userId, asOf = todayISO()) {
  const grants = await all("SELECT * FROM leave_ledger WHERE user_id = ?", userId);
  const allocs = await all(
    `SELECT a.ledger_id, a.units, u.leave_type AS usage_type, u.id AS usage_id
     FROM leave_allocations a JOIN leave_usage u ON u.id = a.usage_id WHERE u.user_id = ?`,
    userId
  );
  const usages = await all("SELECT * FROM leave_usage WHERE user_id = ?", userId);
  const allocated = /* @__PURE__ */ new Map();
  for (const a of allocs) allocated.set(a.ledger_id, (allocated.get(a.ledger_id) || 0) + a.units);
  const byType = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0]));
  const expiredByType = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0]));
  const grantedByType = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0]));
  const usageByType = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0]));
  const grantDetails = [];
  for (const g of grants) {
    const used = allocated.get(g.id) || 0;
    const available = g.amount_units - used;
    const expired = g.expires_on ? diffDays(g.expires_on, asOf) > 0 : false;
    grantedByType[g.leave_type] += Math.max(g.amount_units, 0);
    if (expired) {
      if (available > 0) expiredByType[g.leave_type] += available;
    } else {
      byType[g.leave_type] += available;
    }
    grantDetails.push({ ...g, used_units: used, available_units: available, expired });
  }
  const allocSumByUsage = /* @__PURE__ */ new Map();
  for (const a of allocs) allocSumByUsage.set(a.usage_id, (allocSumByUsage.get(a.usage_id) || 0) + a.units);
  let unallocated = 0;
  for (const u of usages) {
    const s = allocSumByUsage.get(u.id) || 0;
    if (s < u.units && !u.is_summary) {
      const left = u.units - s;
      const t = LEAVE_TYPES.includes(u.leave_type) ? u.leave_type : "annual";
      byType[t] -= left;
      usageByType[t] += left;
      unallocated += left;
    }
  }
  for (const a of allocs) {
    const t = a.usage_type;
    if (LEAVE_TYPES.includes(t)) usageByType[t] += a.units;
  }
  const y = yearOf(asOf);
  const yearGrants = grants.filter((g) => yearOf(g.basis_date) === y);
  const grantedThisYear = yearGrants.reduce((s, g) => s + Math.max(g.amount_units, 0), 0);
  const grantedThisYearByType = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0]));
  for (const g of yearGrants) if (LEAVE_TYPES.includes(g.leave_type)) grantedThisYearByType[g.leave_type] += Math.max(g.amount_units, 0);
  const grantedThisYearAnnual = grantedThisYearByType.annual;
  const yearUsages = usages.filter((u) => yearOf(u.start_date) === y);
  const usedThisYear = yearUsages.reduce((s, u) => s + u.units, 0);
  const usedThisYearAnnual = yearUsages.reduce((s, u) => s + (u.leave_type === "annual" ? u.units : 0), 0);
  const total = LEAVE_TYPES.reduce((s, t) => s + byType[t], 0);
  const expiredTotal = LEAVE_TYPES.reduce((s, t) => s + expiredByType[t], 0);
  const expiringSoon = grantDetails.filter((g) => !g.expired && g.expires_on && g.available_units > 0 && diffDays(asOf, g.expires_on) <= 60 && diffDays(asOf, g.expires_on) >= 0).sort((a, b) => a.expires_on < b.expires_on ? -1 : 1);
  return {
    asOf,
    byType,
    total,
    grantedByType,
    usageByType,
    grantedThisYear,
    grantedThisYearAnnual,
    grantedThisYearByType,
    usedThisYear,
    usedThisYearAnnual,
    expiredByType,
    expiredTotal,
    expiringSoon,
    grants: grantDetails,
    unallocated
  };
}
function computeUsageDates({ start_date, end_date, kind, holidayMap, excludeHolidays }) {
  const start = start_date;
  const end = end_date || start_date;
  const dates = eachDate(start, end);
  const result = {
    total_days: dates.length,
    weekend_dates: [],
    holiday_dates: [],
    working_dates: [],
    units: 0,
    excluded_weekend: 0,
    excluded_holiday: 0,
    empty_reason: ""
  };
  if (!dates.length) {
    result.empty_reason = "\uC62C\uBC14\uB978 \uAE30\uAC04\uC744 \uC120\uD0DD\uD574\uC8FC\uC138\uC694.";
    return result;
  }
  for (const d of dates) {
    if (isWeekend(d)) {
      result.weekend_dates.push(d);
      continue;
    }
    if (excludeHolidays && holidayMap && holidayMap.has(d)) {
      result.holiday_dates.push(d);
      continue;
    }
    result.working_dates.push(d);
  }
  result.excluded_weekend = result.weekend_dates.length;
  result.excluded_holiday = result.holiday_dates.length;
  if (!result.working_dates.length) {
    result.empty_reason = result.holiday_dates.length ? "\uC120\uD0DD\uD55C \uAE30\uAC04\uC774 \uC8FC\uB9D0\uACFC \uACF5\uD734\uC77C\uBFD0\uC774\uB77C \uCC28\uAC10\uB418\uB294 \uD734\uAC00\uAC00 \uC5C6\uC5B4\uC694." : "\uC120\uD0DD\uD55C \uAE30\uAC04\uC774 \uC8FC\uB9D0\uBFD0\uC774\uB77C \uCC28\uAC10\uB418\uB294 \uD734\uAC00\uAC00 \uC5C6\uC5B4\uC694.";
    result.units = 0;
    return result;
  }
  if (kind === "half" || kind === "quarter") {
    result.working_dates = [result.working_dates[0]];
    result.units = kindToUnits(kind);
  } else {
    result.units = result.working_dates.length * UNITS_PER_DAY;
  }
  return result;
}
async function planUsage(userId, { units, leave_type, mode, start_date = null }) {
  const grants = await all("SELECT * FROM leave_ledger WHERE user_id = ?", userId);
  const allocs = await all(
    `SELECT a.ledger_id, a.units FROM leave_allocations a JOIN leave_usage u ON u.id = a.usage_id WHERE u.user_id = ?`,
    userId
  );
  const allocated = /* @__PURE__ */ new Map();
  for (const a of allocs) allocated.set(a.ledger_id, (allocated.get(a.ledger_id) || 0) + a.units);
  const today = todayISO();
  const at = start_date || today;
  const candidates = grants.map((g) => ({ ...g, available: g.amount_units - (allocated.get(g.id) || 0) })).filter((g) => g.available > 0 && !(g.expires_on && diffDays(g.expires_on, at) > 0)).sort(grantSort);
  const pool = mode === "auto" ? candidates : candidates.filter((g) => g.leave_type === leave_type);
  const byType = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0]));
  const detail = [];
  let need = units;
  for (const g of pool) {
    if (need <= 0) break;
    const take = Math.min(g.available, need);
    byType[g.leave_type] += take;
    detail.push({ grant_id: g.id, leave_type: g.leave_type, units: take, expires_on: g.expires_on, basis_date: g.basis_date });
    need -= take;
  }
  if (need > 0) {
    byType[leave_type] += need;
    detail.push({ grant_id: null, leave_type, units: need, expires_on: null, basis_date: null, shortfall: true });
  }
  const balances = await computeBalances(userId, at);
  const after = Object.fromEntries(LEAVE_TYPES.map((t) => [t, balances.byType[t] - byType[t]]));
  return {
    mode,
    byType,
    detail,
    shortfall: Math.max(0, need),
    before: balances.byType,
    after,
    totalBefore: balances.total,
    totalAfter: balances.total - units,
    negative: after.annual < 0 || LEAVE_TYPES.some((t) => after[t] < 0)
  };
}
async function yearGrantedUnits(userId, year) {
  const rows = await all(
    "SELECT amount_units FROM leave_ledger WHERE user_id = ? AND leave_type = 'annual' AND substr(basis_date,1,4) = ?",
    userId,
    String(year)
  );
  return rows.reduce((s, r) => s + r.amount_units, 0);
}
async function previewAccrualChange(userId, input) {
  const s = await ensureSettings(userId);
  const asOf = todayISO();
  const year = yearOf(asOf);
  const toType = input.to_type;
  const effective = input.effective_date;
  const handling = input.handling || "keep";
  const currentType = s.accrual_type;
  const monthlyUnits = Number(input.monthly_units ?? s.monthly_units);
  const yearlyUnits = Number(input.yearly_units ?? s.yearly_units);
  const yearlyDate = input.yearly_date ?? s.yearly_date;
  const monthlyDay = Number(input.monthly_day ?? s.monthly_day);
  const granted = await yearGrantedUnits(userId, year);
  const balances = await computeBalances(userId);
  const used = balances.usedThisYearAnnual;
  let target;
  if (toType === "yearly") {
    const p = { accrual_type: "yearly", yearly_date: yearlyDate, start_date: `${year}-01-01` };
    const due = yearlyDueDate(p, year);
    target = diffDays(due, effective) >= 0 ? yearlyUnits : 0;
  } else {
    const p = { accrual_type: "monthly", monthly_day: monthlyDay, start_date: `${year}-01-01` };
    let count = 0;
    for (let m = 1; m <= 12; m++) {
      const due = monthlyDueDate(p, s, year, m);
      if (diffDays(due, effective) >= 0) count += 1;
    }
    target = count * monthlyUnits;
  }
  if (toType === currentType) target = granted;
  let adjust = 0;
  if (handling === "auto") adjust = target - granted;
  else if (handling === "manual") adjust = Number(input.adjust_units || 0);
  const balanceBefore = balances.total;
  const balanceAfter = balanceBefore + adjust;
  const annualAfter = balances.byType.annual + adjust;
  return {
    current_type: currentType,
    to_type: toType,
    effective_date: effective,
    granted_this_year: granted,
    used_this_year: used,
    target_units: target,
    adjust_units: adjust,
    handling,
    balance_before: balanceBefore,
    balance_after: balanceAfter,
    annual_after: annualAfter,
    negative: balanceAfter < 0 || annualAfter < 0,
    allow_negative: !!s.allow_negative,
    monthly_units: monthlyUnits,
    yearly_units: yearlyUnits,
    yearly_date: yearlyDate,
    monthly_day: monthlyDay
  };
}
async function applyAccrualChange(userId, input) {
  const preview = await previewAccrualChange(userId, input);
  if (preview.negative && !preview.allow_negative && !input.force) {
    const err = new Error("\uBCC0\uACBD \uD6C4 \uC794\uC5EC \uC5F0\uCC28\uAC00 \uC74C\uC218\uAC00 \uB429\uB2C8\uB2E4. \uB9C8\uC774\uB108\uC2A4 \uC5F0\uCC28\uB97C \uD5C8\uC6A9\uD558\uAC70\uB098 \uC870\uC815 \uC218\uB7C9\uC744 \uBCC0\uACBD\uD574\uC8FC\uC138\uC694.");
    err.status = 400;
    err.code = "NEGATIVE_NOT_ALLOWED";
    err.preview = preview;
    throw err;
  }
  const s = await ensureSettings(userId);
  const effective = input.effective_date;
  const t = nowISO();
  const changeId = await tx(async () => {
    await run(
      "UPDATE leave_policy_periods SET end_date = ?, updated_at = ? WHERE user_id = ? AND (end_date IS NULL OR end_date >= ?)",
      addDays(effective, -1),
      t,
      userId,
      effective
    );
    await run(
      `INSERT INTO leave_policy_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
        yearly_units, yearly_date, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      userId,
      effective,
      input.to_type,
      preview.monthly_units,
      preview.monthly_day,
      preview.yearly_units,
      preview.yearly_date,
      t,
      t
    );
    await run(
      `UPDATE leave_policies SET accrual_type = ?, monthly_units = ?, monthly_day = ?, yearly_units = ?,
        yearly_date = ?, updated_at = ? WHERE user_id = ?`,
      input.to_type,
      preview.monthly_units,
      preview.monthly_day,
      preview.yearly_units,
      preview.yearly_date,
      t,
      userId
    );
    if (preview.adjust_units !== 0) {
      await run(
        `INSERT INTO leave_ledger (user_id, leave_type, source, auto_key, basis_date, amount_units, reason, expires_on,
          memo, created_at, updated_at)
         VALUES (?, 'annual', 'change', NULL, ?, ?, ?, ?, ?, ?, ?)`,
        userId,
        effective,
        preview.adjust_units,
        preview.adjust_units > 0 ? "\uC9C0\uAE09 \uBC29\uC2DD \uBCC0\uACBD \uC790\uB3D9 \uC870\uC815(\uCD94\uAC00 \uC9C0\uAE09)" : "\uC9C0\uAE09 \uBC29\uC2DD \uBCC0\uACBD \uC790\uB3D9 \uC870\uC815(\uCC28\uAC10)",
        computeExpiry(effective, s.expiry_mode),
        input.reason || "",
        t,
        t
      );
    }
    const res = await run(
      `INSERT INTO leave_policy_history (user_id, from_type, to_type, effective_date, handling, granted_before,
        used_before, adjust_units, balance_before, balance_after, reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId,
      preview.current_type,
      input.to_type,
      effective,
      input.handling || "keep",
      preview.granted_this_year,
      preview.used_this_year,
      preview.adjust_units,
      preview.balance_before,
      preview.balance_after,
      input.reason || input.memo || "",
      t,
      t
    );
    return Number(res.lastInsertRowid);
  });
  await reallocateAll(userId);
  await notify(
    userId,
    "accrual_change",
    "\uC5F0\uCC28 \uC9C0\uAE09 \uBC29\uC2DD\uC774 \uBCC0\uACBD\uB410\uC5B4\uC694",
    `${preview.current_type === "monthly" ? "\uC6D4\uBCC4 \uC9C0\uAE09" : "\uC5F0\uCD08 \uC77C\uAD04 \uC9C0\uAE09"} \u2192 ${input.to_type === "monthly" ? "\uC6D4\uBCC4 \uC9C0\uAE09" : "\uC5F0\uCD08 \uC77C\uAD04 \uC9C0\uAE09"} (${effective} \uC801\uC6A9)`,
    `change:${changeId}`
  );
  return { changeId, preview };
}
async function createUsage(userId, input) {
  const s = await ensureSettings(userId);
  const holidayMap = await getHolidayMapCached();
  const computed = computeUsageDates({
    start_date: input.start_date,
    end_date: input.end_date || input.start_date,
    kind: input.kind || "day",
    holidayMap,
    excludeHolidays: s.exclude_holidays
  });
  if (computed.units === 0) {
    const err = new Error(computed.empty_reason || "\uCC28\uAC10\uD560 \uD734\uAC00\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4.");
    err.status = 400;
    err.code = "NO_WORKING_DAYS";
    err.computed = computed;
    throw err;
  }
  const plan = await planUsage(userId, {
    units: computed.units,
    leave_type: input.leave_type,
    mode: input.allocation_mode || "manual",
    start_date: input.start_date
  });
  if (plan.negative && !s.allow_negative && !input.force) {
    const err = new Error("\uC794\uC5EC \uD734\uAC00\uBCF4\uB2E4 \uB9CE\uC774 \uC0AC\uC6A9\uD558\uB824\uACE0 \uD569\uB2C8\uB2E4. \uB9C8\uC774\uB108\uC2A4 \uC5F0\uCC28\uB97C \uD5C8\uC6A9\uD558\uAC70\uB098 \uB2E4\uB978 \uC885\uB958\uB97C \uC120\uD0DD\uD574\uC8FC\uC138\uC694.");
    err.status = 400;
    err.code = "INSUFFICIENT";
    err.plan = plan;
    throw err;
  }
  const t = nowISO();
  const res = await run(
    `INSERT INTO leave_usage (user_id, start_date, end_date, kind, time_slot, units, leave_type, allocation_mode,
      reason, memo, share_calendar, working_dates, excluded_weekend, excluded_holiday, is_summary, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    userId,
    input.start_date,
    input.end_date || input.start_date,
    input.kind || "day",
    input.time_slot || null,
    computed.units,
    input.allocation_mode === "auto" ? "annual" : input.leave_type,
    input.allocation_mode || "manual",
    input.reason || "",
    input.memo || "",
    input.share_calendar === false ? 0 : 1,
    JSON.stringify(computed.working_dates),
    computed.excluded_weekend,
    computed.excluded_holiday,
    t,
    t
  );
  const usageId = Number(res.lastInsertRowid);
  if (input.allocation_mode === "auto") {
    const primary = LEAVE_TYPES.find((lt) => plan.byType[lt] > 0) || "annual";
    await run("UPDATE leave_usage SET leave_type = ? WHERE id = ?", primary, usageId);
  }
  await reallocateAll(userId);
  await notifySameDayFriends(userId, computed.working_dates);
  return { usageId, computed, plan };
}
async function getHolidayMapCached() {
  const rows = await all("SELECT date, name FROM holidays");
  const map = /* @__PURE__ */ new Map();
  for (const r of rows) map.set(r.date, r.name);
  return map;
}
async function notifySameDayFriends(userId, dates) {
  if (!dates.length) return;
  const rows = await all(
    `SELECT DISTINCT f.user_high AS friend_id FROM friendships f WHERE f.user_low = ? AND f.status='accepted'
     UNION SELECT DISTINCT f.user_low AS friend_id FROM friendships f WHERE f.user_high = ? AND f.status='accepted'`,
    userId,
    userId
  );
  const me = await get("SELECT nickname FROM users WHERE id = ?", userId);
  for (const r of rows) {
    const settingsRow = await get(
      "SELECT * FROM sharing_permissions WHERE owner_id = ? AND friend_id = ?",
      userId,
      r.friend_id
    );
    if (!settingsRow || !settingsRow.show_schedule) continue;
    const blocked = await get("SELECT 1 AS x FROM blocks WHERE blocker_id = ? AND blocked_id = ?", r.friend_id, userId);
    if (blocked) continue;
    for (const d of dates) {
      const found = await get(
        `SELECT u.id FROM leave_usage u WHERE u.user_id = ? AND u.share_calendar = 1 AND u.working_dates LIKE ? LIMIT 1`,
        r.friend_id,
        `%${d}%`
      );
      if (found) {
        await notify(
          r.friend_id,
          "friend_same_day",
          "\uD568\uAED8 \uC26C\uB294 \uB0A0\uC774 \uC0DD\uACBC\uC5B4\uC694!",
          `${me?.nickname || "\uCE5C\uAD6C"}\uB2D8\uACFC ${d}\uC5D0 \uB458 \uB2E4 \uD734\uAC00\uC608\uC694.`,
          `sameday:${userId}:${d}:${r.friend_id}`
        );
      }
    }
  }
}

// src/lib/crypto.js
var ITERATIONS = 1e5;
var KEY_BITS = 256;
var SALT_BYTES = 16;
var enc = new TextEncoder();
function toHex(bytes) {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}
function fromHex(hex) {
  const clean = String(hex || "");
  if (clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function toBase64Url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
var subtle = () => globalThis.crypto.subtle;
async function pbkdf2(password, salt, iterations) {
  const key = await subtle().importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle().deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    KEY_BITS
  );
  return new Uint8Array(bits);
}
async function hashPassword(password) {
  const salt = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  const hash = await pbkdf2(String(password), salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${toHex(salt)}$${toHex(hash)}`;
}
function safeEqualHex(a, b) {
  const x = String(a);
  const y = String(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
async function verifyPassword(password, stored) {
  if (!stored) return false;
  const parts2 = String(stored).split("$");
  if (parts2.length !== 4 || parts2[0] !== "pbkdf2") return false;
  const iterations = Number(parts2[1]);
  if (!Number.isFinite(iterations) || iterations < 1e3 || iterations > 1e5) return false;
  const salt = fromHex(parts2[2]);
  if (!salt.length) return false;
  const hash = await pbkdf2(String(password), salt, iterations);
  return safeEqualHex(toHex(hash), parts2[3]);
}
function randomToken(bytes = 24) {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return toBase64Url(buf);
}
function randomCode(len = 6) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const buf = new Uint8Array(len);
  globalThis.crypto.getRandomValues(buf);
  let out = "";
  for (let i = 0; i < len; i++) out += alphabet[buf[i] % alphabet.length];
  return out;
}

// src/lib/auth.js
var SESSION_DAYS = 30;
async function createSession(userId) {
  const token = randomToken(32);
  const now = /* @__PURE__ */ new Date();
  const exp = new Date(now.getTime() + SESSION_DAYS * 864e5).toISOString();
  await run(
    "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    token,
    userId,
    now.toISOString(),
    exp
  );
  return token;
}
async function getUserBySession(token) {
  if (!token) return null;
  const row = await get("SELECT * FROM sessions WHERE token = ?", token);
  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now()) {
    await run("DELETE FROM sessions WHERE token = ?", token);
    return null;
  }
  return get("SELECT * FROM users WHERE id = ?", row.user_id);
}
async function destroySession(token) {
  if (token) await run("DELETE FROM sessions WHERE token = ?", token);
}
async function findUserByEmail(email) {
  return get("SELECT * FROM users WHERE lower(email) = lower(?)", String(email || "").trim());
}
async function createUser({ email, password, nickname, avatar }) {
  const t = nowISO();
  const res = await run(
    "INSERT INTO users (email, password_hash, nickname, avatar, onboarded, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)",
    String(email).trim().toLowerCase(),
    await hashPassword(password),
    nickname,
    avatar || "\u{1F331}",
    t,
    t
  );
  return Number(res.lastInsertRowid);
}
async function checkPassword(user, password) {
  return verifyPassword(password, user.password_hash);
}
async function setPassword(userId, password) {
  await run("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", await hashPassword(password), nowISO(), userId);
}
function publicUser(u) {
  if (!u) return null;
  return { id: u.id, email: u.email, nickname: u.nickname, avatar: u.avatar, onboarded: !!u.onboarded };
}

// src/lib/social.js
var SHARE_FIELDS = [
  { key: "show_total", label: "\uCD1D\uC794\uC5EC \uD734\uAC00", def: 1 },
  { key: "show_by_type", label: "\uD734\uAC00 \uC885\uB958\uBCC4 \uC794\uC5EC \uC218\uB7C9", def: 0 },
  { key: "show_used_this_year", label: "\uC62C\uD574 \uC0AC\uC6A9\uD55C \uD734\uAC00", def: 0 },
  { key: "show_next_vacation", label: "\uB2E4\uC74C \uD734\uAC00 \uB0A0\uC9DC", def: 1 },
  { key: "show_schedule", label: "\uC804\uCCB4 \uD734\uAC00 \uC77C\uC815", def: 1 },
  { key: "show_leave_type", label: "\uD734\uAC00 \uC885\uB958", def: 0 },
  { key: "show_reason", label: "\uD734\uAC00 \uC0AC\uC720", def: 0 },
  { key: "show_past", label: "\uACFC\uAC70 \uD734\uAC00 \uC0AC\uC6A9 \uB0B4\uC5ED", def: 0 }
];
var DEFAULT_SHARE = Object.fromEntries(SHARE_FIELDS.map((f) => [f.key, f.def]));
async function getShare(ownerId, friendId) {
  const row = await get(
    "SELECT * FROM sharing_permissions WHERE owner_id = ? AND friend_id = ?",
    ownerId,
    friendId
  );
  if (!row) return { ...DEFAULT_SHARE, owner_id: ownerId, friend_id: friendId };
  return { ...DEFAULT_SHARE, ...row };
}
async function setShare(ownerId, friendId, patch) {
  const base = await getShare(ownerId, friendId);
  const next = { ...base };
  for (const f of SHARE_FIELDS) {
    if (patch[f.key] !== void 0) next[f.key] = patch[f.key] ? 1 : 0;
  }
  const t = nowISO();
  await run(
    `INSERT INTO sharing_permissions (owner_id, friend_id, show_total, show_by_type, show_used_this_year,
      show_next_vacation, show_schedule, show_leave_type, show_reason, show_past, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, friend_id) DO UPDATE SET
       show_total = excluded.show_total,
       show_by_type = excluded.show_by_type,
       show_used_this_year = excluded.show_used_this_year,
       show_next_vacation = excluded.show_next_vacation,
       show_schedule = excluded.show_schedule,
       show_leave_type = excluded.show_leave_type,
       show_reason = excluded.show_reason,
       show_past = excluded.show_past,
       updated_at = excluded.updated_at`,
    ownerId,
    friendId,
    next.show_total,
    next.show_by_type,
    next.show_used_this_year,
    next.show_next_vacation,
    next.show_schedule,
    next.show_leave_type,
    next.show_reason,
    next.show_past,
    t,
    t
  );
  return getShare(ownerId, friendId);
}
function pair(a, b) {
  return a < b ? [a, b] : [b, a];
}
async function areFriends(a, b) {
  const [lo, hi] = pair(a, b);
  const row = await get(
    "SELECT 1 AS ok FROM friendships WHERE user_low = ? AND user_high = ? AND status = 'accepted'",
    lo,
    hi
  );
  return !!row;
}
async function isBlocked(blockerId, targetId) {
  return !!await get("SELECT 1 AS ok FROM blocks WHERE blocker_id = ? AND blocked_id = ?", blockerId, targetId);
}
async function blockedEither(a, b) {
  return await isBlocked(a, b) || await isBlocked(b, a);
}
async function friendIds(userId) {
  const rows = await all(
    `SELECT CASE WHEN user_low = ? THEN user_high ELSE user_low END AS fid
     FROM friendships WHERE (user_low = ? OR user_high = ?) AND status = 'accepted'`,
    userId,
    userId,
    userId
  );
  const out = [];
  for (const r of rows) {
    if (!await blockedEither(userId, r.fid)) out.push(r.fid);
  }
  return out;
}
async function makeFriends(a, b, requestedBy) {
  const [lo, hi] = pair(a, b);
  const t = nowISO();
  await run(
    `INSERT INTO friendships (user_low, user_high, status, requested_by, created_at, updated_at)
     VALUES (?, ?, 'accepted', ?, ?, ?)
     ON CONFLICT(user_low, user_high) DO UPDATE SET status = 'accepted', updated_at = excluded.updated_at`,
    lo,
    hi,
    requestedBy,
    t,
    t
  );
  if (!await get("SELECT 1 AS x FROM sharing_permissions WHERE owner_id = ? AND friend_id = ?", a, b)) {
    await setShare(a, b, DEFAULT_SHARE);
  }
  if (!await get("SELECT 1 AS x FROM sharing_permissions WHERE owner_id = ? AND friend_id = ?", b, a)) {
    await setShare(b, a, DEFAULT_SHARE);
  }
  await run(
    `UPDATE friend_requests SET status = 'accepted', responded_at = ?
     WHERE status = 'pending' AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))`,
    t,
    a,
    b,
    b,
    a
  );
}
async function removeFriend(a, b) {
  const [lo, hi] = pair(a, b);
  await run("DELETE FROM friendships WHERE user_low = ? AND user_high = ?", lo, hi);
  await run(
    "DELETE FROM sharing_permissions WHERE (owner_id = ? AND friend_id = ?) OR (owner_id = ? AND friend_id = ?)",
    a,
    b,
    b,
    a
  );
}
async function createInvite(userId, { expires_in_days = 7 } = {}) {
  let code = randomCode(6);
  let guard = 0;
  while (await get("SELECT 1 AS x FROM friend_invites WHERE code = ?", code) && guard++ < 20) {
    code = randomCode(6);
  }
  const token = randomToken(18);
  const expires = expires_in_days ? addDays(todayISO(), Number(expires_in_days)) : null;
  const res = await run(
    "INSERT INTO friend_invites (user_id, code, token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
    userId,
    code,
    token,
    expires,
    nowISO()
  );
  return get("SELECT * FROM friend_invites WHERE id = ?", Number(res.lastInsertRowid));
}
function inviteStatus(inv, asOf = todayISO()) {
  if (inv.revoked_at) return "revoked";
  if (inv.used_at) return "used";
  if (inv.expires_at && diffDays(inv.expires_at, asOf) > 0) return "expired";
  return "active";
}
async function revokeInvite(userId, inviteId) {
  const inv = await get("SELECT * FROM friend_invites WHERE id = ? AND user_id = ?", inviteId, userId);
  if (!inv) return false;
  await run("UPDATE friend_invites SET revoked_at = ? WHERE id = ?", nowISO(), inviteId);
  return true;
}
async function resolveInvite({ token, code }) {
  const inv = token ? await get("SELECT * FROM friend_invites WHERE token = ?", token) : code ? await get("SELECT * FROM friend_invites WHERE upper(code) = upper(?)", code) : null;
  if (!inv) return { ok: false, reason: "not_found" };
  const status = inviteStatus(inv);
  const owner = await get("SELECT id, nickname, avatar FROM users WHERE id = ?", inv.user_id);
  return { ok: status === "active", status, invite: inv, owner };
}
async function acceptInvite(userId, { token, code }) {
  const r = await resolveInvite({ token, code });
  if (!r.ok) {
    const err = new Error(
      r.status === "expired" ? "\uB9CC\uB8CC\uB41C \uCD08\uB300\uC785\uB2C8\uB2E4." : r.status === "used" ? "\uC774\uBBF8 \uC0AC\uC6A9\uB41C \uCD08\uB300\uC785\uB2C8\uB2E4." : r.status === "revoked" ? "\uCDE8\uC18C\uB41C \uCD08\uB300\uC785\uB2C8\uB2E4." : "\uC874\uC7AC\uD558\uC9C0 \uC54A\uB294 \uCD08\uB300\uC785\uB2C8\uB2E4."
    );
    err.status = 400;
    err.code = r.status || "INVITE_INVALID";
    throw err;
  }
  const owner = r.owner;
  if (owner.id === userId) {
    const err = new Error("\uC790\uC2E0\uC774 \uB9CC\uB4E0 \uCD08\uB300\uB294 \uC218\uB77D\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
    err.status = 400;
    err.code = "SELF_INVITE";
    throw err;
  }
  if (await blockedEither(owner.id, userId)) {
    const err = new Error("\uCC28\uB2E8\uB41C \uC0AC\uC6A9\uC790\uC640\uB294 \uCE5C\uAD6C\uAC00 \uB420 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
    err.status = 403;
    err.code = "BLOCKED";
    throw err;
  }
  const inv = r.invite;
  await tx(async () => {
    await run("UPDATE friend_invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL", nowISO(), userId, inv.id);
    await makeFriends(owner.id, userId, owner.id);
    await run(
      `INSERT INTO friend_requests (from_user, to_user, invite_id, status, created_at, responded_at)
       VALUES (?, ?, ?, 'accepted', ?, ?)`,
      owner.id,
      userId,
      inv.id,
      nowISO(),
      nowISO()
    );
  });
  const me = await get("SELECT nickname FROM users WHERE id = ?", userId);
  await notify(userId, "friend_accepted", "\uCE5C\uAD6C\uAC00 \uC5F0\uACB0\uB410\uC5B4\uC694", `${owner.nickname}\uB2D8\uACFC \uCE5C\uAD6C\uAC00 \uB418\uC5C8\uC2B5\uB2C8\uB2E4.`, `friend:${owner.id}:${userId}`);
  await notify(owner.id, "friend_accepted", "\uCE5C\uAD6C \uC694\uCCAD\uC774 \uC218\uB77D\uB410\uC5B4\uC694", `${me?.nickname}\uB2D8\uC774 \uCD08\uB300\uB97C \uC218\uB77D\uD588\uC2B5\uB2C8\uB2E4.`, `friend:${userId}:${owner.id}`);
  return owner;
}
async function blockUser(userId, targetId) {
  await run(
    "INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)",
    userId,
    targetId,
    nowISO()
  );
  await removeFriend(userId, targetId);
  await run(
    `UPDATE friend_requests SET status = 'canceled', responded_at = ?
     WHERE status = 'pending' AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))`,
    nowISO(),
    userId,
    targetId,
    targetId,
    userId
  );
}
async function unblockUser(userId, targetId) {
  await run("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?", userId, targetId);
}
async function friendView(viewerId, ownerId, asOf = todayISO()) {
  if (!await areFriends(viewerId, ownerId)) return null;
  if (await blockedEither(viewerId, ownerId)) return null;
  const owner = await get("SELECT id, nickname, avatar FROM users WHERE id = ?", ownerId);
  if (!owner) return null;
  const share = await getShare(ownerId, viewerId);
  const balances = await computeBalances(ownerId, asOf);
  const usages = await all(
    `SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 AND share_calendar = 1 AND start_date >= ? ORDER BY start_date ASC`,
    ownerId,
    addDays(asOf, -400)
  );
  const allUsages = await all(
    "SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 ORDER BY start_date ASC",
    ownerId
  );
  const nextVacation = allUsages.find((u) => diffDays(u.end_date, asOf) <= 0) || null;
  const view = {
    id: owner.id,
    nickname: owner.nickname,
    avatar: owner.avatar,
    share,
    total: share.show_total ? balances.total : null,
    byType: share.show_by_type ? balances.byType : null,
    used_this_year: share.show_used_this_year ? balances.usedThisYear : null,
    next_vacation: share.show_next_vacation && nextVacation ? {
      start_date: nextVacation.start_date,
      end_date: nextVacation.end_date,
      units: nextVacation.units,
      leave_type: share.show_leave_type ? nextVacation.leave_type : null,
      reason: share.show_reason ? nextVacation.reason : null
      // 메모는 어떤 경우에도 공유하지 않는다
    } : null,
    schedules: []
  };
  if (share.show_schedule) {
    view.schedules = usages.filter((u) => share.show_past || diffDays(asOf, u.end_date) >= 0).map((u) => {
      let working = [];
      try {
        working = JSON.parse(u.working_dates);
      } catch {
        working = [];
      }
      return {
        id: u.id,
        start_date: u.start_date,
        end_date: u.end_date,
        working_dates: working,
        units: u.units,
        kind: u.kind,
        leave_type: share.show_leave_type ? u.leave_type : null,
        reason: share.show_reason ? u.reason : null
      };
    });
  }
  return view;
}
async function sharedCalendar(userId, friendIdList, month) {
  const [y, m] = month.split("-").map(Number);
  const start = `${month}-01`;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${month}-${String(daysInMonth).padStart(2, "0")}`;
  const mine = [];
  const myUsages = await all("SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0", userId);
  for (const u of myUsages) {
    let working = [];
    try {
      working = JSON.parse(u.working_dates);
    } catch {
      working = [];
    }
    for (const d of working) {
      if (d >= start && d <= end) {
        mine.push({ date: d, leave_type: u.leave_type, units: u.units, kind: u.kind, reason: u.reason, usage_id: u.id });
      }
    }
  }
  const friends = [];
  for (const fid of friendIdList) {
    const fv = await friendView(userId, fid);
    if (!fv) continue;
    const entries = [];
    for (const s of fv.schedules) {
      for (const d of s.working_dates || []) {
        if (d >= start && d <= end) {
          entries.push({ date: d, leave_type: s.leave_type, units: s.units, kind: s.kind, reason: s.reason, usage_id: s.id });
        }
      }
    }
    friends.push({ id: fv.id, nickname: fv.nickname, avatar: fv.avatar, entries });
  }
  const myDates = new Set(mine.map((e) => e.date));
  const together = [];
  for (const f of friends) {
    for (const e of f.entries) {
      if (!myDates.has(e.date)) continue;
      let t = together.find((x) => x.date === e.date);
      if (!t) {
        t = { date: e.date, friend_ids: [] };
        together.push(t);
      }
      if (!t.friend_ids.includes(f.id)) t.friend_ids.push(f.id);
    }
  }
  together.sort((a, b) => a.date < b.date ? -1 : 1);
  return { month, start, end, mine, friends, together };
}
async function findTogetherDates(userId, friendIdList, from = todayISO(), days = 90) {
  const to = addDays(from, days);
  const myDates = /* @__PURE__ */ new Set();
  for (const u of await all("SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0", userId)) {
    let w = [];
    try {
      w = JSON.parse(u.working_dates);
    } catch {
      w = [];
    }
    for (const d of w) myDates.add(d);
  }
  const result = [];
  for (const fid of friendIdList) {
    const fv = await friendView(userId, fid);
    if (!fv) continue;
    for (const s of fv.schedules) {
      for (const d of s.working_dates || []) {
        if (d < from || d > to) continue;
        if (!myDates.has(d)) continue;
        let entry = result.find((r) => r.date === d);
        if (!entry) {
          entry = { date: d, friend_ids: [] };
          result.push(entry);
        }
        if (!entry.friend_ids.includes(fid)) entry.friend_ids.push(fid);
      }
    }
  }
  result.sort((a, b) => a.date < b.date ? -1 : 1);
  return result;
}
async function friendUsageOnMyDates(userId, friendIdsList) {
  const mine = await all("SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0", userId);
  const myDates = /* @__PURE__ */ new Set();
  for (const u of mine) {
    let w = [];
    try {
      w = JSON.parse(u.working_dates);
    } catch {
      w = [];
    }
    for (const d of w) myDates.add(d);
  }
  const out = [];
  for (const fid of friendIdsList) {
    const fv = await friendView(userId, fid);
    if (!fv) continue;
    const dates = [];
    for (const s of fv.schedules) for (const d of s.working_dates || []) if (myDates.has(d)) dates.push(d);
    if (dates.length) out.push({ id: fid, nickname: fv.nickname, avatar: fv.avatar, dates: [...new Set(dates)].sort() });
  }
  return out;
}
async function createShareLink(userId, input) {
  const token = randomToken(24);
  const expires = input.expires_at && isValidISO(input.expires_at) ? input.expires_at : null;
  const pwHash = input.password ? await hashPassword(input.password) : null;
  const t = nowISO();
  const res = await run(
    `INSERT INTO readonly_share_links (user_id, token, password_hash, expires_at, paused, show_total,
      show_next_vacation, show_schedule, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
    userId,
    token,
    pwHash,
    expires,
    input.show_total === false ? 0 : 1,
    input.show_next_vacation === false ? 0 : 1,
    input.show_schedule === false ? 0 : 1,
    t,
    t
  );
  return get("SELECT * FROM readonly_share_links WHERE id = ?", Number(res.lastInsertRowid));
}
async function revokeShareLink(userId, id, hard = false) {
  const link = await get("SELECT * FROM readonly_share_links WHERE id = ? AND user_id = ?", id, userId);
  if (!link) return false;
  if (hard) await run("DELETE FROM readonly_share_links WHERE id = ?", id);
  else await run("UPDATE readonly_share_links SET revoked_at = ?, updated_at = ? WHERE id = ?", nowISO(), nowISO(), id);
  return true;
}
async function toggleShareLink(userId, id, paused) {
  const link = await get("SELECT * FROM readonly_share_links WHERE id = ? AND user_id = ?", id, userId);
  if (!link) return false;
  await run("UPDATE readonly_share_links SET paused = ?, updated_at = ? WHERE id = ?", paused ? 1 : 0, nowISO(), id);
  return true;
}
async function publicShareView(token, password, asOf = todayISO()) {
  const link = await get("SELECT * FROM readonly_share_links WHERE token = ?", token);
  if (!link) return { ok: false, status: "not_found", message: "\uB9C1\uD06C\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." };
  if (link.revoked_at) return { ok: false, status: "revoked", message: "\uC0AD\uC81C\uB41C \uB9C1\uD06C\uC785\uB2C8\uB2E4." };
  if (link.paused) return { ok: false, status: "paused", message: "\uACF5\uC720\uAC00 \uC77C\uC2DC \uC911\uC9C0\uB41C \uB9C1\uD06C\uC785\uB2C8\uB2E4." };
  if (link.expires_at && diffDays(link.expires_at, asOf) > 0) {
    return { ok: false, status: "expired", message: "\uB9CC\uB8CC\uB41C \uB9C1\uD06C\uC785\uB2C8\uB2E4." };
  }
  if (link.password_hash) {
    if (!password) return { ok: false, status: "password_required", message: "\uBE44\uBC00\uBC88\uD638\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4." };
    if (!await verifyPassword(password, link.password_hash)) {
      return { ok: false, status: "wrong_password", message: "\uBE44\uBC00\uBC88\uD638\uAC00 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4." };
    }
  }
  const owner = await get("SELECT id, nickname, avatar FROM users WHERE id = ?", link.user_id);
  if (!owner) return { ok: false, status: "not_found", message: "\uC0AC\uC6A9\uC790\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4." };
  const balances = await computeBalances(link.user_id, asOf);
  const upcoming = (await all(
    "SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 AND share_calendar = 1 ORDER BY start_date ASC",
    link.user_id
  )).filter((u) => diffDays(u.end_date, asOf) <= 0);
  const next = upcoming[0] || null;
  const schedules = link.show_schedule ? upcoming.slice(0, 20).map((u) => {
    let w = [];
    try {
      w = JSON.parse(u.working_dates);
    } catch {
      w = [];
    }
    return { start_date: u.start_date, end_date: u.end_date, units: u.units, working_dates: w };
  }) : [];
  return {
    ok: true,
    status: "ok",
    owner: { nickname: owner.nickname, avatar: owner.avatar },
    show_total: !!link.show_total,
    show_next_vacation: !!link.show_next_vacation,
    show_schedule: !!link.show_schedule,
    total: link.show_total ? balances.total : null,
    next_vacation: link.show_next_vacation && next ? { start_date: next.start_date, end_date: next.end_date, units: next.units } : null,
    schedules,
    generated_at: nowISO()
  };
}

// src/lib/seed.js
var HOLIDAYS = {
  "2025-01-01": "\uC2E0\uC815",
  "2025-01-27": "\uC124\uB0A0 \uC5F0\uD734",
  "2025-01-28": "\uC124\uB0A0",
  "2025-01-29": "\uC124\uB0A0 \uC5F0\uD734",
  "2025-01-30": "\uC124\uB0A0 \uC5F0\uD734",
  "2025-03-01": "\uC0BC\uC77C\uC808",
  "2025-03-03": "\uB300\uCCB4\uACF5\uD734\uC77C",
  "2025-05-05": "\uC5B4\uB9B0\uC774\uB0A0\xB7\uBD80\uCC98\uB2D8\uC624\uC2E0\uB0A0",
  "2025-05-06": "\uB300\uCCB4\uACF5\uD734\uC77C",
  "2025-06-03": "\uB300\uD1B5\uB839\uC120\uAC70\uC77C",
  "2025-06-06": "\uD604\uCDA9\uC77C",
  "2025-08-15": "\uAD11\uBCF5\uC808",
  "2025-10-03": "\uAC1C\uCC9C\uC808",
  "2025-10-05": "\uCD94\uC11D \uC5F0\uD734",
  "2025-10-06": "\uCD94\uC11D",
  "2025-10-07": "\uCD94\uC11D \uC5F0\uD734",
  "2025-10-08": "\uCD94\uC11D \uC5F0\uD734",
  "2025-10-09": "\uD55C\uAE00\uB0A0",
  "2025-12-25": "\uC131\uD0C4\uC808",
  "2026-01-01": "\uC2E0\uC815",
  "2026-02-16": "\uC124\uB0A0 \uC5F0\uD734",
  "2026-02-17": "\uC124\uB0A0",
  "2026-02-18": "\uC124\uB0A0 \uC5F0\uD734",
  "2026-03-01": "\uC0BC\uC77C\uC808",
  "2026-03-02": "\uB300\uCCB4\uACF5\uD734\uC77C",
  "2026-05-05": "\uC5B4\uB9B0\uC774\uB0A0",
  "2026-05-24": "\uBD80\uCC98\uB2D8\uC624\uC2E0\uB0A0",
  "2026-05-25": "\uB300\uCCB4\uACF5\uD734\uC77C",
  "2026-06-06": "\uD604\uCDA9\uC77C",
  "2026-08-15": "\uAD11\uBCF5\uC808",
  "2026-09-24": "\uCD94\uC11D \uC5F0\uD734",
  "2026-09-25": "\uCD94\uC11D",
  "2026-09-26": "\uCD94\uC11D \uC5F0\uD734",
  "2026-10-03": "\uAC1C\uCC9C\uC808",
  "2026-10-09": "\uD55C\uAE00\uB0A0",
  "2026-12-25": "\uC131\uD0C4\uC808"
};
function holidayRows() {
  return Object.entries(HOLIDAYS).map(([date, name]) => ({ date, name }));
}
function demoAccounts() {
  return [
    { email: "me@yeoncha.app", password: "1234", nickname: "\uAE40\uC5F0\uCC28", role: "\uB098 \xB7 \uC6D4\uBCC4 \uC9C0\uAE09", avatar: "\u{1F331}" },
    { email: "friend1@yeoncha.app", password: "1234", nickname: "\uBC15\uD734\uAC00", role: "\uCE5C\uAD6C \xB7 \uC5F0\uCD08 \uC77C\uAD04 \uC9C0\uAE09", avatar: "\u{1F30A}" },
    { email: "friend2@yeoncha.app", password: "1234", nickname: "\uC774\uC27C\uD45C", role: "\uCE5C\uAD6C \xB7 \uC9C0\uAE09 \uBC29\uC2DD \uBCC0\uACBD \uC0AC\uB840", avatar: "\u{1F34A}" },
    { email: "waiting@yeoncha.app", password: "1234", nickname: "\uCD5C\uB300\uAE30", role: "\uCE5C\uAD6C \uC694\uCCAD\uC744 \uBCF4\uB0B8 \uC0AC\uC6A9\uC790", avatar: "\u{1F33B}" }
  ];
}

// src/app.js
var SESSION_COOKIE = "yc_session";
var HttpError = class extends Error {
  constructor(status, message, code, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
};
function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}
function parseCookies(header = "") {
  const out = {};
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
function num(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}
function requireDate(v, field) {
  if (!isValidISO(v)) throw new HttpError(400, `${field} \uAC12\uC774 \uC62C\uBC14\uB978 \uB0A0\uC9DC\uAC00 \uC544\uB2D9\uB2C8\uB2E4.`);
  return v;
}
function clampUnits(days, field = "\uC218\uB7C9") {
  const n = Math.round(Number(days) * UNITS_PER_DAY) / UNITS_PER_DAY;
  if (!Number.isFinite(n)) throw new HttpError(400, `${field}\uC774 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.`);
  return Math.round(n * UNITS_PER_DAY);
}
function safeJson(s) {
  try {
    return JSON.parse(s || "[]");
  } catch {
    return [];
  }
}
function sessionCookie(token, maxAge, secure) {
  const base = `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  return secure ? `${base}; Secure` : base;
}
var routes = [];
function on(method, pattern, handler, opts = {}) {
  const keys = [];
  const regex = new RegExp("^" + pattern.replace(/:([A-Za-z_]+)/g, (_, k) => {
    keys.push(k);
    return "([^/]+)";
  }) + "$");
  routes.push({ method, regex, keys, handler, auth: opts.auth !== false });
}
async function meBundle(user) {
  const settings = await ensureSettings(user.id);
  await ensureCurrentPeriod(user.id);
  await catchUpAccrual(user.id);
  const balances = await computeBalances(user.id);
  await notifyExpiringSoon(user.id, balances.expiringSoon);
  const unread = await get(
    "SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL",
    user.id
  );
  const pending = await get(
    "SELECT COUNT(*) AS c FROM friend_requests WHERE to_user = ? AND status = 'pending'",
    user.id
  );
  const nextAccrual = await nextAccrualDate(user.id);
  const periods = await all(
    "SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date ASC",
    user.id
  );
  const holidays = await all("SELECT date, name FROM holidays");
  return {
    user: publicUser(user),
    settings: {
      ...settings,
      allow_negative: !!settings.allow_negative,
      exclude_holidays: !!settings.exclude_holidays
    },
    periods,
    balances,
    next_accrual: nextAccrual,
    unread: unread ? unread.c : 0,
    pending_requests: pending ? pending.c : 0,
    today: todayISO(),
    leave_types: LEAVE_TYPES,
    holidays: Object.fromEntries(holidays.map((h) => [h.date, h.name]))
  };
}
on("POST", "/api/auth/register", async (ctx) => {
  const b = await ctx.body();
  const email = String(b.email || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "\uC774\uBA54\uC77C \uD615\uC2DD\uC774 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.");
  if (String(b.password || "").length < 4) throw new HttpError(400, "\uBE44\uBC00\uBC88\uD638\uB294 4\uC790 \uC774\uC0C1\uC774\uC5B4\uC57C \uD569\uB2C8\uB2E4.");
  const nickname = String(b.nickname || "").trim();
  if (!nickname) throw new HttpError(400, "\uC774\uB984 \uB610\uB294 \uB2C9\uB124\uC784\uC744 \uC785\uB825\uD574\uC8FC\uC138\uC694.");
  if (await findUserByEmail(email)) throw new HttpError(409, "\uC774\uBBF8 \uAC00\uC785\uB41C \uC774\uBA54\uC77C\uC785\uB2C8\uB2E4.", "EMAIL_TAKEN");
  const id = await createUser({ email, password: b.password, nickname, avatar: b.avatar || "\u{1F331}" });
  await ensureSettings(id);
  await ensureCurrentPeriod(id);
  const token = await createSession(id);
  const user = await get("SELECT * FROM users WHERE id = ?", id);
  ctx.setSession(token);
  return { ok: true, session: token, ...await meBundle(user), pending_invite: b.invite_token || null };
}, { auth: false });
on("POST", "/api/auth/login", async (ctx) => {
  const b = await ctx.body();
  const user = await findUserByEmail(b.email);
  if (!user || !await checkPassword(user, String(b.password || ""))) {
    throw new HttpError(401, "\uC774\uBA54\uC77C \uB610\uB294 \uBE44\uBC00\uBC88\uD638\uAC00 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.", "BAD_CREDENTIALS");
  }
  const token = await createSession(user.id);
  ctx.setSession(token);
  return { ok: true, session: token, ...await meBundle(user) };
}, { auth: false });
on("POST", "/api/auth/logout", async (ctx) => {
  await destroySession(ctx.token);
  ctx.clearSession();
  return { ok: true };
});
on("GET", "/api/me", async (ctx) => meBundle(ctx.user));
on("GET", "/api/meta", async () => ({
  today: todayISO(),
  leave_types: LEAVE_TYPES,
  holiday_list: await all("SELECT date, name FROM holidays ORDER BY date"),
  notification_types: NOTIFICATION_TYPES,
  share_fields: SHARE_FIELDS,
  demo_accounts: demoAccounts()
}), { auth: false });
on("POST", "/api/meta/demo-login", async (ctx) => {
  const b = await ctx.body();
  const allowed = demoAccounts().map((a) => a.email.toLowerCase());
  const email = String(b.email || "").toLowerCase();
  if (!allowed.includes(email)) throw new HttpError(403, "\uC0D8\uD50C \uACC4\uC815\uC774 \uC544\uB2D9\uB2C8\uB2E4.", "DEMO_ONLY");
  const user = await findUserByEmail(email);
  if (!user) throw new HttpError(404, "\uC0D8\uD50C \uACC4\uC815\uC774 \uC544\uC9C1 \uC900\uBE44\uB418\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4.");
  const token = await createSession(user.id);
  ctx.setSession(token);
  return { ok: true, ...await meBundle(user) };
}, { auth: false });
on("GET", "/api/onboarding", async (ctx) => {
  const s = await ensureSettings(ctx.user.id);
  return { settings: s, today: todayISO(), onboarded: !!ctx.user.onboarded };
});
on("POST", "/api/onboarding", async (ctx) => {
  const b = await ctx.body();
  const userId = ctx.user.id;
  const mode = b.mode === "simple" ? "simple" : "full";
  const nickname = String(b.nickname || ctx.user.nickname).trim().slice(0, 30);
  const avatar = String(b.avatar || ctx.user.avatar || "\u{1F331}").slice(0, 40);
  const startDate = mode === "simple" ? todayISO() : requireDate(b.start_date || todayISO(), "\uC785\uC0AC\uC77C");
  const accrualType = b.accrual_type === "yearly" ? "yearly" : "monthly";
  const monthlyUnits = clampUnits(b.monthly_units ?? 1, "\uC6D4\uBCC4 \uC9C0\uAE09 \uC218\uB7C9");
  const monthlyDay = Math.min(Math.max(num(b.monthly_day, 1), 0), 28);
  const yearlyUnits = clampUnits(b.yearly_units ?? 12, "\uC5F0\uAC04 \uC9C0\uAE09 \uC218\uB7C9");
  const yearlyDate = /^\d{2}-\d{2}$/.test(String(b.yearly_date || "")) ? b.yearly_date : "01-01";
  const currentBalance = clampUnits(b.current_balance_days ?? 0, "\uD604\uC7AC \uBCF4\uC720 \uC5F0\uCC28");
  const usedThisYear = clampUnits(b.used_days ?? 0, "\uC62C\uD574 \uC0AC\uC6A9\uD55C \uC5F0\uCC28");
  const expiryMode = ["year_end", "anniversary", "none"].includes(b.expiry_mode) ? b.expiry_mode : "anniversary";
  const allowNegative = b.allow_negative === false ? 0 : 1;
  const excludeHolidays = b.exclude_holidays === false ? 0 : 1;
  const t = nowISO();
  await tx(async () => {
    await run(
      "UPDATE users SET nickname = ?, avatar = ?, onboarded = 1, updated_at = ? WHERE id = ?",
      nickname,
      avatar,
      t,
      userId
    );
    await run(
      `UPDATE leave_policies SET accrual_type = ?, monthly_units = ?, monthly_day = ?, yearly_units = ?,
        yearly_date = ?, start_date = ?, expiry_mode = ?, allow_negative = ?, exclude_holidays = ?, updated_at = ?
       WHERE user_id = ?`,
      accrualType,
      monthlyUnits,
      monthlyDay,
      yearlyUnits,
      yearlyDate,
      startDate,
      expiryMode,
      allowNegative,
      excludeHolidays,
      t,
      userId
    );
    await run("DELETE FROM leave_policy_periods WHERE user_id = ?", userId);
    await run(
      `INSERT INTO leave_policy_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
        yearly_units, yearly_date, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      userId,
      startDate,
      accrualType,
      monthlyUnits,
      monthlyDay,
      yearlyUnits,
      yearlyDate,
      t,
      t
    );
    await run("DELETE FROM leave_allocations WHERE usage_id IN (SELECT id FROM leave_usage WHERE user_id = ?)", userId);
    await run("DELETE FROM leave_usage WHERE user_id = ?", userId);
    await run("DELETE FROM leave_ledger WHERE user_id = ?", userId);
    await run("DELETE FROM leave_policy_history WHERE user_id = ?", userId);
  });
  const year = yearOf(todayISO());
  const from = mode === "full" ? `${year}-01-01` : todayISO();
  if (mode === "full") {
    await runAutoAccrual(userId, todayISO(), { from, silent: true });
  } else {
    await run(
      `INSERT OR IGNORE INTO leave_ledger (user_id, leave_type, source, auto_key, basis_date, amount_units, reason,
        expires_on, memo, created_at, updated_at)
       VALUES (?, 'annual', 'auto', ?, ?, 0, '\uAC04\uD3B8 \uC124\uC815 \uC2DC\uC791(\uC774\uBC88 \uB2EC \uC9C0\uAE09 \uCC98\uB9AC)', ?, '', ?, ?)`,
      userId,
      `monthly:${year}-${String(Number(todayISO().slice(5, 7))).padStart(2, "0")}`,
      todayISO(),
      computeExpiry(todayISO(), expiryMode),
      t,
      t
    );
  }
  const balances = await computeBalances(userId);
  const diff = currentBalance - balances.total;
  if (diff !== 0) {
    await insertGrant(userId, {
      leave_type: "annual",
      source: "setup",
      basis_date: mode === "simple" ? todayISO() : from,
      amount_units: diff,
      reason: mode === "simple" ? "\uD604\uC7AC \uBCF4\uC720 \uC5F0\uCC28 \uC785\uB825(\uAC04\uD3B8 \uC124\uC815)" : "\uCD08\uAE30 \uBCF4\uC720 \uC5F0\uCC28 \uC870\uC815",
      expires_on: computeExpiry(mode === "simple" ? todayISO() : `${year}-01-01`, expiryMode),
      memo: ""
    });
  }
  if (usedThisYear > 0) {
    await run(
      `INSERT INTO leave_usage (user_id, start_date, end_date, kind, units, leave_type, allocation_mode, reason,
        memo, share_calendar, working_dates, is_summary, created_at, updated_at)
       VALUES (?, ?, ?, 'day', ?, 'annual', 'manual', '\uCD08\uAE30 \uC124\uC815: \uC62C\uD574 \uC0AC\uC6A9\uD55C \uC5F0\uCC28(\uC694\uC57D)', '', 0, '[]', 1, ?, ?)`,
      userId,
      `${year}-01-01`,
      `${year}-01-01`,
      usedThisYear,
      t,
      t
    );
  }
  await reallocateAll(userId);
  return { ok: true, mode, ...await meBundle(await get("SELECT * FROM users WHERE id = ?", userId)) };
});
on("PUT", "/api/settings", async (ctx) => {
  const b = await ctx.body();
  const userId = ctx.user.id;
  const s = await ensureSettings(userId);
  const allowNegative = b.allow_negative === void 0 ? s.allow_negative : b.allow_negative ? 1 : 0;
  const excludeHolidays = b.exclude_holidays === void 0 ? s.exclude_holidays : b.exclude_holidays ? 1 : 0;
  const expiryMode = ["year_end", "anniversary", "none"].includes(b.expiry_mode) ? b.expiry_mode : s.expiry_mode;
  const nickname = b.nickname ? String(b.nickname).trim().slice(0, 30) : ctx.user.nickname;
  const avatar = b.avatar ? String(b.avatar).slice(0, 40) : ctx.user.avatar;
  if (b.password && String(b.password).length < 4) {
    throw new HttpError(400, "\uBE44\uBC00\uBC88\uD638\uB294 4\uC790 \uC774\uC0C1\uC774\uC5B4\uC57C \uD569\uB2C8\uB2E4.");
  }
  const t = nowISO();
  await run(
    "UPDATE leave_policies SET allow_negative = ?, exclude_holidays = ?, expiry_mode = ?, updated_at = ? WHERE user_id = ?",
    allowNegative,
    excludeHolidays,
    expiryMode,
    t,
    userId
  );
  await run("UPDATE users SET nickname = ?, avatar = ?, updated_at = ? WHERE id = ?", nickname, avatar, t, userId);
  if (b.password) await setPassword(userId, b.password);
  return { ok: true, ...await meBundle(await get("SELECT * FROM users WHERE id = ?", userId)) };
});
on("GET", "/api/settings/notifications", async (ctx) => ({
  types: await listNotificationSettings(ctx.user.id)
}));
on("PUT", "/api/settings/notifications", async (ctx) => {
  const b = await ctx.body();
  const type = String(b.type || "");
  if (!NOTIFICATION_TYPES.find((t) => t.type === type)) throw new HttpError(400, "\uC54C \uC218 \uC5C6\uB294 \uC54C\uB9BC \uC885\uB958\uC785\uB2C8\uB2E4.");
  await run(
    `INSERT INTO notification_settings (user_id, type, enabled, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, type) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
    ctx.user.id,
    type,
    b.enabled ? 1 : 0,
    nowISO()
  );
  return { ok: true };
});
on("GET", "/api/accrual", async (ctx) => {
  const userId = ctx.user.id;
  const s = await ensureSettings(userId);
  await ensureCurrentPeriod(userId);
  await catchUpAccrual(userId);
  return {
    settings: s,
    periods: await all("SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date ASC", userId),
    next: await nextAccrualDate(userId),
    balances: await computeBalances(userId)
  };
});
on("PUT", "/api/accrual/settings", async (ctx) => {
  const b = await ctx.body();
  const userId = ctx.user.id;
  const s = await ensureSettings(userId);
  const monthlyUnits = b.monthly_units === void 0 ? s.monthly_units : clampUnits(b.monthly_units, "\uC6D4\uBCC4 \uC9C0\uAE09 \uC218\uB7C9");
  const monthlyDay = b.monthly_day === void 0 ? s.monthly_day : Math.min(Math.max(num(b.monthly_day, 1), 0), 28);
  const yearlyUnits = b.yearly_units === void 0 ? s.yearly_units : clampUnits(b.yearly_units, "\uC5F0\uAC04 \uC9C0\uAE09 \uC218\uB7C9");
  const yearlyDate = /^\d{2}-\d{2}$/.test(String(b.yearly_date || "")) ? b.yearly_date : s.yearly_date;
  const startDate = b.start_date && isValidISO(b.start_date) ? b.start_date : s.start_date;
  await run(
    `UPDATE leave_policies SET monthly_units = ?, monthly_day = ?, yearly_units = ?, yearly_date = ?,
      start_date = ?, updated_at = ? WHERE user_id = ?`,
    monthlyUnits,
    monthlyDay,
    yearlyUnits,
    yearlyDate,
    startDate,
    nowISO(),
    userId
  );
  const cur = await get(
    "SELECT * FROM leave_policy_periods WHERE user_id = ? AND end_date IS NULL ORDER BY start_date DESC LIMIT 1",
    userId
  );
  if (cur) {
    await run(
      "UPDATE leave_policy_periods SET monthly_units = ?, monthly_day = ?, yearly_units = ?, yearly_date = ?, start_date = ?, updated_at = ? WHERE id = ?",
      monthlyUnits,
      monthlyDay,
      yearlyUnits,
      yearlyDate,
      startDate,
      nowISO(),
      cur.id
    );
  }
  await runAutoAccrual(userId);
  return { ok: true, ...await meBundle(ctx.user) };
});
on("POST", "/api/accrual/preview", async (ctx) => {
  const b = await ctx.body();
  const toType = b.to_type === "yearly" ? "yearly" : "monthly";
  const effective = requireDate(b.effective_date || todayISO(), "\uBCC0\uACBD \uC801\uC6A9\uC77C");
  const handling = ["keep", "auto", "manual"].includes(b.handling) ? b.handling : "keep";
  return previewAccrualChange(ctx.user.id, {
    to_type: toType,
    effective_date: effective,
    handling,
    adjust_units: Math.round(num(b.adjust_units, 0) * UNITS_PER_DAY),
    monthly_units: b.monthly_units == null ? void 0 : clampUnits(b.monthly_units, "\uC6D4\uBCC4 \uC9C0\uAE09 \uC218\uB7C9"),
    monthly_day: b.monthly_day,
    yearly_units: b.yearly_units == null ? void 0 : clampUnits(b.yearly_units, "\uC5F0\uAC04 \uC9C0\uAE09 \uC218\uB7C9"),
    yearly_date: b.yearly_date
  });
});
on("POST", "/api/accrual/change", async (ctx) => {
  const b = await ctx.body();
  const toType = b.to_type === "yearly" ? "yearly" : "monthly";
  const effective = requireDate(b.effective_date || todayISO(), "\uBCC0\uACBD \uC801\uC6A9\uC77C");
  const handling = ["keep", "auto", "manual"].includes(b.handling) ? b.handling : "keep";
  const out = await applyAccrualChange(ctx.user.id, {
    to_type: toType,
    effective_date: effective,
    handling,
    adjust_units: Math.round(num(b.adjust_units, 0) * UNITS_PER_DAY),
    monthly_units: b.monthly_units == null ? void 0 : clampUnits(b.monthly_units, "\uC6D4\uBCC4 \uC9C0\uAE09 \uC218\uB7C9"),
    monthly_day: b.monthly_day,
    yearly_units: b.yearly_units == null ? void 0 : clampUnits(b.yearly_units, "\uC5F0\uAC04 \uC9C0\uAE09 \uC218\uB7C9"),
    yearly_date: b.yearly_date,
    reason: String(b.reason || ""),
    force: !!b.force
  });
  return { ok: true, ...out, ...await meBundle(ctx.user) };
});
on("GET", "/api/accrual/changes", async (ctx) => ({
  changes: await all("SELECT * FROM leave_policy_history WHERE user_id = ? ORDER BY id DESC", ctx.user.id)
}));
on("POST", "/api/accrual/run", async (ctx) => {
  const created = await runAutoAccrual(ctx.user.id);
  await reallocateAll(ctx.user.id);
  return { ok: true, created, balances: await computeBalances(ctx.user.id) };
});
function grantPayload(b, settings) {
  const leaveType = LEAVE_TYPES.includes(b.leave_type) ? b.leave_type : null;
  if (!leaveType) throw new HttpError(400, "\uD734\uAC00 \uC885\uB958\uB97C \uC120\uD0DD\uD574\uC8FC\uC138\uC694.");
  const basis = requireDate(b.basis_date, "\uBC1C\uC0DD \uB0A0\uC9DC");
  const amount = clampUnits(b.amount_days, "\uBC1C\uC0DD \uC218\uB7C9");
  if (amount === 0) throw new HttpError(400, "\uBC1C\uC0DD \uC218\uB7C9\uC740 0\uC774 \uB420 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  if (amount % 1 !== 0) throw new HttpError(400, "\uD734\uAC00 \uC218\uB7C9\uC740 0.25\uC77C \uB2E8\uC704\uB85C \uC785\uB825\uD574\uC8FC\uC138\uC694.");
  const expires = b.expires_on ? requireDate(b.expires_on, "\uB9CC\uB8CC\uC77C") : computeExpiry(basis, settings.expiry_mode);
  return {
    leave_type: leaveType,
    basis_date: basis,
    amount_units: amount,
    reason: String(b.reason || "").slice(0, 200),
    expires_on: expires,
    memo: String(b.memo || "").slice(0, 500),
    work_date: b.work_date && isValidISO(b.work_date) ? b.work_date : null,
    work_hours: b.work_hours == null || b.work_hours === "" ? null : num(b.work_hours, 0)
  };
}
on("GET", "/api/grants", async (ctx) => {
  const balances = await computeBalances(ctx.user.id);
  return { grants: balances.grants, balances };
});
on("POST", "/api/grants", async (ctx) => {
  const b = await ctx.body();
  const s = await ensureSettings(ctx.user.id);
  const payload = grantPayload(b, s);
  if (payload.leave_type === "annual") {
    throw new HttpError(400, "\uC5F0\uCC28\uB294 \uC9C0\uAE09 \uBC29\uC2DD \uC124\uC815\uC744 \uD1B5\uD574 \uBC1C\uC0DD\uD569\uB2C8\uB2E4. \uBCF4\uC0C1\uD734\uAC00/\uB300\uCCB4\uD734\uAC00\uB97C \uB4F1\uB85D\uD558\uAC70\uB098 \uC9C0\uAE09 \uBC29\uC2DD\uC744 \uBCC0\uACBD\uD574\uC8FC\uC138\uC694.", "ANNUAL_MANUAL");
  }
  const id = await insertGrant(ctx.user.id, { ...payload, source: "manual" });
  await reallocateAll(ctx.user.id);
  return { ok: true, id, balances: await computeBalances(ctx.user.id) };
});
on("POST", "/api/grants/annual-adjust", async (ctx) => {
  const b = await ctx.body();
  const s = await ensureSettings(ctx.user.id);
  const basis = requireDate(b.basis_date || todayISO(), "\uC870\uC815 \uB0A0\uC9DC");
  const amount = clampUnits(b.amount_days, "\uC870\uC815 \uC218\uB7C9");
  if (amount === 0) throw new HttpError(400, "\uC870\uC815 \uC218\uB7C9\uC744 \uC785\uB825\uD574\uC8FC\uC138\uC694.");
  const balances = await computeBalances(ctx.user.id);
  const after = balances.byType.annual + amount;
  if (after < 0 && !s.allow_negative && !b.force) {
    throw new HttpError(400, "\uC870\uC815 \uD6C4 \uC5F0\uCC28 \uC794\uC5EC\uAC00 \uC74C\uC218\uAC00 \uB429\uB2C8\uB2E4. \uB9C8\uC774\uB108\uC2A4 \uC5F0\uCC28 \uD5C8\uC6A9 \uC5EC\uBD80\uB97C \uD655\uC778\uD574\uC8FC\uC138\uC694.", "NEGATIVE_NOT_ALLOWED", { after });
  }
  const id = await insertGrant(ctx.user.id, {
    leave_type: "annual",
    source: "manual",
    basis_date: basis,
    amount_units: amount,
    reason: String(b.reason || "\uC9C1\uC811 \uC870\uC815").slice(0, 200),
    expires_on: b.expires_on && isValidISO(b.expires_on) ? b.expires_on : computeExpiry(basis, s.expiry_mode),
    memo: String(b.memo || "").slice(0, 500)
  });
  await reallocateAll(ctx.user.id);
  return { ok: true, id, balances: await computeBalances(ctx.user.id) };
});
on("PUT", "/api/grants/:id", async (ctx) => {
  const b = await ctx.body();
  const g = await get("SELECT * FROM leave_ledger WHERE id = ? AND user_id = ?", Number(ctx.params.id), ctx.user.id);
  if (!g) throw new HttpError(404, "\uB0B4\uC5ED\uC744 \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  const s = await ensureSettings(ctx.user.id);
  if (g.source === "auto" && !b.confirm_auto) {
    throw new HttpError(409, "\uC790\uB3D9 \uC9C0\uAE09 \uB0B4\uC5ED\uC744 \uC218\uC815\uD558\uBA74 \uD5A5\uD6C4 \uC790\uB3D9 \uC9C0\uAE09 \uACC4\uC0B0\uC5D0 \uC601\uD5A5\uC744 \uC904 \uC218 \uC788\uC2B5\uB2C8\uB2E4. \uD655\uC778 \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574\uC8FC\uC138\uC694.", "AUTO_GRANT_WARNING");
  }
  const payload = grantPayload({
    ...g,
    ...b,
    amount_days: b.amount_days ?? toDays(g.amount_units),
    basis_date: b.basis_date || g.basis_date,
    leave_type: b.leave_type || g.leave_type
  }, s);
  if (payload.leave_type !== g.leave_type && g.source === "auto") {
    throw new HttpError(400, "\uC790\uB3D9 \uC9C0\uAE09\uB41C \uC5F0\uCC28\uC758 \uC885\uB958\uB294 \uBCC0\uACBD\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  }
  await run(
    `UPDATE leave_ledger SET leave_type = ?, basis_date = ?, amount_units = ?, reason = ?, expires_on = ?, memo = ?,
      work_date = ?, work_hours = ?, updated_at = ? WHERE id = ?`,
    payload.leave_type,
    payload.basis_date,
    payload.amount_units,
    payload.reason,
    payload.expires_on,
    payload.memo,
    payload.work_date,
    payload.work_hours,
    nowISO(),
    g.id
  );
  await reallocateAll(ctx.user.id);
  return { ok: true, balances: await computeBalances(ctx.user.id) };
});
on("DELETE", "/api/grants/:id", async (ctx) => {
  const g = await get("SELECT * FROM leave_ledger WHERE id = ? AND user_id = ?", Number(ctx.params.id), ctx.user.id);
  if (!g) throw new HttpError(404, "\uB0B4\uC5ED\uC744 \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  if (g.source === "auto" && ctx.query("confirm_auto") !== "1") {
    throw new HttpError(409, "\uC790\uB3D9 \uC9C0\uAE09 \uB0B4\uC5ED\uC744 \uC0AD\uC81C\uD558\uBA74 \uD5A5\uD6C4 \uC790\uB3D9 \uC9C0\uAE09\uC5D0 \uC601\uD5A5\uC744 \uC904 \uC218 \uC788\uC2B5\uB2C8\uB2E4. \uD655\uC778 \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574\uC8FC\uC138\uC694.", "AUTO_GRANT_WARNING");
  }
  await run("DELETE FROM leave_ledger WHERE id = ?", g.id);
  await reallocateAll(ctx.user.id);
  return { ok: true, balances: await computeBalances(ctx.user.id) };
});
async function usageInput(ctx) {
  const b = await ctx.body();
  const s = await ensureSettings(ctx.user.id);
  const start = requireDate(b.start_date, "\uC2DC\uC791\uC77C");
  const end = b.end_date ? requireDate(b.end_date, "\uC885\uB8CC\uC77C") : start;
  if (diffDays(start, end) < 0) throw new HttpError(400, "\uC885\uB8CC\uC77C\uC774 \uC2DC\uC791\uC77C\uBCF4\uB2E4 \uBE60\uB985\uB2C8\uB2E4.");
  const kind = ["day", "half", "quarter"].includes(b.kind) ? b.kind : "day";
  const leaveType = LEAVE_TYPES.includes(b.leave_type) ? b.leave_type : "annual";
  const mode = b.allocation_mode === "auto" ? "auto" : "manual";
  const holidayMap = await getHolidayMapCached();
  const computed = computeUsageDates({
    start_date: start,
    end_date: end,
    kind,
    holidayMap,
    excludeHolidays: s.exclude_holidays
  });
  return {
    b,
    s,
    start,
    end,
    kind,
    leaveType,
    mode,
    computed,
    time_slot: b.time_slot === "pm" ? "pm" : b.time_slot === "am" ? "am" : null,
    reason: String(b.reason || "").slice(0, 200),
    memo: String(b.memo || "").slice(0, 500),
    share_calendar: b.share_calendar === false ? 0 : 1
  };
}
on("POST", "/api/usages/preview", async (ctx) => {
  const data = await usageInput(ctx);
  const plan = data.computed.units ? await planUsage(ctx.user.id, {
    units: data.computed.units,
    leave_type: data.leaveType,
    mode: data.mode,
    start_date: data.start
  }) : null;
  return {
    computed: data.computed,
    plan,
    used_days: toDays(data.computed.units),
    exclude_holidays: !!data.s.exclude_holidays,
    allow_negative: !!data.s.allow_negative
  };
});
on("POST", "/api/usages", async (ctx) => {
  const data = await usageInput(ctx);
  const out = await createUsage(ctx.user.id, {
    start_date: data.start,
    end_date: data.end,
    kind: data.kind,
    time_slot: data.time_slot,
    leave_type: data.leaveType,
    allocation_mode: data.mode,
    reason: data.reason,
    memo: data.memo,
    share_calendar: !!data.share_calendar,
    force: !!(data.b && data.b.force)
  });
  return { ok: true, ...out, balances: await computeBalances(ctx.user.id) };
});
on("GET", "/api/usages", async (ctx) => {
  const rows = await all(
    "SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 ORDER BY start_date DESC, id DESC",
    ctx.user.id
  );
  return {
    usages: rows.map((u) => ({
      ...u,
      working_dates: safeJson(u.working_dates),
      share_calendar: !!u.share_calendar,
      days: toDays(u.units)
    }))
  };
});
on("PUT", "/api/usages/:id", async (ctx) => {
  const id = Number(ctx.params.id);
  const existing = await get("SELECT * FROM leave_usage WHERE id = ? AND user_id = ?", id, ctx.user.id);
  if (!existing) throw new HttpError(404, "\uB0B4\uC5ED\uC744 \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  const data = await usageInput(ctx);
  if (!data.computed.units) throw new HttpError(400, data.computed.empty_reason || "\uCC28\uAC10\uD560 \uD734\uAC00\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4.", "NO_WORKING_DAYS");
  await run(
    `UPDATE leave_usage SET start_date = ?, end_date = ?, kind = ?, time_slot = ?, units = ?, leave_type = ?,
      allocation_mode = ?, reason = ?, memo = ?, share_calendar = ?, working_dates = ?, excluded_weekend = ?,
      excluded_holiday = ?, updated_at = ? WHERE id = ?`,
    data.start,
    data.end,
    data.kind,
    data.time_slot,
    data.computed.units,
    data.leaveType,
    data.mode,
    data.reason,
    data.memo,
    data.share_calendar,
    JSON.stringify(data.computed.working_dates),
    data.computed.excluded_weekend,
    data.computed.excluded_holiday,
    nowISO(),
    id
  );
  await reallocateAll(ctx.user.id);
  return { ok: true, computed: data.computed, balances: await computeBalances(ctx.user.id) };
});
on("DELETE", "/api/usages/:id", async (ctx) => {
  const id = Number(ctx.params.id);
  const existing = await get("SELECT * FROM leave_usage WHERE id = ? AND user_id = ?", id, ctx.user.id);
  if (!existing) throw new HttpError(404, "\uB0B4\uC5ED\uC744 \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  await run("DELETE FROM leave_usage WHERE id = ?", id);
  await reallocateAll(ctx.user.id);
  return { ok: true, balances: await computeBalances(ctx.user.id) };
});
on("GET", "/api/dashboard", async (ctx) => {
  const userId = ctx.user.id;
  await catchUpAccrual(userId);
  const balances = await computeBalances(userId);
  await notifyExpiringSoon(userId, balances.expiringSoon);
  const today = todayISO();
  const allUsages = await all(
    "SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 ORDER BY start_date ASC",
    userId
  );
  const nextVacation = allUsages.find((u) => diffDays(u.end_date, today) <= 0) || null;
  const recent = [];
  for (const g of balances.grants) {
    recent.push({
      kind: "grant",
      id: g.id,
      date: g.basis_date,
      leave_type: g.leave_type,
      units: g.amount_units,
      source: g.source,
      reason: g.reason,
      memo: g.memo,
      created_at: g.created_at
    });
  }
  for (const u of allUsages) {
    recent.push({
      kind: "usage",
      id: u.id,
      date: u.start_date,
      leave_type: u.leave_type,
      units: -u.units,
      source: "usage",
      reason: u.reason,
      memo: u.memo,
      created_at: u.created_at
    });
  }
  recent.sort((a, b) => a.date === b.date ? a.created_at < b.created_at ? 1 : -1 : a.date < b.date ? 1 : -1);
  const friendNext = [];
  for (const fid of await friendIds(userId)) {
    const fv = await friendView(userId, fid);
    if (!fv) continue;
    friendNext.push({
      id: fv.id,
      nickname: fv.nickname,
      avatar: fv.avatar,
      total: fv.total,
      next_vacation: fv.next_vacation
    });
  }
  friendNext.sort((a, b) => {
    const ad = a.next_vacation?.start_date || "9999";
    const bd = b.next_vacation?.start_date || "9999";
    return ad < bd ? -1 : 1;
  });
  const together = await friendUsageOnMyDates(userId, await friendIds(userId));
  return {
    balances,
    next_accrual: await nextAccrualDate(userId),
    next_vacation: nextVacation ? {
      ...nextVacation,
      working_dates: safeJson(nextVacation.working_dates),
      days: toDays(nextVacation.units)
    } : null,
    recent: recent.slice(0, 8),
    friend_next: friendNext,
    together,
    today
  };
});
on("GET", "/api/ledger", async (ctx) => {
  const userId = ctx.user.id;
  const grants = await all("SELECT * FROM leave_ledger WHERE user_id = ? ORDER BY basis_date ASC, id ASC", userId);
  const usages = await all("SELECT * FROM leave_usage WHERE user_id = ? ORDER BY start_date ASC, id ASC", userId);
  const entries = [];
  for (const g of grants) {
    entries.push({
      kind: "grant",
      id: g.id,
      date: g.basis_date,
      leave_type: g.leave_type,
      units: g.amount_units,
      source: g.source,
      reason: g.reason,
      memo: g.memo,
      expires_on: g.expires_on,
      work_date: g.work_date,
      work_hours: g.work_hours,
      created_at: g.created_at
    });
  }
  for (const u of usages) {
    entries.push({
      kind: "usage",
      id: u.id,
      date: u.start_date,
      end_date: u.end_date,
      leave_type: u.leave_type,
      units: -u.units,
      source: "usage",
      reason: u.reason,
      memo: u.memo,
      kind_detail: u.kind,
      is_summary: !!u.is_summary,
      created_at: u.created_at,
      working_dates: safeJson(u.working_dates)
    });
  }
  entries.sort((a, b) => a.date === b.date ? a.kind === "grant" ? -1 : 1 : a.date < b.date ? -1 : 1);
  let running = 0;
  for (const e of entries) {
    running += e.units;
    e.balance_after = running;
  }
  return { entries: entries.reverse() };
});
on("GET", "/api/calendar", async (ctx) => {
  const userId = ctx.user.id;
  const month = /^\d{4}-\d{2}$/.test(ctx.query("month") || "") ? ctx.query("month") : todayISO().slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = `${month}-01`;
  const end = `${month}-${String(daysInMonth).padStart(2, "0")}`;
  const mine = [];
  for (const u of await all("SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0", userId)) {
    for (const d of safeJson(u.working_dates)) {
      if (d >= start && d <= end) {
        mine.push({ date: d, leave_type: u.leave_type, units: u.units, kind: u.kind, reason: u.reason, usage_id: u.id });
      }
    }
  }
  const holidays = await all(
    "SELECT date, name FROM holidays WHERE date >= ? AND date <= ?",
    start,
    end
  );
  return { month, mine, holidays, today: todayISO() };
});
on("GET", "/api/notifications", async (ctx) => {
  const rows = await all(
    "SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60",
    ctx.user.id
  );
  const unread = await get(
    "SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL",
    ctx.user.id
  );
  return { notifications: rows, unread: unread.c };
});
on("POST", "/api/notifications/read-all", async (ctx) => {
  await markAllRead(ctx.user.id);
  return { ok: true };
});
on("GET", "/api/friends", async (ctx) => {
  const userId = ctx.user.id;
  const ids = await friendIds(userId);
  const list = [];
  for (const fid of ids) {
    const fv = await friendView(userId, fid);
    if (fv) list.push(fv);
  }
  const blocked = await all(
    `SELECT b.blocked_id AS id, u.nickname, u.avatar FROM blocks b JOIN users u ON u.id = b.blocked_id
     WHERE b.blocker_id = ?`,
    userId
  );
  const togetherMap = /* @__PURE__ */ new Map();
  for (const t of await friendUsageOnMyDates(userId, ids)) togetherMap.set(t.id, t.dates);
  return {
    friends: list.map((f) => ({ ...f, together_dates: togetherMap.get(f.id) || [] })),
    blocked,
    share_fields: SHARE_FIELDS
  };
});
on("GET", "/api/friends/together", async (ctx) => {
  const idsParam = ctx.query("ids");
  const ids = idsParam ? String(idsParam).split(",").map(Number).filter((n) => !Number.isNaN(n)) : await friendIds(ctx.user.id);
  const allowed = [];
  for (const id of ids) if (await areFriends(ctx.user.id, id)) allowed.push(id);
  return {
    together: await findTogetherDates(ctx.user.id, allowed, todayISO(), 120),
    my_friend_days: await friendUsageOnMyDates(ctx.user.id, allowed)
  };
});
on("GET", "/api/friends/:id", async (ctx) => {
  const fid = Number(ctx.params.id);
  const fv = await friendView(ctx.user.id, fid);
  if (!fv) throw new HttpError(404, "\uCE5C\uAD6C \uC815\uBCF4\uB97C \uBCFC \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.", "NOT_FRIEND");
  const together = await findTogetherDates(ctx.user.id, [fid], todayISO(), 120);
  return { friend: fv, together, share_fields: SHARE_FIELDS };
});
on("PUT", "/api/friends/:id/share", async (ctx) => {
  const fid = Number(ctx.params.id);
  if (!await areFriends(ctx.user.id, fid)) throw new HttpError(403, "\uCE5C\uAD6C\uB9CC \uACF5\uC720 \uBC94\uC704\uB97C \uC124\uC815\uD560 \uC218 \uC788\uC2B5\uB2C8\uB2E4.");
  const b = await ctx.body();
  const share = await setShare(ctx.user.id, fid, b);
  return { ok: true, share };
});
on("DELETE", "/api/friends/:id", async (ctx) => {
  const fid = Number(ctx.params.id);
  if (!await areFriends(ctx.user.id, fid)) throw new HttpError(404, "\uCE5C\uAD6C\uAC00 \uC544\uB2D9\uB2C8\uB2E4.");
  await removeFriend(ctx.user.id, fid);
  return { ok: true };
});
on("POST", "/api/friends/:id/block", async (ctx) => {
  const fid = Number(ctx.params.id);
  if (fid === ctx.user.id) throw new HttpError(400, "\uC790\uC2E0\uC744 \uCC28\uB2E8\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  await blockUser(ctx.user.id, fid);
  return { ok: true };
});
on("DELETE", "/api/blocks/:id", async (ctx) => {
  await unblockUser(ctx.user.id, Number(ctx.params.id));
  return { ok: true };
});
on("GET", "/api/friends-calendar", async (ctx) => {
  const userId = ctx.user.id;
  const month = /^\d{4}-\d{2}$/.test(ctx.query("month") || "") ? ctx.query("month") : todayISO().slice(0, 7);
  const idsParam = ctx.query("ids");
  const ids = idsParam ? String(idsParam).split(",").map(Number).filter((n) => !Number.isNaN(n)) : await friendIds(userId);
  const allowed = [];
  for (const id of ids) if (await areFriends(userId, id)) allowed.push(id);
  const data = await sharedCalendar(userId, allowed, month);
  const holidays = await all(
    "SELECT date, name FROM holidays WHERE date >= ? AND date <= ?",
    data.start,
    data.end
  );
  return { ...data, holidays, today: todayISO(), friends_all: await friendIds(userId) };
});
on("GET", "/api/invites", async (ctx) => {
  const rows = await all("SELECT * FROM friend_invites WHERE user_id = ? ORDER BY id DESC", ctx.user.id);
  return {
    invites: rows.map((i) => ({
      id: i.id,
      code: i.code,
      token: i.token,
      expires_at: i.expires_at,
      created_at: i.created_at,
      used_at: i.used_at,
      revoked_at: i.revoked_at,
      status: inviteStatus(i),
      link: `/invite/${i.token}`
    }))
  };
});
on("POST", "/api/invites", async (ctx) => {
  const b = await ctx.body();
  const days = b.expires_in_days === null ? null : Math.max(1, Math.min(num(b.expires_in_days, 7), 90));
  const inv = await createInvite(ctx.user.id, { expires_in_days: days });
  return { ok: true, invite: { ...inv, status: "active", link: `/invite/${inv.token}` } };
});
on("POST", "/api/invites/:id/revoke", async (ctx) => {
  const ok = await revokeInvite(ctx.user.id, Number(ctx.params.id));
  if (!ok) throw new HttpError(404, "\uCD08\uB300\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  return { ok: true };
});
on("GET", "/api/invites/lookup", async (ctx) => {
  const code = ctx.query("code", "");
  const r = await resolveInvite({ code });
  if (!r.invite) throw new HttpError(404, "\uCD08\uB300\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.", "INVITE_INVALID");
  return {
    ok: r.ok,
    status: r.status,
    owner: r.owner,
    invite: { code: r.invite.code, token: r.invite.token, expires_at: r.invite.expires_at }
  };
});
on("POST", "/api/invites/accept", async (ctx) => {
  const b = await ctx.body();
  const owner = await acceptInvite(ctx.user.id, { token: b.token, code: b.code });
  return { ok: true, friend: owner, ...await meBundle(ctx.user) };
});
on("GET", "/api/public/invite/:token", async (ctx) => {
  const r = await resolveInvite({ token: ctx.params.token });
  if (!r.invite) throw new HttpError(404, "\uCD08\uB300\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.", "INVITE_INVALID");
  return {
    ok: r.ok,
    status: r.status,
    owner: r.owner ? { nickname: r.owner.nickname, avatar: r.owner.avatar } : null,
    expires_at: r.invite.expires_at
  };
}, { auth: false });
on("GET", "/api/requests", async (ctx) => {
  const userId = ctx.user.id;
  const received = await all(
    `SELECT r.*, u.nickname, u.avatar FROM friend_requests r JOIN users u ON u.id = r.from_user
     WHERE r.to_user = ? AND r.status = 'pending' ORDER BY r.id DESC`,
    userId
  );
  const sent = await all(
    `SELECT r.*, u.nickname, u.avatar FROM friend_requests r JOIN users u ON u.id = r.to_user
     WHERE r.from_user = ? ORDER BY r.id DESC LIMIT 30`,
    userId
  );
  const invites = await all("SELECT * FROM friend_invites WHERE user_id = ? ORDER BY id DESC", userId);
  const receivedOk = [];
  for (const r of received) if (!await blockedEither(userId, r.from_user)) receivedOk.push(r);
  const sentOut = [];
  for (const s of sent) sentOut.push({ ...s, blocked: await blockedEither(userId, s.to_user) });
  return {
    received: receivedOk,
    sent: sentOut,
    invites: invites.map((i) => ({ ...i, status: inviteStatus(i), link: `/invite/${i.token}` }))
  };
});
on("POST", "/api/requests/:id/accept", async (ctx) => {
  const r = await get(
    "SELECT * FROM friend_requests WHERE id = ? AND to_user = ? AND status = 'pending'",
    Number(ctx.params.id),
    ctx.user.id
  );
  if (!r) throw new HttpError(404, "\uC694\uCCAD\uC744 \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  if (await blockedEither(ctx.user.id, r.from_user)) throw new HttpError(403, "\uCC28\uB2E8\uB41C \uC0AC\uC6A9\uC790\uC785\uB2C8\uB2E4.");
  await makeFriends(ctx.user.id, r.from_user, r.from_user);
  const me = await get("SELECT nickname FROM users WHERE id = ?", ctx.user.id);
  await notify(
    r.from_user,
    "friend_accepted",
    "\uCE5C\uAD6C \uC694\uCCAD\uC774 \uC218\uB77D\uB410\uC5B4\uC694",
    `${me.nickname}\uB2D8\uC774 \uCE5C\uAD6C \uC694\uCCAD\uC744 \uC218\uB77D\uD588\uC2B5\uB2C8\uB2E4.`,
    `friend:${ctx.user.id}:${r.from_user}`
  );
  return { ok: true };
});
on("POST", "/api/requests/:id/decline", async (ctx) => {
  await run(
    "UPDATE friend_requests SET status = 'declined', responded_at = ? WHERE id = ? AND to_user = ? AND status = 'pending'",
    nowISO(),
    Number(ctx.params.id),
    ctx.user.id
  );
  return { ok: true };
});
on("GET", "/api/share-links", async (ctx) => {
  const rows = await all("SELECT * FROM readonly_share_links WHERE user_id = ? ORDER BY id DESC", ctx.user.id);
  return {
    links: rows.map((l) => ({
      id: l.id,
      token: l.token,
      expires_at: l.expires_at,
      paused: !!l.paused,
      has_password: !!l.password_hash,
      revoked_at: l.revoked_at,
      show_total: !!l.show_total,
      show_next_vacation: !!l.show_next_vacation,
      show_schedule: !!l.show_schedule,
      created_at: l.created_at,
      url: `/s/${l.token}`,
      status: l.revoked_at ? "revoked" : l.paused ? "paused" : l.expires_at && diffDays(l.expires_at, todayISO()) > 0 ? "expired" : "active"
    }))
  };
});
on("POST", "/api/share-links", async (ctx) => {
  const b = await ctx.body();
  const link = await createShareLink(ctx.user.id, {
    expires_at: b.expires_at,
    password: b.password || null,
    show_total: b.show_total !== false,
    show_next_vacation: b.show_next_vacation !== false,
    show_schedule: b.show_schedule !== false
  });
  return { ok: true, link: { ...link, url: `/s/${link.token}` } };
});
on("PATCH", "/api/share-links/:id", async (ctx) => {
  const b = await ctx.body();
  const link = await get(
    "SELECT * FROM readonly_share_links WHERE id = ? AND user_id = ?",
    Number(ctx.params.id),
    ctx.user.id
  );
  if (!link) throw new HttpError(404, "\uB9C1\uD06C\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  if (b.paused !== void 0) await toggleShareLink(ctx.user.id, link.id, !!b.paused);
  if (b.expires_at !== void 0) {
    await run(
      "UPDATE readonly_share_links SET expires_at = ?, updated_at = ? WHERE id = ?",
      b.expires_at && isValidISO(b.expires_at) ? b.expires_at : null,
      nowISO(),
      link.id
    );
  }
  return { ok: true };
});
on("DELETE", "/api/share-links/:id", async (ctx) => {
  const hard = ctx.query("hard") === "1";
  const ok = await revokeShareLink(ctx.user.id, Number(ctx.params.id), hard);
  if (!ok) throw new HttpError(404, "\uB9C1\uD06C\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  return { ok: true };
});
on("POST", "/api/share-links/:id/reissue", async (ctx) => {
  const old = await get(
    "SELECT * FROM readonly_share_links WHERE id = ? AND user_id = ?",
    Number(ctx.params.id),
    ctx.user.id
  );
  if (!old) throw new HttpError(404, "\uB9C1\uD06C\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.");
  await revokeShareLink(ctx.user.id, old.id, true);
  const link = await createShareLink(ctx.user.id, {
    expires_at: old.expires_at,
    show_total: !!old.show_total,
    show_next_vacation: !!old.show_next_vacation,
    show_schedule: !!old.show_schedule
  });
  return { ok: true, link: { ...link, url: `/s/${link.token}` } };
});
on("GET", "/api/public/share/:token", async (ctx) => {
  const view = await publicShareView(ctx.params.token, ctx.query("password"), todayISO());
  if (!view.ok) return { ...view, status: view.status || "error" };
  return view;
}, { auth: false });
on("POST", "/api/public/share/:token", async (ctx) => {
  const b = await ctx.body();
  return publicShareView(ctx.params.token, b.password || null, todayISO());
}, { auth: false });
async function handleApi(request) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method === "HEAD" ? "GET" : request.method;
  let matched = null;
  let params = null;
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = pathname.match(r.regex);
    if (m) {
      matched = r;
      params = {};
      r.keys.forEach((k, i) => {
        params[k] = decodeURIComponent(m[i + 1]);
      });
      break;
    }
  }
  if (!matched) return null;
  const secure = url.protocol === "https:";
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  const bearer = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const token = cookies[SESSION_COOKIE] || bearer || null;
  const cookieJar = [];
  const ctx = {
    request,
    url,
    params,
    token,
    user: null,
    query: (k, d = null) => url.searchParams.has(k) ? url.searchParams.get(k) : d,
    setSession: (t) => cookieJar.push(sessionCookie(t, SESSION_DAYS * 86400, secure)),
    clearSession: () => cookieJar.push(sessionCookie("", 0, secure)),
    body: async () => {
      const text = await request.text();
      if (!text) return {};
      try {
        return JSON.parse(text);
      } catch {
        throw new HttpError(400, "\uC798\uBABB\uB41C JSON \uD615\uC2DD\uC785\uB2C8\uB2E4.");
      }
    }
  };
  try {
    if (matched.auth) {
      ctx.user = await getUserBySession(token);
      if (!ctx.user) return json(401, { error: "\uB85C\uADF8\uC778\uC774 \uD544\uC694\uD569\uB2C8\uB2E4.", code: "UNAUTHORIZED" });
    }
    const out = await matched.handler(ctx);
    const headers = {};
    if (cookieJar.length) headers["Set-Cookie"] = cookieJar.join(", ");
    if (out instanceof Response) {
      for (const [k, v] of Object.entries(headers)) out.headers.append(k, v);
      return out;
    }
    return json(200, out ?? { ok: true }, headers);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error("[api]", err);
    const payload = {
      error: err.message || "\uC11C\uBC84 \uC624\uB958",
      code: err.code,
      ...err.extra || {},
      ...err.plan ? { plan: err.plan } : {},
      ...err.computed ? { computed: err.computed } : {},
      ...err.preview ? { preview: err.preview } : {}
    };
    return json(status, payload, cookieJar.length ? { "Set-Cookie": cookieJar.join(", ") } : {});
  }
}

// src/worker.js
var bootstrapped = false;
async function ensureBootstrapped(env) {
  if (bootstrapped) return;
  for (const stmt of splitStatements(SCHEMA_SQL)) {
    try {
      await env.DB.prepare(stmt).run();
    } catch (e) {
      if (!/already exists/i.test(String(e?.message || ""))) throw e;
    }
  }
  const countRes = await env.DB.prepare("SELECT COUNT(*) AS c FROM holidays").all();
  const c = Number(countRes.results && countRes.results[0] && countRes.results[0].c || 0);
  if (c === 0) {
    const rows = holidayRows();
    const CHUNK = 30;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      const ph = slice.map(() => "(?, ?)").join(", ");
      await env.DB.prepare(`INSERT OR REPLACE INTO holidays (date, name) VALUES ${ph}`).bind(...slice.flatMap((r) => [r.date, r.name])).run();
    }
  }
  bootstrapped = true;
}
var worker_default = {
  async fetch(request, env) {
    setDriver(createD1Driver(env.DB));
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        await ensureBootstrapped(env);
      } catch (e) {
        console.error("[bootstrap]", e);
      }
      const res = await handleApi(request);
      if (res) return res;
      return new Response(JSON.stringify({ error: "\uC5C6\uB294 API \uC785\uB2C8\uB2E4." }), {
        status: 404,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
      });
    }
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.status !== 404) return assetRes;
    return env.ASSETS.fetch(new Request(new URL("/index.html", url.origin).toString(), { method: "GET" }));
  },
  /**
   * Cron Trigger 훅 (선택).
   * 상시 서버가 없으므로 자동 지급은 요청 시점 catch-up 이 기본이고,
   * 이 핸들러는 향후 Cron Trigger 연결을 위한 진입점이다.
   */
  async scheduled(event, env) {
    setDriver(createD1Driver(env.DB));
    await ensureBootstrapped(env);
    const res = await env.DB.prepare("SELECT id FROM users").all();
    for (const u of res.results || []) {
      try {
        await runAutoAccrual(u.id);
      } catch (e) {
        console.error("[cron]", u.id, e);
      }
    }
  }
};
export {
  worker_default as default
};
