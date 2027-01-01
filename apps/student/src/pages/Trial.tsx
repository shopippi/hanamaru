import { useState, type FormEvent } from 'react';
import { Button, ConfirmDialog, TextArea, TextField, Turnstile, Warning, fieldErrors, fmtDate, fmtTimeRange, focusFirstError, useLoad, AuthFrame, IconChevronRight } from '@hanamaru/ui';
import { api, TURNSTILE_SITE_KEY } from '../api.js';

// 体験レッスン（3.7）。ログインなしで使う。
// TR-01: 申込フォーム。TR-02: 体験専用の枠が公開されていれば、その場で予約できる

interface PublicSlot {
  teacherId: string;
  teacherName: string;
  lessonTypeId: string;
  lessonTypeName: string;
  startsAt: string;
  endsAt: string;
}

export function Trial() {
  const slots = useLoad(() => api.get<PublicSlot[]>('/trial/slots').catch(() => null), []);
  const [form, setForm] = useState({ name: '', guardianName: '', email: '', phone: '', instrument: '', preferredTimes: '', message: '' });
  const [captchaToken, setCaptchaToken] = useState('');
  const [picked, setPicked] = useState<PublicSlot | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<{ slot: PublicSlot | null } | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const validate = () => {
    const local: Record<string, string> = {};
    if (!form.name.trim()) local.name = 'お名前を入力してください';
    if (!form.email.trim()) local.email = 'メールアドレスを入力してください';
    else if (!form.email.includes('@')) local.email = 'メールアドレスの形式が正しくありません';
    setErrors(local);
    focusFirstError();
    return Object.keys(local).length === 0;
  };

  const send = async (slot: PublicSlot | null) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      if (slot) {
        await api.post('/trial/reservations', { ...form, captchaToken, slot: { teacherId: slot.teacherId, lessonTypeId: slot.lessonTypeId, startsAt: slot.startsAt } });
        setDone({ slot });
      } else {
        await api.post('/trial/requests', { ...form, captchaToken });
        setDone({ slot: null });
      }
    } catch (err) {
      setErrors(fieldErrors(err));
      focusFirstError();
      setError(err instanceof Error ? err.message : '送信できませんでした');
      slots.reload();
    } finally {
      setPending(false);
      setPicked(null);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (validate()) void send(null);
  };

  if (done) {
    return (
      <AuthFrame title={done.slot ? '体験レッスンを予約しました' : 'お申し込みを受け付けました'}>
        {done.slot ? (
          <dl className="summary">
            <div>
              <dt>日時</dt>
              <dd className="num">
                <span className="nowrap">{fmtDate(done.slot.startsAt)}</span>
                <span className="nowrap">{fmtTimeRange(done.slot.startsAt, done.slot.endsAt)}</span>
              </dd>
            </div>
            <div>
              <dt>講師</dt>
              <dd>{done.slot.teacherName}</dd>
            </div>
          </dl>
        ) : (
          <p>日時を決めて、教室からメールでご連絡します。</p>
        )}
        <div className="stack-sm">
          <p>
            <strong>{form.email}</strong> に確認のメールをお送りしました。届かないときは、迷惑メールのフォルダもご確認ください。
          </p>
          <p>宛先が違うときは、もう一度お申し込みください。</p>
          <p>体験レッスンの料金は、当日教室でお支払いください。</p>
        </div>
      </AuthFrame>
    );
  }

  const available = slots.data ?? null;
  const hasSlots = !!available && available.length > 0;
  return (
    <AuthFrame title="体験レッスンのお申し込み" description={`${hasSlots ? '空いている日時から、そのまま予約できます。' : '日時は教室からメールでご連絡します。'}料金は当日、教室でお支払いください。`} links={<a href="/login">生徒の方はこちら（ログイン）</a>}>
      <form className="stack-lg" onSubmit={submit} noValidate>
        {error && <Warning title={error} />}
        <div className="stack">
          <TextField label="レッスンを受ける方のお名前" autoComplete="name" value={form.name} error={errors.name} onChange={set('name')} />
          <TextField label="保護者のお名前" optional hint="お子さまのお申し込みのとき" autoComplete="name" value={form.guardianName} onChange={set('guardianName')} />
          <TextField label="メールアドレス" hint="この宛先に、日時をお送りします" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" value={form.email} error={errors.email} onChange={set('email')} />
          <TextField label="電話番号" optional type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} />
          <TextField label="習いたい楽器" optional value={form.instrument} onChange={set('instrument')} />
        </div>
        <div className="stack">
          <TextArea label="ご希望の日時" optional hint="例: 平日の16時以降、土曜の午前" value={form.preferredTimes} onChange={set('preferredTimes')} />
          <TextArea label="ご質問など" optional value={form.message} onChange={set('message')} />
        </div>
        <Turnstile siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} />
        {hasSlots ? (
          <section className="stack-sm">
            <h2>日時を選んで予約する</h2>
            <ul className="list choices plain">
              {available.map((s) => (
                <li key={s.teacherId + s.startsAt}>
                  <button type="button" className="choice" onClick={() => validate() && setPicked(s)}>
                    <span className="list-row-main">
                      <span className="list-title num">
                        <span className="nowrap">{fmtDate(s.startsAt)}</span>
                        <span className="nowrap">{fmtTimeRange(s.startsAt, s.endsAt)}</span>
                      </span>
                      <span className="list-meta">
                        {s.teacherName}・{s.lessonTypeName}
                      </span>
                    </span>
                    <IconChevronRight className="muted" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <div className="stack-sm">
          {hasSlots && <p>合う時間がなければ、日時を決めずに申し込めます。教室からメールでご連絡します。</p>}
          <Button type="submit" variant={hasSlots ? 'secondary' : 'primary'} block pending={pending && !picked}>
            {hasSlots ? '日時を決めずに申し込む' : '申し込む'}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={!!picked}
        title="この枠で体験レッスンを予約しますか"
        confirmLabel="予約する"
        pending={pending}
        onCancel={() => setPicked(null)}
        onConfirm={() => void send(picked)}
      >
        {picked && (
          <dl className="summary">
            <div>
              <dt>日時</dt>
              <dd className="num">
                <span className="nowrap">{fmtDate(picked.startsAt)}</span>
                <span className="nowrap">{fmtTimeRange(picked.startsAt, picked.endsAt)}</span>
              </dd>
            </div>
            <div>
              <dt>講師</dt>
              <dd>{picked.teacherName}</dd>
            </div>
            <div>
              <dt>レッスン</dt>
              <dd>{picked.lessonTypeName}</dd>
            </div>
            <div>
              <dt>メール</dt>
              <dd>{form.email}</dd>
            </div>
          </dl>
        )}
      </ConfirmDialog>
    </AuthFrame>
  );
}
