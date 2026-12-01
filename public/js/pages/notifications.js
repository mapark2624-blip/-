// 알림함
import { api } from '../api.js';
import { esc, fmtDate, emptyState, toast, qs } from '../ui.js';

const ICONS = {
  accrual_monthly: '🌤️',
  accrual_yearly: '🎉',
  accrual_change: '🔀',
  expiry_soon: '⏳',
  friend_request: '📨',
  friend_accepted: '🤝',
  friend_schedule: '🗓️',
  friend_same_day: '💞',
};

export async function render(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/notifications');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '알림을 불러오지 못했어요', esc(err.message));
    return;
  }

  body.innerHTML = `
    <div class="row between mb-12">
      <span class="small dim">안 읽은 알림 ${data.unread}개</span>
      ${data.notifications.length ? '<button class="btn xs ghost" id="read-all">모두 읽음</button>' : ''}
    </div>
    ${data.notifications.length ? `<div class="card flush">
      <div class="list">
        ${data.notifications.map((n) => `
          <div class="list-item" style="${n.read_at ? '' : 'background:var(--primary-soft)'}">
            <span class="lead">${ICONS[n.type] || '🔔'}</span>
            <div class="body">
              <div class="t">${esc(n.title)}</div>
              <div class="d">${esc(n.body || '')}</div>
              <div class="d">${fmtDate(n.created_at.slice(0, 10), true)}</div>
            </div>
            ${n.read_at ? '' : '<span class="badge danger">NEW</span>'}
          </div>`).join('')}
      </div>
    </div>` : `<div class="card">${emptyState('🔔', '알림이 없어요', '연차 지급, 친구 요청, 만료 임박 등을 알려드려요.')}</div>`}

    <div class="mt-16">
      <button class="btn ghost block" data-nav="/settings">⚙️ 알림 종류별 설정</button>
    </div>`;

  const btn = qs('#read-all', body);
  if (btn) {
    btn.addEventListener('click', async () => {
      try {
        await api.post('/api/notifications/read-all');
        ctx.store.me = await api.get('/api/me');
        toast('모두 읽음 처리했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
    });
  }
}
