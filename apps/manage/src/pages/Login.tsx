import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AuthFrame, Button, LoginPage, TextField, Warning } from '@hanamaru/ui';
import { api } from '../api.js';

// 管理者のログイン。二段階認証（AU-06）: 初回は認証アプリの登録、2回目以降は6桁の確認コード

export function Login() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [step, setStep] = useState<'password' | 'verify' | 'setup'>(params.get('step') === 'mfa' ? 'verify' : 'password');
  const done = () => navigate(params.get('next') ?? '/', { replace: true });
  if (step === 'password') {
    return <LoginPage api={api} title="管理画面ログイン" portal="管理" onLoggedIn={(r) => (r.mfa === 'none' ? done() : setStep(r.mfa))} />;
  }
  return <Mfa setup={step === 'setup'} onDone={done} />;
}

function Mfa({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const [secret, setSecret] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const start = async () => {
    setPending(true);
    setError(null);
    try {
      setSecret(await api.post<{ secret: string; uri: string }>('/auth/mfa/setup'));
    } catch (e) {
      setError(e instanceof Error ? e.message : '認証アプリの登録を始められませんでした。もう一度お試しください');
    } finally {
      setPending(false);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await api.post('/auth/mfa/verify', { code });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : '確認できませんでした');
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthFrame portal="管理" title="二段階認証" description={setup ? undefined : '認証アプリに表示されている6桁の確認コードを入力してください。'}>
      <form className="stack-lg" onSubmit={submit} noValidate>
        {setup && !secret && (
          <div className="stack">
            <p>管理画面では、パスワードに加えて認証アプリ（Google Authenticator など）の確認コードを使います。最初に認証アプリを登録してください。</p>
            {error && <Warning live title={error} />}
            <Button block onClick={() => void start()} pending={pending}>
              認証アプリを登録する
            </Button>
          </div>
        )}
        {setup && secret && (
          <div className="stack">
            <p>認証アプリで「セットアップキーを入力」を選び、次のキーを入力してください。スマホでこの画面を開いている場合は、下のリンクから登録できます。</p>
            <p className="secret-key num">
              {secret.secret.replace(/(.{4})/g, '$1 ').trim()}
            </p>
            <a className="btn btn-secondary btn-block" href={secret.uri}>
              認証アプリで開く
            </a>
          </div>
        )}
        {(!setup || secret) && (
          <div className="stack">
            <TextField
              label="確認コード（6桁）"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
            {error && <Warning live title={error} />}
            <Button type="submit" block pending={pending} disabled={code.length !== 6}>
              確認する
            </Button>
          </div>
        )}
      </form>
    </AuthFrame>
  );
}
