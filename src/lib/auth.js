import { get, run, all, randomToken, hashPassword, verifyPassword } from '../db.js';
import { nowISO } from './dates.js';

const SESSION_DAYS = 30;

export function createSession(userId) {
  const token = randomToken(32);
  const now = new Date();
  const exp = new Date(now.getTime() + SESSION_DAYS * 86400000).toISOString();
  run('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    token, userId, now.toISOString(), exp);
  return token;
}

export function getUserBySession(token) {
  if (!token) return null;
  const row = get('SELECT * FROM sessions WHERE token = ?', token);
  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now()) {
    run('DELETE FROM sessions WHERE token = ?', token);
    return null;
  }
  return get('SELECT * FROM users WHERE id = ?', row.user_id);
}

export function destroySession(token) {
  if (token) run('DELETE FROM sessions WHERE token = ?', token);
}

export function findUserByEmail(email) {
  return get('SELECT * FROM users WHERE lower(email) = lower(?)', String(email || '').trim());
}

export function createUser({ email, password, nickname, avatar }) {
  const t = nowISO();
  const res = run(
    'INSERT INTO users (email, password_hash, nickname, avatar, onboarded, created_at) VALUES (?, ?, ?, ?, 0, ?)',
    String(email).trim().toLowerCase(), hashPassword(password), nickname, avatar || '🌱', t
  );
  return Number(res.lastInsertRowid);
}

export function checkPassword(user, password) {
  return verifyPassword(password, user.password_hash);
}

export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, email: u.email, nickname: u.nickname, avatar: u.avatar, onboarded: !!u.onboarded };
}

export function allUsers() {
  return all('SELECT id, email, nickname, avatar, onboarded FROM users ORDER BY id');
}
