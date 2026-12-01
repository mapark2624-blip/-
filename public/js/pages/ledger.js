// 연차 발생 및 사용 내역
import { api } from '../api.js';
import {
  esc, days, fmtDate, TYPE_LABEL, TYPE_ICON, KIND_LABEL, toast, qs, emptyState, confirmDialog,
} from '../ui.js';

const SOURCE_LABEL = {
  auto: '자동 지급',
  manual: '직접 등록',
  change: '지급 방식 변경',
  setup: '초기 설정',
  usage: '사용',
};

export async function render(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/ledger');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '내역을 불러오지 못했어요', esc(err.message));
    return;
  }

  const entries = data.entries;
  const groups = new Map();
  for (const e of entries) {
    const key = e.date.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }

  const totalGrant = entries.filter((e) => e.kind === 'grant').reduce((s, e) => s + e.units, 0);
  const totalUse = entries.filter((e) => e.kind === 'usage').reduce((s, e) => s + Math.abs(e.units), 0);

  body.innerHTML = `
    <div class="card mb-12">
      <div class="row" style="gap:16px">
        <div class="grow"><div class="tiny dim">총 발생</div><div class="bold" style="font-size:18px">${days(totalGrant)}일</div></div>
        <div class="grow"><div class="tiny dim">총 사용</div><div class="bold" style="font-size:18px">${days(totalUse)}일</div></div>
        <div class="grow"><div class="tiny dim">잔여</div><div class="bold" style="font-size:18px;color:var(--primary)">${days(totalGrant - totalUse)}일</div></div>
      </div>
    </div>

    ${entries.length ? [...groups.entries()].map(([month, list]) => `
      <div class="tl-month">${month.slice(0, 4)}년 ${Number(month.slice(5))}월</div>
      <div class="card flush">
        <div class="list">
          ${list.map((e) => entryRow(e)).join('')}
        </div>
      </div>`).join('') : `<div class="card">${emptyState('📭', '아직 내역이 없어요', '휴가를 등록하면 여기에 기록돼요.')}</div>`}
  `;

  body.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      const { kind, id } = editBtn.dataset;
      if (kind === 'usage') ctx.navigate(`/usage/${id}/edit`);
      else openGrantEdit(ctx, Number(id), editBtn);
      return;
    }
    const delBtn = e.target.closest('[data-del]');
    if (delBtn) {
      const { kind, id, auto } = delBtn.dataset;
      const isAuto = auto === '1';
      const ok = await confirmDialog({
        title: isAuto ? '자동 지급 내역을 삭제할까요?' : '내역을 삭제할까요?',
        message: isAuto
          ? '자동 지급 내역을 삭제하면 <b>향후 자동 지급 계산에 영향을 줄 수 있어요.</b><br>그래도 삭제하시겠어요?'
          : '삭제하면 이후 잔여 휴가가 자동으로 다시 계산됩니다.',
        confirmLabel: '삭제',
        danger: true,
      });
      if (!ok) return;
      try {
        let res;
        if (kind === 'usage') res = await api.del(`/api/usages/${id}`);
        else res = await api.del(`/api/grants/${id}${isAuto ? '?confirm_auto=1' : ''}`);
        ctx.store.me = await api.get('/api/me');
        toast('삭제했어요. 잔여를 다시 계산했습니다.', 'ok');
        ctx.render();
        void res;
      } catch (err) {
        toast(err.message || '삭제에 실패했어요.', 'err');
      }
    }
  });
}

function entryRow(e) {
  const isGrant = e.kind === 'grant';
  const icon = isGrant ? TYPE_ICON[e.leave_type] : '🏖️';
  const title = isGrant ? '휴가 발생' : '휴가 사용';
  const src = SOURCE_LABEL[e.source] || e.source;
  const extra = !isGrant && e.kind_detail ? ` · ${KIND_LABEL[e.kind_detail] || ''}` : '';
  return `
    <div class="list-item">
      <span class="lead ${e.leave_type}">${icon}</span>
      <div class="body">
        <div class="t">${title} <span class="badge ${e.leave_type}">${TYPE_LABEL[e.leave_type]}</span>
          ${e.is_summary ? '<span class="badge gray">요약</span>' : ''}
          <span class="badge gray">${esc(src)}</span></div>
        <div class="d">${fmtDate(e.date)}${extra}${e.reason ? ` · ${esc(e.reason)}` : ''}${e.expires_on ? ` · ${fmtDate(e.expires_on)} 만료` : ''}</div>
        ${e.memo ? `<div class="d" style="color:var(--comp)">🔒 ${esc(e.memo)}</div>` : ''}
        <div class="d">잔여 ${days(e.balance_after)}일</div>
      </div>
      <div style="text-align:right;flex-shrink:0">
        <div class="amount ${e.units > 0 ? 'plus' : 'minus'}" style="margin-bottom:6px">${e.units > 0 ? '+' : ''}${days(e.units)}</div>
        <div class="row" style="gap:4px;justify-content:flex-end">
          <button class="btn xs ghost" data-edit data-kind="${e.kind}" data-id="${e.id}">수정</button>
          <button class="btn xs danger" data-del data-kind="${e.kind}" data-id="${e.id}" data-auto="${e.source === 'auto' ? '1' : '0'}">삭제</button>
        </div>
      </div>
    </div>`;
}

async function openGrantEdit(ctx, id, trigger) {
  const res = await api.get('/api/grants');
  const g = res.grants.find((x) => x.id === id);
  if (!g) { toast('내역을 찾을 수 없어요.', 'err'); return; }
  const isAuto = g.source === 'auto';
  const { modal } = await import('../ui.js');
  modal({
    title: isAuto ? '자동 지급 내역 수정' : '발생 내역 수정',
    body: `
      ${isAuto ? '<div class="banner warn mb-12"><span class="ico">⚠️</span><div>자동 지급 내역을 수정하면 향후 자동 지급 계산에 영향을 줄 수 있어요.</div></div>' : ''}
      <div class="field">
        <label>발생 날짜</label>
        <input class="input" name="basis_date" type="date" value="${g.basis_date}" />
      </div>
      <div class="field">
        <label>발생 수량</label>
        <div class="input-suffix"><input class="input" name="amount_days" type="number" step="0.25" min="0.25" value="${days(g.amount_units)}" /><span class="suffix">일</span></div>
      </div>
      <div class="field">
        <label>사유</label>
        <input class="input" name="reason" value="${esc(g.reason || '')}" maxlength="80" />
      </div>
      <div class="field">
        <label>만료일</label>
        <input class="input" name="expires_on" type="date" value="${g.expires_on || ''}" />
      </div>
      <div class="field" style="margin-bottom:0">
        <label>개인 메모</label>
        <textarea class="textarea" name="memo" maxlength="300">${esc(g.memo || '')}</textarea>
      </div>`,
    actions: [
      { label: '취소', kind: 'ghost' },
      {
        label: '저장',
        kind: 'primary',
        onClick: async (close, root) => {
          const fd = new FormData(root.querySelector('.modal-body'));
          try {
            await api.put(`/api/grants/${id}`, {
              basis_date: fd.get('basis_date'),
              amount_days: Number(fd.get('amount_days')),
              reason: fd.get('reason'),
              expires_on: fd.get('expires_on') || null,
              memo: fd.get('memo'),
              leave_type: g.leave_type,
              confirm_auto: isAuto || undefined,
            });
            ctx.store.me = await api.get('/api/me');
            toast('수정했어요. 잔여를 다시 계산했습니다.', 'ok');
            ctx.render();
            return true;
          } catch (err) {
            toast(err.message || '수정에 실패했어요.', 'err');
            return false;
          }
        },
      },
    ],
  });
  void trigger;
}
