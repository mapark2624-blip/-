// 친구 초대 / 초대 코드 입력 / 요청함
import { api } from '../api.js';
import {
  esc, fmtDate, toast, setBusy, qs, copyText, absoluteUrl, emptyState, todayISO, relDay,
} from '../ui.js';

const STATUS_LABEL = {
  active: ['사용 가능', 'ok'],
  used: ['사용됨', 'gray'],
  expired: ['만료됨', 'danger'],
  revoked: ['취소됨', 'warn'],
};

/* ============================ 친구 초대 ============================ */
export async function renderInvite(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/invites');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '초대 정보를 불러오지 못했어요', esc(err.message));
    return;
  }

  const active = data.invites.filter((i) => i.status === 'active');
  const current = active[0] || null;

  body.innerHTML = `
    <div class="card">
      <div class="row mb-12">
        <span style="font-size:26px">💌</span>
        <div class="grow">
          <div class="bold" style="font-size:16px">친구를 초대해보세요</div>
          <div class="tiny dim">링크를 보내거나 6자리 코드를 알려주세요</div>
        </div>
      </div>

      ${current ? `
        <div class="field">
          <label>초대 코드</label>
          <div class="invite-code" id="invite-code">${current.code.split('').map((c) => `<span>${c}</span>`).join('')}</div>
          <div class="row mt-8" style="gap:8px">
            <button class="btn soft sm grow" data-copy-code="${current.code}">코드 복사</button>
            <button class="btn soft sm grow" data-share-invite="${current.link}">링크 공유</button>
          </div>
        </div>
        <div class="field" style="margin-bottom:8px">
          <label>초대 링크</label>
          <div class="row" style="gap:6px">
            <input class="input grow" readonly value="${esc(absoluteUrl(current.link))}" id="invite-link" style="font-size:12.5px" />
            <button class="btn ghost sm" data-copy-link="${current.link}">복사</button>
          </div>
          <div class="hint">${current.expires_at ? `${fmtDate(current.expires_at, true)}까지 유효 · ` : ''}한 번만 사용할 수 있어요.</div>
        </div>
      ` : `
        <div class="banner info mb-12"><span class="ico">✨</span><div>사용 가능한 초대 링크가 없어요. 새로 만들어주세요.</div></div>
      `}

      <form id="invite-form" class="mt-12">
        <div class="field-row">
          <div class="field" style="margin-bottom:12px">
            <label>유효기간</label>
            <select class="select" name="days">
              <option value="1">1일</option>
              <option value="3">3일</option>
              <option value="7" selected>7일</option>
              <option value="30">30일</option>
              <option value="0">무제한</option>
            </select>
          </div>
          <div class="field" style="margin-bottom:12px;display:flex;align-items:flex-end">
            <button class="btn primary block" type="submit" id="new-invite">새 초대 만들기</button>
          </div>
        </div>
      </form>

      <div class="banner info"><span class="ico">🔐</span>
        <div>초대 링크와 코드는 <b>한 번만</b> 사용할 수 있고, 만료되거나 취소된 초대는 사용할 수 없어요.
        로그인한 사용자만 수락할 수 있으며, 자신이 만든 초대는 자신이 수락할 수 없어요.</div></div>
    </div>

    <section class="section">
      <div class="section-head"><h2>보낸 초대</h2></div>
      <div class="card flush">
        ${data.invites.length ? `<div class="list">
          ${data.invites.map((i) => `
            <div class="list-item">
              <span class="lead">🎟️</span>
              <div class="body">
                <div class="t">${i.code}
                  <span class="badge ${STATUS_LABEL[i.status]?.[1] || 'gray'}">${STATUS_LABEL[i.status]?.[0] || i.status}</span>
                </div>
                <div class="d">${fmtDate(i.created_at.slice(0, 10), true)} 생성${i.expires_at ? ` · ${fmtDate(i.expires_at, true)} 만료` : ' · 무제한'}</div>
              </div>
              ${i.status === 'active' ? `<button class="btn xs danger" data-revoke="${i.id}">취소</button>` : '<span class="dim tiny">—</span>'}
            </div>`).join('')}
        </div>` : emptyState('🎟️', '보낸 초대가 없어요', '위에서 초대를 만들어 친구에게 보내보세요.')}
      </div>
    </section>

    <div class="btn-group mt-16">
      <button class="btn soft grow" data-nav="/invite-code">🔢 초대 코드 입력</button>
      <button class="btn ghost grow" data-nav="/friends">친구 목록</button>
    </div>`;

  body.addEventListener('click', async (e) => {
    const cc = e.target.closest('[data-copy-code]');
    if (cc) {
      const ok = await copyText(cc.dataset.copyCode);
      toast(ok ? '코드를 복사했어요' : '복사에 실패했어요. 코드를 직접 선택해주세요.', ok ? 'ok' : 'err');
      return;
    }
    const cl = e.target.closest('[data-copy-link]');
    if (cl) {
      const ok = await copyText(absoluteUrl(cl.dataset.copyLink));
      toast(ok ? '링크를 복사했어요' : '복사에 실패했어요.', ok ? 'ok' : 'err');
      return;
    }
    const si = e.target.closest('[data-share-invite]');
    if (si) {
      const url = absoluteUrl(si.dataset.shareInvite);
      const text = `연차 앱에서 친구가 되어줘! 🌴\n내 휴가를 함께 볼 수 있어.\n${url}`;
      if (navigator.share) {
        try { await navigator.share({ title: '연차 친구 초대', text, url }); return; } catch { /* fallthrough */ }
      }
      const ok = await copyText(text);
      toast(ok ? '초대 문구를 복사했어요. 카톡·문자에 붙여넣기 하세요!' : '복사에 실패했어요.', ok ? 'ok' : 'err');
      return;
    }
    const rv = e.target.closest('[data-revoke]');
    if (rv) {
      try {
        await api.post(`/api/invites/${rv.dataset.revoke}/revoke`);
        toast('초대를 취소했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
    }
  });

  qs('#invite-form', body).addEventListener('submit', async (e) => {
    e.preventDefault();
    const days = Number(new FormData(e.target).get('days'));
    const btn = qs('#new-invite', body);
    setBusy(btn, true);
    try {
      await api.post('/api/invites', { expires_in_days: days === 0 ? null : days });
      toast('새 초대를 만들었어요', 'ok');
      ctx.render();
    } catch (err) {
      toast(err.message || '초대 생성에 실패했어요.', 'err');
    } finally {
      setBusy(btn, false);
    }
  });
}

/* ============================ 초대 코드 입력 ============================ */
export async function renderCodeEntry(ctx) {
  const body = ctx.body;
  let found = null;

  body.innerHTML = `
    <div class="card">
      <div class="row mb-12"><span style="font-size:26px">🔢</span>
        <div class="grow"><div class="bold" style="font-size:16px">초대 코드 입력</div>
          <div class="tiny dim">친구에게 받은 6자리 코드를 입력하세요</div></div>
      </div>
      <form id="code-form">
        <input class="code-input" id="code" maxlength="6" placeholder="ABC123" autocomplete="off" spellcheck="false" />
        <div id="code-result" class="mt-12"></div>
        <button class="btn primary block mt-12" type="submit" id="code-submit">초대 확인</button>
      </form>
    </div>
    <div class="banner info mt-12"><span class="ico">💡</span>
      <div>코드는 대소문자를 구분하지 않아요. 로그인한 사용자만 수락할 수 있습니다.</div></div>`;

  const input = qs('#code', body);
  input.focus();

  input.addEventListener('input', () => {
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  });

  qs('#code-form', body).addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = input.value.trim();
    const result = qs('#code-result', body);
    if (code.length !== 6) { toast('6자리 코드를 입력해주세요.', 'err'); return; }
    const btn = qs('#code-submit', body);
    setBusy(btn, true);
    try {
      const res = await api.get(`/api/invites/lookup?code=${encodeURIComponent(code)}`);
      found = res;
      if (!res.ok) {
        result.innerHTML = `<div class="banner danger"><span class="ico">⚠️</span><div>${
          res.status === 'expired' ? '만료된 초대 코드예요.'
            : res.status === 'used' ? '이미 사용된 초대 코드예요.'
              : res.status === 'revoked' ? '취소된 초대 코드예요.' : '사용할 수 없는 초대예요.'}</div></div>`;
        return;
      }
      result.innerHTML = `
        <div class="card" style="border-color:var(--primary-soft-2);background:var(--primary-soft)">
          <div class="row">
            <span style="font-size:26px">${esc(res.owner.avatar || '🙂')}</span>
            <div class="grow"><div class="bold">${esc(res.owner.nickname)}</div>
              <div class="tiny dim">님이 친구가 되자고 초대했어요</div></div>
          </div>
          <button class="btn primary block mt-12" id="accept-code">초대 수락하기</button>
        </div>`;
      qs('#accept-code', body).addEventListener('click', async (ev) => {
        setBusy(ev.target, true);
        try {
          const r = await api.post('/api/invites/accept', { code });
          ctx.store.me = r;
          toast('친구가 되었어요!', 'ok');
          ctx.navigate('/friends', { replace: true });
        } catch (err) {
          toast(err.message || '수락에 실패했어요.', 'err');
          setBusy(ev.target, false);
        }
      });
    } catch (err) {
      result.innerHTML = `<div class="banner danger"><span class="ico">⚠️</span><div>${esc(err.message || '초대를 찾을 수 없어요.')}</div></div>`;
    } finally {
      setBusy(btn, false);
    }
  });
  void found;
  void relDay;
  void todayISO;
}

/* ============================ 요청함 ============================ */
export async function renderRequests(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/requests');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '불러오지 못했어요', esc(err.message));
    return;
  }

  body.innerHTML = `
    <section>
      <div class="section-head"><h2>받은 요청</h2><span class="badge ${data.received.length ? 'danger' : 'gray'}">${data.received.length}</span></div>
      <div class="card flush">
        ${data.received.length ? `<div class="list">
          ${data.received.map((r) => `
            <div class="list-item">
              <span class="lead">${esc(r.avatar || '🙂')}</span>
              <div class="body"><div class="t">${esc(r.nickname)}</div>
                <div class="d">${fmtDate(r.created_at.slice(0, 10), true)} 요청</div></div>
              <div class="row" style="gap:4px">
                <button class="btn xs primary" data-accept="${r.id}">수락</button>
                <button class="btn xs ghost" data-decline="${r.id}">거절</button>
              </div>
            </div>`).join('')}
        </div>` : emptyState('📭', '받은 요청이 없어요')}
      </div>
    </section>

    <section class="section">
      <div class="section-head"><h2>보낸 요청 · 초대</h2></div>
      <div class="card flush">
        ${data.sent.length || data.invites.length ? `<div class="list">
          ${data.sent.map((s) => `
            <div class="list-item">
              <span class="lead">${esc(s.avatar || '🙂')}</span>
              <div class="body">
                <div class="t">${esc(s.nickname)}
                  <span class="badge ${s.status === 'pending' ? 'warn' : s.status === 'accepted' ? 'ok' : 'gray'}">${
                    s.status === 'pending' ? '대기 중' : s.status === 'accepted' ? '수락됨' : s.status === 'declined' ? '거절됨' : '취소됨'}</span>
                  ${s.blocked ? '<span class="badge danger">차단됨</span>' : ''}
                </div>
                <div class="d">${fmtDate(s.created_at.slice(0, 10), true)}</div>
              </div>
              ${s.status === 'pending' ? `<button class="btn xs ghost" data-cancel-req="${s.id}">취소</button>` : '<span class="dim tiny">—</span>'}
            </div>`).join('')}
          ${data.invites.filter((i) => i.status === 'active').map((i) => `
            <div class="list-item">
              <span class="lead">🎟️</span>
              <div class="body">
                <div class="t">초대 코드 ${i.code} <span class="badge ok">대기 중</span></div>
                <div class="d">${i.expires_at ? `${fmtDate(i.expires_at, true)} 만료` : '무제한'}</div>
              </div>
              <button class="btn xs danger" data-revoke="${i.id}">취소</button>
            </div>`).join('')}
        </div>` : emptyState('📤', '보낸 요청이 없어요', '친구를 초대해보세요.',
          '<div class="mt-12"><button class="btn primary sm" data-nav="/invite">친구 초대하기</button></div>')}
      </div>
    </section>

    <div class="btn-group mt-16">
      <button class="btn soft grow" data-nav="/invite-code">🔢 코드로 연결</button>
      <button class="btn ghost grow" data-nav="/friends">친구 관리</button>
    </div>`;

  body.addEventListener('click', async (e) => {
    const ac = e.target.closest('[data-accept]');
    if (ac) {
      setBusy(ac, true);
      try {
        await api.post(`/api/requests/${ac.dataset.accept}/accept`);
        ctx.store.me = await api.get('/api/me');
        toast('친구가 되었어요!', 'ok');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); setBusy(ac, false); }
      return;
    }
    const dc = e.target.closest('[data-decline]');
    if (dc) {
      try {
        await api.post(`/api/requests/${dc.dataset.decline}/decline`);
        toast('거절했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
      return;
    }
    const rv = e.target.closest('[data-revoke]');
    if (rv) {
      try {
        await api.post(`/api/invites/${rv.dataset.revoke}/revoke`);
        toast('초대를 취소했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
      return;
    }
    const cn = e.target.closest('[data-cancel-req]');
    if (cn) {
      try {
        await api.post(`/api/requests/${cn.dataset.cancelReq}/decline`);
        toast('요청을 취소했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
    }
  });
}
