// 개인정보 및 알림 설정
import { api } from '../api.js';
import { esc, toast, setBusy, qs, days, emptyState, fmtDate } from '../ui.js';

const AVATARS = ['🌱', '🌊', '🍊', '🌻', '🍀', '🌵', '🌴', '🐣', '☕', '🎧', '🐳', '🍑'];

export async function render(ctx) {
  const body = ctx.body;
  let notif;
  try {
    notif = await api.get('/api/settings/notifications');
    ctx.store.me = await api.get('/api/me');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '설정을 불러오지 못했어요', esc(err.message));
    return;
  }
  const me = ctx.store.me;
  const s = me.settings;
  let avatar = me.user.avatar;
  const state = {
    allow_negative: !!s.allow_negative,
    exclude_holidays: !!s.exclude_holidays,
    carry_over_enabled: !!s.carryover_enabled,
  };

  body.innerHTML = `
    <form id="profile-form">
      <div class="card">
        <div class="section-head"><h2>내 프로필</h2></div>
        <div class="field">
          <label>프로필 이미지</label>
          <div class="chip-list" id="av-picker">
            ${AVATARS.map((a) => `<button type="button" class="chip ${a === avatar ? 'on' : ''}" data-av="${a}"><span class="av">${a}</span></button>`).join('')}
          </div>
        </div>
        <div class="field">
          <label>이름 또는 닉네임</label>
          <input class="input" name="nickname" value="${esc(me.user.nickname)}" maxlength="20" required />
        </div>
        <div class="field" style="margin-bottom:0">
          <label>이메일 (로그인 ID)</label>
          <input class="input" value="${esc(me.user.email)}" readonly style="background:var(--surface-2);color:var(--text-3)" />
          <div class="hint">🔒 로그인 정보는 친구에게 절대 공개되지 않아요.</div>
        </div>
      </div>

      <div class="card mt-12">
        <div class="section-head"><h2>휴가 계산 설정</h2></div>
        <div class="switch-row">
          <div class="label"><div class="t">마이너스 연차 허용</div>
            <div class="d">잔여보다 많이 사용할 때 경고 후 등록을 허용해요</div></div>
          <button type="button" class="switch ${state.allow_negative ? 'on' : ''}" data-sw="allow_negative"></button>
        </div>
        <div class="switch-row">
          <div class="label"><div class="t">공휴일 제외</div>
            <div class="d">${state.exclude_holidays ? '주말과 공휴일을 모두 제외해요' : '주말만 제외하고 공휴일은 포함해요'}</div></div>
          <button type="button" class="switch ${state.exclude_holidays ? 'on' : ''}" data-sw="exclude_holidays"></button>
        </div>
        <div class="field mt-12" style="margin-bottom:0">
          <label>연차 만료 기준</label>
          <select class="select" name="expiry_mode">
            <option value="anniversary" ${s.expiry_mode === 'anniversary' ? 'selected' : ''}>발생일 +1년 (기념일 기준)</option>
            <option value="year_end" ${s.expiry_mode === 'year_end' ? 'selected' : ''}>매년 12월 31일</option>
            <option value="none" ${s.expiry_mode === 'none' ? 'selected' : ''}>만료 없음</option>
          </select>
          <div class="hint">변경하면 새로 발생하는 휴가부터 적용돼요.</div>
        </div>
      </div>

      <div class="card mt-12">
        <div class="section-head"><h2>이월 / 소멸</h2>
          <span class="tiny dim">못 쓴 연차를 다음 해로 넘길지</span></div>
        <div class="switch-row">
          <div class="label">
            <div class="t">미사용 연차 이월</div>
            <div class="d" id="carry-desc">${state.carry_over_enabled
              ? '올해 남은 연차를 다음 해로 넘겨요'
              : '남은 연차는 만료 기준일에 소멸해요'}</div>
          </div>
          <button type="button" class="switch ${state.carry_over_enabled ? 'on' : ''}" data-sw="carry_over_enabled"></button>
        </div>
        <div id="carry-opts" class="${state.carry_over_enabled ? '' : 'hide'}">
          <div class="field-row">
            <div class="field">
              <label>이월 한도 (선택)</label>
              <div class="input-suffix">
                <input class="input" name="carry_over_max_days" type="number" step="0.25" min="0" value="${days(s.carryover_max_units || 0)}" />
                <span class="suffix">일</span>
              </div>
              <div class="hint">0이면 한도 없이 전부 이월돼요</div>
            </div>
            <div class="field">
              <label>이월분 소멸 기한</label>
              <select class="select" name="carry_over_months">
                ${[[3, '3개월'], [6, '6개월'], [12, '1년'], [24, '2년'], [0, '소멸 없음']].map(([v, label]) =>
                  `<option value="${v}" ${Number(s.carryover_months ?? 12) === v ? 'selected' : ''}>${v === 0 ? label : label + ' 뒤 소멸'}</option>`).join('')}
              </select>
              <div class="hint">이월된 연차는 이 기간이 지나면 소멸해요</div>
            </div>
          </div>
        </div>
      </div>

      <div class="card mt-12">
        <div class="section-head"><h2>비밀번호 변경</h2></div>
        <div class="field" style="margin-bottom:0">
          <label>새 비밀번호 <span class="dim tiny">(변경하지 않으려면 비워두세요)</span></label>
          <input class="input" name="password" type="password" placeholder="4자 이상" autocomplete="new-password" />
        </div>
      </div>

      <button class="btn primary block mt-16" type="submit" id="save-profile">저장하기</button>
    </form>

    <section class="section">
      <div class="section-head"><h2>알림 설정</h2><span class="tiny dim">개별로 켜고 끌 수 있어요</span></div>
      <div class="card">
        ${notif.types.map((t) => `
          <div class="switch-row">
            <div class="label"><div class="t">${esc(t.label)}</div><div class="d">${esc(t.desc)}</div></div>
            <button type="button" class="switch ${t.enabled ? 'on' : ''}" data-noti="${esc(t.type)}"></button>
          </div>`).join('')}
      </div>
    </section>

    <section class="section">
      <div class="card">
        <div class="row between">
          <div>
            <div class="bold small">현재 잔여 요약</div>
            <div class="tiny dim">총 ${days(me.balances.total)}일 · 연차 ${days(me.balances.byType.annual)} · 보상 ${days(me.balances.byType.comp)} · 대체 ${days(me.balances.byType.alt)}</div>
          </div>
          <button class="btn ghost xs" data-nav="/accrual">지급 설정</button>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="card">
        <div class="section-head"><h2>계정</h2></div>
        <button class="btn danger block" id="logout">로그아웃</button>
      </div>
    </section>

    <p class="tiny dim center mt-16">🔒 개인 메모는 항상 나에게만 공개됩니다. 친구는 내가 공개한 정보만 볼 수 있어요.</p>`;

  body.addEventListener('click', async (e) => {
    const av = e.target.closest('[data-av]');
    if (av) {
      avatar = av.dataset.av;
      body.querySelectorAll('[data-av]').forEach((b) => b.classList.toggle('on', b === av));
      return;
    }
    const sw = e.target.closest('[data-sw]');
    if (sw) {
      const k = sw.dataset.sw;
      state[k] = !state[k];
      sw.classList.toggle('on', state[k]);
      const d = sw.closest('.switch-row')?.querySelector('.d');
      if (k === 'exclude_holidays' && d) {
        d.textContent = state[k] ? '주말과 공휴일을 모두 제외해요' : '주말만 제외하고 공휴일은 포함해요';
      }
      if (k === 'carry_over_enabled') {
        const opts = qs('#carry-opts', body);
        if (opts) opts.classList.toggle('hide', !state[k]);
        const desc = qs('#carry-desc', body);
        if (desc) desc.textContent = state[k] ? '올해 남은 연차를 다음 해로 넘겨요' : '남은 연차는 만료 기준일에 소멸해요';
      }
      return;
    }
    const nt = e.target.closest('[data-noti]');
    if (nt) {
      const type = nt.dataset.noti;
      const next = !nt.classList.contains('on');
      try {
        await api.put('/api/settings/notifications', { type, enabled: next });
        nt.classList.toggle('on', next);
        toast(next ? '알림을 켰어요' : '알림을 껐어요');
      } catch (err) { toast(err.message, 'err'); }
      return;
    }
    if (e.target.closest('#logout')) {
      try {
        await api.post('/api/auth/logout');
        ctx.store.me = null;
        toast('로그아웃했어요');
        ctx.navigate('/login', { replace: true });
      } catch (err) { toast(err.message, 'err'); }
    }
  });

  qs('#profile-form', body).addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = qs('#save-profile', body);
    setBusy(btn, true);
    try {
      const payload = {
        nickname: String(fd.get('nickname') || '').trim(),
        avatar,
        allow_negative: state.allow_negative,
        exclude_holidays: state.exclude_holidays,
        expiry_mode: fd.get('expiry_mode'),
      };
      const pw = String(fd.get('password') || '');
      if (pw) payload.password = pw;
      const res = await api.put('/api/settings', payload);
      ctx.store.me = res;
      toast('설정을 저장했어요', 'ok');
      ctx.render();
    } catch (err) {
      toast(err.message || '저장에 실패했어요.', 'err');
    } finally {
      setBusy(btn, false);
    }
  });

  void fmtDate;
}
