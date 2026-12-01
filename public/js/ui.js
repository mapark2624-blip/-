// UI 헬퍼 — DOM 생성, 포맷팅, 토스트, 모달
import { api } from './api.js';

/* ---------------- 포맷 ---------------- */
export const UNITS = 4;

export function days(units) {
  const d = Number(units || 0) / UNITS;
  if (Number.isInteger(d)) return String(d);
  return d.toFixed(2).replace(/0$/, '').replace(/\.$/, '');
}

export function daysLabel(units) {
  return `${days(units)}일`;
}

export function signed(units) {
  const v = Number(units || 0);
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${days(Math.abs(v))}`;
}

export function num(n) {
  return Number(n || 0).toLocaleString('ko-KR');
}

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

export function dateParts(s) {
  const [y, m, d] = String(s || '').split('-').map(Number);
  return { y, m, d };
}

export function fmtDate(s, withYear = false) {
  if (!s) return '';
  const { y, m, d } = dateParts(s);
  return withYear ? `${y}년 ${m}월 ${d}일` : `${m}월 ${d}일`;
}

export function fmtDateW(s) {
  if (!s) return '';
  const { m, d } = dateParts(s);
  return `${m}월 ${d}일 (${WEEK[weekdayOf(s)]})`;
}

export function weekdayOf(s) {
  return new Date(`${s}T00:00:00Z`).getUTCDay();
}

export function weekdayName(s) {
  return WEEK[weekdayOf(s)];
}

export function todayISO() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

export function addDaysISO(s, n) {
  const t = new Date(`${s}T00:00:00Z`).getTime() + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

export function diffDays(a, b) {
  return Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
}

export function eachDay(start, end) {
  const out = [];
  let cur = start;
  let guard = 0;
  while (diffDays(cur, end) >= 0 && guard++ < 800) {
    out.push(cur);
    cur = addDaysISO(cur, 1);
  }
  return out;
}

export function relDay(s) {
  const n = diffDays(todayISO(), s);
  if (n === 0) return '오늘';
  if (n === 1) return '내일';
  if (n === -1) return '어제';
  if (n > 0) return `${n}일 뒤`;
  return `${-n}일 전`;
}

export const TYPE_LABEL = { annual: '연차', comp: '보상휴가', alt: '대체휴가' };
export const TYPE_FULL = { annual: '연차', comp: '초과근무 보상휴가', alt: '주말근무 대체휴가' };
export const TYPE_ICON = { annual: '🌤️', comp: '🌙', alt: '🌿' };
export const KIND_LABEL = { day: '연차(1일)', half: '반차(0.5일)', quarter: '반반차(0.25일)' };

/* ---------------- DOM ---------------- */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function qs(sel, root = document) {
  return root.querySelector(sel);
}
export function qsa(sel, root = document) {
  return Array.from(root.querySelectorAll(sel));
}

export function on(root, event, selector, handler) {
  root.addEventListener(event, (e) => {
    const target = e.target.closest(selector);
    if (target && root.contains(target)) handler(e, target);
  });
}

/* ---------------- 토스트 ---------------- */
export function toast(message, kind = '') {
  const root = document.getElementById('toast-root');
  const node = h(`<div class="toast ${kind}">${esc(message)}</div>`);
  root.appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity .2s, transform .2s';
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    setTimeout(() => node.remove(), 220);
  }, 2400);
}

/* ---------------- 모달 ---------------- */
export function modal({ title, body, actions = [], onMount, wide = false }) {
  const root = document.getElementById('modal-root');
  const backdrop = h(`
    <div class="modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h3>${esc(title || '')}</h3>
          <button class="x" data-close aria-label="닫기">✕</button>
        </div>
        <div class="modal-body"></div>
        <div class="modal-foot"></div>
      </div>
    </div>`);
  const bodyEl = qs('.modal-body', backdrop);
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body) bodyEl.appendChild(body);

  const foot = qs('.modal-foot', backdrop);
  const close = () => {
    backdrop.style.opacity = '0';
    setTimeout(() => backdrop.remove(), 150);
  };
  if (!actions.length) foot.remove();
  actions.forEach((a) => {
    const b = h(`<button class="btn ${a.kind || ''}">${esc(a.label)}</button>`);
    b.addEventListener('click', async () => {
      if (a.onClick) {
        const keep = await a.onClick(close, backdrop);
        if (keep === false) return;
      }
      if (a.close !== false) close();
    });
    foot.appendChild(b);
  });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  qs('[data-close]', backdrop).addEventListener('click', close);
  const onKey = (e) => {
    if (e.key === 'Escape') {
      document.removeEventListener('keydown', onKey);
      close();
    }
  };
  document.addEventListener('keydown', onKey);
  root.appendChild(backdrop);
  if (onMount) onMount(backdrop, close);
  return { el: backdrop, close, body: bodyEl };
}

export function confirmDialog({ title, message, confirmLabel = '확인', cancelLabel = '취소', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    modal({
      title,
      body: `<p class="muted" style="margin:0;line-height:1.6">${message}</p>`,
      actions: [
        { label: cancelLabel, kind: 'ghost', onClick: () => { done = true; resolve(false); } },
        { label: confirmLabel, kind: danger ? 'danger-solid' : 'primary', onClick: () => { done = true; resolve(true); } },
      ],
    }).el.addEventListener('click', (e) => {
      if (e.target.classList.contains('modal-backdrop') && !done) { done = true; resolve(false); }
    });
  });
}

/* ---------------- 스위치 ---------------- */
export function switchRow({ key, label, desc, checked, locked = false, icon = '' }) {
  return `
    <div class="switch-row">
      <div class="label">
        <div class="t">${icon ? `<span style="margin-right:5px">${icon}</span>` : ''}${esc(label)}</div>
        ${desc ? `<div class="d">${esc(desc)}</div>` : ''}
      </div>
      <button type="button" class="switch ${checked ? 'on' : ''} ${locked ? 'locked' : ''}"
        data-switch="${esc(key)}" ${locked ? 'aria-disabled="true"' : ''} aria-pressed="${checked ? 'true' : 'false'}"></button>
    </div>`;
}

export function bindSwitches(root, state, onChange) {
  on(root, 'click', '[data-switch]', (e, btn) => {
    if (btn.classList.contains('locked')) {
      toast('이 항목은 항상 비공개로 유지됩니다.');
      return;
    }
    const key = btn.dataset.switch;
    state[key] = !state[key];
    btn.classList.toggle('on', state[key]);
    btn.setAttribute('aria-pressed', String(state[key]));
    if (onChange) onChange(key, state[key]);
  });
}

/* ---------------- 기타 ---------------- */
export function loadingCard(text = '불러오는 중…') {
  return `<div class="card center" style="padding:36px"><div class="spinner" style="margin:0 auto 10px"></div><p class="dim small" style="margin:0">${esc(text)}</p></div>`;
}

export function emptyState(icon, title, desc, action = '') {
  return `<div class="empty"><span class="ico">${icon}</span><div class="t">${esc(title)}</div>${desc ? `<div class="d">${desc}</div>` : ''}${action}</div>`;
}

export function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner" style="width:15px;height:15px;border-width:2px"></span>${label ? ` ${esc(label)}` : ''}`;
  } else {
    btn.disabled = false;
    if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
  }
}

export function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

export function absoluteUrl(path) {
  return `${location.origin}${path.startsWith('/') ? '' : '/'}${path}`;
}

export { api };
