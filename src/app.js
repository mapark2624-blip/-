// 런타임 독립 API 라우터 — Cloudflare Worker 와 Node(개발) 양쪽에서 동일하게 동작한다.
// 표준 Request/Response 만 사용한다 (fs, path, 장기 실행 서버, 메모리 세션 없음).
import { all, get, run, tx } from './db/index.js';
import { todayISO, nowISO, diffDays, isValidISO, yearOf } from './lib/dates.js';
import { LEAVE_TYPES, UNITS_PER_DAY, toDays } from './lib/units.js';
import * as engine from './lib/engine.js';
import * as auth from './lib/auth.js';
import * as social from './lib/social.js';
import { NOTIFICATION_TYPES, markAllRead, notifyExpiringSoon, notify, listNotificationSettings } from './lib/notify.js';
import { demoAccounts } from './lib/seed.js';

const SESSION_COOKIE = 'yc_session';

class HttpError extends Error {
  constructor(status, message, code, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/* ----------------------------- 유틸 ----------------------------- */
export function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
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
  if (!isValidISO(v)) throw new HttpError(400, `${field} 값이 올바른 날짜가 아닙니다.`);
  return v;
}

function clampUnits(days, field = '수량') {
  const n = Math.round(Number(days) * UNITS_PER_DAY) / UNITS_PER_DAY;
  if (!Number.isFinite(n)) throw new HttpError(400, `${field}이 올바르지 않습니다.`);
  return Math.round(n * UNITS_PER_DAY);
}

function safeJson(s) {
  try {
    return JSON.parse(s || '[]');
  } catch {
    return [];
  }
}

function sessionCookie(token, maxAge, secure) {
  const base = `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
  return secure ? `${base}; Secure` : base;
}

/* ----------------------------- 라우터 ----------------------------- */
const routes = [];
function on(method, pattern, handler, opts = {}) {
  const keys = [];
  const regex = new RegExp('^' + pattern.replace(/:([A-Za-z_]+)/g, (_, k) => {
    keys.push(k);
    return '([^/]+)';
  }) + '$');
  routes.push({ method, regex, keys, handler, auth: opts.auth !== false });
}

/* ----------------------------- 공통 응답 ----------------------------- */
async function meBundle(user) {
  const settings = await engine.ensureSettings(user.id);
  await engine.ensureCurrentPeriod(user.id);
  // 로그인/조회 시점에 미처리 자동 지급을 반영 (idempotent)
  await engine.catchUpAccrual(user.id);
  const balances = await engine.computeBalances(user.id);
  await notifyExpiringSoon(user.id, balances.expiringSoon);
  const unread = await get(
    'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL', user.id
  );
  const pending = await get(
    "SELECT COUNT(*) AS c FROM friend_requests WHERE to_user = ? AND status = 'pending'", user.id
  );
  const nextAccrual = await engine.nextAccrualDate(user.id);
  const periods = await all(
    'SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date ASC', user.id
  );
  const holidays = await all('SELECT date, name FROM holidays');
  return {
    user: auth.publicUser(user),
    settings: {
      ...settings,
      allow_negative: !!settings.allow_negative,
      exclude_holidays: !!settings.exclude_holidays,
    },
    periods,
    balances,
    next_accrual: nextAccrual,
    unread: unread ? unread.c : 0,
    pending_requests: pending ? pending.c : 0,
    today: todayISO(),
    leave_types: LEAVE_TYPES,
    holidays: Object.fromEntries(holidays.map((h) => [h.date, h.name])),
  };
}

/* ============================== AUTH ============================== */
on('POST', '/api/auth/register', async (ctx) => {
  const b = await ctx.body();
  const email = String(b.email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, '이메일 형식이 올바르지 않습니다.');
  if (String(b.password || '').length < 4) throw new HttpError(400, '비밀번호는 4자 이상이어야 합니다.');
  const nickname = String(b.nickname || '').trim();
  if (!nickname) throw new HttpError(400, '이름 또는 닉네임을 입력해주세요.');
  if (await auth.findUserByEmail(email)) throw new HttpError(409, '이미 가입된 이메일입니다.', 'EMAIL_TAKEN');

  const id = await auth.createUser({ email, password: b.password, nickname, avatar: b.avatar || '🌱' });
  await engine.ensureSettings(id);
  await engine.ensureCurrentPeriod(id);

  const token = await auth.createSession(id);
  const user = await get('SELECT * FROM users WHERE id = ?', id);
  ctx.setSession(token);
  return { ok: true, session: token, ...(await meBundle(user)), pending_invite: b.invite_token || null };
}, { auth: false });

on('POST', '/api/auth/login', async (ctx) => {
  const b = await ctx.body();
  const user = await auth.findUserByEmail(b.email);
  if (!user || !(await auth.checkPassword(user, String(b.password || '')))) {
    throw new HttpError(401, '이메일 또는 비밀번호가 올바르지 않습니다.', 'BAD_CREDENTIALS');
  }
  const token = await auth.createSession(user.id);
  ctx.setSession(token);
  return { ok: true, session: token, ...(await meBundle(user)) };
}, { auth: false });

on('POST', '/api/auth/logout', async (ctx) => {
  await auth.destroySession(ctx.token);
  ctx.clearSession();
  return { ok: true };
});

on('GET', '/api/me', async (ctx) => meBundle(ctx.user));

on('GET', '/api/meta', async () => ({
  today: todayISO(),
  leave_types: LEAVE_TYPES,
  holiday_list: await all('SELECT date, name FROM holidays ORDER BY date'),
  notification_types: NOTIFICATION_TYPES,
  share_fields: social.SHARE_FIELDS,
  demo_accounts: demoAccounts(),
}), { auth: false });

on('POST', '/api/meta/demo-login', async (ctx) => {
  const b = await ctx.body();
  const allowed = demoAccounts().map((a) => a.email.toLowerCase());
  const email = String(b.email || '').toLowerCase();
  if (!allowed.includes(email)) throw new HttpError(403, '샘플 계정이 아닙니다.', 'DEMO_ONLY');
  const user = await auth.findUserByEmail(email);
  if (!user) throw new HttpError(404, '샘플 계정이 아직 준비되지 않았습니다.');
  const token = await auth.createSession(user.id);
  ctx.setSession(token);
  return { ok: true, ...(await meBundle(user)) };
}, { auth: false });

/* ============================== 온보딩 ============================== */
on('GET', '/api/onboarding', async (ctx) => {
  const s = await engine.ensureSettings(ctx.user.id);
  return { settings: s, today: todayISO(), onboarded: !!ctx.user.onboarded };
});

on('POST', '/api/onboarding', async (ctx) => {
  const b = await ctx.body();
  const userId = ctx.user.id;
  const mode = b.mode === 'simple' ? 'simple' : 'full';

  const nickname = String(b.nickname || ctx.user.nickname).trim().slice(0, 30);
  const avatar = String(b.avatar || ctx.user.avatar || '🌱').slice(0, 40);

  const startDate = mode === 'simple' ? todayISO() : requireDate(b.start_date || todayISO(), '입사일');
  const accrualType = b.accrual_type === 'yearly' ? 'yearly' : 'monthly';
  const monthlyUnits = clampUnits(b.monthly_units ?? 1, '월별 지급 수량');
  const monthlyDay = Math.min(Math.max(num(b.monthly_day, 1), 0), 28);
  const yearlyUnits = clampUnits(b.yearly_units ?? 12, '연간 지급 수량');
  const yearlyDate = /^\d{2}-\d{2}$/.test(String(b.yearly_date || '')) ? b.yearly_date : '01-01';
  const currentBalance = clampUnits(b.current_balance_days ?? 0, '현재 보유 연차');
  const usedThisYear = clampUnits(b.used_days ?? 0, '올해 사용한 연차');
  const expiryMode = ['year_end', 'anniversary', 'none'].includes(b.expiry_mode) ? b.expiry_mode : 'anniversary';
  const carryEnabled = b.carry_over_enabled ? 1 : 0;
  const carryMonths = Math.max(0, Math.min(num(b.carry_over_months, 12), 60));
  const carryMaxUnits = carryEnabled ? Math.max(0, clampUnits(b.carry_over_max_days ?? 0, '이월 한도')) : 0;
  const allowNegative = b.allow_negative === false ? 0 : 1;
  const excludeHolidays = b.exclude_holidays === false ? 0 : 1;

  const t = nowISO();
  await tx(async () => {
    await run('UPDATE users SET nickname = ?, avatar = ?, onboarded = 1, updated_at = ? WHERE id = ?',
      nickname, avatar, t, userId);
    await run(
      `UPDATE leave_policies SET accrual_type = ?, monthly_units = ?, monthly_day = ?, yearly_units = ?,
        yearly_date = ?, start_date = ?, expiry_mode = ?, allow_negative = ?, exclude_holidays = ?,
        carryover_enabled = ?, carryover_max_units = ?, carryover_months = ?, updated_at = ?
       WHERE user_id = ?`,
      accrualType, monthlyUnits, monthlyDay, yearlyUnits, yearlyDate, startDate, expiryMode,
      allowNegative, excludeHolidays, carryEnabled, carryMaxUnits, carryMonths, t, userId
    );
    await run('DELETE FROM leave_policy_periods WHERE user_id = ?', userId);
    await run(
      `INSERT INTO leave_policy_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
        yearly_units, yearly_date, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      userId, startDate, accrualType, monthlyUnits, monthlyDay, yearlyUnits, yearlyDate, t, t
    );
    await run('DELETE FROM leave_allocations WHERE usage_id IN (SELECT id FROM leave_usage WHERE user_id = ?)', userId);
    await run('DELETE FROM leave_usage WHERE user_id = ?', userId);
    await run('DELETE FROM leave_ledger WHERE user_id = ?', userId);
    await run('DELETE FROM leave_policy_history WHERE user_id = ?', userId);
  });

  const year = yearOf(todayISO());
  const from = mode === 'full' ? `${year}-01-01` : todayISO();
  if (mode === 'full') {
    await engine.runAutoAccrual(userId, todayISO(), { from, silent: true });
  } else {
    // 간편 설정: 이번 달은 보유 연차로 갈음 (중복 지급 방지 마커)
    await run(
      `INSERT OR IGNORE INTO leave_ledger (user_id, leave_type, source, auto_key, basis_date, amount_units, reason,
        expires_on, memo, created_at, updated_at)
       VALUES (?, 'annual', 'auto', ?, ?, 0, '간편 설정 시작(이번 달 지급 처리)', ?, '', ?, ?)`,
      userId, `monthly:${year}-${String(Number(todayISO().slice(5, 7))).padStart(2, '0')}`,
      todayISO(), engine.computeExpiry(todayISO(), expiryMode), t, t
    );
  }

  const balances = await engine.computeBalances(userId);
  const diff = currentBalance - balances.total;
  if (diff !== 0) {
    await engine.insertGrant(userId, {
      leave_type: 'annual',
      source: 'setup',
      basis_date: mode === 'simple' ? todayISO() : from,
      amount_units: diff,
      reason: mode === 'simple' ? '현재 보유 연차 입력(간편 설정)' : '초기 보유 연차 조정',
      expires_on: engine.computeExpiry(mode === 'simple' ? todayISO() : `${year}-01-01`, expiryMode),
      memo: '',
    });
  }

  if (usedThisYear > 0) {
    await run(
      `INSERT INTO leave_usage (user_id, start_date, end_date, kind, units, leave_type, allocation_mode, reason,
        memo, share_calendar, working_dates, is_summary, created_at, updated_at)
       VALUES (?, ?, ?, 'day', ?, 'annual', 'manual', '초기 설정: 올해 사용한 연차(요약)', '', 0, '[]', 1, ?, ?)`,
      userId, `${year}-01-01`, `${year}-01-01`, usedThisYear, t, t
    );
  }

  await engine.reallocateAll(userId);
  return { ok: true, mode, ...(await meBundle(await get('SELECT * FROM users WHERE id = ?', userId))) };
});

/* ============================== 설정 ============================== */
on('PUT', '/api/settings', async (ctx) => {
  const b = await ctx.body();
  const userId = ctx.user.id;
  const s = await engine.ensureSettings(userId);
  const allowNegative = b.allow_negative === undefined ? s.allow_negative : (b.allow_negative ? 1 : 0);
  const excludeHolidays = b.exclude_holidays === undefined ? s.exclude_holidays : (b.exclude_holidays ? 1 : 0);
  const expiryMode = ['year_end', 'anniversary', 'none'].includes(b.expiry_mode) ? b.expiry_mode : s.expiry_mode;
  const carryEnabled = b.carry_over_enabled === undefined ? Number(s.carryover_enabled) : (b.carry_over_enabled ? 1 : 0);
  const carryMonths = b.carry_over_months === undefined
    ? Number(s.carryover_months ?? 12)
    : Math.max(0, Math.min(num(b.carry_over_months, 12), 60));
  const carryMaxUnits = b.carry_over_max_days === undefined
    ? Number(s.carryover_max_units || 0)
    : (carryEnabled ? Math.max(0, clampUnits(b.carry_over_max_days ?? 0, '이월 한도')) : 0);
  const nickname = b.nickname ? String(b.nickname).trim().slice(0, 30) : ctx.user.nickname;
  const avatar = b.avatar ? String(b.avatar).slice(0, 40) : ctx.user.avatar;

  if (b.password && String(b.password).length < 4) {
    throw new HttpError(400, '비밀번호는 4자 이상이어야 합니다.');
  }
  const t = nowISO();
  await run(
    `UPDATE leave_policies SET allow_negative = ?, exclude_holidays = ?, expiry_mode = ?,
      carryover_enabled = ?, carryover_max_units = ?, carryover_months = ?, updated_at = ?
     WHERE user_id = ?`,
    allowNegative, excludeHolidays, expiryMode, carryEnabled, carryMaxUnits, carryMonths, t, userId
  );
  await run('UPDATE users SET nickname = ?, avatar = ?, updated_at = ? WHERE id = ?', nickname, avatar, t, userId);
  if (b.password) await auth.setPassword(userId, b.password);
  return { ok: true, ...(await meBundle(await get('SELECT * FROM users WHERE id = ?', userId))) };
});

on('GET', '/api/settings/notifications', async (ctx) => ({
  types: await listNotificationSettings(ctx.user.id),
}));

on('PUT', '/api/settings/notifications', async (ctx) => {
  const b = await ctx.body();
  const type = String(b.type || '');
  if (!NOTIFICATION_TYPES.find((t) => t.type === type)) throw new HttpError(400, '알 수 없는 알림 종류입니다.');
  await run(
    `INSERT INTO notification_settings (user_id, type, enabled, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, type) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
    ctx.user.id, type, b.enabled ? 1 : 0, nowISO()
  );
  return { ok: true };
});

/* ============================== 지급 방식 ============================== */
on('GET', '/api/accrual', async (ctx) => {
  const userId = ctx.user.id;
  const s = await engine.ensureSettings(userId);
  await engine.ensureCurrentPeriod(userId);
  await engine.catchUpAccrual(userId);
  return {
    settings: s,
    periods: await all('SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date ASC', userId),
    next: await engine.nextAccrualDate(userId),
    balances: await engine.computeBalances(userId),
  };
});

on('PUT', '/api/accrual/settings', async (ctx) => {
  const b = await ctx.body();
  const userId = ctx.user.id;
  const s = await engine.ensureSettings(userId);
  const monthlyUnits = b.monthly_units === undefined ? s.monthly_units : clampUnits(b.monthly_units, '월별 지급 수량');
  const monthlyDay = b.monthly_day === undefined ? s.monthly_day : Math.min(Math.max(num(b.monthly_day, 1), 0), 28);
  const yearlyUnits = b.yearly_units === undefined ? s.yearly_units : clampUnits(b.yearly_units, '연간 지급 수량');
  const yearlyDate = /^\d{2}-\d{2}$/.test(String(b.yearly_date || '')) ? b.yearly_date : s.yearly_date;
  const startDate = b.start_date && isValidISO(b.start_date) ? b.start_date : s.start_date;

  await run(
    `UPDATE leave_policies SET monthly_units = ?, monthly_day = ?, yearly_units = ?, yearly_date = ?,
      start_date = ?, updated_at = ? WHERE user_id = ?`,
    monthlyUnits, monthlyDay, yearlyUnits, yearlyDate, startDate, nowISO(), userId
  );
  const cur = await get(
    'SELECT * FROM leave_policy_periods WHERE user_id = ? AND end_date IS NULL ORDER BY start_date DESC LIMIT 1', userId
  );
  if (cur) {
    await run(
      'UPDATE leave_policy_periods SET monthly_units = ?, monthly_day = ?, yearly_units = ?, yearly_date = ?, start_date = ?, updated_at = ? WHERE id = ?',
      monthlyUnits, monthlyDay, yearlyUnits, yearlyDate, startDate, nowISO(), cur.id
    );
  }
  await engine.runAutoAccrual(userId);
  return { ok: true, ...(await meBundle(ctx.user)) };
});

on('POST', '/api/accrual/preview', async (ctx) => {
  const b = await ctx.body();
  const toType = b.to_type === 'yearly' ? 'yearly' : 'monthly';
  const effective = requireDate(b.effective_date || todayISO(), '변경 적용일');
  const handling = ['keep', 'auto', 'manual'].includes(b.handling) ? b.handling : 'keep';
  return engine.previewAccrualChange(ctx.user.id, {
    to_type: toType, effective_date: effective, handling,
    adjust_units: Math.round(num(b.adjust_units, 0) * UNITS_PER_DAY),
    monthly_units: b.monthly_units == null ? undefined : clampUnits(b.monthly_units, '월별 지급 수량'),
    monthly_day: b.monthly_day,
    yearly_units: b.yearly_units == null ? undefined : clampUnits(b.yearly_units, '연간 지급 수량'),
    yearly_date: b.yearly_date,
  });
});

on('POST', '/api/accrual/change', async (ctx) => {
  const b = await ctx.body();
  const toType = b.to_type === 'yearly' ? 'yearly' : 'monthly';
  const effective = requireDate(b.effective_date || todayISO(), '변경 적용일');
  const handling = ['keep', 'auto', 'manual'].includes(b.handling) ? b.handling : 'keep';
  const out = await engine.applyAccrualChange(ctx.user.id, {
    to_type: toType,
    effective_date: effective,
    handling,
    adjust_units: Math.round(num(b.adjust_units, 0) * UNITS_PER_DAY),
    monthly_units: b.monthly_units == null ? undefined : clampUnits(b.monthly_units, '월별 지급 수량'),
    monthly_day: b.monthly_day,
    yearly_units: b.yearly_units == null ? undefined : clampUnits(b.yearly_units, '연간 지급 수량'),
    yearly_date: b.yearly_date,
    reason: String(b.reason || ''),
    force: !!b.force,
  });
  return { ok: true, ...out, ...(await meBundle(ctx.user)) };
});

on('GET', '/api/accrual/changes', async (ctx) => ({
  changes: await all('SELECT * FROM leave_policy_history WHERE user_id = ? ORDER BY id DESC', ctx.user.id),
}));

on('POST', '/api/accrual/run', async (ctx) => {
  const created = await engine.runAutoAccrual(ctx.user.id);
  await engine.reallocateAll(ctx.user.id);
  return { ok: true, created, balances: await engine.computeBalances(ctx.user.id) };
});

/* ============================== 발생(grants) ============================== */
function grantPayload(b, settings) {
  const leaveType = LEAVE_TYPES.includes(b.leave_type) ? b.leave_type : null;
  if (!leaveType) throw new HttpError(400, '휴가 종류를 선택해주세요.');
  const basis = requireDate(b.basis_date, '발생 날짜');
  const amount = clampUnits(b.amount_days, '발생 수량');
  if (amount === 0) throw new HttpError(400, '발생 수량은 0이 될 수 없습니다.');
  if (amount % 1 !== 0) throw new HttpError(400, '휴가 수량은 0.25일 단위로 입력해주세요.');
  const expires = b.expires_on ? requireDate(b.expires_on, '만료일') : engine.computeExpiry(basis, settings.expiry_mode);
  return {
    leave_type: leaveType,
    basis_date: basis,
    amount_units: amount,
    reason: String(b.reason || '').slice(0, 200),
    expires_on: expires,
    memo: String(b.memo || '').slice(0, 500),
    work_date: b.work_date && isValidISO(b.work_date) ? b.work_date : null,
    work_hours: b.work_hours == null || b.work_hours === '' ? null : num(b.work_hours, 0),
  };
}

on('GET', '/api/grants', async (ctx) => {
  const balances = await engine.computeBalances(ctx.user.id);
  return { grants: balances.grants, balances };
});

on('POST', '/api/grants', async (ctx) => {
  const b = await ctx.body();
  const s = await engine.ensureSettings(ctx.user.id);
  const payload = grantPayload(b, s);
  if (payload.leave_type === 'annual') {
    throw new HttpError(400, '연차는 지급 방식 설정을 통해 발생합니다. 보상휴가/대체휴가를 등록하거나 지급 방식을 변경해주세요.', 'ANNUAL_MANUAL');
  }
  const id = await engine.insertGrant(ctx.user.id, { ...payload, source: 'manual' });
  await engine.reallocateAll(ctx.user.id);
  return { ok: true, id, balances: await engine.computeBalances(ctx.user.id) };
});

on('POST', '/api/grants/annual-adjust', async (ctx) => {
  const b = await ctx.body();
  const s = await engine.ensureSettings(ctx.user.id);
  const basis = requireDate(b.basis_date || todayISO(), '조정 날짜');
  const amount = clampUnits(b.amount_days, '조정 수량');
  if (amount === 0) throw new HttpError(400, '조정 수량을 입력해주세요.');
  const balances = await engine.computeBalances(ctx.user.id);
  const after = balances.byType.annual + amount;
  if (after < 0 && !s.allow_negative && !b.force) {
    throw new HttpError(400, '조정 후 연차 잔여가 음수가 됩니다. 마이너스 연차 허용 여부를 확인해주세요.', 'NEGATIVE_NOT_ALLOWED', { after });
  }
  const id = await engine.insertGrant(ctx.user.id, {
    leave_type: 'annual',
    source: 'manual',
    basis_date: basis,
    amount_units: amount,
    reason: String(b.reason || '직접 조정').slice(0, 200),
    expires_on: b.expires_on && isValidISO(b.expires_on)
      ? b.expires_on
      : engine.computeExpiry(basis, s.expiry_mode),
    memo: String(b.memo || '').slice(0, 500),
  });
  await engine.reallocateAll(ctx.user.id);
  return { ok: true, id, balances: await engine.computeBalances(ctx.user.id) };
});

on('PUT', '/api/grants/:id', async (ctx) => {
  const b = await ctx.body();
  const g = await get('SELECT * FROM leave_ledger WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
  if (!g) throw new HttpError(404, '내역을 찾을 수 없습니다.');
  const s = await engine.ensureSettings(ctx.user.id);
  if (g.source === 'auto' && !b.confirm_auto) {
    throw new HttpError(409, '자동 지급 내역을 수정하면 향후 자동 지급 계산에 영향을 줄 수 있습니다. 확인 후 다시 시도해주세요.', 'AUTO_GRANT_WARNING');
  }
  const payload = grantPayload({
    ...g, ...b,
    amount_days: b.amount_days ?? toDays(g.amount_units),
    basis_date: b.basis_date || g.basis_date,
    leave_type: b.leave_type || g.leave_type,
  }, s);
  if (payload.leave_type !== g.leave_type && g.source === 'auto') {
    throw new HttpError(400, '자동 지급된 연차의 종류는 변경할 수 없습니다.');
  }
  await run(
    `UPDATE leave_ledger SET leave_type = ?, basis_date = ?, amount_units = ?, reason = ?, expires_on = ?, memo = ?,
      work_date = ?, work_hours = ?, updated_at = ? WHERE id = ?`,
    payload.leave_type, payload.basis_date, payload.amount_units, payload.reason, payload.expires_on,
    payload.memo, payload.work_date, payload.work_hours, nowISO(), g.id
  );
  await engine.reallocateAll(ctx.user.id);
  return { ok: true, balances: await engine.computeBalances(ctx.user.id) };
});

on('DELETE', '/api/grants/:id', async (ctx) => {
  const g = await get('SELECT * FROM leave_ledger WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
  if (!g) throw new HttpError(404, '내역을 찾을 수 없습니다.');
  if (g.source === 'auto' && ctx.query('confirm_auto') !== '1') {
    throw new HttpError(409, '자동 지급 내역을 삭제하면 향후 자동 지급에 영향을 줄 수 있습니다. 확인 후 다시 시도해주세요.', 'AUTO_GRANT_WARNING');
  }
  await run('DELETE FROM leave_ledger WHERE id = ?', g.id);
  await engine.reallocateAll(ctx.user.id);
  return { ok: true, balances: await engine.computeBalances(ctx.user.id) };
});

/* ============================== 사용(usages) ============================== */
async function usageInput(ctx) {
  const b = await ctx.body();
  const s = await engine.ensureSettings(ctx.user.id);
  const start = requireDate(b.start_date, '시작일');
  const end = b.end_date ? requireDate(b.end_date, '종료일') : start;
  if (diffDays(start, end) < 0) throw new HttpError(400, '종료일이 시작일보다 빠릅니다.');
  const kind = ['day', 'half', 'quarter'].includes(b.kind) ? b.kind : 'day';
  const leaveType = LEAVE_TYPES.includes(b.leave_type) ? b.leave_type : 'annual';
  const mode = b.allocation_mode === 'auto' ? 'auto' : 'manual';
  const holidayMap = await engine.getHolidayMapCached();
  const computed = engine.computeUsageDates({
    start_date: start, end_date: end, kind, holidayMap, excludeHolidays: s.exclude_holidays,
  });
  return {
    b, s, start, end, kind, leaveType, mode, computed,
    time_slot: b.time_slot === 'pm' ? 'pm' : b.time_slot === 'am' ? 'am' : null,
    reason: String(b.reason || '').slice(0, 200),
    memo: String(b.memo || '').slice(0, 500),
    share_calendar: b.share_calendar === false ? 0 : 1,
  };
}

on('POST', '/api/usages/preview', async (ctx) => {
  const data = await usageInput(ctx);
  const plan = data.computed.units
    ? await engine.planUsage(ctx.user.id, {
      units: data.computed.units, leave_type: data.leaveType, mode: data.mode, start_date: data.start,
    })
    : null;
  return {
    computed: data.computed,
    plan,
    used_days: toDays(data.computed.units),
    exclude_holidays: !!data.s.exclude_holidays,
    allow_negative: !!data.s.allow_negative,
  };
});

on('POST', '/api/usages', async (ctx) => {
  const data = await usageInput(ctx);
  const out = await engine.createUsage(ctx.user.id, {
    start_date: data.start, end_date: data.end, kind: data.kind, time_slot: data.time_slot,
    leave_type: data.leaveType, allocation_mode: data.mode, reason: data.reason,
    memo: data.memo, share_calendar: !!data.share_calendar, force: !!(data.b && data.b.force),
  });
  return { ok: true, ...out, balances: await engine.computeBalances(ctx.user.id) };
});

on('GET', '/api/usages', async (ctx) => {
  const rows = await all(
    'SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 ORDER BY start_date DESC, id DESC', ctx.user.id
  );
  return {
    usages: rows.map((u) => ({
      ...u,
      working_dates: safeJson(u.working_dates),
      share_calendar: !!u.share_calendar,
      days: toDays(u.units),
    })),
  };
});

on('PUT', '/api/usages/:id', async (ctx) => {
  const id = Number(ctx.params.id);
  const existing = await get('SELECT * FROM leave_usage WHERE id = ? AND user_id = ?', id, ctx.user.id);
  if (!existing) throw new HttpError(404, '내역을 찾을 수 없습니다.');
  const data = await usageInput(ctx);
  if (!data.computed.units) throw new HttpError(400, data.computed.empty_reason || '차감할 휴가가 없습니다.', 'NO_WORKING_DAYS');
  await run(
    `UPDATE leave_usage SET start_date = ?, end_date = ?, kind = ?, time_slot = ?, units = ?, leave_type = ?,
      allocation_mode = ?, reason = ?, memo = ?, share_calendar = ?, working_dates = ?, excluded_weekend = ?,
      excluded_holiday = ?, updated_at = ? WHERE id = ?`,
    data.start, data.end, data.kind, data.time_slot, data.computed.units, data.leaveType, data.mode,
    data.reason, data.memo, data.share_calendar, JSON.stringify(data.computed.working_dates),
    data.computed.excluded_weekend, data.computed.excluded_holiday, nowISO(), id
  );
  await engine.reallocateAll(ctx.user.id);
  return { ok: true, computed: data.computed, balances: await engine.computeBalances(ctx.user.id) };
});

on('DELETE', '/api/usages/:id', async (ctx) => {
  const id = Number(ctx.params.id);
  const existing = await get('SELECT * FROM leave_usage WHERE id = ? AND user_id = ?', id, ctx.user.id);
  if (!existing) throw new HttpError(404, '내역을 찾을 수 없습니다.');
  await run('DELETE FROM leave_usage WHERE id = ?', id);
  await engine.reallocateAll(ctx.user.id);
  return { ok: true, balances: await engine.computeBalances(ctx.user.id) };
});

/* ============================== 대시보드/달력/내역 ============================== */
on('GET', '/api/dashboard', async (ctx) => {
  const userId = ctx.user.id;
  await engine.catchUpAccrual(userId);
  const balances = await engine.computeBalances(userId);
  await notifyExpiringSoon(userId, balances.expiringSoon);
  const today = todayISO();

  const allUsages = await all(
    'SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 ORDER BY start_date ASC', userId
  );
  // '다음 휴가' = 오늘이 속했거나 앞으로 예정된 휴가 중 가장 가까운 것
  const nextVacation = allUsages.find((u) => diffDays(u.end_date, today) <= 0) || null;

  const recent = [];
  for (const g of balances.grants) {
    recent.push({
      kind: 'grant', id: g.id, date: g.basis_date, leave_type: g.leave_type, units: g.amount_units,
      source: g.source, reason: g.reason, memo: g.memo, created_at: g.created_at,
    });
  }
  for (const u of allUsages) {
    recent.push({
      kind: 'usage', id: u.id, date: u.start_date, leave_type: u.leave_type, units: -u.units,
      source: 'usage', reason: u.reason, memo: u.memo, created_at: u.created_at,
    });
  }
  recent.sort((a, b) => (a.date === b.date ? (a.created_at < b.created_at ? 1 : -1) : (a.date < b.date ? 1 : -1)));

  const friendNext = [];
  for (const fid of await social.friendIds(userId)) {
    const fv = await social.friendView(userId, fid);
    if (!fv) continue;
    friendNext.push({
      id: fv.id, nickname: fv.nickname, avatar: fv.avatar,
      total: fv.total, next_vacation: fv.next_vacation,
    });
  }
  friendNext.sort((a, b) => {
    const ad = a.next_vacation?.start_date || '9999';
    const bd = b.next_vacation?.start_date || '9999';
    return ad < bd ? -1 : 1;
  });

  const together = await social.friendUsageOnMyDates(userId, await social.friendIds(userId));

  return {
    balances,
    next_accrual: await engine.nextAccrualDate(userId),
    next_vacation: nextVacation ? {
      ...nextVacation, working_dates: safeJson(nextVacation.working_dates), days: toDays(nextVacation.units),
    } : null,
    recent: recent.slice(0, 8),
    friend_next: friendNext,
    together,
    today,
  };
});

on('GET', '/api/ledger', async (ctx) => {
  const userId = ctx.user.id;
  const grants = await all('SELECT * FROM leave_ledger WHERE user_id = ? ORDER BY basis_date ASC, id ASC', userId);
  const usages = await all('SELECT * FROM leave_usage WHERE user_id = ? ORDER BY start_date ASC, id ASC', userId);

  const entries = [];
  for (const g of grants) {
    entries.push({
      kind: 'grant', id: g.id, date: g.basis_date, leave_type: g.leave_type, units: g.amount_units,
      source: g.source, reason: g.reason, memo: g.memo, expires_on: g.expires_on,
      work_date: g.work_date, work_hours: g.work_hours, created_at: g.created_at,
    });
  }
  for (const u of usages) {
    entries.push({
      kind: 'usage', id: u.id, date: u.start_date, end_date: u.end_date, leave_type: u.leave_type,
      units: -u.units, source: 'usage', reason: u.reason, memo: u.memo, kind_detail: u.kind,
      is_summary: !!u.is_summary, created_at: u.created_at,
      working_dates: safeJson(u.working_dates),
    });
  }
  entries.sort((a, b) => (a.date === b.date ? (a.kind === 'grant' ? -1 : 1) : (a.date < b.date ? -1 : 1)));

  let running = 0;
  for (const e of entries) {
    running += e.units;
    e.balance_after = running;
  }
  return { entries: entries.reverse() };
});

on('GET', '/api/calendar', async (ctx) => {
  const userId = ctx.user.id;
  const month = /^\d{4}-\d{2}$/.test(ctx.query('month') || '') ? ctx.query('month') : todayISO().slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = `${month}-01`;
  const end = `${month}-${String(daysInMonth).padStart(2, '0')}`;

  const mine = [];
  for (const u of await all('SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0', userId)) {
    for (const d of safeJson(u.working_dates)) {
      if (d >= start && d <= end) {
        mine.push({ date: d, leave_type: u.leave_type, units: u.units, kind: u.kind, reason: u.reason, usage_id: u.id });
      }
    }
  }
  const holidays = await all(
    'SELECT date, name FROM holidays WHERE date >= ? AND date <= ?', start, end
  );
  return { month, mine, holidays, today: todayISO() };
});

/* ============================== 알림 ============================== */
on('GET', '/api/notifications', async (ctx) => {
  const rows = await all(
    'SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60', ctx.user.id
  );
  const unread = await get(
    'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL', ctx.user.id
  );
  return { notifications: rows, unread: unread.c };
});

on('POST', '/api/notifications/read-all', async (ctx) => {
  await markAllRead(ctx.user.id);
  return { ok: true };
});

/* ============================== 친구 ============================== */
on('GET', '/api/friends', async (ctx) => {
  const userId = ctx.user.id;
  const ids = await social.friendIds(userId);
  const list = [];
  for (const fid of ids) {
    const fv = await social.friendView(userId, fid);
    if (fv) list.push(fv);
  }
  const blocked = await all(
    `SELECT b.blocked_id AS id, u.nickname, u.avatar FROM blocks b JOIN users u ON u.id = b.blocked_id
     WHERE b.blocker_id = ?`, userId
  );
  const togetherMap = new Map();
  for (const t of await social.friendUsageOnMyDates(userId, ids)) togetherMap.set(t.id, t.dates);
  return {
    friends: list.map((f) => ({ ...f, together_dates: togetherMap.get(f.id) || [] })),
    blocked,
    share_fields: social.SHARE_FIELDS,
  };
});

on('GET', '/api/friends/together', async (ctx) => {
  const idsParam = ctx.query('ids');
  const ids = idsParam
    ? String(idsParam).split(',').map(Number).filter((n) => !Number.isNaN(n))
    : await social.friendIds(ctx.user.id);
  const allowed = [];
  for (const id of ids) if (await social.areFriends(ctx.user.id, id)) allowed.push(id);
  return {
    together: await social.findTogetherDates(ctx.user.id, allowed, todayISO(), 120),
    my_friend_days: await social.friendUsageOnMyDates(ctx.user.id, allowed),
  };
});

on('GET', '/api/friends/:id', async (ctx) => {
  const fid = Number(ctx.params.id);
  const fv = await social.friendView(ctx.user.id, fid);
  if (!fv) throw new HttpError(404, '친구 정보를 볼 수 없습니다.', 'NOT_FRIEND');
  const together = await social.findTogetherDates(ctx.user.id, [fid], todayISO(), 120);
  return { friend: fv, together, share_fields: social.SHARE_FIELDS };
});

on('PUT', '/api/friends/:id/share', async (ctx) => {
  const fid = Number(ctx.params.id);
  if (!(await social.areFriends(ctx.user.id, fid))) throw new HttpError(403, '친구만 공유 범위를 설정할 수 있습니다.');
  const b = await ctx.body();
  const share = await social.setShare(ctx.user.id, fid, b);
  return { ok: true, share };
});

on('DELETE', '/api/friends/:id', async (ctx) => {
  const fid = Number(ctx.params.id);
  if (!(await social.areFriends(ctx.user.id, fid))) throw new HttpError(404, '친구가 아닙니다.');
  await social.removeFriend(ctx.user.id, fid);
  return { ok: true };
});

on('POST', '/api/friends/:id/block', async (ctx) => {
  const fid = Number(ctx.params.id);
  if (fid === ctx.user.id) throw new HttpError(400, '자신을 차단할 수 없습니다.');
  await social.blockUser(ctx.user.id, fid);
  return { ok: true };
});

on('DELETE', '/api/blocks/:id', async (ctx) => {
  await social.unblockUser(ctx.user.id, Number(ctx.params.id));
  return { ok: true };
});

on('GET', '/api/friends-calendar', async (ctx) => {
  const userId = ctx.user.id;
  const month = /^\d{4}-\d{2}$/.test(ctx.query('month') || '') ? ctx.query('month') : todayISO().slice(0, 7);
  const idsParam = ctx.query('ids');
  const ids = idsParam
    ? String(idsParam).split(',').map(Number).filter((n) => !Number.isNaN(n))
    : await social.friendIds(userId);
  const allowed = [];
  for (const id of ids) if (await social.areFriends(userId, id)) allowed.push(id);
  const data = await social.sharedCalendar(userId, allowed, month);
  const holidays = await all(
    'SELECT date, name FROM holidays WHERE date >= ? AND date <= ?', data.start, data.end
  );
  return { ...data, holidays, today: todayISO(), friends_all: await social.friendIds(userId) };
});

/* ============================== 초대 ============================== */
on('GET', '/api/invites', async (ctx) => {
  const rows = await all('SELECT * FROM friend_invites WHERE user_id = ? ORDER BY id DESC', ctx.user.id);
  return {
    invites: rows.map((i) => ({
      id: i.id,
      code: i.code,
      token: i.token,
      expires_at: i.expires_at,
      created_at: i.created_at,
      used_at: i.used_at,
      revoked_at: i.revoked_at,
      status: social.inviteStatus(i),
      link: `/invite/${i.token}`,
    })),
  };
});

on('POST', '/api/invites', async (ctx) => {
  const b = await ctx.body();
  const days = b.expires_in_days === null ? null : Math.max(1, Math.min(num(b.expires_in_days, 7), 90));
  const inv = await social.createInvite(ctx.user.id, { expires_in_days: days });
  return { ok: true, invite: { ...inv, status: 'active', link: `/invite/${inv.token}` } };
});

on('POST', '/api/invites/:id/revoke', async (ctx) => {
  const ok = await social.revokeInvite(ctx.user.id, Number(ctx.params.id));
  if (!ok) throw new HttpError(404, '초대를 찾을 수 없습니다.');
  return { ok: true };
});

on('GET', '/api/invites/lookup', async (ctx) => {
  const code = ctx.query('code', '');
  const r = await social.resolveInvite({ code });
  if (!r.invite) throw new HttpError(404, '초대를 찾을 수 없습니다.', 'INVITE_INVALID');
  return {
    ok: r.ok,
    status: r.status,
    owner: r.owner,
    invite: { code: r.invite.code, token: r.invite.token, expires_at: r.invite.expires_at },
  };
});

on('POST', '/api/invites/accept', async (ctx) => {
  const b = await ctx.body();
  const owner = await social.acceptInvite(ctx.user.id, { token: b.token, code: b.code });
  return { ok: true, friend: owner, ...(await meBundle(ctx.user)) };
});

on('GET', '/api/public/invite/:token', async (ctx) => {
  const r = await social.resolveInvite({ token: ctx.params.token });
  if (!r.invite) throw new HttpError(404, '초대를 찾을 수 없습니다.', 'INVITE_INVALID');
  return {
    ok: r.ok,
    status: r.status,
    owner: r.owner ? { nickname: r.owner.nickname, avatar: r.owner.avatar } : null,
    expires_at: r.invite.expires_at,
  };
}, { auth: false });

/* ============================== 친구 요청 ============================== */
on('GET', '/api/requests', async (ctx) => {
  const userId = ctx.user.id;
  const received = await all(
    `SELECT r.*, u.nickname, u.avatar FROM friend_requests r JOIN users u ON u.id = r.from_user
     WHERE r.to_user = ? AND r.status = 'pending' ORDER BY r.id DESC`, userId
  );
  const sent = await all(
    `SELECT r.*, u.nickname, u.avatar FROM friend_requests r JOIN users u ON u.id = r.to_user
     WHERE r.from_user = ? ORDER BY r.id DESC LIMIT 30`, userId
  );
  const invites = await all('SELECT * FROM friend_invites WHERE user_id = ? ORDER BY id DESC', userId);
  const receivedOk = [];
  for (const r of received) if (!(await social.blockedEither(userId, r.from_user))) receivedOk.push(r);
  const sentOut = [];
  for (const s of sent) sentOut.push({ ...s, blocked: await social.blockedEither(userId, s.to_user) });
  return {
    received: receivedOk,
    sent: sentOut,
    invites: invites.map((i) => ({ ...i, status: social.inviteStatus(i), link: `/invite/${i.token}` })),
  };
});

on('POST', '/api/requests/:id/accept', async (ctx) => {
  const r = await get(
    "SELECT * FROM friend_requests WHERE id = ? AND to_user = ? AND status = 'pending'",
    Number(ctx.params.id), ctx.user.id
  );
  if (!r) throw new HttpError(404, '요청을 찾을 수 없습니다.');
  if (await social.blockedEither(ctx.user.id, r.from_user)) throw new HttpError(403, '차단된 사용자입니다.');
  await social.makeFriends(ctx.user.id, r.from_user, r.from_user);
  const me = await get('SELECT nickname FROM users WHERE id = ?', ctx.user.id);
  await notify(r.from_user, 'friend_accepted', '친구 요청이 수락됐어요',
    `${me.nickname}님이 친구 요청을 수락했습니다.`, `friend:${ctx.user.id}:${r.from_user}`);
  return { ok: true };
});

on('POST', '/api/requests/:id/decline', async (ctx) => {
  await run(
    "UPDATE friend_requests SET status = 'declined', responded_at = ? WHERE id = ? AND to_user = ? AND status = 'pending'",
    nowISO(), Number(ctx.params.id), ctx.user.id
  );
  return { ok: true };
});

/* ============================== 읽기 전용 공유 링크 ============================== */
on('GET', '/api/share-links', async (ctx) => {
  const rows = await all('SELECT * FROM readonly_share_links WHERE user_id = ? ORDER BY id DESC', ctx.user.id);
  return {
    links: rows.map((l) => ({
      id: l.id, token: l.token, expires_at: l.expires_at, paused: !!l.paused,
      has_password: !!l.password_hash, revoked_at: l.revoked_at,
      show_total: !!l.show_total, show_next_vacation: !!l.show_next_vacation, show_schedule: !!l.show_schedule,
      created_at: l.created_at, url: `/s/${l.token}`,
      status: l.revoked_at ? 'revoked'
        : l.paused ? 'paused'
          : l.expires_at && diffDays(l.expires_at, todayISO()) > 0 ? 'expired' : 'active',
    })),
  };
});

on('POST', '/api/share-links', async (ctx) => {
  const b = await ctx.body();
  const link = await social.createShareLink(ctx.user.id, {
    expires_at: b.expires_at, password: b.password || null,
    show_total: b.show_total !== false,
    show_next_vacation: b.show_next_vacation !== false,
    show_schedule: b.show_schedule !== false,
  });
  return { ok: true, link: { ...link, url: `/s/${link.token}` } };
});

on('PATCH', '/api/share-links/:id', async (ctx) => {
  const b = await ctx.body();
  const link = await get(
    'SELECT * FROM readonly_share_links WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id
  );
  if (!link) throw new HttpError(404, '링크를 찾을 수 없습니다.');
  if (b.paused !== undefined) await social.toggleShareLink(ctx.user.id, link.id, !!b.paused);
  if (b.expires_at !== undefined) {
    await run(
      'UPDATE readonly_share_links SET expires_at = ?, updated_at = ? WHERE id = ?',
      b.expires_at && isValidISO(b.expires_at) ? b.expires_at : null, nowISO(), link.id
    );
  }
  return { ok: true };
});

on('DELETE', '/api/share-links/:id', async (ctx) => {
  const hard = ctx.query('hard') === '1';
  const ok = await social.revokeShareLink(ctx.user.id, Number(ctx.params.id), hard);
  if (!ok) throw new HttpError(404, '링크를 찾을 수 없습니다.');
  return { ok: true };
});

on('POST', '/api/share-links/:id/reissue', async (ctx) => {
  const old = await get(
    'SELECT * FROM readonly_share_links WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id
  );
  if (!old) throw new HttpError(404, '링크를 찾을 수 없습니다.');
  await social.revokeShareLink(ctx.user.id, old.id, true);
  const link = await social.createShareLink(ctx.user.id, {
    expires_at: old.expires_at,
    show_total: !!old.show_total,
    show_next_vacation: !!old.show_next_vacation,
    show_schedule: !!old.show_schedule,
  });
  return { ok: true, link: { ...link, url: `/s/${link.token}` } };
});

on('GET', '/api/public/share/:token', async (ctx) => {
  const view = await social.publicShareView(ctx.params.token, ctx.query('password'), todayISO());
  if (!view.ok) return { ...view, status: view.status || 'error' };
  return view;
}, { auth: false });

on('POST', '/api/public/share/:token', async (ctx) => {
  const b = await ctx.body();
  return social.publicShareView(ctx.params.token, b.password || null, todayISO());
}, { auth: false });

/* ============================== 엔트리 ============================== */
/**
 * /api/* 요청 처리. 매칭되는 라우트가 없으면 null 을 반환한다.
 * @param {Request} request
 */
export async function handleApi(request) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method === 'HEAD' ? 'GET' : request.method;

  let matched = null;
  let params = null;
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = pathname.match(r.regex);
    if (m) {
      matched = r;
      params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      break;
    }
  }
  if (!matched) return null;

  const secure = url.protocol === 'https:';
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  const bearer = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const token = cookies[SESSION_COOKIE] || bearer || null;

  const cookieJar = [];
  const ctx = {
    request,
    url,
    params,
    token,
    user: null,
    query: (k, d = null) => (url.searchParams.has(k) ? url.searchParams.get(k) : d),
    setSession: (t) => cookieJar.push(sessionCookie(t, auth.SESSION_DAYS * 86400, secure)),
    clearSession: () => cookieJar.push(sessionCookie('', 0, secure)),
    body: async () => {
      const text = await request.text();
      if (!text) return {};
      try {
        return JSON.parse(text);
      } catch {
        throw new HttpError(400, '잘못된 JSON 형식입니다.');
      }
    },
  };

  try {
    if (matched.auth) {
      ctx.user = await auth.getUserBySession(token);
      if (!ctx.user) return json(401, { error: '로그인이 필요합니다.', code: 'UNAUTHORIZED' });
    }
    const out = await matched.handler(ctx);
    const headers = {};
    if (cookieJar.length) headers['Set-Cookie'] = cookieJar.join(', ');
    if (out instanceof Response) {
      for (const [k, v] of Object.entries(headers)) out.headers.append(k, v);
      return out;
    }
    return json(200, out ?? { ok: true }, headers);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[api]', err);
    const payload = {
      error: err.message || '서버 오류',
      code: err.code,
      ...(err.extra || {}),
      ...(err.plan ? { plan: err.plan } : {}),
      ...(err.computed ? { computed: err.computed } : {}),
      ...(err.preview ? { preview: err.preview } : {}),
    };
    return json(status, payload, cookieJar.length ? { 'Set-Cookie': cookieJar.join(', ') } : {});
  }
}
