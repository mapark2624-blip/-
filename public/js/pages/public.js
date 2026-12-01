// 공개 페이지 — 초대 랜딩 / 읽기 전용 공유 링크
import { apiPublic, api } from '../api.js';
import {
  esc, days, fmtDate, fmtDateW, todayISO, toast, setBusy, qs, emptyState,
} from '../ui.js';

/* ============================ 초대 랜딩 ============================ */
export async function renderInviteLanding(ctx) {
  const body = ctx.body;
  const token = ctx.params.token;

  let info;
  try {
    info = await apiPublic.get(`/api/public/invite/${encodeURIComponent(token)}`);
  } catch (err) {
    body.innerHTML = `<div class="card">${emptyState('🔍', '초대를 찾을 수 없어요',
      esc(err.message || '링크가 올바르지 않거나 삭제되었어요.'),
      '<div class="mt-16"><button class="btn primary" id="go-home">홈으로</button></div>')}</div>`;
    qs('#go-home', body)?.addEventListener('click', () => { location.href = '/'; });
    return;
  }

  const statusText = {
    expired: '만료된 초대예요',
    used: '이미 사용된 초대예요',
    revoked: '취소된 초대예요',
  }[info.status];

  if (!info.ok) {
    body.innerHTML = `<div class="card">
      ${emptyState('⏰', statusText || '사용할 수 없는 초대예요',
        '초대한 사람에게 새 링크를 요청해보세요.',
        '<div class="mt-16"><button class="btn primary" id="go-home">홈으로</button></div>')}
    </div>`;
    qs('#go-home', body)?.addEventListener('click', () => { location.href = '/'; });
    return;
  }

  // 로그인 상태 확인
  let me = null;
  try { me = await api.get('/api/me'); } catch { me = null; }

  body.innerHTML = `
    <div class="card">
      <div class="center" style="padding:8px 0 4px">
        <div style="font-size:52px;line-height:1">${esc(info.owner.avatar || '🙂')}</div>
        <h2 style="font-size:21px;margin-top:10px">${esc(info.owner.nickname)}님의 초대</h2>
        <p class="muted small" style="margin:6px 0 0">님이 친구가 되자고 초대했어요 🌴</p>
      </div>

      <div class="divider"></div>

      <div class="stack tight">
        <div class="row"><span>🗓️</span><span class="small">서로의 남은 연차와 휴가 일정을 볼 수 있어요</span></div>
        <div class="row"><span>💞</span><span class="small">함께 쉴 수 있는 날짜를 한눈에 찾아요</span></div>
        <div class="row"><span>🔒</span><span class="small">공개 범위는 친구별로 직접 정할 수 있어요</span></div>
      </div>

      ${info.expires_at ? `<p class="tiny dim mt-12">${fmtDate(info.expires_at, true)}까지 유효 · 한 번만 사용 가능</p>` : '<p class="tiny dim mt-12">한 번만 사용 가능</p>'}

      <div class="mt-16" id="action-area">
        ${me ? `
          <div class="banner info mb-12"><span class="ico">👋</span>
            <div><b>${esc(me.user.nickname)}</b>님으로 로그인되어 있어요</div></div>
          <button class="btn primary block" id="accept-invite">초대 수락하기</button>
          <button class="btn ghost block mt-8" id="decline-invite">거절</button>
        ` : `
          <button class="btn primary block" id="login-btn">로그인 / 회원가입</button>
          <p class="tiny dim center mt-8">초대를 수락하려면 로그인이 필요해요</p>
          <button class="btn ghost block mt-8" id="decline-invite">거절</button>
        `}
      </div>
    </div>`;

  qs('#login-btn', body)?.addEventListener('click', () => {
    sessionStorage.setItem('pending_invite_token', token);
    location.href = '/login';
  });

  qs('#accept-invite', body)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true);
    try {
      const res = await api.post('/api/invites/accept', { token });
      toast('친구가 되었어요!', 'ok');
      setTimeout(() => { location.href = res.user.onboarded ? '/friends' : '/onboarding'; }, 600);
    } catch (err) {
      toast(err.message || '수락에 실패했어요.', 'err');
      setBusy(btn, false);
    }
  });

  qs('#decline-invite', body)?.addEventListener('click', () => {
    body.innerHTML = `<div class="card">${emptyState('👋', '초대를 거절했어요', '나중에 마음이 바뀌면 다시 초대받을 수 있어요.',
      '<div class="mt-16"><button class="btn ghost" id="go-home2">홈으로</button></div>')}</div>`;
    qs('#go-home2', body)?.addEventListener('click', () => { location.href = '/'; });
  });
}

/* ============================ 읽기 전용 공유 링크 ============================ */
export async function renderShareView(ctx) {
  const body = ctx.body;
  const token = ctx.params.token;

  async function load(password) {
    let data;
    try {
      data = await apiPublic.post(`/api/public/share/${encodeURIComponent(token)}`, { password: password || null });
    } catch (err) {
      body.innerHTML = `<div class="card">${emptyState('🔗', '링크를 불러올 수 없어요', esc(err.message))}</div>`;
      return;
    }

    if (!data.ok) {
      if (data.status === 'password_required' || data.status === 'wrong_password') {
        body.innerHTML = `
          <div class="card">
            <div class="center" style="padding:8px 0">
              <div style="font-size:44px">🔐</div>
              <h2 style="font-size:19px;margin-top:8px">비밀번호가 필요해요</h2>
              <p class="muted small" style="margin:6px 0 0">공유한 사람에게 비밀번호를 확인해주세요</p>
            </div>
            ${data.status === 'wrong_password' ? '<div class="banner danger mt-12"><span class="ico">⚠️</span><div>비밀번호가 올바르지 않습니다.</div></div>' : ''}
            <form id="pw-form" class="mt-16">
              <input class="input" id="pw" type="password" placeholder="비밀번호" autocomplete="off" />
              <button class="btn primary block mt-12" type="submit">확인</button>
            </form>
          </div>`;
        qs('#pw-form', body).addEventListener('submit', (e) => {
          e.preventDefault();
          load(qs('#pw', body).value);
        });
        return;
      }

      const msg = {
        expired: ['⏰', '만료된 링크예요', '공유 기간이 끝났어요.'],
        paused: ['⏸️', '공유가 일시 중지됐어요', '공유한 사람이 잠시 멈춰두었어요.'],
        revoked: ['🗑️', '삭제된 링크예요', '더 이상 사용할 수 없는 링크입니다.'],
        not_found: ['🔍', '링크를 찾을 수 없어요', '주소를 다시 확인해주세요.'],
      }[data.status] || ['⚠️', '열 수 없는 링크예요', ''];

      body.innerHTML = `<div class="card">${emptyState(msg[0], msg[1], esc(msg[2]),
        '<div class="mt-16"><button class="btn primary" id="go-home3">연차 앱 알아보기</button></div>')}</div>`;
      qs('#go-home3', body)?.addEventListener('click', () => { location.href = '/login'; });
      return;
    }

    body.innerHTML = `
      <div class="card">
        <div class="center" style="padding:4px 0 0">
          <div style="font-size:46px;line-height:1">${esc(data.owner.avatar || '🙂')}</div>
          <h2 style="font-size:20px;margin-top:8px">${esc(data.owner.nickname)}님의 연차 현황</h2>
          <p class="tiny dim" style="margin:6px 0 0">조회 전용 링크예요 · 수정할 수 없습니다</p>
        </div>

        ${data.show_total ? `
          <div class="hero mt-16" style="padding:20px">
            <div class="hero-label">총 남은 휴가</div>
            <div class="hero-value">${days(data.total)}<small>일</small></div>
            <div class="hero-sub">${data.total >= 10 ? '넉넉하게 남아 있어요 🌴' : data.total >= 5 ? '잘 쓰고 있어요 👌' : '슬슬 아껴야 할 때 🍃'}</div>
          </div>` : ''}

        ${data.show_next_vacation ? `
          <div class="card tight mt-12">
            <div class="tiny dim bold mb-8">다음 휴가</div>
            ${data.next_vacation ? `
              <div class="row">
                <span class="lead badge annual" style="width:38px;height:38px;display:grid;place-items:center;border-radius:11px">🏖️</span>
                <div class="grow">
                  <div class="bold">${fmtDate(data.next_vacation.start_date, true)}${data.next_vacation.end_date !== data.next_vacation.start_date ? ` ~ ${fmtDate(data.next_vacation.end_date)}` : ''}</div>
                  <div class="tiny dim">${days(data.next_vacation.units)}일</div>
                </div>
              </div>` : '<p class="small dim" style="margin:0">예정된 휴가가 없어요.</p>'}
          </div>` : ''}

        ${data.show_schedule && data.schedules.length ? `
          <div class="card tight mt-12">
            <div class="tiny dim bold mb-8">공개된 휴가 일정</div>
            <div class="stack tight">
              ${data.schedules.map((s) => `
                <div class="row between small">
                  <span>${fmtDate(s.start_date)}${s.end_date !== s.start_date ? ` ~ ${fmtDate(s.end_date)}` : ''}</span>
                  <span class="badge gray">${days(s.units)}일</span>
                </div>`).join('')}
            </div>
          </div>` : ''}

        <p class="public-foot">
          이 페이지는 읽기 전용입니다.<br>
          개인 메모와 비공개 정보는 표시되지 않아요.
        </p>
      </div>

      <div class="center mt-16">
        <button class="btn ghost sm" id="try-app">나도 연차 관리해보기</button>
      </div>`;

    qs('#try-app', body)?.addEventListener('click', () => { location.href = '/login'; });
  }

  await load(null);
  void fmtDateW;
  void todayISO;
}
