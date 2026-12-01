// 친구 관리 / 비교 / 공유 달력 / 공유 범위
import { api } from '../api.js';
import {
  esc, days, fmtDate, fmtDateW, TYPE_LABEL, toast, qs, qsa, emptyState, confirmDialog,
  todayISO, weekdayOf, setBusy, modal,
} from '../ui.js';

/* ============================ 친구 관리 ============================ */
export async function renderManage(ctx) {
  const body = ctx.body;
  let data;
  let reqs;
  try {
    [data, reqs] = await Promise.all([api.get('/api/friends'), api.get('/api/requests')]);
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '친구 정보를 불러오지 못했어요', esc(err.message));
    return;
  }

  const friends = data.friends;
  const pendingReceived = reqs.received;

  body.innerHTML = `
    ${pendingReceived.length ? `
      <div class="card mb-12" style="border-color:#d8e2ff;background:var(--primary-soft)">
        <div class="row mb-8"><span style="font-size:20px">📨</span><b>받은 친구 요청 ${pendingReceived.length}건</b></div>
        <div class="stack tight">
          ${pendingReceived.map((r) => `
            <div class="row">
              <span style="font-size:20px">${esc(r.avatar || '🙂')}</span>
              <span class="grow bold small">${esc(r.nickname)}</span>
              <button class="btn xs primary" data-accept="${r.id}">수락</button>
              <button class="btn xs ghost" data-decline="${r.id}">거절</button>
            </div>`).join('')}
        </div>
      </div>` : ''}

    <div class="btn-group mb-12">
      <button class="btn primary grow" data-nav="/invite">💌 친구 초대</button>
      <button class="btn ghost" data-nav="/invite-code">코드 입력</button>
      <button class="btn ghost" data-nav="/requests">요청함</button>
    </div>

    <section class="section">
      <div class="section-head"><h2>내 친구 ${friends.length}명</h2>
        <button class="link-btn" data-nav="/friends/compare">비교하기</button></div>
      ${friends.length ? `<div class="friend-grid">
        ${friends.map((f) => friendCard(f)).join('')}
      </div>` : `<div class="card">${emptyState('👋', '아직 친구가 없어요', '초대 링크나 6자리 코드로 친구를 연결해보세요.',
        '<div class="mt-12"><button class="btn primary sm" data-nav="/invite">친구 초대하기</button></div>')}</div>`}
    </section>

    ${data.blocked.length ? `
      <section class="section">
        <div class="section-head"><h2>차단한 사용자</h2></div>
        <div class="card flush">
          <div class="list">
            ${data.blocked.map((b) => `
              <div class="list-item">
                <span class="lead">${esc(b.avatar || '🙂')}</span>
                <div class="body"><div class="t">${esc(b.nickname)}</div><div class="d">차단됨 · 초대와 정보 조회 불가</div></div>
                <button class="btn xs ghost" data-unblock="${b.id}">차단 해제</button>
              </div>`).join('')}
          </div>
        </div>
      </section>` : ''}

    <div class="banner info mt-16"><span class="ico">🔒</span>
      <div>친구는 내가 <b>공개한 정보만</b> 볼 수 있어요. 친구별 공유 범위는 카드의 ‘공유 설정’에서 바꿀 수 있습니다.
      개인 메모는 항상 나만 볼 수 있어요.</div></div>`;

  body.addEventListener('click', async (e) => {
    const acc = e.target.closest('[data-accept]');
    if (acc) {
      setBusy(acc, true);
      try {
        await api.post(`/api/requests/${acc.dataset.accept}/accept`);
        ctx.store.me = await api.get('/api/me');
        toast('친구가 되었어요!', 'ok');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); setBusy(acc, false); }
      return;
    }
    const dec = e.target.closest('[data-decline]');
    if (dec) {
      try {
        await api.post(`/api/requests/${dec.dataset.decline}/decline`);
        toast('거절했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
      return;
    }
    const un = e.target.closest('[data-unblock]');
    if (un) {
      try {
        await api.del(`/api/blocks/${un.dataset.unblock}`);
        toast('차단을 해제했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
      return;
    }
    const share = e.target.closest('[data-share]');
    if (share) { ctx.navigate(`/friends/${share.dataset.share}/share`); return; }

    const unfriend = e.target.closest('[data-unfriend]');
    if (unfriend) {
      const ok = await confirmDialog({
        title: '친구 연결을 해제할까요?',
        message: '연결을 해제하면 <b>양쪽 모두</b> 상대방의 연차와 휴가 일정을 볼 수 없게 됩니다.',
        confirmLabel: '연결 해제', danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/friends/${unfriend.dataset.unfriend}`);
        toast('친구 연결을 해제했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
      return;
    }
    const blockBtn = e.target.closest('[data-block]');
    if (blockBtn) {
      const ok = await confirmDialog({
        title: '사용자를 차단할까요?',
        message: '차단하면 상대방은 다시 초대할 수 없고 내 정보를 조회할 수 없습니다.',
        confirmLabel: '차단', danger: true,
      });
      if (!ok) return;
      try {
        await api.post(`/api/friends/${blockBtn.dataset.block}/block`);
        toast('차단했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
    }
  });
}

function friendCard(f) {
  const hideIf = (v, empty = '비공개') => (v === null || v === undefined
    ? `<span class="dim">${empty}</span>` : v);
  return `
    <div class="card friend-card">
      <div class="head">
        <div class="av">${esc(f.avatar || '🙂')}</div>
        <div class="grow">
          <div class="nm">${esc(f.nickname)}</div>
          <div class="sb">${f.together_dates?.length ? `💞 함께 쉬는 날 ${f.together_dates.length}일` : '공개된 일정 없음'}</div>
        </div>
        <button class="btn xs ghost" data-share="${f.id}">공유 설정</button>
      </div>
      <div class="stats">
        <div class="stat"><div class="k">총잔여</div><div class="v ${f.total == null ? 'hidden-val' : ''}">${
          f.total == null ? '비공개' : `${days(f.total)}일`}</div></div>
        <div class="stat"><div class="k">올해 사용</div><div class="v ${f.used_this_year == null ? 'hidden-val' : ''}">${
          f.used_this_year == null ? '비공개' : `${days(f.used_this_year)}일`}</div></div>
        <div class="stat"><div class="k">다음 휴가</div><div class="v ${f.next_vacation ? '' : 'hidden-val'}" style="font-size:13px">${
          f.next_vacation ? fmtDate(f.next_vacation.start_date) : (f.share.show_next_vacation ? '없음' : '비공개')}</div></div>
      </div>
      ${f.byType ? `<div class="row mt-12" style="gap:6px;flex-wrap:wrap">
        <span class="badge annual">연차 ${days(f.byType.annual)}일</span>
        <span class="badge comp">보상 ${days(f.byType.comp)}일</span>
        <span class="badge alt">대체 ${days(f.byType.alt)}일</span>
      </div>` : ''}
      <div class="divider"></div>
      <div class="row between">
        <button class="btn xs ghost" data-share="${f.id}">🔒 공유 범위</button>
        <div class="row" style="gap:4px">
          <button class="btn xs danger" data-unfriend="${f.id}">연결 해제</button>
          <button class="btn xs ghost" data-block="${f.id}">차단</button>
        </div>
      </div>
      ${hideIf(null, '')}
    </div>`;
}

/* ============================ 친구 연차 비교 ============================ */
export async function renderCompare(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/friends');
    ctx.store.me = await api.get('/api/me');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '불러오지 못했어요', esc(err.message));
    return;
  }
  const me = ctx.store.me;
  const b = me.balances;
  const friends = data.friends;
  const bd = b.byType;

  body.innerHTML = `
    <div class="card mb-12">
      <div class="row mb-12">
        <span style="font-size:24px">${esc(me.user.avatar)}</span>
        <div class="grow"><div class="bold">나 (${esc(me.user.nickname)})</div>
          <div class="tiny dim">나의 모든 정보는 나에게만 전체 공개돼요</div></div>
      </div>
      <div class="type-grid">
        <div class="type-card annual"><div class="k">연차</div><div class="v">${days(bd.annual)}일</div></div>
        <div class="type-card comp"><div class="k">보상휴가</div><div class="v">${days(bd.comp)}일</div></div>
        <div class="type-card alt"><div class="k">대체휴가</div><div class="v">${days(bd.alt)}일</div></div>
      </div>
      <div class="row between mt-12">
        <span class="muted small">총잔여</span><b style="font-size:18px;color:var(--primary)">${days(b.total)}일</b>
      </div>
      <div class="row between mt-8">
        <span class="muted small">올해 사용</span><b>${days(b.usedThisYear)}일</b>
      </div>
    </div>

    ${friends.length ? `
      <section class="section">
        <div class="section-head"><h2>친구 비교</h2><span class="tiny dim">공개된 항목만 표시</span></div>
        <div class="cmp-cards">
          ${friends.map((f) => `
            <div class="card cmp-card">
              <div class="top">
                <span class="av">${esc(f.avatar || '🙂')}</span>
                <div class="grow" style="min-width:0">
                  <div class="nm truncate">${esc(f.nickname)}</div>
                  <div class="tiny dim">${f.total == null ? '잔여 비공개' : `총 ${days(f.total)}일 남음`}</div>
                </div>
              </div>
              <div class="rows">
                <div class="cr"><span class="ck">총잔여 휴가</span>
                  <span class="cv strong ${f.total == null ? 'hidden-val' : ''}">${f.total == null ? '비공개' : `${days(f.total)}일`}</span></div>
                <div class="cr"><span class="ck">연차</span>
                  <span class="cv ${!f.byType ? 'hidden-val' : ''}">${f.byType ? `${days(f.byType.annual)}일` : '비공개'}</span></div>
                <div class="cr"><span class="ck">보상휴가</span>
                  <span class="cv ${!f.byType ? 'hidden-val' : ''}">${f.byType ? `${days(f.byType.comp)}일` : '비공개'}</span></div>
                <div class="cr"><span class="ck">대체휴가</span>
                  <span class="cv ${!f.byType ? 'hidden-val' : ''}">${f.byType ? `${days(f.byType.alt)}일` : '비공개'}</span></div>
                <div class="cr"><span class="ck">올해 사용</span>
                  <span class="cv ${f.used_this_year == null ? 'hidden-val' : ''}">${f.used_this_year == null ? '비공개' : `${days(f.used_this_year)}일`}</span></div>
                <div class="cr"><span class="ck">다음 휴가</span>
                  <span class="cv ${!f.next_vacation && !f.share.show_next_vacation ? 'hidden-val' : ''}">${
                    f.next_vacation ? fmtDate(f.next_vacation.start_date) : (f.share.show_next_vacation ? '없음' : '비공개')}</span></div>
                <div class="cr"><span class="ck">함께 쉴 수 있는 날</span>
                  <span class="cv ${f.together_dates?.length ? 'strong' : ''}">${f.together_dates?.length ? `${f.together_dates.length}일` : '없음'}</span></div>
              </div>
            </div>`).join('')}
        </div>
      </section>

      <section class="section">
        <div class="section-head"><h2>함께 쉴 수 있는 날짜</h2></div>
        ${friends.some((f) => f.together_dates?.length) ? `
          <div class="card flush"><div class="list">
            ${friends.filter((f) => f.together_dates?.length).map((f) => `
              <div class="list-item">
                <span class="lead" style="background:var(--together-soft)">💞</span>
                <div class="body">
                  <div class="t">${esc(f.nickname)}님과 함께</div>
                  <div class="d">${f.together_dates.slice(0, 5).map((d) => fmtDate(d)).join(', ')}${f.together_dates.length > 5 ? ' 외' : ''}</div>
                </div>
                <span class="badge together">${f.together_dates.length}일</span>
              </div>`).join('')}
          </div></div>` : `<div class="card">${emptyState('🗓️', '아직 겹치는 휴가가 없어요', '친구가 휴가 일정을 공개하면 함께 쉬는 날을 알려드려요.')}</div>`}
      </section>` : `<div class="card">${emptyState('👋', '비교할 친구가 없어요', '친구를 초대하면 서로의 연차를 비교할 수 있어요.',
        '<div class="mt-12"><button class="btn primary sm" data-nav="/invite">친구 초대하기</button></div>')}</div>`}
  `;
}

/* ============================ 친구 공유 달력 ============================ */
export async function renderSharedCalendar(ctx) {
  const body = ctx.body;
  let month = todayISO().slice(0, 7);
  let selectedIds = null;
  let friendsAll = [];
  let data = null;

  async function load() {
    try {
      const q = selectedIds ? `&ids=${selectedIds.join(',')}` : '';
      data = await api.get(`/api/friends-calendar?month=${month}${q}`);
      friendsAll = data.friends_all;
      if (!selectedIds) selectedIds = data.friends.map((f) => f.id);
    } catch (err) {
      body.innerHTML = emptyState('⚠️', '달력을 불러오지 못했어요', esc(err.message));
      return;
    }
    paint();
  }

  function paint() {
    const [y, m] = month.split('-').map(Number);
    const first = `${month}-01`;
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const startOffset = weekdayOf(first);

    const mineByDate = new Map();
    for (const e of data.mine) {
      if (!mineByDate.has(e.date)) mineByDate.set(e.date, []);
      mineByDate.get(e.date).push(e);
    }
    const friendByDate = new Map();
    const friendName = new Map(data.friends.map((f) => [f.id, f]));
    for (const f of data.friends) {
      for (const e of f.entries) {
        if (!friendByDate.has(e.date)) friendByDate.set(e.date, []);
        friendByDate.get(e.date).push({ ...e, friend: f });
      }
    }
    const togetherDates = new Set(data.together.map((t) => t.date));
    const holidayMap = new Map(data.holidays.map((h) => [h.date, h.name]));

    const cells = [];
    for (let i = 0; i < startOffset; i++) cells.push('<div class="cal-cell other"></div>');
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      const wd = weekdayOf(date);
      const mine = mineByDate.get(date) || [];
      const fr = friendByDate.get(date) || [];
      const isHoliday = holidayMap.has(date);
      const isTogether = togetherDates.has(date);
      const cls = [
        'cal-cell',
        wd === 0 ? 'sunday' : wd === 6 ? 'saturday' : '',
        date === data.today ? 'today' : '',
        isHoliday && !mine.length && !fr.length ? 'holiday' : '',
        isTogether ? 'together' : (mine.length ? `mine ${mine[0].leave_type}` : (fr.length ? 'friend' : '')),
      ].filter(Boolean).join(' ');

      const dots = [];
      for (const t of new Set(mine.map((e) => e.leave_type))) dots.push(`<i class="dot-${t}"></i>`);
      if (fr.length) dots.push('<i class="dot-friend"></i>');
      if (isHoliday) dots.push('<i class="dot-holiday"></i>');

      cells.push(`<button class="${cls}" data-date="${date}">
        <span class="num">${d}</span>
        ${dots.length ? `<div class="cal-dots">${dots.join('')}</div>` : ''}
      </button>`);
    }

    body.innerHTML = `
      <div class="card">
        <div class="cal-head">
          <div class="title">${y}년 ${m}월</div>
          <div class="navs">
            <button class="btn xs ghost" data-month="-1">‹</button>
            <button class="btn xs ghost" data-month="0">오늘</button>
            <button class="btn xs ghost" data-month="1">›</button>
          </div>
        </div>
        ${friendsAll.length ? `<div class="chip-list mb-12">
          <button class="chip ${selectedIds.length === friendsAll.length ? 'on' : ''}" data-select-all>전체</button>
          ${data.friends.map((f) => `
            <button class="chip ${selectedIds.includes(f.id) ? 'on' : ''}" data-friend="${f.id}">
              <span class="av">${esc(f.avatar || '🙂')}</span>${esc(f.nickname)}</button>`).join('')}
        </div>` : ''}
        <div class="cal-grid">
          ${['일', '월', '화', '수', '목', '금', '토'].map((d, i) =>
            `<div class="cal-dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</div>`).join('')}
          ${cells.join('')}
        </div>
        <div class="cal-legend">
          <span><i style="background:var(--annual)"></i>내 연차</span>
          <span><i style="background:var(--comp)"></i>내 보상휴가</span>
          <span><i style="background:var(--alt)"></i>내 대체휴가</span>
          <span><i style="background:var(--friend)"></i>친구 휴가</span>
          <span><i style="background:var(--together)"></i>함께 쉬는 날</span>
          <span><i style="background:var(--holiday)"></i>공휴일</span>
        </div>
      </div>

      ${data.together.length ? `
        <div class="banner together mt-12"><span class="ico">💞</span><div>
          <b>함께 쉬는 날이에요!</b><br>
          ${data.together.map((t) => `${fmtDate(t.date)} — ${t.friend_ids.map((id) => esc(friendName.get(id)?.nickname || '친구')).join(', ')}`).join('<br>')}
        </div></div>` : ''}

      <div id="day-detail"></div>

      <section class="section">
        <div class="section-head"><h2>이번 달 함께 쉬는 날</h2></div>
        <div class="card flush">
          ${data.together.length ? `<div class="list">
            ${data.together.map((t) => `
              <div class="list-item">
                <span class="lead" style="background:var(--together-soft)">💞</span>
                <div class="body">
                  <div class="t">${fmtDateW(t.date)}</div>
                  <div class="d">${t.friend_ids.map((id) => esc(friendName.get(id)?.nickname || '친구')).join(', ')}</div>
                </div>
                <span class="badge together">${t.friend_ids.length}명</span>
              </div>`).join('')}
          </div>` : emptyState('🌤️', '겹치는 날짜가 없어요', '친구가 휴가를 등록하면 자동으로 표시돼요.')}
        </div>
      </section>

      ${!friendsAll.length ? `<div class="card mt-12">${emptyState('👋', '친구가 없어요', '친구를 초대하면 공유 달력을 함께 볼 수 있어요.',
        '<div class="mt-12"><button class="btn primary sm" data-nav="/invite">친구 초대하기</button></div>')}</div>` : ''}
    `;

    if (selectedDate) showDay(selectedDate);
  }

  let selectedDate = null;
  function showDay(date) {
    selectedDate = date;
    const box = qs('#day-detail', body);
    if (!box) return;
    const mine = data.mine.filter((e) => e.date === date);
    const friendsHere = [];
    for (const f of data.friends) {
      for (const e of f.entries) if (e.date === date) friendsHere.push({ ...e, friend: f });
    }
    const holiday = data.holidays.find((h) => h.date === date);
    const isTogether = selectedIds.length && mine.length && friendsHere.length;

    box.innerHTML = `<div class="cal-day-detail">
      <div class="row between mb-8"><b>${fmtDateW(date)}</b>
        ${holiday ? `<span class="badge holiday">${esc(holiday.name)}</span>` : ''}</div>
      ${isTogether ? `<div class="banner together mb-8"><span class="ico">💞</span><div>함께 쉬는 날이에요!</div></div>` : ''}
      ${mine.length ? `<div class="stack tight mb-8">
        <div class="tiny dim bold">내 휴가</div>
        ${mine.map((e) => `<div class="row"><span class="badge ${e.leave_type}">${TYPE_LABEL[e.leave_type]}</span>
          <span class="grow small">${esc(e.reason || '사유 없음')}</span></div>`).join('')}
      </div>` : ''}
      ${friendsHere.length ? `<div class="stack tight">
        <div class="tiny dim bold">친구 휴가</div>
        ${friendsHere.map((e) => `<div class="row">
          <span class="lead" style="width:30px;height:30px;font-size:15px;background:var(--friend-soft)">${esc(e.friend.avatar || '🙂')}</span>
          <span class="small grow">${esc(e.friend.nickname)}${e.leave_type ? ` · ${TYPE_LABEL[e.leave_type]}` : ''}${e.reason ? ` · ${esc(e.reason)}` : ''}</span>
        </div>`).join('')}
      </div>` : ''}
      ${!mine.length && !friendsHere.length ? '<p class="small dim" style="margin:6px 0 0">휴가 기록이 없어요.</p>' : ''}
    </div>`;
  }

  body.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-month]');
    if (nav) {
      const delta = Number(nav.dataset.month);
      if (delta === 0) { month = todayISO().slice(0, 7); selectedDate = null; load(); return; }
      const [cy, cm] = month.split('-').map(Number);
      const total = cy * 12 + (cm - 1) + delta;
      month = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
      selectedDate = null;
      load();
      return;
    }
    if (e.target.closest('[data-select-all]')) {
      selectedIds = selectedIds.length === friendsAll.length ? [] : [...friendsAll];
      load();
      return;
    }
    const fb = e.target.closest('[data-friend]');
    if (fb) {
      const id = Number(fb.dataset.friend);
      selectedIds = selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id];
      load();
      return;
    }
    const cell = e.target.closest('[data-date]');
    if (cell && !cell.classList.contains('other')) showDay(cell.dataset.date);
  });

  await load();
}

/* ============================ 친구별 공유 범위 ============================ */
export async function renderShareSettings(ctx) {
  const body = ctx.body;
  const id = Number(ctx.params.id);
  let data;
  try {
    data = await api.get(`/api/friends/${id}`);
  } catch (err) {
    body.innerHTML = emptyState('🔒', '친구 정보를 볼 수 없어요', esc(err.message),
      '<div class="mt-12"><button class="btn primary sm" data-nav="/friends">친구 관리로</button></div>');
    return;
  }
  const f = data.friend;
  const share = f.share;
  let preview = null;

  const FIELDS = [
    { key: 'show_total', label: '총잔여 휴가', desc: '합산한 총 잔여 수량' },
    { key: 'show_by_type', label: '휴가 종류별 잔여 수량', desc: '연차·보상휴가·대체휴가 각각의 잔여' },
    { key: 'show_used_this_year', label: '올해 사용한 휴가', desc: '올해 사용한 총 일수' },
    { key: 'show_next_vacation', label: '다음 휴가 날짜', desc: '가장 가까운 휴가 일정' },
    { key: 'show_schedule', label: '전체 휴가 일정', desc: '공개한 휴가 일정 전체' },
    { key: 'show_leave_type', label: '휴가 종류', desc: '휴가가 연차인지 보상휴가인지' },
    { key: 'show_reason', label: '휴가 사유', desc: '휴가 사유 텍스트' },
    { key: 'show_past', label: '과거 휴가 사용 내역', desc: '지난 휴가 기록도 표시' },
  ];

  const state = Object.fromEntries(FIELDS.map((x) => [x.key, !!share[x.key]]));

  body.innerHTML = `
    <div class="card">
      <div class="row mb-12">
        <div class="av" style="width:48px;height:48px;border-radius:14px;display:grid;place-items:center;font-size:24px;background:var(--surface-2);border:1px solid var(--line)">${esc(f.avatar || '🙂')}</div>
        <div class="grow"><div class="bold">${esc(f.nickname)}</div>
          <div class="tiny dim">이 친구에게 공개할 항목을 선택하세요</div></div>
      </div>
      <p class="small muted" style="margin:0 0 8px">변경 사항은 <b>즉시 반영</b>됩니다.</p>
      ${FIELDS.map((x) => switchHtml(x, state[x.key])).join('')}
      ${switchLocked('개인 메모')}
    </div>

    <div class="banner info mt-12"><span class="ico">🔒</span>
      <div><b>항상 비공개:</b> 개인 메모, 초과근무 시간·상세, 주말근무 상세, 지급 방식 변경 사유, 로그인 정보</div></div>

    <div class="section">
      <div class="section-head"><h2>이 친구가 보는 내 정보 미리보기</h2></div>
      <div id="preview-box"></div>
    </div>

    <div class="btn-group mt-16">
      <button class="btn primary grow" id="save-share">공유 범위 저장</button>
      <button class="btn ghost" data-nav="/friends">돌아가기</button>
    </div>`;

  function switchHtml(x, on) {
    return `<div class="switch-row">
      <div class="label"><div class="t">${esc(x.label)}</div><div class="d">${esc(x.desc)}</div></div>
      <button type="button" class="switch ${on ? 'on' : ''}" data-sw="${x.key}"></button>
    </div>`;
  }
  function switchLocked(label) {
    return `<div class="switch-row">
      <div class="label"><div class="t">${esc(label)}</div><div class="d">항상 나에게만 공개</div></div>
      <button type="button" class="switch locked" aria-disabled="true"></button>
    </div>`;
  }

  async function loadPreview() {
    const box = qs('#preview-box', body);
    try {
      const res = await api.get(`/api/friends/${id}`);
      preview = res.friend;
      box.innerHTML = `
        <div class="card">
          <div class="calc-box">
            <div class="line"><span class="k">총잔여 휴가</span><span class="v">${preview.total == null ? '비공개' : `${days(preview.total)}일`}</span></div>
            <div class="line"><span class="k">종류별 잔여</span><span class="v">${preview.byType
              ? `연차 ${days(preview.byType.annual)} / 보상 ${days(preview.byType.comp)} / 대체 ${days(preview.byType.alt)}`
              : '비공개'}</span></div>
            <div class="line"><span class="k">올해 사용</span><span class="v">${preview.used_this_year == null ? '비공개' : `${days(preview.used_this_year)}일`}</span></div>
            <div class="line"><span class="k">다음 휴가</span><span class="v">${preview.next_vacation
              ? `${fmtDate(preview.next_vacation.start_date)}${preview.next_vacation.leave_type ? ` (${TYPE_LABEL[preview.next_vacation.leave_type]})` : ''}`
              : (sharePreviewFlag('show_next_vacation') ? '없음' : '비공개')}</span></div>
            <div class="line"><span class="k">공개된 일정 수</span><span class="v">${sharePreviewFlag('show_schedule') ? `${preview.schedules.length}건` : '비공개'}</span></div>
          </div>
        </div>`;
    } catch (err) {
      box.innerHTML = `<div class="banner danger"><span class="ico">⚠️</span><div>${esc(err.message)}</div></div>`;
    }
  }

  function sharePreviewFlag(key) {
    return state[key];
  }

  body.addEventListener('click', async (e) => {
    const sw = e.target.closest('[data-sw]');
    if (sw && !sw.classList.contains('locked')) {
      const key = sw.dataset.sw;
      state[key] = !state[key];
      sw.classList.toggle('on', state[key]);
      try {
        await api.put(`/api/friends/${id}/share`, { ...state });
        await loadPreview();
      } catch (err) {
        toast(err.message || '저장에 실패했어요.', 'err');
      }
    }
  });

  qs('#save-share', body).addEventListener('click', async () => {
    const btn = qs('#save-share', body);
    setBusy(btn, true);
    try {
      await api.put(`/api/friends/${id}/share`, { ...state });
      toast('공유 범위를 저장했어요. 즉시 반영됩니다.', 'ok');
      await loadPreview();
    } catch (err) {
      toast(err.message || '저장에 실패했어요.', 'err');
    } finally {
      setBusy(btn, false);
    }
  });

  await loadPreview();
  void modal;
  void qsa;
}
