import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { IconCalendar, IconClock, IconInbox, IconUser, IconUsers, Brand, LogoutButton, OfflineBanner, PageBoundary, SkipLink, useLoad } from '@hanamaru/ui';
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
  // 未確認のレビューがあれば、タブに印を付ける（RV-04）
  const unread = useLoad(() => api.get<{ unread: number }>('/reviews'), [pathname], { hold: true });
  useEffect(() => {
    const onChange = () => unread.reload();
    window.addEventListener(REVIEWS_CHANGED, onChange);
    return () => window.removeEventListener(REVIEWS_CHANGED, onChange);
  }, [unread.reload]);
  const me = useLoad(() => api.get<{ name: string }>('/profile').catch(() => null), []);
  // 名前が帯に入りきらないときは、途中で切らずに人の絵に替える（場所は残して、幅を測り続ける）
  const text = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  useEffect(() => {
    const el = text.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setFits(el.scrollWidth <= el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, [me.data]);
  const unreadCount = unread.data?.unread ?? 0;
  const logout = async () => {
    await api.post('/auth/logout');
    location.assign('/login');
  };
  return (
    <div className="app">
      <header className="appbar">
        <SkipLink />
        <div className="appbar-inner">
          <Brand tag="講師" />
          <nav className="tabbar" aria-label="メインメニュー">
            <ul>
              {TABS.map(({ to, label, icon: Icon, end }) => (
                <li key={to}>
                  <NavLink to={to} end={end}>
                    <span className="tab-icon">
                      <Icon size={22} />
                      {to === '/reviews' && unreadCount > 0 && <span className="tab-dot" aria-hidden="true" />}
                    </span>
                    <span className="tab-label">
                      {label[0]}
                      {label[1] && <wbr />}
                      {label[1]}
                    </span>
                    {to === '/reviews' && unreadCount > 0 && <span className="visually-hidden">（未確認 {unreadCount}件）</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <Link className="appbar-me" to="/profile" aria-label={`${me.data?.name ?? ''} プロフィール`.trim()} aria-current={pathname === '/profile' ? 'page' : undefined}>
            <span ref={text} className="appbar-name" style={fits ? undefined : { visibility: 'hidden' }}>
              {me.data?.name ?? ''}
            </span>
            {(!fits || (me.state.kind !== 'loading' && !me.data)) && <IconUser />}
          </Link>
          <LogoutButton onLogout={logout} />
        </div>
      </header>
      <main className="app-main" id="main" tabIndex={-1}>
        <div className="stack-lg">
          <OfflineBanner />
          <PageBoundary>
            <Outlet />
          </PageBoundary>
        </div>
      </main>
    </div>
  );
}
