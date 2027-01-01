import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { IconCalendarPlus, IconHome, IconList, IconTeacher, SkipLink, Wordmark, LogoutButton, OfflineBanner, PageBoundary } from '@hanamaru/ui';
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
function Header({ name, onFit }: { /** 読み込めるまでは空 */ name?: string; /** 名前が帯に入りきるか */ onFit: (fits: boolean) => void }) {
  const text = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  useEffect(() => {
    const el = text.current;
    if (!el) return;
    const watch = new ResizeObserver(() => {
      const ok = el.scrollWidth <= el.clientWidth;
      setFits(ok);
      onFit(ok);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [name, onFit]);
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
          // 途中で切れるくらいなら帯には出さず、本文の上に出す（場所は残して、幅を測り続ける）
          <p className="appbar-student" style={fits ? undefined : { visibility: 'hidden' }}>
            <span className="visually-hidden">表示中の生徒</span>
            <span ref={text} className="appbar-name">
              {name}
            </span>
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

/** 帯に入りきらない名前を、本文の上に出す。切り替えのあるときは、そこで分かるので出さない */
function StudentName() {
  const { students, current } = useStudent();
  const [params] = useSearchParams();
  return students.length > 1 && !params.has('change') ? null : <p className="strong">{current.name}さん</p>;
}

/** 帯・タブ・オフラインの案内は、生徒の読み込みより外に置く。つながらないときも、枠と案内は必ず出る（PW-04） */
export function Layout() {
  const [name, setName] = useState<string>();
  const [fits, setFits] = useState(true);
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  return (
      <div className="app">
        <Header name={name} onFit={setFits} />
        <main className="app-main" id="main" tabIndex={-1}>
          <div className="stack-lg">
            <OfflineBanner />
            {(pathname === '/' || pathname === '/enroll') && <InAppBrowserNotice />}
            <StudentProvider>
            {/* 変更の途中で別の子に切り替えると、変更中の予約が分からなくなるので出さない */}
            {!params.has('change') && <ChildSwitcher />}
            {!fits && <StudentName />}
            <PageBoundary>
              <StudentPage onName={setName} />
            </PageBoundary>
            </StudentProvider>
          </div>
        </main>
      </div>
  );
}
