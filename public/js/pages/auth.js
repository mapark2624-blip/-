// 로그인 / 회원가입
import { api } from '../api.js';
import { esc, toast, setBusy, qs } from '../ui.js';

const DEMO = [
  { email: 'me@yeoncha.app', avatar: '🌱', name: '김연차', role: '나 · 월별 지급' },
  { email: 'friend1@yeoncha.app', avatar: '🌊', name: '박휴가', role: '친구 · 연초 일괄 지급' },
  { email: 'friend2@yeoncha.app', avatar: '🍊', name: '이쉼표', role: '친구 · 지급 방식 변경' },
  { email: 'waiting@yeoncha.app', avatar: '🌻', name: '최대기', role: '친구 요청을 보낸 사용자' },
];

export async function renderLogin(ctx) {
  const body = ctx.body;
  if (ctx.store.me) {
    ctx.navigate('/', { replace: true });
    return;
  }
  const pendingInvite = sessionStorage.getItem('pending_invite_token');

  body.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-brand">
          <span class="logo">🌴</span>
          <h1>연차</h1>
          <p>나의 휴가를 기록하고, 친구와 함께 쉬어요</p>
        </div>
        <div class="card">
          <div class="segment auth-tabs">
            <button class="on" data-tab="login">로그인</button>
            <button data-tab="register">회원가입</button>
          </div>
          ${pendingInvite ? `<div class="banner info mb-12"><span class="ico">💌</span>
            <div>초대를 받으셨어요! 로그인하거나 가입하면 초대를 수락할 수 있어요.</div></div>` : ''}
          <form id="auth-form" novalidate>
            <div class="field" data-only="register">
              <label for="nickname">이름 또는 닉네임</label>
              <input class="input" id="nickname" name="nickname" placeholder="친구에게 보여질 이름" autocomplete="nickname" maxlength="20" />
            </div>
            <div class="field">
              <label for="email">이메일</label>
              <input class="input" id="email" name="email" type="email" placeholder="you@example.com" autocomplete="email" required />
            </div>
            <div class="field">
              <label for="password">비밀번호</label>
              <input class="input" id="password" name="password" type="password" placeholder="4자 이상" autocomplete="current-password" required />
            </div>
            <div class="field hide" data-only="register">
              <label>프로필 이미지</label>
              <div class="chip-list" id="avatar-picker">
                ${['🌱', '🌊', '🍊', '🌻', '🍀', '🌵', '🌴', '🐣', '☕', '🎧'].map((a, i) =>
                  `<button type="button" class="chip ${i === 0 ? 'on' : ''}" data-avatar="${a}"><span class="av">${a}</span></button>`).join('')}
              </div>
            </div>
            <div id="auth-error" class="field err hide" style="margin-top:-8px"></div>
            <button class="btn primary block" type="submit" id="auth-submit">로그인</button>
          </form>

          <div class="demo-box">
            <div class="t">🧪 테스트 계정으로 바로 시작하기 (비밀번호 1234)</div>
            ${DEMO.map((d) => `
              <button class="demo-btn" data-demo="${d.email}">
                <span class="av">${d.avatar}</span>
                <span class="grow"><span class="nm">${d.name}</span>
                <span class="rl"> ${d.role}</span></span>
                <span class="dim tiny">→</span>
              </button>`).join('')}
          </div>
        </div>
      </div>
    </div>`;

  let mode = 'login';
  let avatar = '🌱';

  const form = qs('#auth-form', body);
  const errBox = qs('#auth-error', body);
  const submit = qs('#auth-submit', body);

  function setMode(next) {
    mode = next;
    body.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === mode));
    body.querySelectorAll('[data-only="register"]').forEach((el) => el.classList.toggle('hide', mode !== 'register'));
    submit.textContent = mode === 'login' ? '로그인' : '회원가입';
    qs('#password', body).setAttribute('autocomplete', mode === 'login' ? 'current-password' : 'new-password');
    errBox.classList.add('hide');
  }

  body.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { setMode(tab.dataset.tab); return; }
    const av = e.target.closest('[data-avatar]');
    if (av) {
      avatar = av.dataset.avatar;
      body.querySelectorAll('[data-avatar]').forEach((b) => b.classList.toggle('on', b === av));
      return;
    }
    const demo = e.target.closest('[data-demo]');
    if (demo) doDemoLogin(demo.dataset.demo, demo);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.add('hide');
    const email = qs('#email', body).value.trim();
    const password = qs('#password', body).value;
    const nickname = qs('#nickname', body).value.trim();

    if (mode === 'register' && !nickname) {
      showErr('이름 또는 닉네임을 입력해주세요.');
      return;
    }
    setBusy(submit, true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload = mode === 'login'
        ? { email, password }
        : { email, password, nickname, avatar, invite_token: pendingInvite };
      const res = await api.post(endpoint, payload);
      ctx.store.me = res;

      if (pendingInvite) {
        sessionStorage.removeItem('pending_invite_token');
        try {
          await api.post('/api/invites/accept', { token: pendingInvite });
          toast('친구와 연결되었어요!', 'ok');
        } catch (err) {
          toast(err.message || '초대 수락에 실패했습니다.', 'err');
        }
      }
      if (!res.user.onboarded) ctx.navigate('/onboarding', { replace: true });
      else ctx.navigate('/', { replace: true });
    } catch (err) {
      showErr(err.message || '다시 시도해주세요.');
    } finally {
      setBusy(submit, false);
    }
  });

  async function doDemoLogin(email, btn) {
    setBusy(btn, true);
    try {
      const res = await api.post('/api/meta/demo-login', { email });
      ctx.store.me = res;
      if (pendingInvite) {
        sessionStorage.removeItem('pending_invite_token');
        try { await api.post('/api/invites/accept', { token: pendingInvite }); toast('친구와 연결되었어요!', 'ok'); } catch { /* ignore */ }
      }
      ctx.navigate(res.user.onboarded ? '/' : '/onboarding', { replace: true });
    } catch (err) {
      toast(err.message || '로그인 실패', 'err');
    } finally {
      setBusy(btn, false);
    }
  }

  function showErr(msg) {
    errBox.textContent = msg;
    errBox.classList.remove('hide');
  }

  setMode('login');
}
