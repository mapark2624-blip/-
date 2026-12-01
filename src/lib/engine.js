// 연차 계산 엔진
// - 발생(grants) / 사용(usages) / 배분(allocations) 3개 테이블로 잔여를 계산한다.
// - 배분은 사용일 기준 만료 임박 순(FIFO)으로 결정하고, 언제든 시간순으로 전부 재계산할 수 있다.
import { all, get, run, tx } from '../db.js';
import {
  todayISO, nowISO, addDays, addMonths, diffDays, eachDate, isWeekend, isValidISO,
  lastDayOfMonth, iso, parts, yearOf, monthOf, minDate, maxDate,
} from './dates.js';
import { LEAVE_TYPES, UNITS_PER_DAY, toUnits, toDays, kindToUnits } from './units.js';
import { notify } from './notify.js';

export const DEFAULT_SETTINGS = {
  accrual_type: 'monthly',
  monthly_units: 4,
  monthly_day: 1,
  yearly_units: 48,
  yearly_date: '01-01',
  expiry_mode: 'anniversary',
  allow_negative: 1,
  exclude_holidays: 1,
};

export function ensureSettings(userId) {
  let s = get('SELECT * FROM user_settings WHERE user_id = ?', userId);
  if (s) return s;
  const t = nowISO();
  run(
    `INSERT INTO user_settings (user_id, accrual_type, monthly_units, monthly_day, yearly_units, yearly_date,
      start_date, expiry_mode, allow_negative, exclude_holidays, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId, DEFAULT_SETTINGS.accrual_type, DEFAULT_SETTINGS.monthly_units, DEFAULT_SETTINGS.monthly_day,
    DEFAULT_SETTINGS.yearly_units, DEFAULT_SETTINGS.yearly_date, todayISO(), DEFAULT_SETTINGS.expiry_mode,
    DEFAULT_SETTINGS.allow_negative, DEFAULT_SETTINGS.exclude_holidays, t, t
  );
  s = get('SELECT * FROM user_settings WHERE user_id = ?', userId);
  return s;
}

export function ensureCurrentPeriod(userId) {
  const s = ensureSettings(userId);
  const periods = all('SELECT * FROM accrual_periods WHERE user_id = ? ORDER BY start_date DESC, id DESC', userId);
  if (periods.length) return periods[0];
  run(
    `INSERT INTO accrual_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
      yearly_units, yearly_date, created_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
    userId, s.start_date || todayISO(), s.accrual_type, s.monthly_units, s.monthly_day,
    s.yearly_units, s.yearly_date, nowISO()
  );
  return get('SELECT * FROM accrual_periods WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId);
}

/* ------------------------- 만료일 계산 ------------------------- */
export function computeExpiry(basisDate, mode, startDate) {
  if (mode === 'none') return null;
  const { y } = parts(basisDate);
  if (mode === 'year_end') return iso(y, 12, 31);
  // anniversary: 발생일로부터 1년 - 1일
  const next = addMonths(basisDate, 12);
  return addDays(next, -1);
}

/* ------------------------- 지급 예정일 계산 ------------------------- */
function periodDayForMonthly(p, settings) {
  const d = Number(p.monthly_day) || 0;
  if (d > 0) return Math.min(d, 28);
  // 0 = 입사일(연차 계산 시작일)과 같은 날
  const anchor = settings?.start_date || p.start_date;
  return Math.min(parts(anchor).d, 28);
}

export function monthlyDueDate(p, settings, y, m) {
  const day = Math.min(periodDayForMonthly(p, settings), lastDayOfMonth(y, m));
  return iso(y, m, day);
}

export function yearlyDueDate(p, y) {
  const [mm, dd] = String(p.yearly_date || '01-01').split('-').map(Number);
  const m = Math.min(Math.max(mm || 1, 1), 12);
  const d = Math.min(Math.max(dd || 1, 1), lastDayOfMonth(y, m));
  return iso(y, m, d);
}

/** 한 적용 기간 안에서 [from,to] 에 해당하는 지급 예정 목록 */
export function dueDatesForPeriod(p, settings, from, to) {
  const out = [];
  const rangeStart = maxDate(from, p.start_date);
  const rangeEnd = p.end_date ? minDate(to, p.end_date) : to;
  if (!rangeStart || !rangeEnd || diffDays(rangeStart, rangeEnd) < 0) return out;

  if (p.accrual_type === 'monthly') {
    let { y, m } = parts(rangeStart);
    const endY = yearOf(rangeEnd);
    const endM = monthOf(rangeEnd);
    let guard = 0;
    while ((y < endY || (y === endY && m <= endM)) && guard++ < 600) {
      const due = monthlyDueDate(p, settings, y, m);
      if (diffDays(rangeStart, due) >= 0 && diffDays(due, rangeEnd) >= 0) {
        out.push({ date: due, key: `monthly:${y}-${String(m).padStart(2, '0')}`, units: p.monthly_units });
      }
      m += 1;
      if (m > 12) { m = 1; y += 1; }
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

/** 다음 지급 예정일 (오늘 이후 가장 가까운 것) */
export function nextAccrualDate(userId, asOf = todayISO()) {
  const s = ensureSettings(userId);
  ensureCurrentPeriod(userId);
  const periods = all('SELECT * FROM accrual_periods WHERE user_id = ? ORDER BY start_date ASC, id ASC', userId);
  const active = periods.filter((p) => diffDays(p.start_date, asOf) >= 0 || !p.end_date || diffDays(asOf, p.end_date) >= 0);
  const list = active.length ? active : periods.slice(-1);
  for (const p of list) {
    const horizon = addMonths(asOf, 26);
    const dues = dueDatesForPeriod(p, s, addDays(asOf, 1), horizon);
    if (dues.length) {
      const next = dues[0];
      return {
        date: next.date,
        units: next.units,
        type: p.accrual_type,
        label: p.accrual_type === 'monthly'
          ? `월별 ${toDays(next.units)}일 지급`
          : `연초 일괄 ${toDays(next.units)}일 지급`,
      };
    }
  }
  return null;
}

/* ------------------------- 자동 지급 실행 ------------------------- */
// 기본적으로 '올해 1월 1일'(또는 지급 기간 시작일)부터만 지급한다.
// 입사일까지 거슬러 올라가 과거 연차를 소급 지급하지 않도록 하한을 둔다.
export function autoAccrualFloor(asOf = todayISO()) {
  return `${yearOf(asOf)}-01-01`;
}

export function runAutoAccrual(userId, asOf = todayISO(), opts = {}) {
  const { from = null, silent = false } = typeof opts === 'string' ? { from: opts } : opts;
  const s = ensureSettings(userId);
  ensureCurrentPeriod(userId);
  const floor = autoAccrualFloor(asOf);
  const periods = all('SELECT * FROM accrual_periods WHERE user_id = ? ORDER BY start_date ASC, id ASC', userId);
  const created = [];
  for (const p of periods) {
    const lower = from || maxDate(p.start_date, floor);
    const dues = dueDatesForPeriod(p, s, lower, asOf);
    for (const d of dues) {
      const exists = get('SELECT id FROM grants WHERE user_id = ? AND auto_key = ?', userId, d.key);
      if (exists) continue;
      const expires = computeExpiry(d.date, s.expiry_mode, s.start_date);
      const reason = p.accrual_type === 'monthly' ? '월별 자동 지급' : '연초 일괄 자동 지급';
      const id = insertGrant(userId, {
        leave_type: 'annual',
        source: 'auto',
        auto_key: d.key,
        basis_date: d.date,
        amount_units: d.units,
        reason,
        expires_on: expires,
        memo: '',
      });
      created.push({ id, ...d, expires_on: expires });
      if (!silent) {
        notify(userId, p.accrual_type === 'monthly' ? 'accrual_monthly' : 'accrual_yearly',
          p.accrual_type === 'monthly' ? '월별 연차가 지급됐어요' : '연초 연차가 지급됐어요',
          `${toDays(d.units)}일이 자동으로 지급되었습니다. (${d.date})`, `grant:${d.key}`);
      }
    }
  }
  if (created.length) reallocateAll(userId);
  return created;
}

/* ------------------------- 발생 등록 ------------------------- */
export function insertGrant(userId, g) {
  const t = nowISO();
  const res = run(
    `INSERT INTO grants (user_id, leave_type, source, auto_key, basis_date, amount_units, reason, expires_on,
      memo, work_date, work_hours, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId, g.leave_type, g.source || 'manual', g.auto_key || null, g.basis_date, g.amount_units,
    g.reason || '', g.expires_on || null, g.memo || '', g.work_date || null,
    g.work_hours == null ? null : Number(g.work_hours), t, t
  );
  return Number(res.lastInsertRowid);
}

/* ------------------------- 배분 ------------------------- */
function grantSort(a, b) {
  const ae = a.expires_on || '9999-12-31';
  const be = b.expires_on || '9999-12-31';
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
    if (g.expires_on && diffDays(usage.start_date, g.expires_on) < 0) return false; // 사용일 이전 만료
    return true;
  }).sort(grantSort);

  const pool = usage.grant_id
    ? grants.filter((g) => g.id === usage.grant_id)
    : usage.allocation_mode === 'auto'
      ? usable
      : usable.filter((g) => g.leave_type === usage.leave_type);

  for (const g of pool) {
    if (remainingNeed <= 0) break;
    const avail = g.amount_units - (allocatedByGrant.get(g.id) || 0);
    if (avail <= 0) continue;
    const take = Math.min(avail, remainingNeed);
    out.push({ grant_id: g.id, units: take });
    allocatedByGrant.set(g.id, (allocatedByGrant.get(g.id) || 0) + take);
    remainingNeed -= take;
  }

  // 잔여 부족 → 마이너스 연차 허용 시 첫 후보에 초과분을 얹어 음수 잔여로 남긴다.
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

/** 사용자 전체 사용 내역을 시간순으로 재배분 (내역 수정/삭제 후 잔여 자동 재계산) */
export function reallocateAll(userId) {
  tx(() => {
    const grants = all('SELECT * FROM grants WHERE user_id = ? ORDER BY basis_date ASC, id ASC', userId);
    const usages = all('SELECT * FROM usages WHERE user_id = ? AND is_summary = 0 ORDER BY start_date ASC, id ASC', userId);
    run('DELETE FROM allocations WHERE usage_id IN (SELECT id FROM usages WHERE user_id = ?)', userId);
    const allocatedByGrant = new Map();
    for (const u of usages) {
      const plan = allocateOneUsage(u, grants, allocatedByGrant);
      for (const p of plan) {
        run('INSERT INTO allocations (usage_id, grant_id, units) VALUES (?, ?, ?)', u.id, p.grant_id, p.units);
      }
    }
  });
  return computeBalances(userId);
}

/* ------------------------- 잔여 계산 ------------------------- */
export function computeBalances(userId, asOf = todayISO()) {
  const grants = all('SELECT * FROM grants WHERE user_id = ?', userId);
  const allocs = all(
    `SELECT a.grant_id, a.units, u.leave_type AS usage_type, u.id AS usage_id, u.units AS usage_units
     FROM allocations a JOIN usages u ON u.id = a.usage_id WHERE u.user_id = ?`, userId
  );
  const usages = all('SELECT * FROM usages WHERE user_id = ?', userId);

  const allocated = new Map();
  for (const a of allocs) allocated.set(a.grant_id, (allocated.get(a.grant_id) || 0) + a.units);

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

  // 발생건에 배분되지 못한 사용분(발생 내역이 부족한 경우)은 해당 종류에서 차감
  const allocSumByUsage = new Map();
  for (const a of allocs) allocSumByUsage.set(a.usage_id, (allocSumByUsage.get(a.usage_id) || 0) + a.units);
  let unallocated = 0;
  for (const u of usages) {
    const s = allocSumByUsage.get(u.id) || 0;
    if (s < u.units && !u.is_summary) {
      const left = u.units - s;
      const t = LEAVE_TYPES.includes(u.leave_type) ? u.leave_type : 'annual';
      byType[t] -= left;
      usageByType[t] += left;
      unallocated += left;
    }
  }
  for (const a of allocs) {
    const t = a.usage_type;
    if (LEAVE_TYPES.includes(t)) usageByType[t] += a.units;
  }

  // 올해 지급/사용
  const y = yearOf(asOf);
  const yearGrants = grants.filter((g) => yearOf(g.basis_date) === y);
  const grantedThisYear = yearGrants.reduce((s, g) => s + Math.max(g.amount_units, 0), 0);
  const grantedThisYearByType = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0]));
  for (const g of yearGrants) if (LEAVE_TYPES.includes(g.leave_type)) grantedThisYearByType[g.leave_type] += Math.max(g.amount_units, 0);
  const grantedThisYearAnnual = grantedThisYearByType.annual;

  const yearUsages = usages.filter((u) => yearOf(u.start_date) === y);
  const usedThisYear = yearUsages.reduce((s, u) => s + u.units, 0);
  const usedThisYearAnnual = yearUsages.reduce((s, u) => s + (u.leave_type === 'annual' ? u.units : 0), 0);

  const total = LEAVE_TYPES.reduce((s, t) => s + byType[t], 0);
  const expiredTotal = LEAVE_TYPES.reduce((s, t) => s + expiredByType[t], 0);

  // 곧 만료되는 휴가 (60일 이내, 잔여 있음)
  const expiringSoon = grantDetails
    .filter((g) => !g.expired && g.expires_on && g.available_units > 0 && diffDays(asOf, g.expires_on) <= 60 && diffDays(asOf, g.expires_on) >= 0)
    .sort((a, b) => (a.expires_on < b.expires_on ? -1 : 1));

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
    unallocated,
  };
}

/* ------------------------- 휴가 사용 계산 (주말/공휴일 제외) ------------------------- */
export function computeUsageDates({ start_date, end_date, kind, holidayMap, excludeHolidays }) {
  const start = start_date;
  const end = end_date || start_date;
  const all = eachDate(start, end);
  const result = {
    total_days: all.length,
    weekend_dates: [],
    holiday_dates: [],
    working_dates: [],
    units: 0,
    excluded_weekend: 0,
    excluded_holiday: 0,
    empty_reason: '',
  };
  if (!all.length) {
    result.empty_reason = '올바른 기간을 선택해주세요.';
    return result;
  }
  for (const d of all) {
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
    result.empty_reason = result.holiday_dates.length
      ? '선택한 기간이 주말과 공휴일뿐이라 차감되는 휴가가 없어요.'
      : '선택한 기간이 주말뿐이라 차감되는 휴가가 없어요.';
    result.units = 0;
    return result;
  }

  if (kind === 'half' || kind === 'quarter') {
    const one = result.working_dates[0];
    result.working_dates = [one];
    result.units = kindToUnits(kind);
  } else {
    result.units = result.working_dates.length * UNITS_PER_DAY;
  }
  return result;
}

/* ------------------------- 사용 계획 미리보기 (자동 차감) ------------------------- */
export function planUsage(userId, { units, leave_type, mode }) {
  const grants = all('SELECT * FROM grants WHERE user_id = ?', userId);
  const allocs = all(
    `SELECT a.grant_id, a.units FROM allocations a JOIN usages u ON u.id = a.usage_id WHERE u.user_id = ?`, userId
  );
  const allocated = new Map();
  for (const a of allocs) allocated.set(a.grant_id, (allocated.get(a.grant_id) || 0) + a.units);
  const today = todayISO();

  const candidates = grants
    .map((g) => ({ ...g, available: g.amount_units - (allocated.get(g.id) || 0) }))
    .filter((g) => g.available > 0 && !(g.expires_on && diffDays(g.expires_on, today) > 0))
    .sort(grantSort);
  const pool = mode === 'auto' ? candidates : candidates.filter((g) => g.leave_type === leave_type);

  const byType = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0]));
  let need = units;
  for (const g of pool) {
    if (need <= 0) break;
    const take = Math.min(g.available, need);
    byType[g.leave_type] += take;
    need -= take;
  }
  if (need > 0) byType[leave_type] += need; // 부족분 → 마이너스

  const balances = computeBalances(userId);
  const after = Object.fromEntries(LEAVE_TYPES.map((t) => [t, balances.byType[t] - byType[t]]));
  return {
    mode,
    byType,
    shortfall: Math.max(0, need),
    before: balances.byType,
    after,
    totalAfter: balances.total - units,
    negative: after.annual < 0 || LEAVE_TYPES.some((t) => after[t] < 0),
  };
}

/* ------------------------- 지급 방식 변경 ------------------------- */
function yearGrantedUnits(userId, year) {
  const rows = all("SELECT amount_units FROM grants WHERE user_id = ? AND leave_type = 'annual' AND substr(basis_date,1,4) = ?", userId, String(year));
  return rows.reduce((s, r) => s + r.amount_units, 0);
}

export function previewAccrualChange(userId, input) {
  const s = ensureSettings(userId);
  const asOf = todayISO();
  const year = yearOf(asOf);
  const toType = input.to_type;
  const effective = input.effective_date;
  const handling = input.handling || 'keep';
  const currentType = s.accrual_type;
  const monthlyUnits = Number(input.monthly_units ?? s.monthly_units);
  const yearlyUnits = Number(input.yearly_units ?? s.yearly_units);
  const yearlyDate = input.yearly_date ?? s.yearly_date;
  const monthlyDay = Number(input.monthly_day ?? s.monthly_day);

  const granted = yearGrantedUnits(userId, year);
  const balances = computeBalances(userId);
  const used = balances.usedThisYearAnnual;

  let target;
  if (toType === 'yearly') {
    // 연초 일괄: 연간 지급일이 변경 적용일 이전이라면 올해 지급분은 이미 발생해야 한다.
    const p = { accrual_type: 'yearly', yearly_date: yearlyDate, start_date: `${year}-01-01` };
    const due = yearlyDueDate(p, year);
    target = diffDays(due, effective) >= 0 ? yearlyUnits : 0;
  } else {
    const p = { accrual_type: 'monthly', monthly_day: monthlyDay, start_date: `${year}-01-01` };
    // 변경 적용일까지 '지급되었어야 하는' 월별 지급 횟수를 센다.
    let count = 0;
    for (let m = 1; m <= 12; m++) {
      const due = monthlyDueDate(p, s, year, m);
      if (diffDays(due, effective) >= 0) count += 1;
    }
    target = count * monthlyUnits;
  }
  if (toType === currentType) target = granted;

  let adjust = 0;
  if (handling === 'auto') adjust = target - granted;
  else if (handling === 'manual') adjust = Number(input.adjust_units || 0);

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
    monthly_day: monthlyDay,
  };
}

export function applyAccrualChange(userId, input) {
  const preview = previewAccrualChange(userId, input);
  if (preview.negative && !preview.allow_negative && !input.force) {
    const err = new Error('변경 후 잔여 연차가 음수가 됩니다. 마이너스 연차를 허용하거나 조정 수량을 변경해주세요.');
    err.status = 400;
    err.code = 'NEGATIVE_NOT_ALLOWED';
    err.preview = preview;
    throw err;
  }

  const s = ensureSettings(userId);
  const effective = input.effective_date;
  const changeId = tx(() => {
    // 기존 기간 마감
    run(
      'UPDATE accrual_periods SET end_date = ? WHERE user_id = ? AND (end_date IS NULL OR end_date >= ?)',
      addDays(effective, -1), userId, effective
    );
    // 새 기간 시작
    run(
      `INSERT INTO accrual_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
        yearly_units, yearly_date, created_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      userId, effective, input.to_type, preview.monthly_units, preview.monthly_day,
      preview.yearly_units, preview.yearly_date, nowISO()
    );
    // 설정 갱신
    run(
      `UPDATE user_settings SET accrual_type = ?, monthly_units = ?, monthly_day = ?, yearly_units = ?,
        yearly_date = ?, updated_at = ? WHERE user_id = ?`,
      input.to_type, preview.monthly_units, preview.monthly_day, preview.yearly_units,
      preview.yearly_date, nowISO(), userId
    );
    // 조정 수량 반영
    if (preview.adjust_units !== 0) {
      const t = nowISO();
      const res = run(
        `INSERT INTO grants (user_id, leave_type, source, auto_key, basis_date, amount_units, reason, expires_on,
          memo, created_at, updated_at)
         VALUES (?, 'annual', 'change', NULL, ?, ?, ?, ?, ?, ?, ?)`,
        userId, effective, preview.adjust_units,
        preview.adjust_units > 0 ? '지급 방식 변경 자동 조정(추가 지급)' : '지급 방식 변경 자동 조정(차감)',
        computeExpiry(effective, s.expiry_mode, s.start_date),
        input.reason || '', t, t
      );
      void res;
    }
    const res2 = run(
      `INSERT INTO accrual_changes (user_id, from_type, to_type, effective_date, handling, granted_before,
        used_before, adjust_units, balance_before, balance_after, reason, changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId, preview.current_type, input.to_type, effective, input.handling || 'keep',
      preview.granted_this_year, preview.used_this_year, preview.adjust_units,
      preview.balance_before, preview.balance_after, input.reason || input.memo || '', nowISO()
    );
    return Number(res2.lastInsertRowid);
  });
  reallocateAll(userId);
  notify(userId, 'accrual_change', '연차 지급 방식이 변경됐어요',
    `${preview.current_type === 'monthly' ? '월별 지급' : '연초 일괄 지급'} → ${input.to_type === 'monthly' ? '월별 지급' : '연초 일괄 지급'} (${effective} 적용)`,
    `change:${changeId}`);
  return { changeId, preview };
}

/* ------------------------- 사용 등록 ------------------------- */
export function createUsage(userId, input) {
  const s = ensureSettings(userId);
  const holidayMap = getHolidayMapCached();
  const computed = computeUsageDates({
    start_date: input.start_date,
    end_date: input.end_date || input.start_date,
    kind: input.kind || 'day',
    holidayMap,
    excludeHolidays: s.exclude_holidays,
  });

  if (computed.units === 0) {
    const err = new Error(computed.empty_reason || '차감할 휴가가 없습니다.');
    err.status = 400;
    err.code = 'NO_WORKING_DAYS';
    err.computed = computed;
    throw err;
  }

  const plan = planUsage(userId, { units: computed.units, leave_type: input.leave_type, mode: input.allocation_mode || 'manual' });
  if (plan.negative && !s.allow_negative && !input.force) {
    const err = new Error('잔여 휴가보다 많이 사용하려고 합니다. 마이너스 연차를 허용하거나 다른 종류를 선택해주세요.');
    err.status = 400;
    err.code = 'INSUFFICIENT';
    err.plan = plan;
    throw err;
  }

  const t = nowISO();
  const res = run(
    `INSERT INTO usages (user_id, start_date, end_date, kind, time_slot, units, leave_type, allocation_mode,
      reason, memo, share_calendar, working_dates, excluded_weekend, excluded_holiday, is_summary, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    userId, input.start_date, input.end_date || input.start_date, input.kind || 'day',
    input.time_slot || null, computed.units,
    input.allocation_mode === 'auto' ? 'annual' : input.leave_type,
    input.allocation_mode || 'manual', input.reason || '', input.memo || '',
    input.share_calendar === false ? 0 : 1,
    JSON.stringify(computed.working_dates), computed.excluded_weekend, computed.excluded_holiday, t, t
  );
  const usageId = Number(res.lastInsertRowid);

  // 자동 차감이면 주 종류를 실제 차감된 종류로 기록
  if (input.allocation_mode === 'auto') {
    const primary = LEAVE_TYPES.find((lt) => plan.byType[lt] > 0) || 'annual';
    run('UPDATE usages SET leave_type = ? WHERE id = ?', primary, usageId);
  }

  reallocateAll(userId);
  notifySameDayFriends(userId, computed.working_dates);
  return { usageId, computed, plan };
}

export function getHolidayMapCached() {
  const rows = all('SELECT date, name FROM holidays');
  const map = new Map();
  for (const r of rows) map.set(r.date, r.name);
  return map;
}

/* ------------------------- 알림 헬퍼 ------------------------- */
export function notifySameDayFriends(userId, dates) {
  if (!dates.length) return;
  const rows = all(
    `SELECT DISTINCT f.user_high AS friend_id FROM friendships f WHERE f.user_low = ? AND f.status='accepted'
     UNION SELECT DISTINCT f.user_low AS friend_id FROM friendships f WHERE f.user_high = ? AND f.status='accepted'`,
    userId, userId
  );
  const me = get('SELECT nickname FROM users WHERE id = ?', userId);
  for (const r of rows) {
    const settingsRow = get('SELECT * FROM share_settings WHERE owner_id = ? AND friend_id = ?', userId, r.friend_id);
    if (!settingsRow || !settingsRow.show_schedule) continue;
    const blocked = get('SELECT 1 AS x FROM blocks WHERE blocker_id = ? AND blocked_id = ?', r.friend_id, userId);
    if (blocked) continue;
    for (const d of dates) {
      const count = all(
        `SELECT u.id FROM usages u WHERE u.user_id = ? AND u.share_calendar = 1 AND u.working_dates LIKE ?`,
        r.friend_id, `%${d}%`
      );
      if (count.length) {
        notify(r.friend_id, 'friend_same_day', '함께 쉬는 날이 생겼어요!',
          `${me?.nickname || '친구'}님과 ${d}에 둘 다 휴가예요.`, `sameday:${userId}:${d}:${r.friend_id}`);
      }
    }
  }
}
