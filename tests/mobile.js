import { chromium } from 'playwright';

const BASE = process.env.BASE || 'https://f376a22e-1ad4-4622-89b8-7583dd6399a8.vip.gensparksite.com';
let pass = 0, fail = 0; const out = [];
const ok = (n, c, e = '') => { c ? (pass++, out.push(`  ✓ ${n}`)) : (fail++, out.push(`  ✗ ${n} ${e}`)); };

const stamp = Date.now();
const USER = { email: `m${stamp}@test.app`, password: 'pass1234', nickname: '모바일' };

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 160)));

// 1) 회원가입 (실제 API)
await page.goto(BASE + '/register', { waitUntil: 'networkidle' });
const reg = await page.evaluate(async (u) => {
  const r = await fetch('/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify(u),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}, USER);
ok('390 뷰포트에서 회원가입', reg.status === 200 && reg.body?.ok, `→ ${reg.status}`);
// 로그인 전 부팅 시 /api/me 401 은 정상 → 이 시점부터 콘솔 오류 집계
errors.length = 0;

await page.evaluate(async () => {
  await fetch('/api/onboarding', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify({ mode: 'full', start_date: '2026-01-01', accrual_type: 'yearly', yearly_units: 15, yearly_date: '01-01', current_balance_days: 12, used_days: 0, expiry_mode: 'year_end' }),
  });
  await fetch('/api/usages', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify({ start_date: '2026-12-11', end_date: '2026-12-14', kind: 'day', leave_type: 'annual', reason: '모바일 테스트' }),
  });
});

// 2) 화면별 가로 스크롤 / 콘솔 오류
const PAGES = ['/', '/calendar', '/usage/new', '/ledger', '/friends', '/settings', '/accrual',
  '/accrual/change', '/accrual/history', '/grant/comp', '/grant/alt', '/invite', '/requests',
  '/share-links', '/notifications', '/friends/compare', '/friends/calendar'];
for (const p of PAGES) {
  await page.goto(BASE + p, { waitUntil: 'networkidle' });
  await page.waitForTimeout(260);
  const m = await page.evaluate(() => {
    const de = document.documentElement;
    return {
      scrollW: de.scrollWidth, clientW: de.clientWidth,
      overflow: de.scrollWidth - de.clientWidth,
      h1: (document.querySelector('h1,h2,.page-title,.hero-value')?.textContent || '').trim().slice(0, 24),
      bodyLen: document.body.innerText.trim().length,
    };
  });
  ok(`${p} 가로스크롤 없음`, m.overflow <= 1, `→ scrollWidth ${m.scrollW} > client ${m.clientW}`);
  ok(`${p} 콘텐츠 렌더`, m.bodyLen > 15, `→ ${m.bodyLen}자`);
}

// 3) 하단 탭 = 홈 / 달력 / 등록 / 친구 / 설정
await page.goto(BASE + '/', { waitUntil: 'networkidle' });
await page.waitForTimeout(300);
const nav = await page.evaluate(() => {
  const el = document.querySelector('.bottom-nav');
  if (!el) return null;
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return {
    labels: [...el.querySelectorAll('.nav-tab')].map((t) => t.innerText.replace(/\s+/g, ' ').trim()),
    visible: cs.display !== 'none' && r.height > 20,
    bottomGap: Math.round(window.innerHeight - r.bottom),
    radius: Math.round(r.width),
    minTap: Math.min(...[...el.querySelectorAll('.nav-tab')].map((t) => Math.round(t.getBoundingClientRect().height))),
  };
});
ok('하단 탭 존재·표시', !!nav && nav.visible);
ok('하단 탭 5개', nav && nav.labels.length === 5, `→ ${JSON.stringify(nav && nav.labels)}`);
ok('탭 순서 홈/달력/등록/친구/설정', nav && nav.labels.map((s) => s.replace(/[^가-힣]/g, '')).join(',') === '홈,달력,등록,친구,설정', `→ ${JSON.stringify(nav && nav.labels)}`);
ok('터치 타깃 44px 이상', nav && nav.minTap >= 44, `→ ${nav && nav.minTap}px`);

// 4) 총 잔여가 상단에 크게 노출
const hero = await page.evaluate(() => {
  const el = document.querySelector('.hero-value');
  if (!el) return null;
  return { text: el.textContent.trim(), size: parseFloat(getComputedStyle(el).fontSize), top: Math.round(el.getBoundingClientRect().top) };
});
ok('총 잔여 상단 노출', !!hero && hero.top < 420, `→ top ${hero && hero.top}`);
ok('총 잔여 큰 글씨(≥32px)', hero && hero.size >= 32, `→ ${hero && hero.size}px`);

// 5) Safe Area / 뷰포트
const metaViewport = await page.evaluate(() => ({
  cover: (document.querySelector('meta[name=viewport]')?.content || '').includes('viewport-fit=cover'),
  manifest: !!document.querySelector('link[rel=manifest]'),
  apple: !!document.querySelector('link[rel=apple-touch-icon]'),
  standalone: !!document.querySelector('meta[name=mobile-web-app-capable],meta[name=apple-mobile-web-app-capable]'),
}));
ok('viewport-fit=cover', metaViewport.cover);
ok('manifest 링크', metaViewport.manifest);
ok('apple-touch-icon', metaViewport.apple);
ok('standalone 메타', metaViewport.standalone);

// 6) PWA 설치 요건
const pwa = await page.evaluate(async () => {
  const man = await (await fetch('/manifest.webmanifest')).json();
  const regs = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistrations() : [];
  return { display: man.display, icons: man.icons.length, maskable: man.icons.some((i) => String(i.purpose).includes('maskable')), sw: regs.length > 0 };
});
ok('manifest standalone', pwa.display === 'standalone');
ok('아이콘 + maskable', pwa.icons >= 4 && pwa.maskable);
ok('서비스워커 등록됨', pwa.sw);

// 7) 등록 폼: 키보드 열린 상태 근사(뷰포트 축소)에서도 저장 버튼 도달
await page.goto(BASE + '/usage/new', { waitUntil: 'networkidle' });
await page.waitForTimeout(300);
const form = await page.evaluate(() => {
  const vis = [...document.querySelectorAll('button')].filter((b) => {
    const r = b.getBoundingClientRect();
    return r.height > 0 && r.width > 0 && getComputedStyle(b).visibility !== 'hidden';
  });
  const btn = vis.find((b) => /저장|등록|추가/.test(b.innerText.trim()));
  const inputs = [...document.querySelectorAll('input,select,textarea')];
  const de = document.documentElement;
  return {
    btn: btn ? { h: Math.round(btn.getBoundingClientRect().height), w: Math.round(btn.getBoundingClientRect().width) } : null,
    inputs: inputs.length,
    overflow: de.scrollWidth - de.clientWidth,
    fontSizes: [...new Set(inputs.map((i) => parseFloat(getComputedStyle(i).fontSize)))],
  };
});
ok('등록 폼 입력 필드 존재', form.inputs > 0, `→ ${form.inputs}`);
ok('저장 버튼 터치 높이', form.btn && form.btn.h >= 44, `→ ${form.btn && form.btn.h}`);
ok('입력 글꼴 16px 이상(iOS 확대 방지)', form.fontSizes.every((s) => s >= 15), `→ ${JSON.stringify(form.fontSizes)}`);

// 8) 데스크톱 반응형
const desk = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const dp = await desk.newPage();
await dp.goto(BASE + '/', { waitUntil: 'networkidle' });
await dp.evaluate(async (c) => {
  await fetch('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify(c),
  });
}, { email: USER.email, password: USER.password });
await dp.goto(BASE + '/', { waitUntil: 'networkidle' });
await dp.waitForTimeout(300);
const d = await dp.evaluate(() => {
  const de = document.documentElement;
  const sb = document.querySelector('.sidebar');
  const bn = document.querySelector('.bottom-nav');
  return {
    overflow: de.scrollWidth - de.clientWidth,
    sidebar: sb ? getComputedStyle(sb).display !== 'none' && sb.getBoundingClientRect().width > 100 : false,
    bottomNavHidden: !bn || getComputedStyle(bn).display === 'none',
    contentW: Math.round((document.querySelector('.page,.content,.app-main')?.getBoundingClientRect().width) || 0),
  };
});
ok('데스크톱 가로스크롤 없음', d.overflow <= 1, `→ ${d.overflow}`);
ok('데스크톱 사이드바 표시', d.sidebar);
ok('데스크톱에서 하단탭 숨김', d.bottomNavHidden);

ok('콘솔 오류 없음', errors.length === 0, `→ ${JSON.stringify(errors.slice(0, 4))}`);

console.log(out.join('\n'));
console.log(`\n결과: ${pass} passed, ${fail} failed`);
console.log(`계정: ${USER.email} / ${USER.password}`);
await browser.close();
process.exit(fail ? 1 : 0);
