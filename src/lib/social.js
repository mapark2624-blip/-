// 친구 관계 / 초대 / 공유 권한 / 읽기 전용 링크 (런타임 독립 / async)
// - 권한 검사는 반드시 데이터 조회 계층(friendView)에서 수행한다. UI에만 의존하지 않는다.
import { all, get, run, tx } from '../db/index.js';
import { nowISO, todayISO, diffDays, addDays, isValidISO } from './dates.js';
import { hashPassword, verifyPassword, randomToken, randomCode } from './crypto.js';
import { computeBalances } from './engine.js';
import { notify } from './notify.js';

export const SHARE_FIELDS = [
  { key: 'show_total', label: '총잔여 휴가', def: 1 },
  { key: 'show_by_type', label: '휴가 종류별 잔여 수량', def: 0 },
  { key: 'show_used_this_year', label: '올해 사용한 휴가', def: 0 },
  { key: 'show_next_vacation', label: '다음 휴가 날짜', def: 1 },
  { key: 'show_schedule', label: '전체 휴가 일정', def: 1 },
  { key: 'show_leave_type', label: '휴가 종류', def: 0 },
  { key: 'show_reason', label: '휴가 사유', def: 0 },
  { key: 'show_past', label: '과거 휴가 사용 내역', def: 0 },
];

export const DEFAULT_SHARE = Object.fromEntries(SHARE_FIELDS.map((f) => [f.key, f.def]));

export function defaultShare() {
  return { ...DEFAULT_SHARE };
}

export async function getShare(ownerId, friendId) {
  const row = await get(
    'SELECT * FROM sharing_permissions WHERE owner_id = ? AND friend_id = ?', ownerId, friendId
  );
  if (!row) return { ...DEFAULT_SHARE, owner_id: ownerId, friend_id: friendId };
  return { ...DEFAULT_SHARE, ...row };
}

export async function setShare(ownerId, friendId, patch) {
  const base = await getShare(ownerId, friendId);
  const next = { ...base };
  for (const f of SHARE_FIELDS) {
    if (patch[f.key] !== undefined) next[f.key] = patch[f.key] ? 1 : 0;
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
    ownerId, friendId, next.show_total, next.show_by_type, next.show_used_this_year,
    next.show_next_vacation, next.show_schedule, next.show_leave_type, next.show_reason, next.show_past, t, t
  );
  return getShare(ownerId, friendId);
}

/* ---------------- 친구 관계 ---------------- */
export function pair(a, b) {
  return a < b ? [a, b] : [b, a];
}

export async function areFriends(a, b) {
  const [lo, hi] = pair(a, b);
  const row = await get(
    "SELECT 1 AS ok FROM friendships WHERE user_low = ? AND user_high = ? AND status = 'accepted'", lo, hi
  );
  return !!row;
}

export async function isBlocked(blockerId, targetId) {
  return !!(await get('SELECT 1 AS ok FROM blocks WHERE blocker_id = ? AND blocked_id = ?', blockerId, targetId));
}

export async function blockedEither(a, b) {
  return (await isBlocked(a, b)) || (await isBlocked(b, a));
}

export async function friendIds(userId) {
  const rows = await all(
    `SELECT CASE WHEN user_low = ? THEN user_high ELSE user_low END AS fid
     FROM friendships WHERE (user_low = ? OR user_high = ?) AND status = 'accepted'`,
    userId, userId, userId
  );
  const out = [];
  for (const r of rows) {
    if (!(await blockedEither(userId, r.fid))) out.push(r.fid);
  }
  return out;
}

export async function makeFriends(a, b, requestedBy) {
  const [lo, hi] = pair(a, b);
  const t = nowISO();
  await run(
    `INSERT INTO friendships (user_low, user_high, status, requested_by, created_at, updated_at)
     VALUES (?, ?, 'accepted', ?, ?, ?)
     ON CONFLICT(user_low, user_high) DO UPDATE SET status = 'accepted', updated_at = excluded.updated_at`,
    lo, hi, requestedBy, t, t
  );
  if (!(await get('SELECT 1 AS x FROM sharing_permissions WHERE owner_id = ? AND friend_id = ?', a, b))) {
    await setShare(a, b, DEFAULT_SHARE);
  }
  if (!(await get('SELECT 1 AS x FROM sharing_permissions WHERE owner_id = ? AND friend_id = ?', b, a))) {
    await setShare(b, a, DEFAULT_SHARE);
  }
  await run(
    `UPDATE friend_requests SET status = 'accepted', responded_at = ?
     WHERE status = 'pending' AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))`,
    t, a, b, b, a
  );
}

export async function removeFriend(a, b) {
  const [lo, hi] = pair(a, b);
  await run('DELETE FROM friendships WHERE user_low = ? AND user_high = ?', lo, hi);
  // 공유 권한 즉시 제거 → 양방향 열람 차단
  await run(
    'DELETE FROM sharing_permissions WHERE (owner_id = ? AND friend_id = ?) OR (owner_id = ? AND friend_id = ?)',
    a, b, b, a
  );
}

/* ---------------- 초대 ---------------- */
export async function createInvite(userId, { expires_in_days = 7 } = {}) {
  let code = randomCode(6);
  let guard = 0;
  while ((await get('SELECT 1 AS x FROM friend_invites WHERE code = ?', code)) && guard++ < 20) {
    code = randomCode(6);
  }
  const token = randomToken(18);
  const expires = expires_in_days ? addDays(todayISO(), Number(expires_in_days)) : null;
  const res = await run(
    'INSERT INTO friend_invites (user_id, code, token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
    userId, code, token, expires, nowISO()
  );
  return get('SELECT * FROM friend_invites WHERE id = ?', Number(res.lastInsertRowid));
}

export function inviteStatus(inv, asOf = todayISO()) {
  if (inv.revoked_at) return 'revoked';
  if (inv.used_at) return 'used';
  if (inv.expires_at && diffDays(inv.expires_at, asOf) > 0) return 'expired';
  return 'active';
}

export async function revokeInvite(userId, inviteId) {
  const inv = await get('SELECT * FROM friend_invites WHERE id = ? AND user_id = ?', inviteId, userId);
  if (!inv) return false;
  await run('UPDATE friend_invites SET revoked_at = ? WHERE id = ?', nowISO(), inviteId);
  return true;
}

export async function resolveInvite({ token, code }) {
  const inv = token
    ? await get('SELECT * FROM friend_invites WHERE token = ?', token)
    : code
      ? await get('SELECT * FROM friend_invites WHERE upper(code) = upper(?)', code)
      : null;
  if (!inv) return { ok: false, reason: 'not_found' };
  const status = inviteStatus(inv);
  const owner = await get('SELECT id, nickname, avatar FROM users WHERE id = ?', inv.user_id);
  return { ok: status === 'active', status, invite: inv, owner };
}

/** 초대 수락 → 친구 연결 */
export async function acceptInvite(userId, { token, code }) {
  const r = await resolveInvite({ token, code });
  if (!r.ok) {
    const err = new Error(
      r.status === 'expired' ? '만료된 초대입니다.'
        : r.status === 'used' ? '이미 사용된 초대입니다.'
          : r.status === 'revoked' ? '취소된 초대입니다.'
            : '존재하지 않는 초대입니다.'
    );
    err.status = 400;
    err.code = r.status || 'INVITE_INVALID';
    throw err;
  }
  const owner = r.owner;
  if (owner.id === userId) {
    const err = new Error('자신이 만든 초대는 수락할 수 없습니다.');
    err.status = 400;
    err.code = 'SELF_INVITE';
    throw err;
  }
  if (await blockedEither(owner.id, userId)) {
    const err = new Error('차단된 사용자와는 친구가 될 수 없습니다.');
    err.status = 403;
    err.code = 'BLOCKED';
    throw err;
  }
  const inv = r.invite;
  await tx(async () => {
    await run('UPDATE friend_invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL', nowISO(), userId, inv.id);
    await makeFriends(owner.id, userId, owner.id);
    await run(
      `INSERT INTO friend_requests (from_user, to_user, invite_id, status, created_at, responded_at)
       VALUES (?, ?, ?, 'accepted', ?, ?)`,
      owner.id, userId, inv.id, nowISO(), nowISO()
    );
  });
  const me = await get('SELECT nickname FROM users WHERE id = ?', userId);
  await notify(userId, 'friend_accepted', '친구가 연결됐어요', `${owner.nickname}님과 친구가 되었습니다.`, `friend:${owner.id}:${userId}`);
  await notify(owner.id, 'friend_accepted', '친구 요청이 수락됐어요', `${me?.nickname}님이 초대를 수락했습니다.`, `friend:${userId}:${owner.id}`);
  return owner;
}

/* ---------------- 차단 ---------------- */
export async function blockUser(userId, targetId) {
  await run(
    'INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)',
    userId, targetId, nowISO()
  );
  await removeFriend(userId, targetId);
  await run(
    `UPDATE friend_requests SET status = 'canceled', responded_at = ?
     WHERE status = 'pending' AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))`,
    nowISO(), userId, targetId, targetId, userId
  );
}

export async function unblockUser(userId, targetId) {
  await run('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', userId, targetId);
}

/* ---------------- 친구에게 보이는 뷰 (권한 강제) ---------------- */
export async function friendView(viewerId, ownerId, asOf = todayISO()) {
  if (!(await areFriends(viewerId, ownerId))) return null;
  if (await blockedEither(viewerId, ownerId)) return null;
  const owner = await get('SELECT id, nickname, avatar FROM users WHERE id = ?', ownerId);
  if (!owner) return null;
  const share = await getShare(ownerId, viewerId);
  const balances = await computeBalances(ownerId, asOf);

  const usages = await all(
    `SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 AND share_calendar = 1 AND start_date >= ? ORDER BY start_date ASC`,
    ownerId, addDays(asOf, -400)
  );
  const allUsages = await all(
    'SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 ORDER BY start_date ASC', ownerId
  );
  // '다음 휴가' = 오늘이 속했거나 앞으로 예정된 휴가 중 가장 가까운 것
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
      reason: share.show_reason ? nextVacation.reason : null,
      // 메모는 어떤 경우에도 공유하지 않는다
    } : null,
    schedules: [],
  };

  if (share.show_schedule) {
    view.schedules = usages
      // 과거 내역 공개를 켜지 않았다면 '오늘 이후(진행 중 포함)' 일정만 보여준다.
      .filter((u) => share.show_past || diffDays(asOf, u.end_date) >= 0)
      .map((u) => {
        let working = [];
        try { working = JSON.parse(u.working_dates); } catch { working = []; }
        return {
          id: u.id,
          start_date: u.start_date,
          end_date: u.end_date,
          working_dates: working,
          units: u.units,
          kind: u.kind,
          leave_type: share.show_leave_type ? u.leave_type : null,
          reason: share.show_reason ? u.reason : null,
        };
      });
  }
  return view;
}

/** 친구 공유 달력: 내 일정 + 친구 일정 + 겹치는 날 */
export async function sharedCalendar(userId, friendIdList, month) {
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${month}-${String(daysInMonth).padStart(2, '0')}`;

  const mine = [];
  const myUsages = await all('SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0', userId);
  for (const u of myUsages) {
    let working = [];
    try { working = JSON.parse(u.working_dates); } catch { working = []; }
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
      if (!t) { t = { date: e.date, friend_ids: [] }; together.push(t); }
      if (!t.friend_ids.includes(f.id)) t.friend_ids.push(f.id);
    }
  }
  together.sort((a, b) => (a.date < b.date ? -1 : 1));

  return { month, start, end, mine, friends, together };
}

/** 함께 쉴 수 있는 날짜 찾기 */
export async function findTogetherDates(userId, friendIdList, from = todayISO(), days = 90) {
  const to = addDays(from, days);
  const myDates = new Set();
  for (const u of await all('SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0', userId)) {
    let w = [];
    try { w = JSON.parse(u.working_dates); } catch { w = []; }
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
        if (!entry) { entry = { date: d, friend_ids: [] }; result.push(entry); }
        if (!entry.friend_ids.includes(fid)) entry.friend_ids.push(fid);
      }
    }
  }
  result.sort((a, b) => (a.date < b.date ? -1 : 1));
  return result;
}

/** 내 휴가 중 친구가 쉬는 날 (나 기준) */
export async function friendUsageOnMyDates(userId, friendIdsList) {
  const mine = await all('SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0', userId);
  const myDates = new Set();
  for (const u of mine) {
    let w = [];
    try { w = JSON.parse(u.working_dates); } catch { w = []; }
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

/* ---------------- 읽기 전용 공유 링크 ---------------- */
export async function createShareLink(userId, input) {
  const token = randomToken(24);
  const expires = input.expires_at && isValidISO(input.expires_at) ? input.expires_at : null;
  const pwHash = input.password ? await hashPassword(input.password) : null;
  const t = nowISO();
  const res = await run(
    `INSERT INTO readonly_share_links (user_id, token, password_hash, expires_at, paused, show_total,
      show_next_vacation, show_schedule, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
    userId, token, pwHash, expires,
    input.show_total === false ? 0 : 1,
    input.show_next_vacation === false ? 0 : 1,
    input.show_schedule === false ? 0 : 1,
    t, t
  );
  return get('SELECT * FROM readonly_share_links WHERE id = ?', Number(res.lastInsertRowid));
}

export async function revokeShareLink(userId, id, hard = false) {
  const link = await get('SELECT * FROM readonly_share_links WHERE id = ? AND user_id = ?', id, userId);
  if (!link) return false;
  if (hard) await run('DELETE FROM readonly_share_links WHERE id = ?', id);
  else await run('UPDATE readonly_share_links SET revoked_at = ?, updated_at = ? WHERE id = ?', nowISO(), nowISO(), id);
  return true;
}

export async function toggleShareLink(userId, id, paused) {
  const link = await get('SELECT * FROM readonly_share_links WHERE id = ? AND user_id = ?', id, userId);
  if (!link) return false;
  await run('UPDATE readonly_share_links SET paused = ?, updated_at = ? WHERE id = ?', paused ? 1 : 0, nowISO(), id);
  return true;
}

export async function publicShareView(token, password, asOf = todayISO()) {
  const link = await get('SELECT * FROM readonly_share_links WHERE token = ?', token);
  if (!link) return { ok: false, status: 'not_found', message: '링크를 찾을 수 없습니다.' };
  if (link.revoked_at) return { ok: false, status: 'revoked', message: '삭제된 링크입니다.' };
  if (link.paused) return { ok: false, status: 'paused', message: '공유가 일시 중지된 링크입니다.' };
  if (link.expires_at && diffDays(link.expires_at, asOf) > 0) {
    return { ok: false, status: 'expired', message: '만료된 링크입니다.' };
  }
  if (link.password_hash) {
    if (!password) return { ok: false, status: 'password_required', message: '비밀번호가 필요합니다.' };
    if (!(await verifyPassword(password, link.password_hash))) {
      return { ok: false, status: 'wrong_password', message: '비밀번호가 올바르지 않습니다.' };
    }
  }
  const owner = await get('SELECT id, nickname, avatar FROM users WHERE id = ?', link.user_id);
  if (!owner) return { ok: false, status: 'not_found', message: '사용자를 찾을 수 없습니다.' };
  const balances = await computeBalances(link.user_id, asOf);
  const upcoming = (await all(
    'SELECT * FROM leave_usage WHERE user_id = ? AND is_summary = 0 AND share_calendar = 1 ORDER BY start_date ASC',
    link.user_id
  )).filter((u) => diffDays(u.end_date, asOf) <= 0);
  const next = upcoming[0] || null;

  // 메모·개인 사유는 어떤 설정에서도 노출하지 않는다
  const schedules = link.show_schedule
    ? upcoming.slice(0, 20).map((u) => {
      let w = [];
      try { w = JSON.parse(u.working_dates); } catch { w = []; }
      return { start_date: u.start_date, end_date: u.end_date, units: u.units, working_dates: w };
    })
    : [];

  return {
    ok: true,
    status: 'ok',
    owner: { nickname: owner.nickname, avatar: owner.avatar },
    show_total: !!link.show_total,
    show_next_vacation: !!link.show_next_vacation,
    show_schedule: !!link.show_schedule,
    total: link.show_total ? balances.total : null,
    next_vacation: link.show_next_vacation && next ? { start_date: next.start_date, end_date: next.end_date, units: next.units } : null,
    schedules,
    generated_at: nowISO(),
  };
}
