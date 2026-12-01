// 휴가 사용 등록 / 수정
import { api } from '../api.js';
import {
  esc, days, fmtDateW, TYPE_LABEL, TYPE_FULL, KIND_LABEL, toast, setBusy, qs, qsa, emptyState,
  todayISO, diffDays, weekdayName,
} from '../ui.js';

export async function renderNew(ctx) {
  return renderForm(ctx, null);
}

export async function renderEdit(ctx) {
  const id = Number(ctx.params.id);
  let usage = null;
  try {
    const res = await api.get('/api/usages');
    usage = res.usages.find((u) => u.id === id);
  } catch { /* ignore */ }
  if (!usage) {
    ctx.body.innerHTML = emptyState('🔍', '내역을 찾을 수 없어요', '', '<div class="mt-12"><button class="btn primary sm" data-nav="/ledger">내역으로 가기</button></div>');
    return;
  }
  return renderForm(ctx, usage);
}

async function renderForm(ctx, existing) {
  const body = ctx.body;
  const me = ctx.store.me;
  const s = me.settings;
  const b = me.balances;
  const today = todayISO();

  const state = {
    leave_type: existing?.leave_type || 'annual',
    start_date: existing?.start_date || today,
    end_date: existing?.end_date || today,
    kind: existing?.kind || 'day',
    time_slot: existing?.time_slot || 'am',
    allocation_mode: existing?.allocation_mode || 'manual',
    share_calendar: existing ? !!existing.share_calendar : true,
    memo: existing?.memo || '',
    reason: existing?.reason || '',
  };

  body.innerHTML = `
    <form id="usage-form">
      <div class="card">
        <div class="field">
          <label>사용할 휴가 종류</label>
          <div class="choice-grid three choice-stack" id="type-choice">
            ${['annual', 'comp', 'alt'].map((t) => `
              <button type="button" class="choice ${state.leave_type === t ? 'on' : ''}" data-type="${t}">
                ${TYPE_FULL[t]}
                <span class="sub">${days(b.byType[t])}일 남음</span>
              </button>`).join('')}
          </div>
        </div>

        <div class="field">
          <label>차감 방식</label>
          <div class="segment" id="mode-seg">
            <button type="button" data-mode="manual" class="${state.allocation_mode === 'manual' ? 'on' : ''}">직접 선택</button>
            <button type="button" data-mode="auto" class="${state.allocation_mode === 'auto' ? 'on' : ''}">자동 차감 (만료 임박 순)</button>
          </div>
          <div class="hint" id="mode-hint"></div>
        </div>

        <div class="field-row">
          <div class="field">
            <label>시작일</label>
            <input class="input" name="start_date" type="date" value="${state.start_date}" required />
          </div>
          <div class="field">
            <label>종료일</label>
            <input class="input" name="end_date" type="date" value="${state.end_date}" />
          </div>
        </div>

        <div class="field">
          <label>사용 단위</label>
          <div class="choice-grid three" id="kind-choice">
            <button type="button" class="choice ${state.kind === 'quarter' ? 'on' : ''}" data-kind="quarter">반반차<span class="sub">0.25일</span></button>
            <button type="button" class="choice ${state.kind === 'half' ? 'on' : ''}" data-kind="half">반차<span class="sub">0.5일</span></button>
            <button type="button" class="choice ${state.kind === 'day' ? 'on' : ''}" data-kind="day">연차<span class="sub">1일</span></button>
          </div>
        </div>

        <div class="field ${state.kind === 'day' ? 'hide' : ''}" id="slot-field">
          <label>시간대</label>
          <div class="segment" id="slot-seg">
            <button type="button" data-slot="am" class="${state.time_slot === 'am' ? 'on' : ''}">오전</button>
            <button type="button" data-slot="pm" class="${state.time_slot === 'pm' ? 'on' : ''}">오후</button>
          </div>
        </div>

        <div id="preview-box"></div>

        <div class="field mt-16">
          <label>휴가 사유 (선택)</label>
          <input class="input" name="reason" maxlength="80" placeholder="예: 여름휴가, 병원 방문" value="${esc(state.reason)}" />
        </div>
        <div class="field">
          <label>개인 메모 (선택)</label>
          <textarea class="textarea" name="memo" maxlength="300" placeholder="나만 볼 수 있는 메모예요">${esc(state.memo)}</textarea>
          <div class="hint">🔒 개인 메모는 항상 본인에게만 공개됩니다.</div>
        </div>

        <div class="switch-row" style="border-bottom:none">
          <div class="label"><div class="t">친구에게 일정 공개</div><div class="d">끄면 친구 달력에 표시되지 않아요</div></div>
          <button type="button" class="switch ${state.share_calendar ? 'on' : ''}" data-sw="share_calendar"></button>
        </div>

        ${s.exclude_holidays
          ? '<div class="banner info mt-8"><span class="ico">📌</span><div>주말과 공휴일은 자동으로 제외돼요. (설정에서 변경 가능)</div></div>'
          : '<div class="banner warn mt-8"><span class="ico">📌</span><div>주말만 제외되고 공휴일은 포함돼요. (설정에서 변경 가능)</div></div>'}
      </div>

      <div class="btn-group mt-16">
        <button class="btn primary grow" type="submit" id="submit-btn">${existing ? '수정하기' : '휴가 등록하기'}</button>
        <button class="btn ghost" type="button" data-cancel>취소</button>
      </div>
      ${existing ? `<button class="btn danger block mt-8" type="button" id="delete-btn">이 내역 삭제</button>` : ''}
    </form>`;

  const form = qs('#usage-form', body);
  const previewBox = qs('#preview-box', body);
  let lastPreview = null;
  let negativeAck = false;

  function syncUI() {
    body.querySelectorAll('[data-type]').forEach((el) => el.classList.toggle('on', el.dataset.type === state.leave_type));
    body.querySelectorAll('[data-kind]').forEach((el) => el.classList.toggle('on', el.dataset.kind === state.kind));
    body.querySelectorAll('[data-mode]').forEach((el) => el.classList.toggle('on', el.dataset.mode === state.allocation_mode));
    body.querySelectorAll('[data-slot]').forEach((el) => el.classList.toggle('on', el.dataset.slot === state.time_slot));
    qs('#slot-field', body).classList.toggle('hide', state.kind === 'day');
    qs('#mode-hint', body).textContent = state.allocation_mode === 'auto'
      ? '만료일이 가까운 휴가부터 자동으로 차감돼요.'
      : `선택한 ${TYPE_FULL[state.leave_type]}에서 차감돼요.`;
    qsa('#type-choice .choice', body).forEach((el, i) => {
      const t = ['annual', 'comp', 'alt'][i];
      el.classList.toggle('disabled', state.allocation_mode === 'auto');
      el.style.opacity = state.allocation_mode === 'auto' ? '.55' : '1';
      void t;
    });
  }

  let timer = null;
  function schedulePreview() {
    clearTimeout(timer);
    timer = setTimeout(runPreview, 180);
  }

  async function runPreview() {
    if (diffDays(state.start_date, state.end_date) < 0) {
      previewBox.innerHTML = `<div class="banner danger"><span class="ico">⚠️</span><div>종료일이 시작일보다 빠릅니다.</div></div>`;
      return;
    }
    try {
      const res = await api.post('/api/usages/preview', {
        start_date: state.start_date,
        end_date: state.end_date,
        kind: state.kind,
        leave_type: state.leave_type,
        allocation_mode: state.allocation_mode,
      });
      lastPreview = res;
      renderPreview(res);
    } catch (err) {
      previewBox.innerHTML = `<div class="banner danger"><span class="ico">⚠️</span><div>${esc(err.message)}</div></div>`;
    }
  }

  function renderPreview(res) {
    const c = res.computed;
    const p = res.plan;
    if (!c.units) {
      previewBox.innerHTML = `<div class="banner warn"><span class="ico">🌙</span><div><b>${esc(c.empty_reason || '차감되는 휴가가 없어요')}</b><br>
        선택한 기간에는 실제 사용일이 없어서 휴가가 차감되지 않습니다.</div></div>`;
      return;
    }
    const weekendCount = c.weekend_dates.length;
    const holidayCount = c.holiday_dates.length;

    let allocRows = '';
    if (p) {
      if (p.mode === 'auto') {
        allocRows = ['annual', 'comp', 'alt']
          .filter((t) => p.byType[t] > 0)
          .map((t) => `<div class="line"><span class="k">${TYPE_LABEL[t]}에서 차감</span><span class="v">${days(p.byType[t])}일</span></div>`).join('');
      }
      allocRows += `<div class="line"><span class="k">${p.mode === 'auto' ? '' : TYPE_LABEL[state.leave_type] + ' 차감 후 잔여'}</span>
        <span class="v">${days(p.after[state.leave_type] || 0)}일</span></div>`;
    }

    const negWarn = p && p.negative
      ? `<div class="banner danger mt-8"><span class="ico">⚠️</span><div><b>잔여 휴가보다 많이 사용합니다.</b><br>
          ${me.settings.allow_negative ? '마이너스 연차가 허용되어 있어 등록할 수 있어요.' : '설정에서 마이너스 연차를 허용해야 등록할 수 있어요.'}</div></div>`
      : '';

    previewBox.innerHTML = `
      <div class="calc-box mt-8">
        <div class="line"><span class="k">선택한 전체 기간</span><span class="v">${fmtDateW(state.start_date)}${state.end_date !== state.start_date ? ` ~ ${fmtDateW(state.end_date)}` : ''}</span></div>
        ${weekendCount ? `<div class="line"><span class="k">제외된 주말</span><span class="v dim">${weekendCount}일</span></div>` : ''}
        ${holidayCount ? `<div class="line"><span class="k">제외된 공휴일</span><span class="v dim">${holidayCount}일</span></div>` : ''}
        <div class="line"><span class="k">실제 휴가 사용일</span><span class="v">${c.working_dates.length}일</span></div>
        <div class="line total"><span class="k">최종 소진 수량</span><span class="v">${days(c.units)}일</span></div>
      </div>
      ${allocRows ? `<div class="calc-box mt-8">${allocRows}</div>` : ''}
      ${negWarn}`;

    if (p?.negative && me.settings.allow_negative) negativeAck = true;
  }

  body.addEventListener('click', (e) => {
    const t = e.target.closest('[data-type]');
    if (t && state.allocation_mode === 'manual') { state.leave_type = t.dataset.type; syncUI(); schedulePreview(); return; }
    const k = e.target.closest('[data-kind]');
    if (k) { state.kind = k.dataset.kind; syncUI(); schedulePreview(); return; }
    const m = e.target.closest('[data-mode]');
    if (m) { state.allocation_mode = m.dataset.mode; syncUI(); schedulePreview(); return; }
    const sl = e.target.closest('[data-slot]');
    if (sl) { state.time_slot = sl.dataset.slot; syncUI(); return; }
    const sw = e.target.closest('[data-sw]');
    if (sw) {
      state.share_calendar = !state.share_calendar;
      sw.classList.toggle('on', state.share_calendar);
      return;
    }
    if (e.target.closest('[data-cancel]')) {
      ctx.navigate(existing ? '/ledger' : '/', { replace: true });
    }
  });

  form.addEventListener('input', (e) => {
    const name = e.target.name;
    if (name === 'start_date') {
      state.start_date = e.target.value || today;
      if (diffDays(state.start_date, state.end_date) < 0) {
        state.end_date = state.start_date;
        qs('[name="end_date"]', form).value = state.end_date;
      }
      schedulePreview();
    }
    if (name === 'end_date') { state.end_date = e.target.value || state.start_date; schedulePreview(); }
    if (name === 'reason') state.reason = e.target.value;
    if (name === 'memo') state.memo = e.target.value;
  });

  const delBtn = qs('#delete-btn', body);
  if (delBtn) {
    delBtn.addEventListener('click', async () => {
      const ok = await import('../ui.js').then((m) => m.confirmDialog({
        title: '내역을 삭제할까요?',
        message: '삭제하면 잔여 휴가가 자동으로 다시 계산됩니다.',
        confirmLabel: '삭제', danger: true,
      }));
      if (!ok) return;
      try {
        const res = await api.del(`/api/usages/${existing.id}`);
        ctx.store.me.balances = res.balances;
        toast('삭제했어요', 'ok');
        ctx.navigate('/ledger', { replace: true });
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = qs('#submit-btn', body);
    if (lastPreview && !lastPreview.computed.units) {
      toast('실제 사용일이 없어 등록할 수 없어요.', 'err');
      return;
    }
    setBusy(btn, true);
    try {
      const payload = {
        start_date: state.start_date,
        end_date: state.end_date,
        kind: state.kind,
        time_slot: state.kind === 'day' ? null : state.time_slot,
        leave_type: state.leave_type,
        allocation_mode: state.allocation_mode,
        reason: state.reason,
        memo: state.memo,
        share_calendar: state.share_calendar,
        force: negativeAck,
      };
      let res;
      if (existing) res = await api.put(`/api/usages/${existing.id}`, payload);
      else res = await api.post('/api/usages', payload);
      ctx.store.me = await api.get('/api/me');
      toast(existing ? '수정했어요' : `${days(res.computed.units)}일 휴가를 등록했어요`, 'ok');
      ctx.navigate(existing ? '/ledger' : '/', { replace: true });
    } catch (err) {
      if (err.code === 'INSUFFICIENT') {
        toast('잔여 휴가가 부족해요. 설정에서 마이너스 연차를 허용할 수 있어요.', 'err');
      } else if (err.code === 'NO_WORKING_DAYS') {
        toast(err.message || '주말만 선택하면 차감되지 않아요.', 'err');
      } else {
        toast(err.message || '등록에 실패했어요.', 'err');
      }
    } finally {
      setBusy(btn, false);
    }
  });

  syncUI();
  runPreview();
  void weekdayName;
  void KIND_LABEL;
}
