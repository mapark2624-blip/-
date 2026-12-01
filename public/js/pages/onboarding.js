// 초기 연차 설정 (온보딩)
import { api } from '../api.js';
import { esc, toast, setBusy, qs, days, todayISO } from '../ui.js';

const AVATARS = ['🌱', '🌊', '🍊', '🌻', '🍀', '🌵', '🌴', '🐣', '☕', '🎧', '🐳', '🍑'];

export async function render(ctx) {
  const body = ctx.body;
  const me = ctx.store.me;
  const s = me.settings;
  const today = todayISO();

  let mode = 'full';
  let avatar = me.user.avatar || '🌱';
  const state = {
    accrual_type: s.accrual_type || 'monthly',
    monthly_units: days(s.monthly_units ?? 4),
    monthly_day: s.monthly_day ?? 1,
    yearly_units: days(s.yearly_units ?? 48),
    yearly_date: s.yearly_date || '01-01',
    allow_negative: s.allow_negative ?? true,
    exclude_holidays: s.exclude_holidays ?? true,
    expiry_mode: s.expiry_mode || 'anniversary',
    carry_over_enabled: !!s.carryover_enabled,
    carry_over_months: s.carryover_months ?? 12,
    carry_over_max_days: days(s.carryover_max_units || 0),
  };

  body.innerHTML = `
    <div class="auth-wrap" style="align-items:flex-start;padding-top:16px">
      <div class="auth-card" style="max-width:560px">
        <div class="auth-brand" style="margin-bottom:16px">
          <span class="logo">🌴</span>
          <h1 style="font-size:22px">내 연차 설정</h1>
          <p>지금 상태를 알려주시면 자동으로 계산해드려요</p>
        </div>

        <div class="onb-steps"><i class="on"></i><i class="${mode === 'full' ? 'on' : ''}"></i><i></i></div>

        <div class="segment mb-12">
          <button data-mode="simple" class="${mode === 'simple' ? 'on' : ''}">간편 설정</button>
          <button data-mode="full" class="${mode === 'full' ? 'on' : ''}">정확하게 설정</button>
        </div>

        <form id="onb-form">
          <div class="card">
            <div class="field">
              <label>이름 또는 닉네임</label>
              <input class="input" name="nickname" value="${esc(me.user.nickname)}" maxlength="20" required />
            </div>
            <div class="field">
              <label>프로필 이미지</label>
              <div class="chip-list" id="av-picker">
                ${AVATARS.map((a) => `<button type="button" class="chip ${a === avatar ? 'on' : ''}" data-av="${a}"><span class="av">${a}</span></button>`).join('')}
              </div>
            </div>
          </div>

          <div class="card" data-scope="simple">
            <div class="field">
              <label>현재 남은 연차</label>
              <div class="input-suffix"><input class="input" name="current_balance" type="number" step="0.25" min="0" value="${days(me.balances.byType.annual)}" /><span class="suffix">일</span></div>
              <div class="hint">지금 남아 있는 연차만 알려주셔도 충분해요. 오늘부터 새로 계산합니다.</div>
            </div>
            <div class="field" style="margin-bottom:0">
              <label>올해 이미 사용한 연차 (선택)</label>
              <div class="input-suffix"><input class="input" name="used_simple" type="number" step="0.25" min="0" value="0" /><span class="suffix">일</span></div>
            </div>
          </div>

          <div class="card" data-scope="full">
            <div class="field-row">
              <div class="field">
                <label>입사일 / 계산 시작일</label>
                <input class="input" name="start_date" type="date" value="${s.start_date || today}" max="${today}" />
              </div>
              <div class="field">
                <label>연차 만료 기준</label>
                <select class="select" name="expiry_mode">
                  <option value="anniversary" ${state.expiry_mode === 'anniversary' ? 'selected' : ''}>발생일 +1년</option>
                  <option value="year_end" ${state.expiry_mode === 'year_end' ? 'selected' : ''}>매년 12월 31일</option>
                  <option value="none" ${state.expiry_mode === 'none' ? 'selected' : ''}>만료 없음</option>
                </select>
              </div>
            </div>

            <div class="field">
              <label>올해 연차 지급 방식</label>
              <div class="segment" id="type-seg">
                <button type="button" data-type="monthly" class="${state.accrual_type === 'monthly' ? 'on' : ''}">월별 지급</button>
                <button type="button" data-type="yearly" class="${state.accrual_type === 'yearly' ? 'on' : ''}">연초 일괄 지급</button>
              </div>
              <div class="hint" id="type-hint"></div>
            </div>

            <div id="monthly-opts">
              <div class="field-row">
                <div class="field">
                  <label>매월 지급 수량</label>
                  <div class="input-suffix"><input class="input" name="monthly_units" type="number" step="0.25" min="0.25" value="${state.monthly_units}" /><span class="suffix">일</span></div>
                </div>
                <div class="field">
                  <label>지급일</label>
                  <select class="select" name="monthly_day">
                    ${[1, 5, 10, 15, 20, 25].map((d) => `<option value="${d}" ${Number(state.monthly_day) === d ? 'selected' : ''}>매월 ${d}일</option>`).join('')}
                    <option value="0" ${Number(state.monthly_day) === 0 ? 'selected' : ''}>입사일과 같은 날</option>
                  </select>
                </div>
              </div>
            </div>

            <div id="yearly-opts" class="hide">
              <div class="field-row">
                <div class="field">
                  <label>연간 지급 수량</label>
                  <div class="input-suffix"><input class="input" name="yearly_units" type="number" step="0.25" min="0.25" value="${state.yearly_units}" /><span class="suffix">일</span></div>
                </div>
                <div class="field">
                  <label>지급 기준일</label>
                  <input class="input" name="yearly_date" type="date" value="${today.slice(0, 4)}-${state.yearly_date}" />
                  <div class="hint">월·일만 사용합니다 (매년 반복)</div>
                </div>
              </div>
            </div>

            <div class="field-row">
              <div class="field">
                <label>현재 보유 연차</label>
                <div class="input-suffix"><input class="input" name="current_balance_full" type="number" step="0.25" min="0" value="${days(me.balances.byType.annual)}" /><span class="suffix">일</span></div>
              </div>
              <div class="field">
                <label>올해 이미 사용한 연차</label>
                <div class="input-suffix"><input class="input" name="used" type="number" step="0.25" min="0" value="0" /><span class="suffix">일</span></div>
              </div>
            </div>

            <div class="switch-row">
              <div class="label"><div class="t">마이너스 연차 허용</div><div class="d">잔여보다 많이 사용해도 기록할 수 있어요</div></div>
              <button type="button" class="switch ${state.allow_negative ? 'on' : ''}" data-sw="allow_negative"></button>
            </div>
            <div class="switch-row">
              <div class="label"><div class="t">공휴일 제외</div><div class="d">휴가 기간에서 주말과 공휴일을 모두 제외해요</div></div>
              <button type="button" class="switch ${state.exclude_holidays ? 'on' : ''}" data-sw="exclude_holidays"></button>
            </div>
          </div>

          <div class="card">
            <div class="section-head"><h2>이월</h2>
              <span class="tiny dim">올해 못 쓴 연차를 내년으로 넘길지</span></div>
            <div class="switch-row">
              <div class="label">
                <div class="t">미사용 연차 이월</div>
                <div class="d">${state.carry_over_enabled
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
                    <input class="input" name="carry_over_max_days" type="number" step="0.25" min="0" value="${state.carry_over_max_days}" />
                    <span class="suffix">일</span>
                  </div>
                  <div class="hint">0이면 한도 없이 전부 이월돼요</div>
                </div>
                <div class="field">
                  <label>이월분 소멸 기한</label>
                  <select class="select" name="carry_over_months">
                    <option value="3" ${Number(state.carry_over_months) === 3 ? 'selected' : ''}>3개월 뒤 소멸</option>
                    <option value="6" ${Number(state.carry_over_months) === 6 ? 'selected' : ''}>6개월 뒤 소멸</option>
                    <option value="12" ${Number(state.carry_over_months) === 12 ? 'selected' : ''}>1년 뒤 소멸</option>
                    <option value="24" ${Number(state.carry_over_months) === 24 ? 'selected' : ''}>2년 뒤 소멸</option>
                    <option value="0" ${Number(state.carry_over_months) === 0 ? 'selected' : ''}>소멸 없음</option>
                  </select>
                  <div class="hint">이월된 연차는 이 기간이 지나면 소멸해요</div>
                </div>
              </div>
            </div>
          </div>

          <div class="banner info mt-12"><span class="ico">💡</span>
            <div>나중에 <b>지급 방식 변경</b>에서 언제든 바꿀 수 있고, 변경 이력도 자동으로 남아요.</div></div>

          <button class="btn primary block mt-16" type="submit" id="onb-submit">시작하기</button>
        </form>
      </div>
    </div>`;

  const form = qs('#onb-form', body);
  const submit = qs('#onb-submit', body);

  function syncMode() {
    body.querySelectorAll('[data-scope]').forEach((el) => {
      el.classList.toggle('hide', el.dataset.scope !== mode);
    });
    body.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    const hint = qs('#type-hint', body);
    hint.textContent = state.accrual_type === 'monthly'
      ? '매월 정해진 날에 연차가 조금씩 쌓여요. (기본 매월 1일)'
      : '매년 초에 1년 치 연차를 한 번에 받아요. (기본 12일)';
    qs('#monthly-opts', body).classList.toggle('hide', state.accrual_type !== 'monthly');
    qs('#yearly-opts', body).classList.toggle('hide', state.accrual_type !== 'yearly');
  }

  body.addEventListener('click', (e) => {
    const m = e.target.closest('[data-mode]');
    if (m) { mode = m.dataset.mode; syncMode(); return; }
    const av = e.target.closest('[data-av]');
    if (av) {
      avatar = av.dataset.av;
      body.querySelectorAll('[data-av]').forEach((b) => b.classList.toggle('on', b === av));
      return;
    }
    const t = e.target.closest('[data-type]');
    if (t) {
      state.accrual_type = t.dataset.type;
      body.querySelectorAll('[data-type]').forEach((b) => b.classList.toggle('on', b === t));
      syncMode();
      return;
    }
    const sw = e.target.closest('[data-sw]');
    if (sw) {
      const k = sw.dataset.sw;
      state[k] = !state[k];
      sw.classList.toggle('on', state[k]);
      if (k === 'carry_over_enabled') {
        const opts = qs('#carry-opts', body);
        if (opts) opts.classList.toggle('hide', !state[k]);
        const d = sw.closest('.switch-row')?.querySelector('.d');
        if (d) d.textContent = state[k] ? '올해 남은 연차를 다음 해로 넘겨요' : '남은 연차는 만료 기준일에 소멸해요';
      }
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const payload = {
      mode,
      nickname: String(fd.get('nickname') || '').trim(),
      avatar,
      allow_negative: state.allow_negative,
      exclude_holidays: state.exclude_holidays,
      // 이월 / 소멸
      carry_over_enabled: !!state.carry_over_enabled,
      carry_over_max_days: state.carry_over_enabled ? Number(fd.get('carry_over_max_days') || 0) : 0,
      carry_over_months: state.carry_over_enabled ? Number(fd.get('carry_over_months') || 12) : 12,
    };
    if (!payload.nickname) { toast('이름을 입력해주세요.', 'err'); return; }

    if (mode === 'simple') {
      payload.current_balance_days = Number(fd.get('current_balance') || 0);
      payload.used_days = Number(fd.get('used_simple') || 0);
    } else {
      payload.start_date = fd.get('start_date');
      payload.accrual_type = state.accrual_type;
      payload.expiry_mode = fd.get('expiry_mode');
      payload.monthly_units = Number(fd.get('monthly_units') || 1);
      payload.monthly_day = Number(fd.get('monthly_day') || 1);
      payload.yearly_units = Number(fd.get('yearly_units') || 12);
      const yd = String(fd.get('yearly_date') || '');
      payload.yearly_date = yd ? yd.slice(5) : '01-01';
      payload.current_balance_days = Number(fd.get('current_balance_full') || 0);
      payload.used_days = Number(fd.get('used') || 0);
    }

    setBusy(submit, true);
    try {
      const res = await api.post('/api/onboarding', payload);
      ctx.store.me = res;
      toast('설정이 완료됐어요!', 'ok');
      ctx.navigate('/', { replace: true });
    } catch (err) {
      toast(err.message || '설정에 실패했습니다.', 'err');
    } finally {
      setBusy(submit, false);
    }
  });

  syncMode();
}
