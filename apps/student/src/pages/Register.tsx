import { useState, type FormEvent } from 'react';
import { Button, Loadable, PasswordField, Skeleton, TextField, Turnstile, Warning, fieldErrors, useLoad, AuthFrame, MailText, focusFirstError, useAction, useUnsaved } from '@hanamaru/ui';
import { api, TURNSTILE_SITE_KEY } from '../api.js';
import { Contact } from '../contact.js';

// 自己登録（ST-02）と招待コードでの登録（ST-03）。OFF のときは登録画面を出さない

export function Register() {
  const { state, reload } = useLoad(() => api.get<{ enabled: boolean; inviteCodeRequired: boolean }>('/registration'), []);
  const [form, setForm] = useState({ email: '', password: '', guardianName: '', studentName: '', phone: '', inviteCode: '' });
  const [captchaToken, setCaptchaToken] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const register = useAction(async () => {
    setError(null);
    try {
      await api.post('/registration', { ...form, inviteCode: form.inviteCode || undefined, captchaToken });
      setDone(true);
    } catch (err) {
      const fields = fieldErrors(err);
      setErrors(fields);
      focusFirstError();
      if (Object.keys(fields).length === 0) setError(err instanceof Error ? err.message : '登録できませんでした');
    }
  });
  const { pending } = register;
  useUnsaved(!done && !pending && Object.values(form).some(Boolean));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!form.studentName.trim()) local.studentName = 'レッスンを受ける方のお名前を入力してください';
    if (!form.email.trim()) local.email = 'メールアドレスを入力してください';
    else if (!form.email.includes('@')) local.email = 'メールアドレスの形式が正しくありません';
    if (form.password.length < 8) local.password = 'パスワードは8文字以上にしてください';
    if (!form.phone.trim()) local.phone = '電話番号を入力してください';
    setErrors(local);
    focusFirstError();
    if (Object.keys(local).length === 0) void register.run();
  };

  return (
    <AuthFrame title={done ? '登録しました' : '新規登録'} links={<a href="/login">ログイン画面へ戻る</a>}>
        <Loadable state={state} reload={reload} skeleton={<Skeleton lines={6} />}>
          {(opt) =>
            !opt.enabled ? (
              <div className="stack-sm">
                <p>この画面からの登録は受け付けていません。入会をご希望の方は、教室にご連絡ください。</p>
                <Contact />
              </div>
            ) : done ? (
              <div className="stack">
                <p>教室で確認したあと、入会手続きができます。お支払いが済むと、予約できます。</p>
                <p>
                  ログインには <strong><MailText>{form.email}</MailText></strong> を使います。宛先が違うときは、教室にご連絡ください。
                </p>
                <Contact />
                <a className="btn btn-primary btn-block" href="/login">
                  ログイン画面へ
                </a>
              </div>
            ) : (
              <form className="stack" onSubmit={submit} noValidate>
                {opt.inviteCodeRequired && (
                  <TextField label="招待コード" required hint="入会のときにお渡ししたコード" autoCapitalize="characters" autoComplete="off" value={form.inviteCode} error={errors.inviteCode} onChange={set('inviteCode')} />
                )}
                <TextField label="レッスンを受ける方のお名前" required autoComplete="off" value={form.studentName} error={errors.studentName} onChange={set('studentName')} />
                <TextField label="保護者のお名前" optional hint="レッスンを受ける方が未成年のとき" autoComplete="name" value={form.guardianName} error={errors.guardianName} onChange={set('guardianName')} />
                <TextField label="電話番号" required type="tel" inputMode="tel" autoComplete="tel" value={form.phone} error={errors.phone} onChange={set('phone')} />
                <TextField label="メールアドレス" required hint="ログインに使います" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" value={form.email} error={errors.email} onChange={set('email')} />
                <PasswordField label="パスワード" required hint="8文字以上" autoComplete="new-password" value={form.password} error={errors.password} onChange={set('password')} />
                <Turnstile siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} />
                {error && <Warning live title={error} />}
                <Button type="submit" block pending={pending}>
                  登録する
                </Button>
              </form>
            )
          }
        </Loadable>
    </AuthFrame>
  );
}
