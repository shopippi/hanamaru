import { useEffect, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { ApiError, fieldErrors, type Api } from './api.js';
import { Button, OfflineBanner, TextField, Warning } from './components.js';
import { focusFirstError, useLoad, useTight } from './hooks.js';
import { InitialMark, Wordmark } from './icons.js';

// ログイン・パスワード再設定・招待（3.1、ST-01）。3つのポータルで共通の画面

declare global {
  interface Window {
    turnstile?: {
      render(el: HTMLElement, opts: { sitekey: string; callback: (t: string) => void; 'expired-callback'?: () => void; language?: string }): string;
      reset(id?: string): void;
    };
  }
}

/** フォームのボット対策（NF-06）。サイトキーがなければ（開発時）何も出さない */
export function Turnstile({ siteKey, onToken }: { siteKey: string | undefined; onToken: (token: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    const el = ref.current;
    const render = () => window.turnstile?.render(el, { sitekey: siteKey, callback: onToken, 'expired-callback': () => onToken(''), language: 'ja' });
    if (window.turnstile) {
      render();
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = render;
    document.head.appendChild(s);
  }, [siteKey, onToken]);
  return siteKey ? <div ref={ref} /> : null;
}

/** パスワードの欄。打ち間違いに気づけるよう、下のチェックで文字を見せる */
export function PasswordField(props: Omit<ComponentProps<typeof TextField>, 'type'>) {
  const [shown, setShown] = useState(false);
  return (
    <div>
      <TextField {...props} type={shown ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <label className="checkbox show-password">
        <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
        入力した文字を表示する
      </label>
    </div>
  );
}

/** 講師・管理の画面に付ける小さな札 */
export const PortalTag = ({ children }: { children: string }) => <span className="portal-tag">{children}</span>;

/** 講師・管理の帯の左。教室名と札。並びきらないほど文字が大きいときは、札を引っ込める */
export function Brand({ tag }: { tag: string }) {
  const ref = useTight<HTMLAnchorElement>('.portal-tag');
  return (
    <a className="brand" href="/" ref={ref}>
      <Wordmark />
      <PortalTag>{tag}</PortalTag>
    </a>
  );
}

/**
 * ログインなどの1枚の画面。教室名を濃紺の面に置く（パソコンでは左、スマホでは上）。
 * hero はログインで、スマホの面を大きくとる
 */
export function AuthFrame({
  title,
  description,
  children,
  links,
  hero,
  portal,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  links?: ReactNode;
  hero?: boolean;
  portal?: string;
}) {
  return (
    <div className={hero ? 'auth hero' : 'auth'}>
      <a className="auth-brand" href="/">
        <InitialMark />
        <Wordmark />
        {portal && <PortalTag>{portal}</PortalTag>}
      </a>
      <main className="auth-main" id="main" tabIndex={-1}>
        <h1 className="page">{title}</h1>
        {description && <p className="auth-description">{description}</p>}
        <div className="stack-lg">
          <OfflineBanner />
          {children}
        </div>
        {links && <div className="auth-links">{links}</div>}
      </main>
    </div>
  );
}

export function LoginPage({
  api,
  title,
  onLoggedIn,
  footer,
  portal,
  help,
}: {
  api: Api;
  title: string;
  onLoggedIn: (result: { mfa: 'none' | 'verify' | 'setup' }) => void;
  footer?: ReactNode;
  /** はじめての人への案内と、困ったときの連絡先 */
  help?: ReactNode;
  /** 講師・管理の画面の札。生徒の画面では付けない */
  portal?: string;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      onLoggedIn(await api.post<{ mfa: 'none' | 'verify' | 'setup' }>('/auth/login', { email, password }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ログインできませんでした');
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthFrame
      title={title}
      hero
      portal={portal}
      links={
        <>
          <a href="/reset-password">パスワードを忘れた方</a>
          {help && <div className="auth-help">{help}</div>}
          {footer}
        </>
      }
    >
      <form className="stack" onSubmit={submit} noValidate>
        {error && <Warning live title={error} />}
        <TextField
          label="メールアドレス"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <PasswordField
          label="パスワード"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="submit" block pending={pending} pendingLabel="ログインしています…">
          ログイン
        </Button>
      </form>
    </AuthFrame>
  );
}

export function ResetRequestPage({ api, captchaSiteKey, help }: { api: Api; captchaSiteKey?: string; /** 困ったときの連絡先 */ help?: ReactNode }) {
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await api.post('/auth/password-reset', { email, captchaToken: token || undefined });
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '送信できませんでした');
    } finally {
      setPending(false);
    }
  };

  if (sent) {
    return (
      <AuthFrame title="メールを確認してください">
        <p>
          <strong className="nowrap-soft">{email}</strong> が登録されていれば、パスワード再設定のリンクが届きます。リンクを開いて、新しいパスワードを決めてください。
        </p>
        <div className="stack-sm">
          <p>届かないときは、迷惑メールのフォルダと、アドレスの間違いをご確認ください。{help && 'それでも届かなければ、教室にご連絡ください。'}</p>
          {help}
        </div>
        <a className="btn btn-secondary btn-block" href="/login">
          ログイン画面へ
        </a>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="パスワードの再設定" description="登録したメールアドレスを入力してください。再設定のリンクをお送りします。" links={<><a href="/login">ログイン画面へ戻る</a>{help && <div className="auth-help"><p>登録したアドレスが分からないときは、教室にご連絡ください。</p>{help}</div>}</>}>
      <form className="stack" onSubmit={submit} noValidate>
        {error && <Warning live title={error} />}
        <TextField
          label="メールアドレス"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Turnstile siteKey={captchaSiteKey} onToken={setToken} />
        <Button type="submit" block pending={pending}>
          再設定のリンクを送る
        </Button>
      </form>
    </AuthFrame>
  );
}

/** 招待リンク・再設定リンクから開く画面。URL の token でパスワードを設定する */
export function SetPasswordPage({ api, mode, help }: { api: Api; mode: 'invite' | 'reset'; /** 困ったときの連絡先 */ help?: ReactNode }) {
  const token = new URLSearchParams(location.search).get('token') ?? '';
  // 期限が切れたリンクなら、パスワードを決めてもらう前に知らせる。確かめられないときは、そのまま進める
  const check = useLoad(() => (token ? api.post<{ usable: boolean }>('/auth/password/check', { token }).catch(() => ({ usable: true })) : Promise.resolve({ usable: false })), [token]);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    // 送信前に欄の下に理由を出す。入力した内容は消さない（UI-16）
    const local: Record<string, string> = {};
    if (password.length < 8) local.password = 'パスワードは8文字以上にしてください';
    if (password !== confirm) local.confirm = '確認用のパスワードが一致しません';
    setErrors(local);
    focusFirstError();
    if (Object.keys(local).length) return;
    setPending(true);
    setError(null);
    try {
      await api.post('/auth/password', { token, password });
      setDone(true);
    } catch (err) {
      setErrors(fieldErrors(err));
      focusFirstError();
      setError(err instanceof ApiError ? err.message : '設定できませんでした');
    } finally {
      setPending(false);
    }
  };

  const title = mode === 'invite' ? 'パスワードの設定' : '新しいパスワードの設定';
  if (done) {
    return (
      <AuthFrame title="設定しました">
        <p>{mode === 'invite' ? '招待メールが届いたメールアドレスと、いま決めたパスワードでログインしてください。' : '新しいパスワードでログインしてください。'}</p>
        <a className="btn btn-primary btn-block" href="/login">
          ログイン画面へ
        </a>
      </AuthFrame>
    );
  }
  if (check.data && !check.data.usable) {
    return (
      <AuthFrame title="このリンクは使えません">
        <div className="stack-sm">
          <p>有効期限が切れたか、すでに使われたリンクです。</p>
          <p>パスワードをまだ決めていない方は、新しいリンクを受け取ってください。</p>
        </div>
        <div className="stack-sm">
          <a className="btn btn-primary btn-block" href="/reset-password">
            新しいリンクを受け取る
          </a>
          <a className="btn btn-secondary btn-block" href="/login">
            ログイン画面へ
          </a>
        </div>
        {help}
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title={title} links={help && <div className="auth-help"><p>うまくいかないときは、教室にご連絡ください。</p>{help}</div>} description={mode === 'invite' ? 'ログインに使うパスワードを決めてください。メールアドレスは、招待メールが届いたものを使います。' : undefined}>
      <form className="stack" onSubmit={submit} noValidate>
        {error && <Warning live title={error} />}
        <PasswordField
          label="パスワード"
          hint="8文字以上"
          autoComplete="new-password"
          value={password}
          error={errors.password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <TextField
          label="パスワード（確認）"
          type="password"
          autoComplete="new-password"
          value={confirm}
          error={errors.confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <Button type="submit" block pending={pending}>
          設定する
        </Button>
      </form>
    </AuthFrame>
  );
}
