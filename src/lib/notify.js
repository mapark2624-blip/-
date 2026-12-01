// 앱 내부 알림 — 종류별 on/off 를 존중한다.
import { all, get, run } from '../db/index.js';
import { nowISO, todayISO, diffDays } from './dates.js';
import { toDays } from './units.js';

export const NOTIFICATION_TYPES = [
  { type: 'accrual_monthly', label: '월별 연차 자동 지급', desc: '매월 연차가 자동 지급될 때 알려드려요.' },
  { type: 'accrual_yearly', label: '연초 연차 일괄 지급', desc: '연초에 연차가 한 번에 지급될 때 알려드려요.' },
  { type: 'accrual_change', label: '지급 방식 변경 적용', desc: '연차 지급 방식 변경이 적용될 때 알려드려요.' },
  { type: 'expiry_soon', label: '휴가 만료 임박', desc: '휴가 만료일이 가까워지면 알려드려요.' },
  { type: 'friend_request', label: '친구 요청 도착', desc: '새로운 친구 요청을 받으면 알려드려요.' },
  { type: 'friend_accepted', label: '친구 요청 수락', desc: '친구가 내 요청을 수락하면 알려드려요.' },
  { type: 'friend_schedule', label: '친구 휴가 일정 공개', desc: '친구가 새로운 휴가 일정을 공개하면 알려드려요.' },
  { type: 'friend_same_day', label: '함께 쉬는 날', desc: '친구와 같은 날 휴가가 겹치면 알려드려요.' },
];

export async function isEnabled(userId, type) {
  const row = await get('SELECT enabled FROM notification_settings WHERE user_id = ? AND type = ?', userId, type);
  if (!row) return true;
  return !!row.enabled;
}

export async function notify(userId, type, title, body = '', dedupeKey = null) {
  if (!(await isEnabled(userId, type))) return null;
  if (dedupeKey) {
    const dup = await get('SELECT id FROM notifications WHERE user_id = ? AND dedupe_key = ?', userId, dedupeKey);
    if (dup) return dup.id;
  }
  try {
    const res = await run(
      `INSERT INTO notifications (user_id, type, title, body, dedupe_key, read_at, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      userId, type, title, body, dedupeKey, nowISO()
    );
    return Number(res.lastInsertRowid);
  } catch {
    return null;
  }
}

/** 만료 임박 휴가 알림 (중복 방지 키 사용) */
export async function notifyExpiringSoon(userId, expiringSoon, asOf = todayISO()) {
  for (const g of expiringSoon || []) {
    if (!g.expires_on || !(g.available_units > 0)) continue;
    const remain = diffDays(asOf, g.expires_on);
    if (remain < 0 || remain > 30) continue;
    await notify(
      userId, 'expiry_soon', '휴가 만료가 가까워요',
      `${g.expires_on} 에 ${toDays(g.available_units)}일 휴가가 만료됩니다.`,
      `expiry:${g.id}:${g.expires_on}`
    );
  }
}

export async function markAllRead(userId) {
  await run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', nowISO(), userId);
}

export async function listNotificationSettings(userId) {
  const rows = await all('SELECT type, enabled FROM notification_settings WHERE user_id = ?', userId);
  const map = new Map(rows.map((r) => [r.type, !!r.enabled]));
  return NOTIFICATION_TYPES.map((t) => ({ ...t, enabled: map.has(t.type) ? map.get(t.type) : true }));
}
