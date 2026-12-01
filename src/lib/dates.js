// 날짜 유틸리티 — 모든 날짜는 'YYYY-MM-DD' 문자열(UTC 기준 달력)로 다룬다.
// 서버/샌드박스 시간대와 무관하게 한국 시간(KST) 기준 '오늘'을 계산한다.
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 86400000;

export function todayISO() {
  const d = new Date(Date.now() + KST_OFFSET_MS);
  return d.toISOString().slice(0, 10);
}

export function nowISO() {
  return new Date().toISOString();
}

export function isValidISO(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  if (Number.isNaN(t)) return false;
  return new Date(t).toISOString().slice(0, 10) === s;
}

export function iso(y, m, d) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function toUTC(s) {
  return new Date(s + 'T00:00:00Z');
}

export function addDays(s, n) {
  const d = toUTC(s);
  return new Date(d.getTime() + n * DAY_MS).toISOString().slice(0, 10);
}

export function addMonths(s, n) {
  const { y, m, d } = parts(s);
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return iso(ny, nm, Math.min(d, lastDayOfMonth(ny, nm)));
}

export function diffDays(a, b) {
  return Math.round((toUTC(b).getTime() - toUTC(a).getTime()) / DAY_MS);
}

export function parts(s) {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

export function lastDayOfMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function weekday(s) {
  return toUTC(s).getUTCDay(); // 0=일, 6=토
}

export function isWeekend(s) {
  const w = weekday(s);
  return w === 0 || w === 6;
}

/** start~end 사이 날짜 배열 (최대 3년) */
export function eachDate(start, end) {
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

export function clampDate(d, min, max) {
  if (min && diffDays(d, min) < 0) return min;
  if (max && diffDays(max, d) < 0) return max;
  return d;
}

export function maxDate(a, b) {
  if (!a) return b;
  if (!b) return a;
  return diffDays(a, b) >= 0 ? b : a;
}

export function minDate(a, b) {
  if (!a) return b;
  if (!b) return a;
  return diffDays(a, b) <= 0 ? a : b;
}

export function yearOf(s) {
  return Number(s.slice(0, 4));
}

export function monthOf(s) {
  return Number(s.slice(5, 7));
}

export function monthKey(y, m) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' 를 'M월 D일' 로 */
export function koreanDate(s) {
  if (!s) return '';
  const { m, d } = parts(s);
  return `${m}월 ${d}일`;
}

/** 'YYYY-MM-DD' 를 'M월 D일 (요일)' 로 */
export function koreanDateWithWeekday(s) {
  if (!s) return '';
  const names = ['일', '월', '화', '수', '목', '금', '토'];
  const { m, d } = parts(s);
  return `${m}월 ${d}일 (${names[weekday(s)]})`;
}

export function daysBetweenLabel(from, to) {
  const n = diffDays(from, to);
  if (n < 0) return '지난 날짜';
  if (n === 0) return '오늘';
  return `${n}일 뒤`;
}
