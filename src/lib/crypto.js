// 런타임 독립 암호화 유틸 — Node 와 Cloudflare Workers 모두에서 동작해야 한다.
// - 비밀번호: PBKDF2-SHA256 (Web Crypto). 평문 저장 금지.
// - 토큰/코드: crypto.getRandomValues 기반 난수 (추측 불가)
const ITERATIONS = 100000; // Workers PBKDF2 상한(100,000)
const KEY_BITS = 256;
const SALT_BYTES = 16;

const enc = new TextEncoder();

function toHex(bytes) {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

function fromHex(hex) {
  const clean = String(hex || '');
  if (clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toBase64Url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const subtle = () => globalThis.crypto.subtle;

async function pbkdf2(password, salt, iterations) {
  const key = await subtle().importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    KEY_BITS
  );
  return new Uint8Array(bits);
}

/** 비밀번호 해시 — `pbkdf2$<iter>$<saltHex>$<hashHex>` */
export async function hashPassword(password) {
  const salt = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  const hash = await pbkdf2(String(password), salt, ITERATIONS);
  return `pbkdf2$${ITERATIONS}$${toHex(salt)}$${toHex(hash)}`;
}

/** 상수 시간 비교 */
function safeEqualHex(a, b) {
  const x = String(a);
  const y = String(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

/** 비밀번호 검증 */
export async function verifyPassword(password, stored) {
  if (!stored) return false;
  const parts = String(stored).split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 100000) return false;
  const salt = fromHex(parts[2]);
  if (!salt.length) return false;
  const hash = await pbkdf2(String(password), salt, iterations);
  return safeEqualHex(toHex(hash), parts[3]);
}

/** 추측 불가능한 랜덤 토큰 (URL-safe) */
export function randomToken(bytes = 24) {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return toBase64Url(buf);
}

/** 6자리 친구 초대 코드 (혼동 문자 제외) */
export function randomCode(len = 6) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(len);
  globalThis.crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[buf[i] % alphabet.length];
  return out;
}

/** 상수 시간 문자열 비교 (토큰 등) */
export function constantTimeEqual(a, b) {
  return safeEqualHex(String(a), String(b));
}
