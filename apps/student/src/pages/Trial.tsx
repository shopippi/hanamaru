import { useState, type FormEvent, type ReactNode } from 'react';
import { Button, ConfirmDialog, TextArea, TextField, Turnstile, Warning, fieldErrors, fmtDate, fmtTimeRange, focusFirstError, useLoad, AuthFrame, useUnsaved } from '@hanamaru/ui';
import { api, TURNSTILE_SITE_KEY } from '../api.js';
import { Contact } from '../contact.js';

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

/** 空いている日時を、はじめに出す数 */
const FIRST_SLOTS = 6;

export function Trial() {
  const slots = useLoad(() => api.get<PublicSlot[]>('/trial/slots').catch(() => null), []);
  const [form, setForm] = useState({ name: '', guardianName: '', email: '', phone: '', instrument: '', preferredTimes: '', message: '' });
  const [captchaToken, setCaptchaToken] = useState('');
  /** 選んだ日時の番号（slots の順）。'other' は合う日時がない */
  const [choice, setChoice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [all, setAll] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<{ slot: PublicSlot | null } | null>(null);
  useUnsaved(!done && !pending && Object.values(form).some(Boolean));
  const available = slots.data ?? [];
  const hasSlots = available.length > 0;
  const picked = choice && choice !== 'other' ? (available[Number(choice)] ?? null) : null;
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const validate = () => {
    const local: Record<string, string> = {};
    if (hasSlots && !choice) local.slot = '日時を選んでください';
    if (!form.name.trim()) local.name = 'お名前を入力してください';
    if (!form.email.trim()) local.email = 'メールアドレスを入力してください';
    else if (!form.email.includes('@')) local.email = 'メールアドレスの形式が正しくありません';
    if (!form.instrument.trim()) local.instrument = '習いたい楽器を入力してください（決まっていなければ「未定」）';
    if (!picked && (!hasSlots || choice === 'other') && !form.preferredTimes.trim()) local.preferredTimes = 'ご希望の日時を入力してください（決まっていなければ「未定」）';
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
      setConfirming(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    if (picked) setConfirming(true);
    else void send(null);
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
          <p>体験レッスンの料金は、当日教室でお支払いください。</p>
          <p>宛先が違うときや、ご都合が変わったときは、教室にご連絡ください。</p>
          <Contact />
        </div>
      </AuthFrame>
    );
  }

  const when = (slot: PublicSlot): ReactNode => (
    <>
      <span className="nowrap">{fmtDate(slot.startsAt)}</span>
      <span className="nowrap">{fmtTimeRange(slot.startsAt, slot.endsAt)}</span>
    </>
  );
  // 先の日時まで長く並べない。残りは押して出す
  const shown = all ? available : available.slice(0, FIRST_SLOTS);
  return (
    <AuthFrame title="体験レッスンのお申し込み" description={`${hasSlots ? '空いている日時から、そのまま予約できます。' : '日時は教室からメールでご連絡します。'}料金は当日、教室でお支払いください。`} links={<a href="/login">生徒の方はこちら（ログイン）</a>}>
      <form className="stack-lg" onSubmit={submit} noValidate>
        {error && <Warning title={error} />}
        {hasSlots && (
          <fieldset aria-describedby={errors.slot ? 'slot-error' : undefined}>
            <legend className="section-legend">日時</legend>
            <div className="choices">
              {shown.map((s, i) => (
                <label key={s.teacherId + s.startsAt} className="choice">
                  <input type="radio" name="slot" checked={choice === String(i)} aria-invalid={errors.slot ? true : undefined} onChange={() => setChoice(String(i))} />
                  <span>
                    <span className="list-title num">{when(s)}</span>
                    <span className="list-meta">
                      {s.teacherName}・{s.lessonTypeName}
                    </span>
                  </span>
                </label>
              ))}
              <label className="choice">
                <input type="radio" name="slot" checked={choice === 'other'} aria-invalid={errors.slot ? true : undefined} onChange={() => setChoice('other')} />
                <span>
                  <span className="list-title">合う日時がない</span>
                  <span className="list-meta">ご希望をうかがい、教室からメールでご連絡します</span>
                </span>
              </label>
            </div>
            {!all && available.length > FIRST_SLOTS && (
              <button type="button" className="link-btn" onClick={() => setAll(true)}>
                ほかの日時も見る（{available.length - FIRST_SLOTS}件）
              </button>
            )}
            {errors.slot && (
              <p className="field-error" id="slot-error" role="alert">
                {errors.slot}
              </p>
            )}
          </fieldset>
        )}
        <div className="stack">
          <TextField label="レッスンを受ける方のお名前" autoComplete="off" value={form.name} error={errors.name} onChange={set('name')} />
          <TextField label="保護者のお名前" optional hint="お子さまのお申し込みのとき" autoComplete="name" value={form.guardianName} onChange={set('guardianName')} />
          <TextField label="メールアドレス" hint="この宛先に、日時をお送りします" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" value={form.email} error={errors.email} onChange={set('email')} />
          <TextField label="電話番号" optional type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} />
          <TextField label="習いたい楽器" hint="決まっていなければ「未定」と入れてください" value={form.instrument} error={errors.instrument} onChange={set('instrument')} />
          {(!hasSlots || choice === 'other') && (
            <TextArea label="ご希望の日時" hint="例: 平日の16時以降、土曜の午前。決まっていなければ「未定」" value={form.preferredTimes} error={errors.preferredTimes} onChange={set('preferredTimes')} />
          )}
          <TextArea label="ご質問など" optional value={form.message} onChange={set('message')} />
        </div>
        <Turnstile siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} />
        <Button type="submit" block pending={pending && !picked}>
          {picked ? '内容を確かめる' : '申し込む'}
        </Button>
      </form>
      <ConfirmDialog
        open={confirming && !!picked}
        title="この内容で体験レッスンを予約しますか"
        confirmLabel="予約する"
        pending={pending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void send(picked)}
      >
        {picked && (
          <dl className="summary">
            <div>
              <dt>日時</dt>
              <dd className="num">
                {when(picked)}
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
              <dt>お名前</dt>
              <dd>{form.name}</dd>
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
