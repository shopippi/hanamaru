import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { IconCalendar, IconClock, IconInbox, IconLogout, IconUser, IconUsers, LogoMark, OfflineBanner, PortalTag, useAction, useLoad } from '@hanamaru/ui';
import { api } from './api.js';

/** label は言葉の切れ目で分けておく（文字を大きくしたときだけ、そこで折り返す） */
const TABS = [
  { to: '/', label: ['担当', 'レッスン'], icon: IconCalendar, end: true },
  { to: '/students', label: ['担当', '生徒'], icon: IconUsers, end: false },
  { to: '/availability', label: ['空き', '時間'], icon: IconClock, end: false },
  { to: '/reviews', label: ['レビュー'], icon: IconInbox, end: false },
];

/** レビューを確認したら、タブの印を付け直す */
export const REVIEWS_CHANGED = 'hanamaru:reviews-changed';

export function Layout() {
  const { pathname } = useLocation();
  // 未確認のレビューがあれば、タブに赤い印を付ける（RV-04）
  const unread = useLoad(() => api.get<{ unread: number }>('/reviews'), [pathname]);
  useEffect(() => {
    const onChange = () => unread.reload();
    window.addEventListener(REVIEWS_CHANGED, onChange);
    return () => window.removeEventListener(REVIEWS_CHANGED, onChange);
  }, [unread.reload]);
  const unreadCount = unread.data?.unread ?? 0;
  const logout = useAction(async () => {
    await api.post('/auth/logout');
    location.assign('/login');
  });
  return (
    <div className="app">
      <header className="appbar">
        <div className="appbar-inner">
          <a className="brand" href="/">
            <LogoMark />
            <span>はなまる音楽教室</span>
            <PortalTag>講師</PortalTag>
          </a>
          <nav className="tabbar" aria-label="メインメニュー">
            <ul>
              {TABS.map(({ to, label, icon: Icon, end }) => (
                <li key={to}>
                  <NavLink to={to} end={end}>
                    <Icon size={22} />
                    <span className="tab-label">
                      {label[0]}
                      {label[1] && <wbr />}
                      {label[1]}
                      {to === '/reviews' && unreadCount > 0 && (
                        <>
                          <span className="tab-dot" aria-hidden="true" />
                          <span className="visually-hidden">（未確認 {unreadCount}件）</span>
                        </>
                      )}
                    </span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <Link className="btn btn-icon appbar-end" to="/profile" aria-label="プロフィール" title="プロフィール" aria-current={pathname === '/profile' ? 'page' : undefined}>
            <IconUser />
          </Link>
          <button type="button" className="btn btn-icon appbar-end" aria-label="ログアウト" title="ログアウト" onClick={() => void logout.run()} disabled={logout.pending}>
            <IconLogout />
          </button>
        </div>
      </header>
      <main className="app-main">
        <div className="stack-lg">
          <OfflineBanner />
          <Outlet />
        </div>
      </main>
    </div>
  );
}
