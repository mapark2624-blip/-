// 세션 / 사용자 인증 — 세션은 D1(sessions 테이블)에 저장한다. 메모리 세션 없음.
import { all, get, run } from '../db/index.js';
import { nowISO, diffDays, todayISO } from './dates.js';
import { hashPassword, verifyPassword, randomToken } from './crypto.js';

const SESSION_DAYS = 30;

export async function createSession(userId) {
  const token = randomToken(32);
  const now = new Date();
  const exp = new Date(now.getTime() + SESSION_DAYS * 86400000).toISOString();
  await run(
    'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    token, userId, now.toISOString(), exp
  );
  return token;
}

export async function getUserBySession(token) {
  if (!token) return null;
  const row = await get('SELECT * FROM sessions WHERE token = ?', token);
  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now()) {
    await run('DELETE FROM sessions WHERE token = ?', token);
    return null;
  }
  return get('SELECT * FROM users WHERE id = ?', row.user_id);
}

export async function destroySession(token) {
  if (token) await run('DELETE FROM sessions WHERE token = ?', token);
}

/** 만료 세션 정리 (Worker는 상시 실행이 아니므로 요청 시 가끔 호출) */
export async function pruneSessions() {
  await run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
}

export async function findUserByEmail(email) {
  return get('SELECT * FROM users WHERE lower(email) = lower(?)', String(email || '').trim());
}

export async function createUser({ email, password, nickname, avatar }) {
  const t = nowISO();
  const res = await run(
    'INSERT INTO users (email, password_hash, nickname, avatar, onboarded, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
    String(email).trim().toLowerCase(), await hashPassword(password), nickname, avatar || '🌱', t, t
  );
  return Number(res.lastInsertRowid);
}

export async function checkPassword(user, password) {
  return verifyPassword(password, user.password_hash);
}

export async function setPassword(userId, password) {
  await run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', await hashPassword(password), nowISO(), userId);
}

export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, email: u.email, nickname: u.nickname, avatar: u.avatar, onboarded: !!u.onboarded };
}

export async function allUsers() {
  return all('SELECT id, email, nickname, avatar, onboarded FROM users ORDER BY id');
}

export { SESSION_DAYS };
