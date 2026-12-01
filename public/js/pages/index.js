// 페이지 레지스트리
import * as authView from './auth.js';
import * as onboarding from './onboarding.js';
import * as dashboard from './dashboard.js';
import * as usage from './usage.js';
import * as grant from './grant.js';
import * as ledger from './ledger.js';
import * as calendar from './calendar.js';
import * as accrual from './accrual.js';
import * as friends from './friends.js';
import * as invites from './invites.js';
import * as sharelinks from './sharelinks.js';
import * as settings from './settings.js';
import * as notifications from './notifications.js';
import * as publicPages from './public.js';

export function registerPages({ route, navigate, store, shell, refreshMe, render }) {
  const ctx = { route, navigate, store, shell, refreshMe, render };

  // 인증
  route('/login', (args) => authView.renderLogin({ ...args, ...ctx }), { noAuth: true });

  // 온보딩
  route('/onboarding', (args) => onboarding.render({ ...args, ...ctx }));

  // 메인
  route('/', (args) => dashboard.render({ ...args, ...ctx }));
  route('/usage/new', (args) => usage.renderNew({ ...args, ...ctx }));
  route('/usage/:id/edit', (args) => usage.renderEdit({ ...args, ...ctx }));
  route('/calendar', (args) => calendar.renderMine({ ...args, ...ctx }));
  route('/ledger', (args) => ledger.render({ ...args, ...ctx }));

  // 발생
  route('/grant/comp', (args) => grant.render({ ...args, ...ctx, type: 'comp' }));
  route('/grant/alt', (args) => grant.render({ ...args, ...ctx, type: 'alt' }));
  route('/grant/annual', (args) => grant.renderAnnual({ ...args, ...ctx }));

  // 지급 방식
  route('/accrual', (args) => accrual.renderSettings({ ...args, ...ctx }));
  route('/accrual/change', (args) => accrual.renderChange({ ...args, ...ctx }));
  route('/accrual/history', (args) => accrual.renderHistory({ ...args, ...ctx }));

  // 친구
  route('/friends', (args) => friends.renderManage({ ...args, ...ctx }));
  route('/friends/compare', (args) => friends.renderCompare({ ...args, ...ctx }));
  route('/friends/calendar', (args) => friends.renderSharedCalendar({ ...args, ...ctx }));
  route('/friends/:id/share', (args) => friends.renderShareSettings({ ...args, ...ctx }));
  route('/invite', (args) => invites.renderInvite({ ...args, ...ctx }));
  route('/invite-code', (args) => invites.renderCodeEntry({ ...args, ...ctx }));
  route('/requests', (args) => invites.renderRequests({ ...args, ...ctx }));

  // 공유 링크
  route('/share-links', (args) => sharelinks.render({ ...args, ...ctx }));

  // 설정
  route('/settings', (args) => settings.render({ ...args, ...ctx }));
  route('/notifications', (args) => notifications.render({ ...args, ...ctx }));

  // 공개
  route('/invite/:token', (args) => publicPages.renderInviteLanding({ ...args, ...ctx }), { noAuth: true, public: true });
  route('/s/:token', (args) => publicPages.renderShareView({ ...args, ...ctx }), { noAuth: true, public: true });
}
