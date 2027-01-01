import '@hanamaru/ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom';
import { LoginPage, NotFound, PageBoundary, PageEffects, ResetRequestPage, SetPasswordPage, ToastProvider, followDeviceTextSize } from '@hanamaru/ui';
import { api } from './api.js';
import { Layout } from './layout.js';
import { Availability } from './pages/Availability.js';
import { Lessons } from './pages/Lessons.js';
import { Profile } from './pages/Profile.js';
import { Record } from './pages/Record.js';
import { Reviews } from './pages/Reviews.js';
import { StudentPage, Students } from './pages/Students.js';

// 講師の画面（staff.hanamarumusic.com）

function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return <LoginPage api={api} title="講師ログイン" portal="講師" onLoggedIn={() => navigate(params.get('next') ?? '/', { replace: true })} />;
}

// 端末の文字サイズの設定に合わせる（MB-09）
followDeviceTextSize();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <PageEffects site="はなまる音楽教室 講師" />
      <ToastProvider>
        <PageBoundary>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            path="/reset-password"
            element={new URLSearchParams(location.search).has('token') ? <SetPasswordPage api={api} mode="reset" /> : <ResetRequestPage api={api} captchaSiteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY} />}
          />
          <Route path="/invite" element={<SetPasswordPage api={api} mode="invite" />} />
          <Route element={<Layout />}>
            <Route index element={<Lessons />} />
            <Route path="/reviews" element={<Reviews />} />
            <Route path="/lessons/:id/record" element={<Record />} />
            <Route path="/students" element={<Students />} />
            <Route path="/students/:id" element={<StudentPage />} />
            <Route path="/availability" element={<Availability />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
        </PageBoundary>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
