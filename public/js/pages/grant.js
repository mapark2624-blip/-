// 보상휴가 / 대체휴가 / 연차 직접 조정
import { api } from '../api.js';
import {
  esc, days, TYPE_FULL, toast, setBusy, qs, qsa, todayISO, emptyState,
} from '../ui.js';

const META = {
  comp: {
    title: '초과근무 보상휴가',
    icon: '🌙',
    workLabel: '초과근무 날짜',
    hoursLabel: '초과근무 시간',
    desc: '초과근무로 받은 보상휴가를 직접 등록해요. 0.25일 단위로 입력할 수 있어요.',
    placeholder: '예: 야근 4시간 → 0.5일',
  },
  alt: {
    title: '주말근무 대체휴가',
    icon: '🌿',
    workLabel: '주말근무 날짜',
    hoursLabel: '근무 시간',
    desc: '주말근무로 받은 대체휴가를 직접 등록해요. 0.25일 단위로 입력할 수 있어요.',
    placeholder: '예: 토요일 8시간 → 1일',
  },
};

export async function render(ctx) {
  const type = ctx.type;
  const meta = META[type];
  const body = ctx.body;
  const me = ctx.store.me;
  const today = todayISO();
  const current = me.balances.byType[type];

  body.innerHTML = `
    <form id="grant-form" class="page narrow" style="padding:0">
      <div class="card">
        <div class="row mb-12">
          <span style="font-size:28px">${meta.icon}</span>
          <div class="grow">
            <div class="bold" style="font-size:16px">${esc(meta.title)}</div>
            <div class="tiny dim">현재 잔여 ${days(current)}일</div>
          </div>
          <span class="badge ${type}">${TYPE_FULL[type]}</span>
        </div>
        <p class="small muted" style="margin:0 0 16px">${esc(meta.desc)}</p>

        <div class="field-row">
          <div class="field">
            <label>${esc(meta.workLabel)}</label>
            <input class="input" name="work_date" type="date" value="${today}" max="${today}" required />
          </div>
          <div class="field">
            <label>${esc(meta.hoursLabel)}</label>
            <div class="input-suffix">
              <input class="input" name="work_hours" type="number" step="0.5" min="0" max="24" value="4" />
              <span class="suffix">시간</span>
            </div>
          </div>
        </div>

        <div class="field">
          <label>발생 수량</label>
          <div class="choice-grid" id="amount-choice">
            ${[0.25, 0.5, 1, 2].map((v) => `<button type="button" class="choice ${v === 1 ? 'on' : ''}" data-amount="${v}">
              ${v}일<span class="sub">${v === 0.25 ? '반반차' : v === 0.5 ? '반차' : v === 1 ? '하루' : '이틀'}</span></button>`).join('')}
          </div>
          <div class="input-suffix mt-8">
            <input class="input" name="amount_days" type="number" step="0.25" min="0.25" value="1" required />
            <span class="suffix">일</span>
          </div>
          <div class="hint">${esc(meta.placeholder)} · 0.25일 단위 입력</div>
        </div>

        <div class="field">
          <label>발생 사유</label>
          <input class="input" name="reason" maxlength="80" placeholder="예: 분기 마감 야근" required />
        </div>

        <div class="field">
          <label>만료일</label>
          <input class="input" name="expires_on" type="date" />
          <div class="hint">비워두면 설정된 만료 기준(${
            me.settings.expiry_mode === 'year_end' ? '매년 12월 31일'
              : me.settings.expiry_mode === 'none' ? '만료 없음' : '발생일 +1년'})이 적용돼요.</div>
        </div>

        <div class="field" style="margin-bottom:0">
          <label>개인 메모 (선택)</label>
          <textarea class="textarea" name="memo" maxlength="300" placeholder="나만 볼 수 있는 메모">${''}</textarea>
          <div class="hint">🔒 개인 메모는 친구에게 공개되지 않아요.</div>
        </div>
      </div>

      <div class="banner info mt-12"><span class="ico">💡</span>
        <div>등록한 휴가는 ${esc(TYPE_FULL[type])} 잔여에 바로 더해지고, 사용 시 만료가 가까운 것부터 차감돼요.</div></div>

      <div class="btn-group mt-16">
        <button class="btn primary grow" type="submit" id="grant-submit">등록하기</button>
        <button class="btn ghost" type="button" data-nav="/">취소</button>
      </div>
    </form>

    <section class="section">
      <div class="section-head"><h2>등록된 ${esc(TYPE_FULL[type])}</h2></div>
      <div class="card flush" id="grant-list">${'<div class="center" style="padding:20px"><div class="spinner"></div></div>'}</div>
    </section>`;

  const form = qs('#grant-form', body);

  body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-amount]');
    if (btn) {
      qsa('#amount-choice .choice', body).forEach((el) => el.classList.toggle('on', el === btn));
      qs('[name="amount_days"]', form).value = btn.dataset.amount;
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const submit = qs('#grant-submit', body);
    setBusy(submit, true);
    try {
      const amount = Number(fd.get('amount_days'));
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('발생 수량을 입력해주세요.');
      if (Math.round(amount * 4) !== amount * 4) throw new Error('0.25일 단위로 입력해주세요.');
      await api.post('/api/grants', {
        leave_type: type,
        basis_date: fd.get('work_date'),
        work_date: fd.get('work_date'),
        work_hours: fd.get('work_hours'),
        amount_days: amount,
        reason: String(fd.get('reason') || '').trim(),
        expires_on: fd.get('expires_on') || null,
        memo: fd.get('memo') || '',
      });
      ctx.store.me = await api.get('/api/me');
      toast(`${days(amount * 4)}일 ${TYPE_FULL[type]}를 등록했어요`, 'ok');
      ctx.navigate('/accrual', { replace: true });
    } catch (err) {
      toast(err.message || '등록에 실패했어요.', 'err');
    } finally {
      setBusy(submit, false);
    }
  });

  loadList(ctx, type);
}

async function loadList(ctx, type) {
  const box = qs('#grant-list', ctx.body);
  if (!box) return;
  try {
    const res = await api.get('/api/grants');
    const rows = res.grants.filter((g) => g.leave_type === type);
    if (!rows.length) {
      box.innerHTML = emptyState('📭', '아직 등록된 내역이 없어요', '위에서 첫 발생 내역을 등록해보세요.');
      return;
    }
    box.innerHTML = `<div class="list">${rows.slice().reverse().map((g) => `
      <div class="list-item">
        <span class="lead ${type}">${META[type].icon}</span>
        <div class="body">
          <div class="t">${days(g.amount_units)}일 발생
            ${g.expires_on && g.expires_on < todayISO() ? '<span class="badge danger">만료</span>' : ''}
          </div>
          <div class="d">${g.basis_date}${g.work_hours ? ` · ${g.work_hours}시간` : ''} · ${esc(g.reason || '')}</div>
        </div>
        <div class="amount">${days(g.available_units)}일 남음</div>
      </div>`).join('')}</div>`;
  } catch {
    box.innerHTML = emptyState('⚠️', '내역을 불러오지 못했어요');
  }
}

/* ---------------- 연차 직접 조정 ---------------- */
export async function renderAnnual(ctx) {
  const body = ctx.body;
  const me = ctx.store.me;
  const today = todayISO();
  const annual = me.balances.byType.annual;

  body.innerHTML = `
    <form id="adj-form" class="page narrow" style="padding:0">
      <div class="card">
        <div class="row mb-12">
          <span style="font-size:28px">🌤️</span>
          <div class="grow">
            <div class="bold" style="font-size:16px">연차 직접 조정</div>
            <div class="tiny dim">현재 연차 잔여 ${days(annual)}일</div>
          </div>
          <span class="badge annual">연차</span>
        </div>
        <p class="small muted" style="margin:0 0 16px">
          자동 지급 외에 연차를 추가하거나 차감할 때 사용해요. (예: 회사 추가 부여, 착오 정정)
        </p>

        <div class="segment mb-12" id="adj-sign">
          <button type="button" class="on" data-sign="plus">추가 지급 (+)</button>
          <button type="button" data-sign="minus">차감 (−)</button>
        </div>

        <div class="field">
          <label>조정 날짜</label>
          <input class="input" name="basis_date" type="date" value="${today}" required />
        </div>

        <div class="field">
          <label>조정 수량</label>
          <div class="input-suffix">
            <input class="input" name="amount_days" type="number" step="0.25" min="0.25" value="1" required />
            <span class="suffix">일</span>
          </div>
          <div class="hint">0.25일 단위로 입력할 수 있어요.</div>
        </div>

        <div class="field">
          <label>사유</label>
          <input class="input" name="reason" maxlength="80" placeholder="예: 근속 추가 부여, 착오 정정" required />
        </div>

        <div class="field">
          <label>만료일 (선택)</label>
          <input class="input" name="expires_on" type="date" />
        </div>

        <div class="field" style="margin-bottom:0">
          <label>개인 메모 (선택)</label>
          <textarea class="textarea" name="memo" maxlength="300"></textarea>
        </div>

        <div class="calc-box mt-12" id="expect-box"></div>
      </div>

      <div class="btn-group mt-16">
        <button class="btn primary grow" type="submit" id="adj-submit">조정 적용하기</button>
        <button class="btn ghost" type="button" data-nav="/accrual">취소</button>
      </div>
    </form>`;

  const form = qs('#adj-form', body);
  let sign = 'plus';

  function refresh() {
    const amount = Number(qs('[name="amount_days"]', form).value || 0);
    const delta = sign === 'plus' ? amount : -amount;
    const after = annual + delta * 4;
    qs('#expect-box', body).innerHTML = `
      <div class="line"><span class="k">현재 잔여</span><span class="v">${days(annual)}일</span></div>
      <div class="line"><span class="k">조정 수량</span><span class="v">${delta > 0 ? '+' : ''}${delta || 0}일</span></div>
      <div class="line total"><span class="k">조정 후 예상 잔여</span><span class="v" style="${after < 0 ? 'color:var(--danger)' : ''}">${days(after)}일</span></div>
      ${after < 0 && !me.settings.allow_negative ? '<div class="banner danger mt-8"><span class="ico">⚠️</span><div>마이너스 연차가 허용되지 않아 적용할 수 없어요.</div></div>' : ''}`;
  }

  body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sign]');
    if (b) {
      sign = b.dataset.sign;
      qsa('#adj-sign button', body).forEach((el) => el.classList.toggle('on', el === b));
      refresh();
    }
  });
  form.addEventListener('input', refresh);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const btn = qs('#adj-submit', body);
    setBusy(btn, true);
    try {
      const amount = Number(fd.get('amount_days'));
      const signed = sign === 'plus' ? amount : -amount;
      await api.post('/api/grants/annual-adjust', {
        basis_date: fd.get('basis_date'),
        amount_days: signed,
        reason: String(fd.get('reason') || '').trim(),
        expires_on: fd.get('expires_on') || null,
        memo: fd.get('memo') || '',
      });
      ctx.store.me = await api.get('/api/me');
      toast(`연차를 ${signed > 0 ? '추가' : '차감'}했어요`, 'ok');
      ctx.navigate('/ledger', { replace: true });
    } catch (err) {
      toast(err.message || '조정에 실패했어요.', 'err');
    } finally {
      setBusy(btn, false);
    }
  });

  refresh();
}
