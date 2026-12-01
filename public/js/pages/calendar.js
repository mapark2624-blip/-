// 내 휴가 달력
import { api } from '../api.js';
import {
  esc, days, fmtDate, fmtDateW, TYPE_LABEL, todayISO, qs, toast, emptyState, weekdayOf,
} from '../ui.js';

export async function renderMine(ctx) {
  const body = ctx.body;
  let month = todayISO().slice(0, 7);
  let data = null;
  let selected = null;

  async function load() {
    try {
      data = await api.get(`/api/calendar?month=${month}`);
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

    const byDate = new Map();
    for (const e of data.mine) {
      if (!byDate.has(e.date)) byDate.set(e.date, []);
      byDate.get(e.date).push(e);
    }
    const holidayMap = new Map(data.holidays.map((h) => [h.date, h.name]));

    const cells = [];
    for (let i = 0; i < startOffset; i++) cells.push('<div class="cal-cell other"></div>');
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      const wd = weekdayOf(date);
      const entries = byDate.get(date) || [];
      const isHoliday = holidayMap.has(date);
      const mainType = entries[0]?.leave_type;
      const cls = [
        'cal-cell',
        wd === 0 ? 'sunday' : wd === 6 ? 'saturday' : '',
        date === data.today ? 'today' : '',
        isHoliday ? 'holiday' : '',
        entries.length ? `mine ${mainType}` : '',
      ].filter(Boolean).join(' ');
      const dots = entries.length
        ? `<div class="cal-dots">${[...new Set(entries.map((e) => e.leave_type))].map((t) => `<i class="dot-${t}"></i>`).join('')}</div>`
        : (isHoliday ? '<div class="cal-dots"><i class="dot-holiday"></i></div>' : '');
      cells.push(`<button class="${cls}" data-date="${date}"><span class="num">${d}</span>${dots}</button>`);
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
        <div class="cal-grid">
          ${['일', '월', '화', '수', '목', '금', '토'].map((d, i) =>
            `<div class="cal-dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</div>`).join('')}
          ${cells.join('')}
        </div>
        <div class="cal-legend">
          <span><i style="background:var(--annual)"></i>연차</span>
          <span><i style="background:var(--comp)"></i>보상휴가</span>
          <span><i style="background:var(--alt)"></i>대체휴가</span>
          <span><i style="background:var(--holiday)"></i>공휴일</span>
          <span><i style="background:var(--together)"></i>함께 쉬는 날</span>
        </div>
      </div>
      <div id="day-detail"></div>
      <div class="section">
        <div class="section-head"><h2>이번 달 휴가</h2>
          <button class="link-btn" data-nav="/usage/new">+ 등록</button></div>
        <div class="card flush" id="month-list"></div>
      </div>`;

    const monthEntries = data.mine.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    const listBox = qs('#month-list', body);
    if (!monthEntries.length) {
      listBox.innerHTML = emptyState('🗓️', '이번 달 휴가가 없어요', '달력에서 날짜를 눌러 확인할 수 있어요.');
    } else {
      listBox.innerHTML = `<div class="list">${monthEntries.map((e) => `
        <div class="list-item">
          <span class="lead ${e.leave_type}">${e.leave_type === 'annual' ? '🌤️' : e.leave_type === 'comp' ? '🌙' : '🌿'}</span>
          <div class="body">
            <div class="t">${fmtDateW(e.date)} <span class="badge ${e.leave_type}">${TYPE_LABEL[e.leave_type]}</span></div>
            <div class="d">${esc(e.reason || '사유 없음')}</div>
          </div>
          <div class="amount">${days(e.units)}일</div>
        </div>`).join('')}</div>`;
    }

    if (selected) showDay(selected);
  }

  function showDay(date) {
    selected = date;
    const box = qs('#day-detail', body);
    if (!box) return;
    const entries = data.mine.filter((e) => e.date === date);
    const holiday = data.holidays.find((h) => h.date === date);
    const wd = weekdayOf(date);
    if (!entries.length && !holiday) {
      box.innerHTML = `<div class="cal-day-detail">
        <div class="row between"><b>${fmtDateW(date)}</b>
          <button class="btn xs soft" data-nav="/usage/new">이 날 휴가 등록</button></div>
        <p class="small dim" style="margin:8px 0 0">휴가 기록이 없어요.${wd === 0 || wd === 6 ? ' 주말이에요.' : ''}</p>
      </div>`;
      return;
    }
    box.innerHTML = `<div class="cal-day-detail">
      <div class="row between"><b>${fmtDateW(date)}</b>
        ${holiday ? `<span class="badge holiday">${esc(holiday.name)}</span>` : ''}</div>
      ${entries.length ? `<div class="stack tight mt-8">${entries.map((e) => `
        <div class="row">
          <span class="badge ${e.leave_type}">${TYPE_LABEL[e.leave_type]}</span>
          <span class="grow small">${esc(e.reason || '사유 없음')}</span>
          <span class="bold small">${days(e.units)}일</span>
        </div>`).join('')}</div>` : '<p class="small dim" style="margin:8px 0 0">공휴일이에요.</p>'}
    </div>`;
  }

  body.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-month]');
    if (nav) {
      const delta = Number(nav.dataset.month);
      if (delta === 0) { month = todayISO().slice(0, 7); selected = null; load(); return; }
      const [y, m] = month.split('-').map(Number);
      const total = y * 12 + (m - 1) + delta;
      const ny = Math.floor(total / 12);
      const nm = (total % 12) + 1;
      month = `${ny}-${String(nm).padStart(2, '0')}`;
      selected = null;
      load();
      return;
    }
    const cell = e.target.closest('[data-date]');
    if (cell && !cell.classList.contains('other')) showDay(cell.dataset.date);
  });

  await load();
}
