// 내 대시보드
import { api } from '../api.js';
import {
  esc, days, fmtDateW, fmtDate, relDay, TYPE_LABEL, TYPE_ICON, KIND_LABEL, toast, qs, emptyState,
} from '../ui.js';

export async function render(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/dashboard');
    ctx.store.me = await api.get('/api/me');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '대시보드를 불러오지 못했어요', esc(err.message));
    return;
  }
  const me = ctx.store.me;
  const b = data.balances;
  const s = me.settings;
  const typeTotal = b.grantedByType;
  const pct = (t) => {
    const granted = Math.max(1, b.grantedByType[t] || 0);
    return Math.max(0, Math.min(100, Math.round((b.byType[t] / granted) * 100)));
  };

  const balanceNegative = b.total < 0;

  body.innerHTML = `
    <!-- 히어로: 총잔여 -->
    <section class="hero">
      <div class="hero-label">총 남은 휴가</div>
      <div class="hero-value">${days(b.total)}<small>일</small></div>
      <div class="hero-sub">
        ${balanceNegative
          ? '⚠️ 마이너스 상태예요 — 사용 내역을 확인해보세요'
          : b.total >= 10 ? '넉넉하게 남아 있어요 🌴' : b.total >= 5 ? '잘 쓰고 있어요 👌' : '슬슬 아껴야 할 때 🍃'}
      </div>
      <div class="hero-chips">
        <div class="hero-chip"><span class="k">연차</span><b>${days(b.byType.annual)}일</b></div>
        <div class="hero-chip"><span class="k">보상휴가</span><b>${days(b.byType.comp)}일</b></div>
        <div class="hero-chip"><span class="k">대체휴가</span><b>${days(b.byType.alt)}일</b></div>
      </div>
    </section>

    ${b.expiringSoon.length ? `
      <div class="banner warn mt-12"><span class="ico">⏳</span>
        <div><b>곧 만료되는 휴가가 있어요</b><br>
        ${b.expiringSoon.slice(0, 2).map((g) =>
          `${esc(TYPE_LABEL[g.leave_type])} ${days(g.available_units)}일 → ${fmtDate(g.expires_on)} 만료`).join(' · ')}
        </div>
      </div>` : ''}

    ${data.together?.length ? `
      <div class="banner together mt-12"><span class="ico">💞</span>
        <div><b>함께 쉬는 날이 있어요!</b><br>
        ${data.together.slice(0, 2).map((t) => `${esc(t.nickname)}님과 ${fmtDate(t.dates[0])}`).join(' · ')}
        </div>
      </div>` : ''}

    <!-- 종류별 잔여 카드 -->
    <section class="section">
      <div class="section-head"><h2>휴가 종류별 잔여</h2></div>
      <div class="type-grid">
        <div class="type-card annual">
          <div class="k">연차</div>
          <div class="v">${days(b.byType.annual)}일</div>
          <div class="bar"><i style="width:${pct('annual')}%"></i></div>
        </div>
        <div class="type-card comp">
          <div class="k">보상휴가</div>
          <div class="v">${days(b.byType.comp)}일</div>
          <div class="bar"><i style="width:${pct('comp')}%"></i></div>
        </div>
        <div class="type-card alt">
          <div class="k">대체휴가</div>
          <div class="v">${days(b.byType.alt)}일</div>
          <div class="bar"><i style="width:${pct('alt')}%"></i></div>
        </div>
      </div>
      ${b.expiredTotal > 0 ? `<p class="tiny dim mt-8">소멸된 휴가 ${days(b.expiredTotal)}일 (만료 기준: ${
        s.expiry_mode === 'year_end' ? '매년 12월 31일' : s.expiry_mode === 'none' ? '만료 없음' : '발생일 +1년'})</p>` : ''}
    </section>

    <!-- 올해 요약 + 다음 지급 -->
    <section class="section">
      <div class="card">
        <div class="row between mb-12">
          <h3 style="font-size:15px">올해 요약</h3>
          <span class="badge gray">${data.today.slice(0, 4)}년</span>
        </div>
        <div class="row" style="gap:20px">
          <div class="grow">
            <div class="tiny dim">지급된 연차</div>
            <div class="bold" style="font-size:19px">${days(b.grantedThisYearAnnual)}일</div>
          </div>
          <div class="grow">
            <div class="tiny dim">사용한 휴가</div>
            <div class="bold" style="font-size:19px">${days(b.usedThisYear)}일</div>
          </div>
        </div>
        <div class="progress mt-12"><i style="width:${Math.min(100, b.grantedThisYearAnnual ? Math.round((b.usedThisYear / b.grantedThisYearAnnual) * 100) : 0)}%; background:var(--primary)"></i></div>
        <div class="tiny dim mt-8">지급 대비 사용률 ${b.grantedThisYearAnnual ? Math.round((b.usedThisYear / b.grantedThisYearAnnual) * 100) : 0}%</div>
        ${data.next_accrual ? `
          <div class="divider"></div>
          <div class="row between">
            <div>
              <div class="tiny dim">다음 연차 지급일</div>
              <div class="bold">${fmtDateW(data.next_accrual.date)} <span class="dim tiny">(${relDay(data.next_accrual.date)})</span></div>
            </div>
            <span class="badge annual">${data.next_accrual.label}</span>
          </div>` : ''}
      </div>
    </section>

    <!-- 다음 휴가 -->
    <section class="section">
      <div class="section-head"><h2>다음 휴가 일정</h2><button class="link-btn" data-nav="/calendar">달력 보기</button></div>
      <div class="card">
        ${data.next_vacation ? `
          <div class="row">
            <div class="lead badge ${data.next_vacation.leave_type}" style="width:46px;height:46px;border-radius:13px;font-size:20px;display:grid;place-items:center">${TYPE_ICON[data.next_vacation.leave_type] || '🏖️'}</div>
            <div class="grow">
              <div class="bold">${fmtDate(data.next_vacation.start_date, true)}${data.next_vacation.end_date !== data.next_vacation.start_date ? ` ~ ${fmtDate(data.next_vacation.end_date)}` : ''}</div>
              <div class="tiny dim">${esc(data.next_vacation.reason || '사유 없음')} · ${days(data.next_vacation.units)}일 · ${relDay(data.next_vacation.start_date)}</div>
            </div>
            <span class="badge ${data.next_vacation.leave_type}">${TYPE_LABEL[data.next_vacation.leave_type]}</span>
          </div>` : emptyState('🗓️', '예정된 휴가가 없어요', '휴가를 등록하면 여기에 표시돼요.', '<div class="mt-12"><button class="btn soft sm" data-nav="/usage/new">휴가 등록하기</button></div>')}
      </div>
    </section>

    <!-- 곧 만료되는 휴가 -->
    ${b.expiringSoon.length ? `
    <section class="section">
      <div class="section-head"><h2>곧 만료되는 휴가</h2></div>
      <div class="card flush">
        <div class="list">
          ${b.expiringSoon.map((g) => `
            <div class="list-item">
              <span class="lead ${g.leave_type}">${TYPE_ICON[g.leave_type]}</span>
              <div class="body">
                <div class="t">${esc(TYPE_LABEL[g.leave_type])} <span class="badge warn">${relDay(g.expires_on)} 만료</span></div>
                <div class="d">${fmtDate(g.expires_on, true)}까지 · ${esc(g.reason || '')}</div>
              </div>
              <div class="amount">${days(g.available_units)}일</div>
            </div>`).join('')}
        </div>
      </div>
    </section>` : ''}

    <!-- 최근 내역 -->
    <section class="section">
      <div class="section-head"><h2>최근 발생·사용 내역</h2><button class="link-btn" data-nav="/ledger">전체 보기</button></div>
      <div class="card flush">
        ${data.recent.length ? `<div class="list">
          ${data.recent.map((r) => `
            <div class="list-item">
              <span class="lead ${r.leave_type}">${r.kind === 'usage' ? '🏖️' : TYPE_ICON[r.leave_type]}</span>
              <div class="body">
                <div class="t">${r.kind === 'usage' ? '휴가 사용' : '휴가 발생'}
                  <span class="badge ${r.leave_type}">${TYPE_LABEL[r.leave_type]}</span></div>
                <div class="d">${fmtDate(r.date)} · ${esc(r.reason || '')}</div>
              </div>
              <div class="amount ${r.units > 0 ? 'plus' : 'minus'}">${r.units > 0 ? '+' : ''}${days(r.units)}</div>
            </div>`).join('')}
        </div>` : emptyState('📭', '아직 내역이 없어요', '휴가를 등록하면 여기에 기록돼요.')}
      </div>
    </section>

    <!-- 친구들의 다음 휴가 -->
    <section class="section">
      <div class="section-head"><h2>친구들의 다음 휴가</h2><button class="link-btn" data-nav="/friends/compare">비교하기</button></div>
      <div class="card flush">
        ${data.friend_next.length ? `<div class="list">
          ${data.friend_next.map((f) => `
            <div class="list-item" data-friend-row="${f.id}" style="cursor:pointer">
              <span class="lead" style="background:#fff4ec">${esc(f.avatar || '🙂')}</span>
              <div class="body">
                <div class="t">${esc(f.nickname)}
                  ${f.total == null ? '<span class="badge gray">잔여 비공개</span>' : `<span class="badge friend">${days(f.total)}일 남음</span>`}</div>
                <div class="d">${f.next_vacation
                  ? `${fmtDate(f.next_vacation.start_date, true)} · ${relDay(f.next_vacation.start_date)}`
                  : '공개된 다음 휴가가 없어요'}</div>
              </div>
              <span class="dim">›</span>
            </div>`).join('')}
        </div>` : emptyState('👋', '아직 친구가 없어요', '친구를 초대하면 서로의 휴가를 볼 수 있어요.',
          '<div class="mt-12"><button class="btn primary sm" data-nav="/invite">친구 초대하기</button></div>')}
      </div>
    </section>

    <div class="mt-16 center">
      <button class="btn ghost sm" data-nav="/settings">⚙️ 개인정보 및 알림 설정</button>
    </div>
  `;

  body.addEventListener('click', (e) => {
    const row = e.target.closest('[data-friend-row]');
    if (row) ctx.navigate('/friends/compare');
  });
}
