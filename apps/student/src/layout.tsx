import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { IconCalendarPlus, IconHome, IconList, IconLogout, IconTeacher, LogoMark, OfflineBanner, useAction } from '@hanamaru/ui';
import { api } from './api.js';
import { InAppBrowserNotice } from './notices.js';
import { ChildSwitcher, StudentProvider, useStudent } from './student-context.js';

const TABS = [
  { to: '/', label: 'ホーム', icon: IconHome, end: true },
  { to: '/book', label: '予約する', icon: IconCalendarPlus, end: false },
  { to: '/reservations', label: '予約一覧', icon: IconList, end: false },
  { to: '/teachers', label: '講師', icon: IconTeacher, end: false },
];

/** 上の帯。メニューは、スマホでは画面の下に、パソコンではこの帯の中に出る（MB-02） */
function Header() {
  const { current } = useStudent();
  const logout = useAction(async () => {
    await api.post('/auth/logout');
    location.assign('/login');
  });
  return (
    <header className="appbar">
      <div className="appbar-inner">
        <a className="brand" href="/">
          <LogoMark />
          <span>はなまる音楽教室</span>
        </a>
        <nav className="tabbar" aria-label="メインメニュー">
          <ul>
            {TABS.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink to={to} end={end}>
                  <Icon size={22} />
                  <span className="tab-label">{label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <p className="appbar-student" aria-label="表示中の生徒">
          <span>{current.name}</span>
        </p>
        <button type="button" className="btn btn-icon appbar-end" aria-label="ログアウト" title="ログアウト" onClick={() => void logout.run()} disabled={logout.pending}>
          <IconLogout />
        </button>
      </div>
    </header>
  );
}

export function Layout() {
  const { pathname } = useLocation();
  return (
    <StudentProvider>
      <div className="app">
        <Header />
        <main className="app-main">
          <div className="stack-lg">
            <OfflineBanner />
            {(pathname === '/' || pathname === '/enroll') && <InAppBrowserNotice />}
            <ChildSwitcher />
            <Outlet />
          </div>
        </main>
      </div>
    </StudentProvider>
  );
}
