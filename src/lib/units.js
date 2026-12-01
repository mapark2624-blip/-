// 휴가 수량 — DB에는 0.25일을 1단위로 하는 정수로 저장한다.
// 0.25일 = 1unit, 0.5일 = 2units, 1일 = 4units
export const UNITS_PER_DAY = 4;

export const LEAVE_TYPES = ['annual', 'comp', 'alt'];

export const LEAVE_TYPE_LABEL = {
  annual: '연차',
  comp: '초과근무 보상휴가',
  alt: '주말근무 대체휴가',
};

export const LEAVE_TYPE_SHORT = {
  annual: '연차',
  comp: '보상휴가',
  alt: '대체휴가',
};

export const LEAVE_TYPE_COLOR = {
  annual: 'blue',
  comp: 'purple',
  alt: 'green',
};

export function toUnits(days) {
  return Math.round(Number(days) * UNITS_PER_DAY);
}

export function toDays(units) {
  return Number(units || 0) / UNITS_PER_DAY;
}

/** 33 -> '8.25일' */
export function fmtDays(units) {
  const d = toDays(units);
  const s = Number.isInteger(d) ? String(d) : d.toFixed(2).replace(/0$/, '').replace(/\.$/, '');
  return `${s}일`;
}

/** 8.5 -> '8.5일 남음' */
export function fmtDaysShort(units) {
  return `${fmtDays(units).replace('일', '')}`;
}

export function unitKindLabel(kind) {
  switch (kind) {
    case 'quarter':
      return '반반차 (0.25일)';
    case 'half':
      return '반차 (0.5일)';
    default:
      return '연차 (1일)';
  }
}

export function kindToUnits(kind) {
  if (kind === 'quarter') return 1;
  if (kind === 'half') return 2;
  return UNITS_PER_DAY;
}

export function isMultipleOfQuarter(units) {
  return Number.isInteger(units) && units % 1 === 0;
}

/** 33 -> '8일 + 반차' 같은 설명 */
export function humanize(units) {
  const days = Math.floor(units / UNITS_PER_DAY);
  const rest = units % UNITS_PER_DAY;
  const parts = [];
  if (days) parts.push(`${days}일`);
  if (rest === 2) parts.push('반차');
  if (rest === 1) parts.push('반반차');
  if (rest === 3) parts.push('반차+반반차');
  if (!parts.length) return '0일';
  return parts.join(' + ');
}
