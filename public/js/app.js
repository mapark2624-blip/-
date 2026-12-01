// 앱 셸 — 상태, 라우터, 레이아웃, 네비게이션
import { api, setUnauthorizedHandler } from './api.js';
import { h, qs, toast, days, fmtDateW, relDay, modal } from './ui.js';

export const store = {
  me: null,       // { user, settings, balances, next_accrual, unread, ... }
  meta: null,     // { today, holiday_list, notification_types, share_fields }
  route: null,
};

const NAV_SECTIONS = [
  {
    label: '나의 연차',
    items: [
      { path: '/', icon: '🏠', label: '대시보드' },
      { path: '/usage/new', icon: '🏖️', label: '휴가 사용 등록' },
      { path: '/calendar', icon: '📅', label: '내 휴가 달력' },
      { path: '/ledger', icon: '🧾', label: '발생·사용 내역' },
    ],
  },
  {
    label: '연차 설정',
    items: [
      { path: '/accrual', icon: '⚙️', label: '지급 방식 설정' },
      { path: '/accrual/change', icon: '🔀', label: '지급 방식 변경' },
      { path: '/accrual/history', icon: '🕘', label: '변경 이력' },
      { path: '/grant/comp', icon: '🌙', label: '보상휴가 등록' },
      { path: '/grant/alt', icon: '🌿', label: '대체휴가 등록' },
      { path: '/grant/annual', icon: '🌤️', label: '연차 직접 조정' },
    ],
  },
  {
    label: '친구',
    items: [
      { path: '/friends', icon: '👥', label: '친구 관리' },
      { path: '/friends/compare', icon: '📊', label: '친구 연차 비교' },
      { path: '/friends/calendar', icon: '🗓️', label: '친구 공유 달력' },
      { path: '/invite', icon: '💌', label: '친구 초대' },
      { path: '/requests', icon: '📨', label: '요청함' },
    ],
  },
  {
    label: '공유 · 설정',
    items: [
      { path: '/share-links', icon: '🔗', label: '읽기 전용 링크' },
      { path: '/settings', icon: '🙋', label: '개인정보·알림' },
    ],
  },
];

/* 모바일 하단 탭 — 홈 / 달력 / (등록) / 친구 / 설정 */
const BOTTOM_NAV_LEFT = [
  { path: '/', icon: '🏠', label: '홈' },
  { path: '/calendar', icon: '📅', label: '달력' },
];
const BOTTOM_NAV_RIGHT = [
  { path: '/friends', icon: '👥', label: '친구' },
  { path: '/settings', icon: '⚙️', label: '설정' },
];

const TITLES = {
  '/': ['내 연차', '오늘의 휴가 현황'],
  '/usage/new': ['휴가 사용 등록', '주말은 자동으로 제외돼요'],
  '/calendar': ['내 휴가 달력', ''],
  '/ledger': ['발생·사용 내역', '시간순으로 모두 기록돼요'],
  '/accrual': ['지급 방식 설정', ''],
  '/accrual/change': ['지급 방식 변경', '변경 전 결과를 먼저 확인하세요'],
  '/accrual/history': ['변경 이력', ''],
  '/grant/comp': ['보상휴가 등록', '초과근무 보상'],
  '/grant/alt': ['대체휴가 등록', '주말근무 대체'],
  '/grant/annual': ['연차 직접 조정', '추가 지급·차감'],
  '/friends': ['친구 관리', ''],
  '/friends/compare': ['친구 연차 비교', '공개된 정보만 보여요'],
  '/friends/calendar': ['친구 공유 달력', '함께 쉬는 날을 찾아보세요'],
  '/invite': ['친구 초대', '링크나 코드로 초대'],
  '/requests': ['요청함', '받은·보낸 친구 요청'],
  '/share-links': ['읽기 전용 링크', '가입 없이 볼 수 있는 링크'],
  '/settings': ['개인정보·알림', ''],
};

/* ---------------- 라우터 ---------------- */
const routes = [];
export function route(pattern, handler, opts = {}) {
  const keys = [];
  const regex = new RegExp('^' + pattern.replace(/:([A-Za-z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ pattern, regex, keys, handler, ...opts });
}

export function navigate(path, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', path);
  else history.pushState({}, '', path);
  render();
}

export async function refreshMe() {
  const me = await api.get('/api/me');
  store.me = me;
  updateChrome();
  return me;
}

/* ---------------- 레이아웃 ---------------- */
export function shell(contentHtml) {
  const me = store.me;
  const path = location.pathname;
  const title = TITLES[path] || ['연차', ''];

  const navHtml = NAV_SECTIONS.map((sec) => `
    <div class="nav-group-label">${sec.label}</div>
    ${sec.items.map((it) => `
      <button class="nav-item ${isActive(path, it.path) ? 'active' : ''}" data-nav="${it.path}">
        <span class="ico">${it.icon}</span><span>${it.label}</span>
        ${it.path === '/requests' && me?.pending_requests ? `<span class="badge-count">${me.pending_requests}</span>` : ''}
      </button>`).join('')}
  `).join('');

  const tabLeft = BOTTOM_NAV_LEFT.map((it) => `
    <button class="nav-tab ${isActive(path, it.path) ? 'active' : ''}" data-nav="${it.path}">
      <span class="ico">${it.icon}</span><span>${it.label}</span>
    </button>`).join('');
  const tabRight = BOTTOM_NAV_RIGHT.map((it) => `
    <button class="nav-tab ${isActive(path, it.path) ? 'active' : ''}" data-nav="${it.path}">
      <span class="ico">${it.icon}</span><span>${it.label}</span>
      ${it.path === '/friends' && me?.pending_requests ? '<span class="badge-count"></span>' : ''}
    </button>`).join('');

  return `
  <div class="app-shell">
    <aside class="sidebar">
      <div class="sidebar-brand"><span class="logo">🌴</span><span>연차</span></div>
      <div class="sidebar-user">
        <span class="avatar">${me?.user?.avatar || '🌱'}</span>
        <div class="info grow">
          <div class="name">${me?.user?.nickname || ''}</div>
          <div class="sub">총 ${me ? days(me.balances.total) : '0'}일 남음</div>
        </div>
      </div>
      ${navHtml}
    </aside>
    <div class="main-area">
      <header class="topbar">
        <div class="topbar-title">${title[0]}${title[1] ? `<span class="sub">${title[1]}</span>` : ''}</div>
        <div class="topbar-actions">
          <button class="icon-btn" data-nav="/notifications" aria-label="알림">🔔${me?.unread ? '<span class="dot"></span>' : ''}</button>
          <button class="icon-btn" data-nav="/settings" aria-label="설정">⚙️</button>
          <button class="icon-btn menu-btn" data-menu aria-label="전체 메뉴">☰</button>
        </div>
      </header>
      <main class="page" id="page-root">${contentHtml}</main>
    </div>
  </div>
  <nav class="bottom-nav">
    ${tabLeft}
    <button class="nav-tab nav-fab" data-nav="/usage/new" aria-label="휴가 등록">
      <span class="ico">＋</span><span class="lbl">등록</span>
    </button>
    ${tabRight}
  </nav>
  <button class="fab" data-nav="/usage/new"><span class="ico">＋</span> 휴가 등록</button>
  `;
}

/* 모바일 전체 메뉴 시트 */
export function openMenuSheet() {
  const me = store.me;
  const path = location.pathname;
  const sections = NAV_SECTIONS.map((sec) => `
    <div class="menu-group">
      <div class="menu-group-title">${sec.label}</div>
      <div class="menu-grid">
        ${sec.items.map((it) => `
          <button class="menu-tile ${isActive(path, it.path) ? 'active' : ''}" data-nav="${it.path}">
            <span class="ico">${it.icon}</span>
            <span class="lb">${it.label}</span>
            ${it.path === '/requests' && me?.pending_requests ? `<span class="cnt">${me.pending_requests}</span>` : ''}
          </button>`).join('')}
      </div>
    </div>`).join('');

  const m = modal({
    title: '전체 메뉴',
    body: `<div class="menu-user">
      <span class="av">${me?.user?.avatar || '🌱'}</span>
      <div class="grow" style="min-width:0">
        <div class="bold truncate">${me?.user?.nickname || ''}</div>
        <div class="tiny dim">총 ${me ? days(me.balances.total) : '0'}일 남음</div>
      </div>
    </div>${sections}`,
  });
  return m;
}

function isActive(current, target) {
  if (target === '/') return current === '/';
  return current === target || current.startsWith(target + '/');
}

export function updateChrome() {
  const me = store.me;
  const sidebarSub = qs('.sidebar-user .sub');
  if (sidebarSub && me) sidebarSub.textContent = `총 ${days(me.balances.total)}일 남음`;
  const sidebarName = qs('.sidebar-user .name');
  if (sidebarName && me) sidebarName.textContent = me.user.nickname;
  const sidebarAv = qs('.sidebar-user .avatar');
  if (sidebarAv && me) sidebarAv.textContent = me.user.avatar;
}

/* ---------------- 렌더 ---------------- */
let currentCleanup = null;

export async function render() {
  const path = location.pathname;
  const match = routes.find((r) => r.regex.test(path));
  const root = document.getElementById('app');

  if (currentCleanup) {
    try { currentCleanup(); } catch { /* ignore */ }
    currentCleanup = null;
  }

  if (!match) {
    root.innerHTML = `<div class="auth-wrap"><div class="auth-card"><div class="card">${emptyNotFound()}</div></div></div>`;
    return;
  }

  const params = {};
  const m = path.match(match.regex);
  match.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
  store.route = { path, params, name: match.pattern };

  // 공개 페이지
  if (match.public) {
    root.innerHTML = `<div class="public-wrap"><div class="public-card">
      <div class="auth-brand" style="margin-bottom:18px"><span class="logo">🌴</span><h1>연차</h1></div>
      <div id="public-body"></div></div></div>`;
    await match.handler({ params, body: qs('#public-body') });
    return;
  }

  // 인증 게이트
  if (!match.noAuth && !store.me) {
    if (!store.me) {
      try { await refreshMe(); } catch { navigate('/login', { replace: true }); return; }
    }
  }
  if (match.noAuth) {
    root.innerHTML = '<div id="auth-body"></div>';
    await match.handler({ params, body: qs('#auth-body') });
    return;
  }
  if (!store.me.user.onboarded && match.pattern !== '/onboarding') {
    navigate('/onboarding', { replace: true });
    return;
  }

  // 셸 렌더 후 페이지 채움
  root.innerHTML = shell(loadingSkeleton());
  bindGlobalNav();
  currentCleanup = await match.handler({ params, body: qs('#page-root') });
}

function emptyNotFound() {
  return `<div class="empty"><span class="ico">🧭</span><div class="t">페이지를 찾을 수 없어요</div>
    <div class="d">주소를 확인하거나 홈으로 이동해주세요.</div>
    <div class="mt-16"><button class="btn primary" data-nav="/">홈으로 가기</button></div></div>`;
}

function loadingSkeleton() {
  return `<div class="card center" style="padding:40px">
    <div class="spinner" style="margin:0 auto 10px"></div>
    <p class="dim small" style="margin:0">불러오는 중…</p></div>`;
}

let navBound = false;
function bindGlobalNav() {
  if (navBound) return;
  navBound = true;
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-menu]')) {
      e.preventDefault();
      openMenuSheet();
      return;
    }
    const el = e.target.closest('[data-nav]');
    if (!el) return;
    e.preventDefault();
    const sheet = el.closest('.modal-backdrop');
    if (sheet) sheet.remove();
    navigate(el.dataset.nav);
  });
  window.addEventListener('popstate', () => render());
}

/* ---------------- 부트 ---------------- */
export async function boot() {
  setUnauthorizedHandler(() => {
    store.me = null;
    if (!location.pathname.startsWith('/invite/') && !location.pathname.startsWith('/s/')) {
      navigate('/login', { replace: true });
    }
  });
  try {
    store.meta = await api.get('/api/meta');
  } catch { store.meta = { today: new Date().toISOString().slice(0, 10), holiday_list: [], notification_types: [], share_fields: [] }; }

  const publicPath = location.pathname;
  const isPublic = publicPath.startsWith('/invite/') || publicPath.startsWith('/s/') || publicPath === '/login';

  if (!isPublic) {
    try {
      store.me = await api.get('/api/me');
    } catch {
      navigate('/login', { replace: true });
      return;
    }
  }
  await render();
}

/* ---------------- 페이지 등록 ---------------- */
import { registerPages } from './pages/index.js';
registerPages({ route, navigate, store, shell, refreshMe, render });

/* ---------------- 앱 시작 ---------------- */
boot();

export { h, toast };
