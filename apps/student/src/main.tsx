import '@hanamaru/ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom';
import { LoginPage, NotFound, PageBoundary, PageEffects, ResetRequestPage, SetPasswordPage, ToastProvider, followDeviceTextSize, useLoad } from '@hanamaru/ui';
import { api, TURNSTILE_SITE_KEY } from './api.js';
import { Contact } from './contact.js';
import { Layout } from './layout.js';
import { Book } from './pages/Book.js';
import { Enroll } from './pages/Enroll.js';
import { Home } from './pages/Home.js';
import { Register } from './pages/Register.js';
import { Reservations } from './pages/Reservations.js';
import { Teachers } from './pages/Teachers.js';
import { Trial } from './pages/Trial.js';

function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // 新規登録を受け付けていない間は、行き止まりになるリンクを出さない（ST-02、ST-03）
  const registration = useLoad(() => api.get<{ enabled: boolean }>('/registration').catch(() => ({ enabled: false })), []);
  return (
    <LoginPage
      api={api}
      title="生徒・保護者の方のログイン"
      onLoggedIn={() => navigate(params.get('next') ?? '/', { replace: true })}
      help={
        <>
          <p>はじめての方は、教室からのメールにあるリンクで、パスワードを決めてください。</p>
          <p>メールが届かないときや、ログインできないときは、教室にご連絡ください。</p>
          <Contact />
        </>
      }
      footer={
        <div className="auth-more">
          {registration.data?.enabled && (
            <a className="btn btn-secondary" href="/register">
              新規登録
            </a>
          )}
          <a className="btn btn-secondary" href="/trial">
            体験を申し込む
          </a>
        </div>
      }
    />
  );
}

function App() {
  return (
    <BrowserRouter>
      <PageEffects site="はなまる音楽教室" />
      <ToastProvider>
        <PageBoundary>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/reset-password" element={new URLSearchParams(location.search).has('token') ? <SetPasswordPage api={api} mode="reset" help={<Contact />} /> : <ResetRequestPage api={api} captchaSiteKey={TURNSTILE_SITE_KEY} help={<Contact />} />} />
          <Route path="/invite" element={<SetPasswordPage api={api} mode="invite" help={<Contact />} />} />
          <Route path="/register" element={<Register />} />
          <Route path="/trial" element={<Trial />} />
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="/book" element={<Book />} />
            <Route path="/reservations" element={<Reservations />} />
            <Route path="/teachers" element={<Teachers />} />
            <Route path="/enroll" element={<Enroll />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
        </PageBoundary>
      </ToastProvider>
    </BrowserRouter>
  );
}

followDeviceTextSize();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// ホーム画面アプリ（4.5）。新しい版が公開されたら、次に開いたときに自動で切り替える（PW-05）。
// 入力の途中で画面が変わらないよう、アプリが裏に回ってから戻ってきたときに読み込み直す
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // はじめて開いたときの受け持ちの開始は、更新ではない
  const had = !!navigator.serviceWorker.controller;
  let updated = false;
  // 入力の途中で別のアプリ（メールやパスワード帳）を見て戻ってきても、書いた内容を消さない。次の画面へ移ってから読み込み直す
  let typedOn = '';
  for (const type of ['input', 'change']) document.addEventListener(type, () => (typedOn = location.href), true);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    updated = had;
  });
  void navigator.serviceWorker.register('/sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (updated && typedOn !== location.href && !document.querySelector('dialog[open]')) location.reload();
      else void reg.update();
    });
  });
}
