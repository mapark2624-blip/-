// 연차 계산 엔진 (런타임 독립 / async)
// - leave_ledger(발생) / leave_usage(사용) / leave_allocations(배분) 3개 테이블로 잔여를 계산한다.
// - 배분은 만료 임박 순(FIFO)으로 결정하고, 언제든 시간순으로 전부 재계산할 수 있다.
// - 자동 지급은 leave_ledger(user_id, auto_key) 유니크 인덱스로 중복을 막는다(idempotent).
import { all, get, run, tx } from '../db/index.js';
import {
  todayISO, nowISO, addDays, addMonths, diffDays, eachDate, isWeekend,
  lastDayOfMonth, iso, parts, yearOf, monthOf, maxDate, minDate,
} from './dates.js';
import { LEAVE_TYPES, UNITS_PER_DAY, toDays, kindToUnits } from './units.js';
import { notify } from './notify.js';

export const DEFAULT_POLICY = {
  accrual_type: 'monthly',
  monthly_units: 4,
  monthly_day: 1,
  yearly_units: 48,
  yearly_date: '01-01',
  expiry_mode: 'anniversary',
  allow_negative: 1,
  exclude_holidays: 1,
  // 이월 기본값: 꺼짐 (필요한 사용자만 온보딩/설정에서 켠다)
  carryover_enabled: 0,
  carryover_max_units: 0,
  carryover_months: 12,
};

/* ------------------------- 정책 / 기간 ------------------------- */
export async function ensureSettings(userId) {
  const s = await get('SELECT * FROM leave_policies WHERE user_id = ?', userId);
  if (s) return s;
  const t = nowISO();
  await run(
    `INSERT INTO leave_policies (user_id, accrual_type, monthly_units, monthly_day, yearly_units, yearly_date,
      start_date, expiry_mode, allow_negative, exclude_holidays, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO NOTHING`,
    userId, DEFAULT_POLICY.accrual_type, DEFAULT_POLICY.monthly_units, DEFAULT_POLICY.monthly_day,
    DEFAULT_POLICY.yearly_units, DEFAULT_POLICY.yearly_date, todayISO(), DEFAULT_POLICY.expiry_mode,
    DEFAULT_POLICY.allow_negative, DEFAULT_POLICY.exclude_holidays, t, t
  );
  return get('SELECT * FROM leave_policies WHERE user_id = ?', userId);
}

export async function ensureCurrentPeriod(userId) {
  const s = await ensureSettings(userId);
  const periods = await all(
    'SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date DESC, id DESC', userId
  );
  if (periods.length) return periods[0];
  const t = nowISO();
  await run(
    `INSERT INTO leave_policy_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
      yearly_units, yearly_date, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
    userId, s.start_date || todayISO(), s.accrual_type, s.monthly_units, s.monthly_day,
    s.yearly_units, s.yearly_date, t, t
  );
  return get('SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId);
}

/* ------------------------- 만료일 계산 ------------------------- */
export function computeExpiry(basisDate, mode) {
  if (mode === 'none') return null;
  const { y } = parts(basisDate);
  if (mode === 'year_end') return iso(y, 12, 31);
  // anniversary: 발생일로부터 1년 - 1일
  return addDays(addMonths(basisDate, 12), -1);
}

/* ------------------------- 지급 예정일 계산 ------------------------- */
function periodDayForMonthly(p, settings) {
  const d = Number(p.monthly_day) || 0;
  if (d > 0) return Math.min(d, 28);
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
export async function nextAccrualDate(userId, asOf = todayISO()) {
  const settings = await ensureSettings(userId);
  await ensureCurrentPeriod(userId);
  const periods = await all(
    'SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date ASC, id ASC', userId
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
        label: p.accrual_type === 'monthly'
          ? `월별 ${toDays(next.units)}일 지급`
          : `연초 일괄 ${toDays(next.units)}일 지급`,
      };
    }
  }
  return null;
}

/* ------------------------- 자동 지급 ------------------------- */
// 올해 1월 1일(또는 지급 기간 시작일)부터만 지급한다 — 입사일까지 소급하지 않는다.
export function autoAccrualFloor(asOf = todayISO()) {
  return `${yearOf(asOf)}-01-01`;
}

export async function runAutoAccrual(userId, asOf = todayISO(), opts = {}) {
  const { from = null, silent = false } = typeof opts === 'string' ? { from: opts } : opts;
  const settings = await ensureSettings(userId);
  await ensureCurrentPeriod(userId);
  const floor = autoAccrualFloor(asOf);
  const periods = await all(
    'SELECT * FROM leave_policy_periods WHERE user_id = ? ORDER BY start_date ASC, id ASC', userId
  );
  const created = [];
  for (const p of periods) {
    const lower = from || maxDate(p.start_date, floor);
    const dues = dueDatesForPeriod(p, settings, lower, asOf);
    for (const d of dues) {
      const exists = await get('SELECT id FROM leave_ledger WHERE user_id = ? AND auto_key = ?', userId, d.key);
      if (exists) continue;
      const expires = computeExpiry(d.date, settings.expiry_mode);
      const reason = p.accrual_type === 'monthly' ? '월별 자동 지급' : '연초 일괄 자동 지급';
      const id = await insertGrant(userId, {
        leave_type: 'annual',
        source: 'auto',
        auto_key: d.key,
        basis_date: d.date,
        amount_units: d.units,
        reason,
        expires_on: expires,
        memo: '',
      });
      if (id === null) continue; // 유니크 인덱스 충돌 = 이미 지급됨 (idempotent)
      created.push({ id, ...d, expires_on: expires });
      if (!silent) {
        await notify(userId, p.accrual_type === 'monthly' ? 'accrual_monthly' : 'accrual_yearly',
          p.accrual_type === 'monthly' ? '월별 연차가 지급됐어요' : '연초 연차가 지급됐어요',
          `${toDays(d.units)}일이 자동으로 지급되었습니다. (${d.date})`, `grant:${d.key}`);
      }
    }
  }
  if (created.length) await reallocateAll(userId);
  return created;
}

/** 로그인/대시보드 조회 시 미처리 자동 지급을 반영 (요청 단위 catch-up) */
export async function catchUpAccrual(userId, asOf = todayISO()) {
  const created = await runAutoAccrual(userId, asOf);
  const carried = await runCarryOver(userId, asOf);
  return [...created, ...carried];
}

/* ------------------------- 이월 (미사용 연차 다음 해로 넘기기) -------------------------
 * 만료된 연차 발생건의 "남은 수량"을 새 발생건(source='carry')으로 옮겨 만료일만 연장한다.
 * - 원 발생건은 만료 상태로 남고, 이월분이 새로 가용해지므로 이중 계산이 없다.
 * - auto_key = 'carry:<원장id>' 유니크 인덱스로 중복 이월을 막는다 (idempotent).
 * - carryover_max_units > 0 이면 만료연도별 이월 합계를 그 값으로 제한한다.
 * - carryover_months = 0 이면 이월분은 만료되지 않는다.
 */
export async function runCarryOver(userId, asOf = todayISO()) {
  const s = await ensureSettings(userId);
  if (!Number(s.carryover_enabled)) return [];

  const grants = await all(
    "SELECT * FROM leave_ledger WHERE user_id = ? AND leave_type = 'annual' ORDER BY basis_date ASC, id ASC",
    userId
  );
  const allocs = await all(
    'SELECT a.ledger_id, a.units FROM leave_allocations a JOIN leave_usage u ON u.id = a.usage_id WHERE u.user_id = ?',
    userId
  );
  const allocated = new Map();
  for (const a of allocs) allocated.set(a.ledger_id, (allocated.get(a.ledger_id) || 0) + a.units);

  const maxUnits = Math.max(0, Number(s.carryover_max_units) || 0); // 0 = 한도 없음
  const months = Math.max(0, Number(s.carryover_months ?? 12));
  // 이미 이월된 수량을 연도별로 집계 (한도 계산 기준)
  const carriedByYear = new Map();
  for (const g of grants) {
    if (String(g.source) !== 'carry') continue;
    const y = yearOf(g.basis_date);
    carriedByYear.set(y, (carriedByYear.get(y) || 0) + g.amount_units);
  }

  const created = [];
  for (const g of grants) {
    if (!g.expires_on) continue;
    if (String(g.source) === 'carry') continue;
    if (diffDays(g.expires_on, asOf) <= 0) continue; // 아직 만료 전
    const avail = g.amount_units - (allocated.get(g.id) || 0);
    if (avail <= 0) continue;

    const key = `carry:${g.id}`;
    if (await get('SELECT id FROM leave_ledger WHERE user_id = ? AND auto_key = ?', userId, key)) continue;

    const basis = addDays(g.expires_on, 1);
    const boundaryYear = yearOf(basis);
    let take = avail;
    if (maxUnits > 0) {
      const already = carriedByYear.get(boundaryYear) || 0;
      take = Math.min(take, maxUnits - already);
    }
    if (take <= 0) continue;

    const expires = months > 0 ? addDays(addMonths(basis, months), -1) : null;
    const id = await insertGrant(userId, {
      leave_type: 'annual',
      source: 'carry',
      auto_key: key,
      basis_date: basis,
      amount_units: take,
      reason: `이월 (${g.basis_date} 발생분)`,
      expires_on: expires,
      memo: '',
    });
    if (id === null) continue; // 이미 이월됨
    // 원 발생건에 이월 수량을 표시 → 만료 집계에서 제외 (이중 계산 방지)
    await run(
      'UPDATE leave_ledger SET carried_units = carried_units + ?, updated_at = ? WHERE id = ?',
      take, nowISO(), g.id
    );
    carriedByYear.set(boundaryYear, (carriedByYear.get(boundaryYear) || 0) + take);
    created.push({ id, basis_id: g.id, basis_date: basis, units: take, expires_on: expires });
  }
  if (created.length) await reallocateAll(userId);
  return created;
}

/* ------------------------- 발생 등록 ------------------------- */
export async function insertGrant(userId, g) {
  const t = nowISO();
  let res;
  try {
    res = await run(
      `INSERT INTO leave_ledger (user_id, leave_type, source, auto_key, basis_date, amount_units, reason, expires_on,
        memo, work_date, work_hours, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId, g.leave_type, g.source || 'manual', g.auto_key || null, g.basis_date, g.amount_units,
      g.reason || '', g.expires_on || null, g.memo || '', g.work_date || null,
      g.work_hours == null ? null : Number(g.work_hours), t, t
    );
  } catch (e) {
    if (String(e?.message || '').includes('UNIQUE')) return null;
    throw e;
  }
  const id = Number(res.lastInsertRowid);
  // 보상휴가 / 대체휴가는 상세 테이블에도 기록 (초과근무일·시간·사유 보존)
  if (g.leave_type === 'comp' || g.leave_type === 'alt') {
    const table = g.leave_type === 'comp' ? 'compensatory_leaves' : 'substitute_leaves';
    await run(
      `INSERT INTO ${table} (user_id, ledger_id, work_date, work_hours, amount_units, reason, expires_on, memo,
        created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId, id, g.work_date || g.basis_date, Number(g.work_hours || 0), g.amount_units,
      g.reason || '', g.expires_on || null, g.memo || '', t, t
    );
  }
  return id;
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
    if (g.expires_on && diffDays(usage.start_date, g.expires_on) < 0) return false;
    return true;
  }).sort(grantSort);

  const pool = usage.ledger_id
    ? grants.filter((g) => g.id === usage.ledger_id)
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

  // 부족분 → 마이너스 잔여로 남긴다 (허용 여부는 등록 단계에서 검증)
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

/** 사용자 전체 사용 내역을 시간순으로 재배분 (수정/삭제 후 잔여 자동 재계산) */
export async function reallocateAll(userId) {
  const grants = await all('SELECT * FROM leave_ledger WHERE user_id = ? ORDER BY basis_date ASC, id ASC', userId);
  const usages = await all(
    'SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 ORDER BY start_date ASC, id ASC', userId
  );
  await run('DELETE FROM leave_allocations WHERE usage_id IN (SELECT id FROM leave_usage WHERE user_id = ?)', userId);
  const allocatedByGrant = new Map();
  const rows = [];
  const t = nowISO();
  for (const u of usages) {
    const plan = allocateOneUsage(u, grants, allocatedByGrant);
    for (const p of plan) rows.push([u.id, p.grant_id, p.units, t]);
  }
  // D1 왕복을 줄이기 위해 다중 행 INSERT 한 번으로 기록
  const CHUNK = 40;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const placeholders = slice.map(() => '(?, ?, ?, ?)').join(', ');
    await run(
      `INSERT INTO leave_allocations (usage_id, ledger_id, units, created_at) VALUES ${placeholders}`,
      ...slice.flat()
    );
  }
  return computeBalances(userId);
}

/* ------------------------- 잔여 계산 ------------------------- */
export async function computeBalances(userId, asOf = todayISO()) {
  const grants = await all('SELECT * FROM leave_ledger WHERE user_id = ?', userId);
  const allocs = await all(
    `SELECT a.ledger_id, a.units, u.leave_type AS usage_type, u.id AS usage_id
     FROM leave_allocations a JOIN leave_usage u ON u.id = a.usage_id WHERE u.user_id = ?`, userId
  );
  const usages = await all('SELECT * FROM leave_usage WHERE user_id = ?', userId);

  const allocated = new Map();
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
      // 이월된 수량은 '소멸'이 아니라 다음 해로 넘어간 것이므로 만료 집계에서 제외
      const carriedOut = Math.max(0, Number(g.carried_units) || 0);
      const realExpired = Math.max(0, available - carriedOut);
      if (realExpired > 0) expiredByType[g.leave_type] += realExpired;
    } else {
      byType[g.leave_type] += available;
    }
    grantDetails.push({ ...g, used_units: used, available_units: available, expired });
  }

  // 발생건에 배분되지 못한 사용분은 해당 종류에서 차감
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

  const expiringSoon = grantDetails
    .filter((g) => !g.expired && g.expires_on && g.available_units > 0
      && diffDays(asOf, g.expires_on) <= 60 && diffDays(asOf, g.expires_on) >= 0)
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

/* ------------- 휴가 사용 계산 (주말/공휴일 제외) — 순수 함수 ------------- */
export function computeUsageDates({ start_date, end_date, kind, holidayMap, excludeHolidays }) {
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
    empty_reason: '',
  };
  if (!dates.length) {
    result.empty_reason = '올바른 기간을 선택해주세요.';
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
    result.empty_reason = result.holiday_dates.length
      ? '선택한 기간이 주말과 공휴일뿐이라 차감되는 휴가가 없어요.'
      : '선택한 기간이 주말뿐이라 차감되는 휴가가 없어요.';
    result.units = 0;
    return result;
  }

  if (kind === 'half' || kind === 'quarter') {
    result.working_dates = [result.working_dates[0]];
    result.units = kindToUnits(kind);
  } else {
    result.units = result.working_dates.length * UNITS_PER_DAY;
  }
  return result;
}

/* ------------------------- 사용 계획 미리보기 ------------------------- */
export async function planUsage(userId, { units, leave_type, mode, start_date = null }) {
  const grants = await all('SELECT * FROM leave_ledger WHERE user_id = ?', userId);
  const allocs = await all(
    `SELECT a.ledger_id, a.units FROM leave_allocations a JOIN leave_usage u ON u.id = a.usage_id WHERE u.user_id = ?`,
    userId
  );
  const allocated = new Map();
  for (const a of allocs) allocated.set(a.ledger_id, (allocated.get(a.ledger_id) || 0) + a.units);
  const today = todayISO();
  const at = start_date || today;

  const candidates = grants
    .map((g) => ({ ...g, available: g.amount_units - (allocated.get(g.id) || 0) }))
    .filter((g) => g.available > 0 && !(g.expires_on && diffDays(g.expires_on, at) > 0))
    .sort(grantSort);
  const pool = mode === 'auto' ? candidates : candidates.filter((g) => g.leave_type === leave_type);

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
    negative: after.annual < 0 || LEAVE_TYPES.some((t) => after[t] < 0),
  };
}

/* ------------------------- 지급 방식 변경 ------------------------- */
async function yearGrantedUnits(userId, year) {
  const rows = await all(
    "SELECT amount_units FROM leave_ledger WHERE user_id = ? AND leave_type = 'annual' AND substr(basis_date,1,4) = ?",
    userId, String(year)
  );
  return rows.reduce((s, r) => s + r.amount_units, 0);
}

export async function previewAccrualChange(userId, input) {
  const s = await ensureSettings(userId);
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

  const granted = await yearGrantedUnits(userId, year);
  const balances = await computeBalances(userId);
  const used = balances.usedThisYearAnnual;

  let target;
  if (toType === 'yearly') {
    const p = { accrual_type: 'yearly', yearly_date: yearlyDate, start_date: `${year}-01-01` };
    const due = yearlyDueDate(p, year);
    target = diffDays(due, effective) >= 0 ? yearlyUnits : 0;
  } else {
    const p = { accrual_type: 'monthly', monthly_day: monthlyDay, start_date: `${year}-01-01` };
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

export async function applyAccrualChange(userId, input) {
  const preview = await previewAccrualChange(userId, input);
  if (preview.negative && !preview.allow_negative && !input.force) {
    const err = new Error('변경 후 잔여 연차가 음수가 됩니다. 마이너스 연차를 허용하거나 조정 수량을 변경해주세요.');
    err.status = 400;
    err.code = 'NEGATIVE_NOT_ALLOWED';
    err.preview = preview;
    throw err;
  }

  const s = await ensureSettings(userId);
  const effective = input.effective_date;
  const t = nowISO();

  const changeId = await tx(async () => {
    await run(
      'UPDATE leave_policy_periods SET end_date = ?, updated_at = ? WHERE user_id = ? AND (end_date IS NULL OR end_date >= ?)',
      addDays(effective, -1), t, userId, effective
    );
    await run(
      `INSERT INTO leave_policy_periods (user_id, start_date, end_date, accrual_type, monthly_units, monthly_day,
        yearly_units, yearly_date, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      userId, effective, input.to_type, preview.monthly_units, preview.monthly_day,
      preview.yearly_units, preview.yearly_date, t, t
    );
    await run(
      `UPDATE leave_policies SET accrual_type = ?, monthly_units = ?, monthly_day = ?, yearly_units = ?,
        yearly_date = ?, updated_at = ? WHERE user_id = ?`,
      input.to_type, preview.monthly_units, preview.monthly_day, preview.yearly_units,
      preview.yearly_date, t, userId
    );
    if (preview.adjust_units !== 0) {
      await run(
        `INSERT INTO leave_ledger (user_id, leave_type, source, auto_key, basis_date, amount_units, reason, expires_on,
          memo, created_at, updated_at)
         VALUES (?, 'annual', 'change', NULL, ?, ?, ?, ?, ?, ?, ?)`,
        userId, effective, preview.adjust_units,
        preview.adjust_units > 0 ? '지급 방식 변경 자동 조정(추가 지급)' : '지급 방식 변경 자동 조정(차감)',
        computeExpiry(effective, s.expiry_mode), input.reason || '', t, t
      );
    }
    const res = await run(
      `INSERT INTO leave_policy_history (user_id, from_type, to_type, effective_date, handling, granted_before,
        used_before, adjust_units, balance_before, balance_after, reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId, preview.current_type, input.to_type, effective, input.handling || 'keep',
      preview.granted_this_year, preview.used_this_year, preview.adjust_units,
      preview.balance_before, preview.balance_after, input.reason || input.memo || '', t, t
    );
    return Number(res.lastInsertRowid);
  });

  await reallocateAll(userId);
  await notify(userId, 'accrual_change', '연차 지급 방식이 변경됐어요',
    `${preview.current_type === 'monthly' ? '월별 지급' : '연초 일괄 지급'} → ${input.to_type === 'monthly' ? '월별 지급' : '연초 일괄 지급'} (${effective} 적용)`,
    `change:${changeId}`);
  return { changeId, preview };
}

/* ------------------------- 사용 등록 ------------------------- */
export async function createUsage(userId, input) {
  const s = await ensureSettings(userId);
  const holidayMap = await getHolidayMapCached();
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

  const plan = await planUsage(userId, {
    units: computed.units,
    leave_type: input.leave_type,
    mode: input.allocation_mode || 'manual',
    start_date: input.start_date,
  });
  if (plan.negative && !s.allow_negative && !input.force) {
    const err = new Error('잔여 휴가보다 많이 사용하려고 합니다. 마이너스 연차를 허용하거나 다른 종류를 선택해주세요.');
    err.status = 400;
    err.code = 'INSUFFICIENT';
    err.plan = plan;
    throw err;
  }

  const t = nowISO();
  const res = await run(
    `INSERT INTO leave_usage (user_id, start_date, end_date, kind, time_slot, units, leave_type, allocation_mode,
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

  if (input.allocation_mode === 'auto') {
    const primary = LEAVE_TYPES.find((lt) => plan.byType[lt] > 0) || 'annual';
    await run('UPDATE leave_usage SET leave_type = ? WHERE id = ?', primary, usageId);
  }

  await reallocateAll(userId);
  await notifySameDayFriends(userId, computed.working_dates);
  return { usageId, computed, plan };
}

export async function getHolidayMapCached() {
  const rows = await all('SELECT date, name FROM holidays');
  const map = new Map();
  for (const r of rows) map.set(r.date, r.name);
  return map;
}

/* ------------------------- 알림 헬퍼 ------------------------- */
export async function notifySameDayFriends(userId, dates) {
  if (!dates.length) return;
  const rows = await all(
    `SELECT DISTINCT f.user_high AS friend_id FROM friendships f WHERE f.user_low = ? AND f.status='accepted'
     UNION SELECT DISTINCT f.user_low AS friend_id FROM friendships f WHERE f.user_high = ? AND f.status='accepted'`,
    userId, userId
  );
  const me = await get('SELECT nickname FROM users WHERE id = ?', userId);
  for (const r of rows) {
    const settingsRow = await get(
      'SELECT * FROM sharing_permissions WHERE owner_id = ? AND friend_id = ?', userId, r.friend_id
    );
    if (!settingsRow || !settingsRow.show_schedule) continue;
    const blocked = await get('SELECT 1 AS x FROM blocks WHERE blocker_id = ? AND blocked_id = ?', r.friend_id, userId);
    if (blocked) continue;
    for (const d of dates) {
      const found = await get(
        `SELECT u.id FROM leave_usage u WHERE u.user_id = ? AND u.share_calendar = 1 AND u.working_dates LIKE ? LIMIT 1`,
        r.friend_id, `%${d}%`
      );
      if (found) {
        await notify(r.friend_id, 'friend_same_day', '함께 쉬는 날이 생겼어요!',
          `${me?.nickname || '친구'}님과 ${d}에 둘 다 휴가예요.`, `sameday:${userId}:${d}:${r.friend_id}`);
      }
    }
  }
}
