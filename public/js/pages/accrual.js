// 지급 방식 설정 / 변경 / 이력
import { api } from '../api.js';
import {
  esc, days, fmtDate, fmtDateW, toast, setBusy, qs, qsa, todayISO, emptyState, modal, confirmDialog,
} from '../ui.js';

const CHANGE_OPTIONS = [
  { value: 'today', label: '오늘부터 적용' },
  { value: 'next_month', label: '다음 달부터 적용' },
  { value: 'next_year', label: '다음 연도부터 적용' },
  { value: 'custom', label: '특정 날짜부터 적용' },
];

const HANDLING_OPTIONS = [
  { value: 'keep', label: '기존 지급분 유지', desc: '이미 지급된 연차와 사용 내역을 그대로 두고, 변경 적용일부터 새 방식 적용' },
  { value: 'auto', label: '올해 총지급량 기준 자동 조정', desc: '새 방식으로 올해 지급되어야 할 양을 계산해 차이만큼 추가/차감' },
  { value: 'manual', label: '직접 조정', desc: '추가하거나 차감할 수량을 직접 입력' },
];

/* ============================ 설정 ============================ */
export async function renderSettings(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/accrual');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '설정을 불러오지 못했어요', esc(err.message));
    return;
  }
  const s = data.settings;
  const periods = data.periods;
  const today = todayISO();

  body.innerHTML = `
    <div class="card">
      <div class="row between mb-12">
        <h3 style="font-size:15px">현재 지급 방식</h3>
        <span class="badge ${s.accrual_type === 'monthly' ? 'annual' : 'alt'}">
          ${s.accrual_type === 'monthly' ? '월별 지급' : '연초 일괄 지급'}</span>
      </div>
      <div class="calc-box">
        ${s.accrual_type === 'monthly' ? `
          <div class="line"><span class="k">매월 지급 수량</span><span class="v">${days(s.monthly_units)}일</span></div>
          <div class="line"><span class="k">지급일</span><span class="v">${Number(s.monthly_day) === 0 ? '입사일과 같은 날' : `매월 ${s.monthly_day}일`}</span></div>
        ` : `
          <div class="line"><span class="k">연간 지급 수량</span><span class="v">${days(s.yearly_units)}일</span></div>
          <div class="line"><span class="k">지급 기준일</span><span class="v">매년 ${s.yearly_date.replace('-', '월 ')}일</span></div>
        `}
        <div class="line"><span class="k">연차 계산 시작일</span><span class="v">${fmtDate(s.start_date, true)}</span></div>
        ${data.next ? `<div class="line total"><span class="k">다음 지급 예정</span><span class="v">${fmtDate(data.next.date)} (${data.next.label})</span></div>` : ''}
      </div>
    </div>

    <section class="section">
      <div class="section-head"><h2>지급 설정 변경</h2></div>
      <form id="accrual-form" class="card">
        <div class="field">
          <label>올해 연차 지급 방식</label>
          <div class="segment" id="type-seg">
            <button type="button" data-type="monthly" class="${s.accrual_type === 'monthly' ? 'on' : ''}">월별 지급</button>
            <button type="button" data-type="yearly" class="${s.accrual_type === 'yearly' ? 'on' : ''}">연초 일괄 지급</button>
          </div>
          <div class="hint">이미 지급된 연차는 유지되고, 이후 지급부터 새 설정이 적용돼요. 방식 자체를 바꾸려면 <b>지급 방식 변경</b>을 사용하세요.</div>
        </div>

        <div id="monthly-panel">
          <div class="field-row">
            <div class="field">
              <label>매월 지급 수량</label>
              <div class="input-suffix"><input class="input" name="monthly_units" type="number" step="0.25" min="0.25" value="${days(s.monthly_units)}" /><span class="suffix">일</span></div>
            </div>
            <div class="field">
              <label>지급일</label>
              <select class="select" name="monthly_day">
                ${[1, 5, 10, 15, 20, 25].map((d) => `<option value="${d}" ${Number(s.monthly_day) === d ? 'selected' : ''}>매월 ${d}일</option>`).join('')}
                <option value="0" ${Number(s.monthly_day) === 0 ? 'selected' : ''}>입사일과 같은 날</option>
              </select>
            </div>
          </div>
        </div>

        <div id="yearly-panel" class="hide">
          <div class="field-row">
            <div class="field">
              <label>연간 지급 수량</label>
              <div class="input-suffix"><input class="input" name="yearly_units" type="number" step="0.25" min="0.25" value="${days(s.yearly_units)}" /><span class="suffix">일</span></div>
            </div>
            <div class="field">
              <label>지급 기준일 (월/일)</label>
              <input class="input" name="yearly_date_md" type="date" value="${today.slice(0, 4)}-${s.yearly_date}" />
            </div>
          </div>
        </div>

        <div class="field">
          <label>연차 계산 시작일 (입사일)</label>
          <input class="input" name="start_date" type="date" value="${s.start_date || today}" />
        </div>

        <button class="btn primary block" type="submit" id="save-btn">설정 저장</button>
      </form>
    </section>

    <section class="section">
      <div class="section-head"><h2>적용 기간</h2></div>
      <div class="card flush">
        <div class="list">
          ${periods.map((p) => `
            <div class="list-item">
              <span class="lead">📆</span>
              <div class="body">
                <div class="t">${p.accrual_type === 'monthly' ? '월별 지급' : '연초 일괄 지급'}</div>
                <div class="d">${fmtDate(p.start_date, true)} ~ ${p.end_date ? fmtDate(p.end_date, true) : '현재'}</div>
              </div>
              ${p.end_date ? '' : '<span class="badge ok">진행 중</span>'}
            </div>`).join('')}
        </div>
      </div>
      <p class="tiny dim mt-8">지급 방식이 변경되면 적용일 전날까지 기존 방식, 적용일부터 새 방식이 적용돼요.</p>
    </section>

    <div class="btn-group mt-16">
      <button class="btn soft grow" data-nav="/accrual/change">🔀 지급 방식 변경</button>
      <button class="btn ghost grow" data-nav="/accrual/history">🕘 변경 이력</button>
    </div>`;

  let accrualType = s.accrual_type;
  const form = qs('#accrual-form', body);

  function syncPanels() {
    qsa('#type-seg button', body).forEach((b) => b.classList.toggle('on', b.dataset.type === accrualType));
    qs('#monthly-panel', body).classList.toggle('hide', accrualType !== 'monthly');
    qs('#yearly-panel', body).classList.toggle('hide', accrualType !== 'yearly');
  }

  body.addEventListener('click', (e) => {
    const t = e.target.closest('[data-type]');
    if (t) { accrualType = t.dataset.type; syncPanels(); }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const btn = qs('#save-btn', body);
    setBusy(btn, true);
    try {
      const yd = String(fd.get('yearly_date_md') || '');
      await api.put('/api/accrual/settings', {
        monthly_units: Number(fd.get('monthly_units') || 1),
        monthly_day: Number(fd.get('monthly_day') || 1),
        yearly_units: Number(fd.get('yearly_units') || 12),
        yearly_date: yd ? yd.slice(5) : s.yearly_date,
        start_date: fd.get('start_date'),
      });
      ctx.store.me = await api.get('/api/me');
      toast('설정을 저장했어요', 'ok');
      ctx.render();
    } catch (err) {
      toast(err.message || '저장에 실패했어요.', 'err');
    } finally {
      setBusy(btn, false);
    }
  });

  syncPanels();
}

/* ============================ 변경 ============================ */
export async function renderChange(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/accrual');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '불러오지 못했어요', esc(err.message));
    return;
  }
  const s = data.settings;
  const today = todayISO();
  const currentType = s.accrual_type;
  const targetType = currentType === 'monthly' ? 'yearly' : 'monthly';

  const state = {
    to_type: targetType,
    effective: 'today',
    custom_date: `${today.slice(0, 4)}-${String(Number(today.slice(5, 7)) + 1 > 12 ? 1 : Number(today.slice(5, 7)) + 1).padStart(2, '0')}-01`,
    handling: 'keep',
    adjust_days: 0,
    reason: '',
  };

  function effectiveDate() {
    const [y, m] = today.split('-').map(Number);
    switch (state.effective) {
      case 'next_month': {
        const nm = m === 12 ? 1 : m + 1;
        const ny = m === 12 ? y + 1 : y;
        return `${ny}-${String(nm).padStart(2, '0')}-01`;
      }
      case 'next_year': return `${y + 1}-01-01`;
      case 'custom': return state.custom_date;
      default: return today;
    }
  }

  body.innerHTML = `
    <form id="change-form">
      <div class="card">
        <div class="calc-box">
          <div class="line"><span class="k">현재 지급 방식</span><span class="v">
            ${currentType === 'monthly' ? '월별 지급' : '연초 일괄 지급'}</span></div>
          <div class="line"><span class="k">변경할 지급 방식</span><span class="v" style="color:var(--primary)">
            ${targetType === 'monthly' ? '월별 지급' : '연초 일괄 지급'}</span></div>
        </div>

        <div class="field mt-16">
          <label>변경 적용일</label>
          <div class="stack tight">
            ${CHANGE_OPTIONS.map((o) => `
              <button type="button" class="choice" data-effective="${o.value}" style="text-align:left;padding:12px 14px">
                ${o.label}${o.value === 'custom' ? `<span class="sub" id="custom-hint"></span>` : ''}
              </button>`).join('')}
          </div>
          <div class="field mt-8 hide" id="custom-wrap">
            <input class="input" type="date" id="custom-date" value="${state.custom_date}" min="${today}" />
          </div>
        </div>

        <div class="field">
          <label>기존 지급 연차 처리 방법</label>
          <div class="stack tight">
            ${HANDLING_OPTIONS.map((o) => `
              <button type="button" class="choice" data-handling="${o.value}" style="text-align:left;padding:12px 14px">
                ${o.label}<span class="sub">${o.desc}</span>
              </button>`).join('')}
          </div>
        </div>

        <div class="field hide" id="manual-wrap">
          <label>직접 조정 수량</label>
          <div class="input-suffix">
            <input class="input" type="number" step="0.25" id="adjust-days" value="0" />
            <span class="suffix">일</span>
          </div>
          <div class="hint">양수(+)는 추가 지급, 음수(−)는 차감입니다.</div>
        </div>

        <div class="field">
          <label>변경 사유 / 메모</label>
          <textarea class="textarea" id="reason" maxlength="200" placeholder="예: 회사 규정 변경으로 연초 일괄 지급으로 전환"></textarea>
        </div>
      </div>

      <div class="section" id="preview-area">
        <div class="section-head"><h2>변경 결과 미리보기</h2></div>
        <div id="preview-body">${'<div class="card center"><div class="spinner"></div></div>'}</div>
      </div>

      <div class="btn-group mt-16">
        <button class="btn primary grow" type="submit" id="apply-btn" disabled>최종 확인 후 적용</button>
        <button class="btn ghost" type="button" data-nav="/accrual">취소</button>
      </div>
    </form>`;

  const form = qs('#change-form', body);
  const applyBtn = qs('#apply-btn', body);
  let preview = null;

  function syncUI() {
    qsa('[data-effective]', body).forEach((b) => b.classList.toggle('on', b.dataset.effective === state.effective));
    qsa('[data-handling]', body).forEach((b) => b.classList.toggle('on', b.dataset.handling === state.handling));
    qs('#custom-wrap', body).classList.toggle('hide', state.effective !== 'custom');
    qs('#manual-wrap', body).classList.toggle('hide', state.handling !== 'manual');
    const hint = qs('#custom-hint', body);
    if (hint) hint.textContent = state.effective === 'custom' ? `선택: ${state.custom_date}` : '';
  }

  let timer = null;
  function schedulePreview() {
    applyBtn.disabled = true;
    clearTimeout(timer);
    timer = setTimeout(loadPreview, 200);
  }

  async function loadPreview() {
    const box = qs('#preview-body', body);
    if (!box) return;
    try {
      preview = await api.post('/api/accrual/preview', {
        to_type: state.to_type,
        effective_date: effectiveDate(),
        handling: state.handling,
        adjust_units: Math.round(state.adjust_days * 4),
      });
      renderPreview(preview);
      applyBtn.disabled = false;
    } catch (err) {
      box.innerHTML = `<div class="banner danger"><span class="ico">⚠️</span><div>${esc(err.message)}</div></div>`;
    }
  }

  function renderPreview(p) {
    const box = qs('#preview-body', body);
    const monthName = (t) => (t === 'monthly' ? '월별 지급' : '연초 일괄 지급');
    const adjustLabel = p.adjust_units === 0
      ? '없음 (기존 지급분 유지)'
      : `${p.adjust_units > 0 ? '추가 지급 +' : '차감 −'}${days(Math.abs(p.adjust_units))}일`;
    box.innerHTML = `
      <div class="card">
        <div class="calc-box">
          <div class="line"><span class="k">현재 지급 방식</span><span class="v">${monthName(p.current_type)}</span></div>
          <div class="line"><span class="k">변경할 지급 방식</span><span class="v" style="color:var(--primary)">${monthName(p.to_type)}</span></div>
          <div class="line"><span class="k">변경 적용일</span><span class="v">${fmtDateW(p.effective_date)}</span></div>
          <div class="divider" style="margin:10px 0"></div>
          <div class="line"><span class="k">올해 지급된 연차</span><span class="v">${days(p.granted_this_year)}일</span></div>
          <div class="line"><span class="k">올해 사용한 연차</span><span class="v">${days(p.used_this_year)}일</span></div>
          ${p.handling === 'auto' ? `<div class="line"><span class="k">새 방식 기준 올해 지급 대상</span><span class="v dim">${days(p.target_units)}일</span></div>` : ''}
          <div class="line"><span class="k">추가 또는 차감 예정</span><span class="v" style="color:${p.adjust_units > 0 ? '#0a8f63' : p.adjust_units < 0 ? '#d24b4b' : 'var(--text)'}">${adjustLabel}</span></div>
          <div class="divider" style="margin:10px 0"></div>
          <div class="line"><span class="k">변경 전 잔여</span><span class="v">${days(p.balance_before)}일</span></div>
          <div class="line total"><span class="k">변경 후 예상 잔여</span><span class="v" style="${p.balance_after < 0 ? 'color:var(--danger)' : ''}">${days(p.balance_after)}일</span></div>
        </div>
        ${p.negative ? `<div class="banner danger mt-12"><span class="ico">⚠️</span><div>
          <b>변경 후 잔여 연차가 음수가 됩니다.</b><br>
          ${p.allow_negative
            ? '마이너스 연차가 허용되어 있어 적용할 수 있어요.'
            : '마이너스 연차가 허용되지 않아 적용할 수 없습니다. 직접 조정 수량을 변경해주세요.'}
        </div></div>` : ''}
        ${p.handling === 'auto' && p.to_type === 'yearly' && p.adjust_units !== 0 ? `
          <div class="banner info mt-12"><span class="ico">💡</span><div>
            연초 일괄 기준 ${days(p.yearly_units)}일 − 이미 지급된 ${days(p.granted_this_year)}일 =
            <b>${days(p.adjust_units)}일 ${p.adjust_units > 0 ? '추가 지급' : '차감'}</b>
          </div></div>` : ''}
      </div>`;
  }

  body.addEventListener('click', (e) => {
    const ef = e.target.closest('[data-effective]');
    if (ef) { state.effective = ef.dataset.effective; syncUI(); schedulePreview(); return; }
    const hd = e.target.closest('[data-handling]');
    if (hd) { state.handling = hd.dataset.handling; syncUI(); schedulePreview(); return; }
  });

  form.addEventListener('input', (e) => {
    if (e.target.id === 'custom-date') { state.custom_date = e.target.value; syncUI(); schedulePreview(); }
    if (e.target.id === 'adjust-days') { state.adjust_days = Number(e.target.value || 0); schedulePreview(); }
    if (e.target.id === 'reason') state.reason = e.target.value;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!preview) return;
    if (preview.negative && !preview.allow_negative) {
      toast('마이너스 연차가 허용되지 않아 적용할 수 없어요.', 'err');
      return;
    }
    const ok = await confirmDialog({
      title: '지급 방식을 변경할까요?',
      message: `<b>${preview.current_type === 'monthly' ? '월별 지급' : '연초 일괄 지급'} → ${preview.to_type === 'monthly' ? '월별 지급' : '연초 일괄 지급'}</b><br>
        적용일: ${fmtDateW(preview.effective_date)}<br>
        조정: ${preview.adjust_units === 0 ? '없음' : `${preview.adjust_units > 0 ? '+' : '−'}${days(Math.abs(preview.adjust_units))}일`}<br>
        변경 후 잔여: <b>${days(preview.balance_after)}일</b>`,
      confirmLabel: '적용하기',
    });
    if (!ok) return;

    setBusy(applyBtn, true);
    try {
      await api.post('/api/accrual/change', {
        to_type: state.to_type,
        effective_date: effectiveDate(),
        handling: state.handling,
        adjust_units: Math.round(state.adjust_days * 4),
        reason: state.reason,
        force: preview.negative && preview.allow_negative,
      });
      ctx.store.me = await api.get('/api/me');
      toast('지급 방식을 변경했어요', 'ok');
      ctx.navigate('/accrual/history', { replace: true });
    } catch (err) {
      toast(err.message || '변경에 실패했어요.', 'err');
    } finally {
      setBusy(applyBtn, false);
    }
  });

  syncUI();
  loadPreview();
  void modal;
}

/* ============================ 이력 ============================ */
export async function renderHistory(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/accrual/changes');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '불러오지 못했어요', esc(err.message));
    return;
  }
  const changes = data.changes;
  const name = (t) => (t === 'monthly' ? '월별 지급' : '연초 일괄 지급');
  const handlingLabel = { keep: '기존 지급분 유지', auto: '자동 조정', manual: '직접 조정' };

  body.innerHTML = changes.length ? changes.map((c) => `
    <div class="card">
      <div class="row between mb-8">
        <div class="row" style="gap:6px">
          <span class="badge gray">${name(c.from_type)}</span>
          <span class="dim">→</span>
          <span class="badge annual">${name(c.to_type)}</span>
        </div>
        <span class="tiny dim">${fmtDate(c.changed_at.slice(0, 10), true)} 변경</span>
      </div>
      <div class="calc-box">
        <div class="line"><span class="k">변경 적용일</span><span class="v">${fmtDateW(c.effective_date)}</span></div>
        <div class="line"><span class="k">기존 지급분 처리</span><span class="v">${handlingLabel[c.handling] || c.handling}</span></div>
        <div class="line"><span class="k">추가/차감 수량</span><span class="v" style="color:${c.adjust_units > 0 ? '#0a8f63' : c.adjust_units < 0 ? '#d24b4b' : 'var(--text)'}">
          ${c.adjust_units === 0 ? '없음' : `${c.adjust_units > 0 ? '+' : '−'}${days(Math.abs(c.adjust_units))}일`}</span></div>
        <div class="line"><span class="k">잔여 변화</span><span class="v">${days(c.balance_before)}일 → ${days(c.balance_after)}일</span></div>
        ${c.reason ? `<div class="line"><span class="k">사유</span><span class="v">${esc(c.reason)}</span></div>` : ''}
      </div>
    </div>`).join('') : `<div class="card">${emptyState('🕘', '변경 이력이 없어요', '지급 방식을 변경하면 여기에 기록돼요.',
    '<div class="mt-12"><button class="btn primary sm" data-nav="/accrual/change">지급 방식 변경하기</button></div>')}</div>`;
}
