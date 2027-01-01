import { useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { Brand, Button, IconCalendar, IconClose, IconHome, IconLogout, IconMenu, IconUsers, IconYen, OfflineBanner, PageBoundary, SkipLink, LOGOUT_FAILED, useAction, useToast } from '@hanamaru/ui';
import { api } from './api.js';

// 管理画面（manage.hanamarumusic.com）。手前に Cloudflare Access を置く（URL-02）
// パソコンでは左にメニューを常に出す。スマホでは、毎日使う4つを画面の下に置き、残りは「メニュー」から引き出す（MB-02）

type Item = { to: string; label: string; end?: boolean };

/** 使う頻度の順。毎日使うもの、ときどき使うもの、設定と記録 */
const NAV: Item[][] = [
  [
    { to: '/', label: 'ホーム', end: true },
    { to: '/calendar', label: '予約' },
    { to: '/students', label: '生徒' },
    { to: '/payments', label: '入金' },
  ],
  [
    { to: '/trials', label: '体験' },
    { to: '/charges', label: '単発の請求' },
    { to: '/school-hours', label: '受付日' },
    { to: '/closures', label: '休講' },
  ],
  [
    { to: '/teachers', label: '講師' },
    { to: '/pricing', label: '料金' },
    { to: '/settings', label: '設定' },
    { to: '/audit', label: '操作記録' },
    { to: '/system', label: 'システムの状態' },
  ],
];

const TABS = [
  { to: '/', label: 'ホーム', icon: IconHome, end: true },
  { to: '/calendar', label: '予約', icon: IconCalendar },
  { to: '/students', label: '生徒', icon: IconUsers },
  { to: '/payments', label: '入金', icon: IconYen },
];

function SideNav({ onLogout, pending, onPick }: { onLogout: () => void; pending: boolean; /** 項目を押したとき（今いる画面の項目でも、引き出しを閉じる） */ onPick?: () => void }) {
  return (
    <>
      <nav aria-label="管理メニュー">
        {NAV.map((items, i) => (
          <div key={i} className="nav-group">
            <ul>
              {items.map(({ to, label, end }) => (
                <li key={to}>
                  <NavLink className="nav-link" to={to} end={end} onClick={onPick}>
                    {label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="sidebar-footer">
        <Button variant="ghost" onClick={onLogout} pending={pending} pendingLabel="ログアウト中…">
          <IconLogout size={18} />
          ログアウト
        </Button>
      </div>
    </>
  );
}

export function Layout() {
  const drawer = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  const toast = useToast();
  const logout = useAction(async () => {
    try {
      await api.post('/auth/logout');
      window.location.assign('/login');
    } catch {
      drawer.current?.close();
      toast(LOGOUT_FAILED, 'error');
    }
  });
  // ページを移ったら引き出しを閉じる
  useEffect(() => {
    if (drawer.current?.open) drawer.current.close();
  }, [location.pathname]);
  /** 下の4つにない画面を開いているときは、「メニュー」を選んでいる表示にする */
  const inMenu = !TABS.some((t) => (t.end ? location.pathname === t.to : location.pathname.startsWith(t.to)));

  return (
    <div className="shell">
      <SkipLink />
      <aside className="sidebar">
        <div className="sidebar-inner">
          <Brand tag="管理" />
          <SideNav onLogout={() => void logout.run()} pending={logout.pending} />
        </div>
      </aside>
      <div className="shell-main">
        <header className="appbar mobile-only">
          <div className="appbar-inner wide">
            <Brand tag="管理" />
          </div>
        </header>
        <main className="shell-content" id="main" tabIndex={-1}>
          <div className="stack-lg">
            <OfflineBanner />
            <PageBoundary>
              <Outlet />
            </PageBoundary>
          </div>
        </main>
        <nav className="tabbar mobile-only" aria-label="よく使うメニュー">
          <ul>
            {TABS.map(({ to, label, icon: Icon, end }) => (
              <li key={to}>
                <NavLink to={to} end={end}>
                  <Icon size={22} />
                  <span className="tab-label">{label}</span>
                </NavLink>
              </li>
            ))}
            <li>
              <button type="button" className={inMenu ? 'current' : undefined} aria-current={inMenu || undefined} aria-haspopup="dialog" aria-label="メニューを開く" onClick={() => drawer.current?.showModal()}>
                <IconMenu size={22} />
                <span className="tab-label">メニュー</span>
              </button>
            </li>
          </ul>
        </nav>
        <dialog ref={drawer} className="drawer" aria-label="管理メニュー" onClick={(e) => e.target === e.currentTarget && drawer.current?.close()}>
          <div className="sidebar-inner">
            <div className="drawer-head">
              <strong>メニュー</strong>
              <button type="button" className="btn btn-icon" aria-label="メニューを閉じる" onClick={() => drawer.current?.close()}>
                <IconClose />
              </button>
            </div>
            <SideNav onLogout={() => void logout.run()} pending={logout.pending} onPick={() => drawer.current?.close()} />
          </div>
        </dialog>
      </div>
    </div>
  );
}
