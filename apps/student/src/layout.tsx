import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { IconCalendarPlus, IconHome, IconList, IconTeacher, SkipLink, Wordmark, LogoutButton, OfflineBanner } from '@hanamaru/ui';
import { api } from './api.js';
import { InAppBrowserNotice } from './notices.js';
import { ChildSwitcher, StudentProvider, useStudent } from './student-context.js';

const TABS = [
  // 文字を大きくしたときに折り返してよい所で区切る
  { to: '/', label: ['ホーム'], icon: IconHome },
  { to: '/book', label: ['予約', 'する'], icon: IconCalendarPlus },
  { to: '/reservations', label: ['予約', '一覧'], icon: IconList },
  { to: '/teachers', label: ['講師'], icon: IconTeacher },
];

/** 上の帯。メニューは、スマホでは画面の下に、パソコンではこの帯の中に出る（MB-02） */
function Header({ name }: { /** 読み込めるまでは空 */ name?: string }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  // 日時の変更は予約一覧の続きなので、予約一覧のタブを選んだままにする
  const active = pathname === '/book' && params.has('change') ? '/reservations' : pathname;
  const logout = async () => {
    await api.post('/auth/logout');
    location.assign('/login');
  };
  return (
    <header className="appbar">
      <SkipLink />
      <div className="appbar-inner">
        <a className="brand" href="/">
          <Wordmark />
        </a>
        <nav className="tabbar" aria-label="メインメニュー">
          <ul>
            {TABS.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <Link to={to} aria-current={active === to ? 'page' : undefined}>
                  <Icon size={22} />
                  <span className="tab-label">
                    {label[0]}
                    {label[1] && <wbr />}
                    {label[1]}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {name && (
          <p className="appbar-student" aria-label="表示中の生徒">
            <span>{name}</span>
          </p>
        )}
        <LogoutButton onLogout={logout} />
      </div>
    </header>
  );
}

/** 生徒を切り替えたら、画面を作り直す（前の子の内容や書きかけを残さない。ST-04） */
function StudentPage({ onName }: { onName: (name: string) => void }) {
  const { current } = useStudent();
  useEffect(() => onName(current.name), [current.name, onName]);
  return <Outlet key={current.id} />;
}

/** 帯・タブ・オフラインの案内は、生徒の読み込みより外に置く。つながらないときも、枠と案内は必ず出る（PW-04） */
export function Layout() {
  const [name, setName] = useState<string>();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  return (
      <div className="app">
        <Header name={name} />
        <main className="app-main" id="main" tabIndex={-1}>
          <div className="stack-lg">
            <OfflineBanner />
            {(pathname === '/' || pathname === '/enroll') && <InAppBrowserNotice />}
            <StudentProvider>
            {/* 変更の途中で別の子に切り替えると、変更中の予約が分からなくなるので出さない */}
            {!params.has('change') && <ChildSwitcher />}
            <StudentPage onName={setName} />
            </StudentProvider>
          </div>
        </main>
      </div>
  );
}
