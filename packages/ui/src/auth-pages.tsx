import { useEffect, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { ApiError, fieldErrors, type Api } from './api.js';
import { Button, MailText, OfflineBanner, TextField, Warning } from './components.js';
import { focusFirstError, useAction, useLoad, useTight } from './hooks.js';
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
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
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
    // 読み込めないと送れないので、理由を出す。入力した内容は残る
    s.onerror = () => (s.remove(), setFailed(true));
    document.head.appendChild(s);
  }, [siteKey, onToken, tries]);
  if (!siteKey) return null;
  return (
    <div>
      <div ref={ref} />
      {failed && (
        <Warning live title="送信前の確認を読み込めませんでした">
          <div className="stack-sm">
            <p>電波のある場所で、もう一度お試しください。</p>
            <Button variant="secondary" onClick={() => (setFailed(false), setTries((n) => n + 1))}>
              もう一度読み込む
            </Button>
          </div>
        </Warning>
      )}
    </div>
  );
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
  // 同じ画面のまま中身が替わったら（送信したあとなど）、新しい見出しへ移って読み上げる
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(title);
  useEffect(() => {
    if (shown.current === title) return;
    shown.current = title;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [title]);
  return (
    <div className={hero ? 'auth hero' : 'auth'}>
      <a className="auth-brand" href="/">
        <InitialMark />
        <Wordmark />
        {portal && <PortalTag>{portal}</PortalTag>}
      </a>
      <main className="auth-main" id="main" tabIndex={-1}>
        <h1 className="page" ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {description && <div className="auth-description">{description}</div>}
        <div className="stack-lg">
          <OfflineBanner />
          {children}
        </div>
        {links && <div className="auth-links">{links}</div>}
      </main>
    </div>
  );
}

const emailError = (email: string): Record<string, string> =>
  !email.trim() ? { email: 'メールアドレスを入力してください' } : !email.includes('@') ? { email: 'メールアドレスの形式が正しくありません' } : {};

// パスワードを決めた直後のログインで、アドレスを入れ直さなくてよいように、このタブのあいだだけ覚える
const LOGIN_KEY = 'hanamaru.login';
function justSet(): string {
  try {
    return sessionStorage.getItem(LOGIN_KEY) ?? '';
  } catch {
    return '';
  }
}
function rememberLogin(email: string | null): void {
  try {
    if (email) sessionStorage.setItem(LOGIN_KEY, email);
    else sessionStorage.removeItem(LOGIN_KEY);
  } catch {
    // 保存できない端末では、アドレスを入れてもらう
  }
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
  const [email, setEmail] = useState(justSet);
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const { run, pending } = useAction(async () => {
    setError(null);
    try {
      const result = await api.post<{ mfa: 'none' | 'verify' | 'setup' }>('/auth/login', { email, password });
      rememberLogin(null);
      onLoggedIn(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ログインできませんでした');
    }
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const local = { ...emailError(email), ...(password ? {} : { password: 'パスワードを入力してください' }) };
    setErrors(local);
    focusFirstError();
    if (Object.keys(local).length === 0) void run();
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
          error={errors.email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <PasswordField
          label="パスワード"
          autoComplete="current-password"
          required
          value={password}
          error={errors.password}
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
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const { run, pending } = useAction(async () => {
    setError(null);
    try {
      await api.post('/auth/password-reset', { email, captchaToken: token || undefined });
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '送信できませんでした');
    }
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = emailError(email);
    setErrors(local);
    focusFirstError();
    if (Object.keys(local).length === 0) void run();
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
          error={errors.email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Turnstile siteKey={captchaSiteKey} onToken={setToken} />
        <Button type="submit" block pending={pending}>
          <span>再設定のリンクを<wbr />送る</span>
        </Button>
      </form>
    </AuthFrame>
  );
}

/** 招待リンク・再設定リンクから開く画面。URL の token でパスワードを設定する */
export function SetPasswordPage({ api, mode, help }: { api: Api; mode: 'invite' | 'reset'; /** 困ったときの連絡先 */ help?: ReactNode }) {
  const token = new URLSearchParams(location.search).get('token') ?? '';
  // 期限が切れたリンクなら、パスワードを決めてもらう前に知らせる。確かめられないときは、そのまま進める
  const check = useLoad(() => (token ? api.post<{ usable: boolean; email: string | null }>('/auth/password/check', { token }).catch(() => ({ usable: true, email: null })) : Promise.resolve({ usable: false, email: null })), [token]);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const email = check.data?.email ?? null;
  const { run, pending } = useAction(async () => {
    setError(null);
    try {
      await api.post('/auth/password', { token, password });
      rememberLogin(email);
      setDone(true);
    } catch (err) {
      setErrors(fieldErrors(err));
      focusFirstError();
      setError(err instanceof ApiError ? err.message : '設定できませんでした');
    }
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // 送信前に欄の下に理由を出す。入力した内容は消さない（UI-16）
    const local: Record<string, string> = {};
    if (password.length < 8) local.password = 'パスワードは8文字以上にしてください';
    if (password !== confirm) local.confirm = '確認用のパスワードが一致しません';
    setErrors(local);
    focusFirstError();
    if (Object.keys(local).length === 0) void run();
  };

  const title = mode === 'invite' ? 'パスワードの設定' : '新しいパスワードの設定';
  if (done) {
    return (
      <AuthFrame title="設定しました">
        <p>{email ? <><strong><MailText>{email}</MailText></strong> と、いま決めたパスワードでログインしてください。</> : '招待や再設定のメールが届いたメールアドレスと、いま決めたパスワードでログインしてください。'}</p>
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
    <AuthFrame title={title} links={help && <div className="auth-help"><p>うまくいかないときは、教室にご連絡ください。</p>{help}</div>} description={mode === 'invite' ? 'ログインに使うパスワードを決めてください。' : undefined}>
      <form className="stack" onSubmit={submit} noValidate>
        {error && <Warning live title={error} />}
        {/* どのアドレスでログインするかを見せ、端末のパスワード帳にも、アドレスと一緒に覚えさせる */}
        {email && <TextField label="ログインに使うメールアドレス" type="email" autoComplete="username" readOnly value={email} />}
        <PasswordField
          label="パスワード"
          hint="8文字以上"
          required
          autoComplete="new-password"
          value={password}
          error={errors.password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <TextField
          label="パスワード（確認）"
          type="password"
          required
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
