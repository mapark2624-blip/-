// 읽기 전용 공유 링크 관리
import { api } from '../api.js';
import {
  esc, fmtDate, toast, setBusy, qs, copyText, absoluteUrl, emptyState, todayISO,
} from '../ui.js';

const STATUS = {
  active: ['활성', 'ok'],
  paused: ['일시 중지', 'warn'],
  expired: ['만료됨', 'danger'],
  revoked: ['삭제됨', 'gray'],
};

export async function render(ctx) {
  const body = ctx.body;
  let data;
  try {
    data = await api.get('/api/share-links');
  } catch (err) {
    body.innerHTML = emptyState('⚠️', '링크를 불러오지 못했어요', esc(err.message));
    return;
  }
  const today = todayISO();
  const activeLinks = data.links.filter((l) => !l.revoked_at);

  body.innerHTML = `
    <div class="card">
      <div class="row mb-12">
        <span style="font-size:26px">🔗</span>
        <div class="grow">
          <div class="bold" style="font-size:16px">읽기 전용 공유 링크</div>
          <div class="tiny dim">회원가입 없이 내 연차 현황을 간단히 보여줄 수 있어요</div>
        </div>
      </div>
      <div class="banner warn mb-12"><span class="ico">⚠️</span>
        <div>이 링크는 <b>조회 전용</b>입니다. 수정 권한은 제공되지 않고, 개인 메모와 비공개 정보는 포함되지 않아요.</div></div>

      <details ${activeLinks.length ? '' : 'open'}>
        <summary class="bold small" style="cursor:pointer;padding:6px 0;color:var(--primary)">+ 새 공유 링크 만들기</summary>
        <form id="link-form" class="mt-12">
          <div class="switch-row">
            <div class="label"><div class="t">총잔여 휴가 공개</div></div>
            <button type="button" class="switch on" data-sw="show_total"></button>
          </div>
          <div class="switch-row">
            <div class="label"><div class="t">다음 휴가 날짜 공개</div></div>
            <button type="button" class="switch on" data-sw="show_next_vacation"></button>
          </div>
          <div class="switch-row">
            <div class="label"><div class="t">공개한 휴가 일정</div></div>
            <button type="button" class="switch on" data-sw="show_schedule"></button>
          </div>

          <div class="field-row mt-12">
            <div class="field">
              <label>만료일</label>
              <input class="input" name="expires_at" type="date" min="${today}" />
              <div class="hint">비워두면 만료 없음</div>
            </div>
            <div class="field">
              <label>비밀번호 (선택)</label>
              <input class="input" name="password" type="text" placeholder="4자 이상" autocomplete="off" />
            </div>
          </div>

          <button class="btn primary block" type="submit" id="create-link">링크 만들기</button>
        </form>
      </details>
    </div>

    <section class="section">
      <div class="section-head"><h2>내 공유 링크 ${data.links.length}개</h2></div>
      ${data.links.length ? data.links.map((l) => linkCard(l)).join('')
        : `<div class="card">${emptyState('🔗', '아직 공유 링크가 없어요', '기본적으로 비활성화되어 있고, 직접 만들 때만 생성돼요.')}</div>`}
    </section>`;

  const state = { show_total: true, show_next_vacation: true, show_schedule: true };

  body.addEventListener('click', async (e) => {
    const sw = e.target.closest('[data-sw]');
    if (sw) {
      const k = sw.dataset.sw;
      sw.classList.toggle('on');
      state[k] = sw.classList.contains('on');
      return;
    }
    const cp = e.target.closest('[data-copy]');
    if (cp) {
      const ok = await copyText(absoluteUrl(cp.dataset.copy));
      toast(ok ? '링크를 복사했어요' : '복사에 실패했어요.', ok ? 'ok' : 'err');
      return;
    }
    const pause = e.target.closest('[data-pause]');
    if (pause) {
      const id = pause.dataset.pause;
      const nextPaused = pause.dataset.paused === '1' ? false : true;
      try {
        await api.patch(`/api/share-links/${id}`, { paused: nextPaused });
        toast(nextPaused ? '공유를 일시 중지했어요' : '공유를 다시 시작했어요');
        ctx.render();
      } catch (err) { toast(err.message, 'err'); }
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const { modal } = await import('../ui.js');
      modal({
        title: '링크를 삭제할까요?',
        body: `<p class="muted" style="margin:0;line-height:1.6">삭제하면 이 링크로는 더 이상 접근할 수 없습니다.<br>재발급하면 새 링크가 만들어집니다.</p>
          <div class="btn-group mt-16">
            <button class="btn danger grow" data-hard-del>완전 삭제</button>
            <button class="btn soft grow" data-reissue-link>폐기 후 재발급</button>
          </div>`,
        actions: [],
        onMount: (root, close) => {
          qs('[data-hard-del]', root).addEventListener('click', async () => {
            try {
              await api.del(`/api/share-links/${del.dataset.del}?hard=1`);
              toast('링크를 완전히 삭제했어요');
              close();
              ctx.render();
            } catch (err) { toast(err.message, 'err'); }
          });
          qs('[data-reissue-link]', root).addEventListener('click', async () => {
            try {
              await api.post(`/api/share-links/${del.dataset.del}/reissue`, {});
              toast('새 링크로 재발급했어요', 'ok');
              close();
              ctx.render();
            } catch (err) { toast(err.message, 'err'); }
          });
        },
      });
      return;
    }
  });

  qs('#link-form', body).addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const pw = String(fd.get('password') || '').trim();
    if (pw && pw.length < 4) { toast('비밀번호는 4자 이상이어야 합니다.', 'err'); return; }
    const btn = qs('#create-link', body);
    setBusy(btn, true);
    try {
      await api.post('/api/share-links', {
        expires_at: fd.get('expires_at') || null,
        password: pw || null,
        show_total: state.show_total,
        show_next_vacation: state.show_next_vacation,
        show_schedule: state.show_schedule,
      });
      toast('공유 링크를 만들었어요', 'ok');
      ctx.render();
    } catch (err) {
      toast(err.message || '생성에 실패했어요.', 'err');
    } finally {
      setBusy(btn, false);
    }
  });
}

function linkCard(l) {
  const st = STATUS[l.status] || ['알 수 없음', 'gray'];
  const url = absoluteUrl(l.url);
  return `
    <div class="card mb-12">
      <div class="row between mb-8">
        <div class="row" style="gap:6px">
          <span class="badge ${st[1]}">${st[0]}</span>
          ${l.has_password ? '<span class="badge gray">🔐 비밀번호</span>' : ''}
        </div>
        <span class="tiny dim">${fmtDate(l.created_at.slice(0, 10), true)} 생성</span>
      </div>
      <div class="row" style="gap:6px">
        <input class="input grow" readonly value="${esc(url)}" style="font-size:12px" />
        <button class="btn ghost sm" data-copy="${esc(l.url)}">복사</button>
      </div>
      <div class="calc-box mt-8">
        <div class="line"><span class="k">만료일</span><span class="v">${l.expires_at ? fmtDate(l.expires_at, true) : '없음'}</span></div>
        <div class="line"><span class="k">공개 항목</span><span class="v" style="font-weight:600;font-size:12.5px">
          ${[l.show_total ? '총잔여' : null, l.show_next_vacation ? '다음 휴가' : null, l.show_schedule ? '휴가 일정' : null].filter(Boolean).join(' · ') || '없음'}
        </span></div>
      </div>
      <div class="btn-group mt-12">
        <a class="btn xs ghost" href="${esc(l.url)}" target="_blank" rel="noopener">미리보기</a>
        ${l.revoked_at ? '' : `<button class="btn xs ghost" data-pause="${l.id}" data-paused="${l.paused ? '1' : '0'}">${l.paused ? '재개' : '일시 중지'}</button>`}
        <button class="btn xs danger" data-del="${l.id}">삭제</button>
      </div>
    </div>`;
}
