import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, Button, ConfirmDialog, Skeleton, TextArea, TextField, Turnstile, Warning, fieldErrors, fmtDate, fmtTimeRange, focusFirstError, useAction, useLoad, AuthFrame, FieldError, LessonLine, LessonName, MailText, useUnsaved } from '@hanamaru/ui';
import { SITE_URL, api, TURNSTILE_SITE_KEY } from '../api.js';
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

const slotKey = (s: PublicSlot) => `${s.teacherId}/${s.lessonTypeId}/${s.startsAt}`;

/** 空いている日時を、はじめに出す数 */
const FIRST_SLOTS = 6;

export function Trial() {
  const slots = useLoad(() => api.get<PublicSlot[]>('/trial/slots').catch(() => null), []);
  const [form, setForm] = useState({ name: '', guardianName: '', email: '', phone: '', instrument: '', preferredTimes: '', message: '' });
  const [captchaToken, setCaptchaToken] = useState('');
  /** 選んだ日時（slotKey）。並び順では持たない: 読み直して枠が減ると、別の日時を指してしまう。'other' は合う日時がない */
  const [choice, setChoice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [all, setAll] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ slot: PublicSlot | null } | null>(null);
  const available = slots.data ?? [];
  const hasSlots = available.length > 0;
  // 空きを読み込み終えるまでは、欄を出さない（書き始めた欄が、あとから出た日時に押し下げられないように）
  const waiting = !slots.data && (slots.state.kind === 'idle' || slots.state.kind === 'loading');
  const picked = available.find((s) => slotKey(s) === choice) ?? null;
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const validate = () => {
    const local: Record<string, string> = {};
    if (hasSlots && !picked && choice !== 'other') local.slot = '日時を選んでください';
    if (!form.name.trim()) local.name = 'お名前を入力してください';
    if (!form.email.trim()) local.email = 'メールアドレスを入力してください';
    else if (!form.email.includes('@')) local.email = 'メールアドレスの形式が正しくありません';
    setErrors(local);
    focusFirstError();
    return Object.keys(local).length === 0;
  };

  const { run: send, pending } = useAction(async (slot: PublicSlot | null) => {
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
      const message = err instanceof Error ? err.message : '送信できませんでした';
      const fields = fieldErrors(err);
      const taken = slot && err instanceof ApiError && err.code === 'rule';
      // 先に埋まった日時は選び直してもらう。ほかの誤りは、押したボタンのすぐ上に出す
      if (taken) setChoice('');
      setErrors(taken ? { slot: message } : fields);
      // 画面に欄のない誤りは、まとめて上に出す（どこが誤りか分からないまま止まらないように）
      if (!taken && !Object.keys(fields).some((k) => k in form)) setError(Object.values(fields)[0] ?? message);
      focusFirstError();
      slots.reload();
    } finally {
      setConfirming(false);
    }
  });

  useUnsaved(!done && !pending && Object.values(form).some(Boolean));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setConfirming(true);
  };

  if (done) {
    return (
      <AuthFrame title={done.slot ? '体験レッスンを予約しました' : 'お申し込みを受け付けました'}>
        {done.slot ? (
          <dl className="summary">
            <div>
              <dt>日時</dt>
              <dd className="num">
                <span className="nowrap">{fmtDate(done.slot.startsAt)}</span><wbr />
                <span className="nowrap">{fmtTimeRange(done.slot.startsAt, done.slot.endsAt)}</span>
              </dd>
            </div>
            <div>
              <dt>講師</dt>
              <dd className="regular">{done.slot.teacherName}</dd>
            </div>
          </dl>
        ) : (
          <p>日時を決めて、教室からメールでご連絡します。連絡が届かないときは、教室にお問い合わせください。</p>
        )}
        <div className="stack-sm">
          <p>
            <strong><MailText>{form.email}</MailText></strong> に確認のメールをお送りしました。届かないときは、迷惑メールのフォルダもご確認ください。
          </p>
          <p>体験レッスンの料金は当日、教室で現金でお支払いください。</p>
          <p>宛先が違うときや、ご都合が変わったときは、教室にご連絡ください。</p>
          <Contact />
        </div>
      </AuthFrame>
    );
  }

  const when = (slot: PublicSlot): ReactNode => (
    <>
      <span className="nowrap">{fmtDate(slot.startsAt)}</span><wbr />
      <span className="nowrap">{fmtTimeRange(slot.startsAt, slot.endsAt)}</span>
    </>
  );
  if (waiting) {
    return (
      <AuthFrame title="体験レッスンのお申し込み" links={<a href="/login">生徒の方はこちら（ログイン）</a>}>
        <Skeleton lines={2} />
        <Skeleton lines={6} />
      </AuthFrame>
    );
  }
  // 先の日時まで長く並べない。残りは押して出す
  const shown = all ? available : available.slice(0, FIRST_SLOTS);
  return (
    <AuthFrame title="体験レッスンのお申し込み" description={
        <>
          <p>{hasSlots ? '空いている日時から、そのまま予約できます。' : '日時は教室からメールでご連絡します。'}</p>
          {SITE_URL ? (
            <p>
              料金は当日、現金でいただきます。金額と教室の場所は、
              <a href={SITE_URL} target="_blank" rel="noreferrer">
                ホームページ
              </a>
              をご覧ください。
            </p>
          ) : (
            <>
              <p>料金は当日、現金でいただきます。金額と教室の場所は、教室にお問い合わせください。</p>
              <Contact />
            </>
          )}
        </>
      } links={<a href="/login">生徒の方はこちら（ログイン）</a>}>
      <form className="stack-lg" onSubmit={submit} noValidate>
        {hasSlots && (
          <fieldset aria-describedby={errors.slot ? 'slot-error' : undefined}>
            <legend className="section-legend">日時</legend>
            <div className="choices">
              {shown.map((s) => (
                <label key={slotKey(s)} className="choice">
                  <input type="radio" name="slot" checked={choice === slotKey(s)} aria-invalid={errors.slot ? true : undefined} onChange={() => setChoice(slotKey(s))} />
                  <span>
                    <span className="list-title num">{when(s)}</span>
                    <span className="list-meta">
                      <LessonLine teacher={s.teacherName} lesson={s.lessonTypeName} />
                    </span>
                  </span>
                </label>
              ))}
              <label className="choice">
                <input type="radio" name="slot" checked={choice === 'other'} aria-invalid={errors.slot ? true : undefined} onChange={() => setChoice('other')} />
                <span>
                  <span className="list-title">合う日時がない</span>
                  <span className="list-meta">ご希望をうかがい、教室からメールでご連絡します。</span>
                </span>
              </label>
            </div>
            {!all && available.length > FIRST_SLOTS && (
              <button type="button" className="link-btn" onClick={() => setAll(true)}>
                ほかの日時も見る（{available.length - FIRST_SLOTS}件）
              </button>
            )}
            {errors.slot && (
              <FieldError id="slot-error">{errors.slot}</FieldError>
            )}
          </fieldset>
        )}
        <fieldset className="form-group stack">
          <legend>連絡先</legend>
          <TextField label="レッスンを受ける方のお名前" required autoComplete="off" value={form.name} error={errors.name} onChange={set('name')} />
          <TextField label="保護者のお名前（お子さまが受けるとき）" autoComplete="name" value={form.guardianName} error={errors.guardianName} onChange={set('guardianName')} />
          <TextField label="メールアドレス" required hint="体験の日時を、このアドレスにお知らせします" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" value={form.email} error={errors.email} onChange={set('email')} />
          <TextField label="電話番号" optional hint="メールが届かないときに、お電話します" type="tel" inputMode="tel" autoComplete="tel" value={form.phone} error={errors.phone} onChange={set('phone')} />
        </fieldset>
        <fieldset className="form-group stack">
          <legend>ご希望</legend>
          <TextField label="習いたい楽器" optional hint="例: ピアノ、ドラム、ギター" value={form.instrument} error={errors.instrument} onChange={set('instrument')} />
          {(!hasSlots || choice === 'other') && (
            <TextArea label="ご希望の日時" optional hint="例: 平日の16時以降、土曜の午前。2〜3つ書いていただくと、早く決まります" value={form.preferredTimes} error={errors.preferredTimes} onChange={set('preferredTimes')} />
          )}
          <TextArea label="ご質問など" optional value={form.message} error={errors.message} onChange={set('message')} />
        </fieldset>
        <Turnstile siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} />
        {error && <Warning live title={error} />}
        <Button type="submit" block>
          内容を確かめる
        </Button>
      </form>
      <ConfirmDialog
        open={confirming}
        title={picked ? 'この内容で体験レッスンを予約しますか' : 'この内容で申し込みますか'}
        confirmLabel={picked ? '予約する' : '申し込む'}
        pending={pending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void send(picked)}
      >
        <div className="stack">
          <dl className="summary">
            {picked && (
              <>
                <div>
                  <dt>日時</dt>
                  <dd className="num">{when(picked)}</dd>
                </div>
                <div>
                  <dt>講師</dt>
                  <dd className="regular">{picked.teacherName}</dd>
                </div>
                <div>
                  <dt>レッスン</dt>
                  <dd className="regular"><LessonName>{picked.lessonTypeName}</LessonName></dd>
                </div>
              </>
            )}
            {(
              [
                ['レッスンを受ける方', form.name],
                ['保護者', form.guardianName.trim() || '未記入（ご本人のお申し込み）'],
                ['メール', <MailText>{form.email}</MailText>],
                ['電話番号', form.phone],
                ['習いたい楽器', form.instrument],
                ['ご希望の日時', picked ? '' : form.preferredTimes.trim() || '未記入（教室から候補をご連絡します）'],
                ['ご質問など', form.message],
              ] as const
            ).map(
              ([label, value]) =>
                value && (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd className={label === 'レッスンを受ける方' || label === 'メール' ? undefined : 'regular pre'}>{value}</dd>
                  </div>
                ),
            )}
          </dl>
          <p>{picked ? '予約の確認を、このメールにお送りします。' : '日時は、このメールに教室からご連絡します。'}</p>
        </div>
      </ConfirmDialog>
    </AuthFrame>
  );
}
