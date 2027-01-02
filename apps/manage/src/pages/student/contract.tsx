import { useState, type ReactNode } from 'react';
import {
  Button,
  ConfirmDialog,
  MailText,
  Panel,
  METHOD_LABEL,
  STUDENT_STATUS_LABEL,
  Select,
  TextField,
  dateKey,
  fmtDate,
  fmtDateKey, fmtTime,
  fmtMonthShort,
  fmtYen,
  monthKey,
  shiftMonthKey,
  useAction,
  useToast,
  useUnsaved,
  discard,
} from '@hanamaru/ui';
import { api, useBillingOptions, type Course, type StudentStatus } from '../../api.js';
import { STUDENT_EMAIL_HINT } from '../../parts.js';
import { type Detail, balance } from './detail.js';

// 基本情報・状態・ログインメール（ST-01、4.1）

/** 休会・退会で取り消される、翌月以降の予約の日時 */
const laterOf = (d: Detail) => d.upcoming.filter((at) => monthKey(at) > monthKey(new Date())).map((at) => `${fmtDate(at)}${fmtTime(at)}`);

/** 状態を変えると何が起きるか。お金・予約・メールのことを、確かめてから進めてもらう（UI-15） */
function statusEffects(d: Detail, target: StudentStatus, undo: boolean): string[] {
  const thisMonth = monthKey(new Date());
  const left = balance(d, thisMonth);
  // 月の途中で在籍中にすると、猶予を過ぎた未払いになり、その場で予約できなくなる（PY-10）
  const late = dateKey(new Date()) > d.graceUntil ? [`今月分の未払いの猶予（${fmtDateKey(d.graceUntil)}まで）は過ぎています。入金を記録するまで、${fmtMonthShort(thisMonth)}の予約はできません。`] : [];
  const next = `${fmtMonthShort(shiftMonthKey(monthKey(new Date()), 1))}1日`;
  if (undo) {
    const plan = STUDENT_STATUS_LABEL[d.scheduledStatus!]!.replace(/中$/, '');
    if (d.status === 'suspended') return [`${plan}の予定だけを取りやめます。休会は続き、月謝もかかりません。`];
    return [`${plan}の予定を取りやめ、${next}からも月謝をいただきます。`, 'すでに取り消した予約は戻りません。必要なら、代理予約で入れ直してください。'];
  }
  if (target === 'withdrawn' || target === 'suspended') {
    return [
      target === 'withdrawn' ? `${next}に退会となり、月謝も止まります。この生徒はログインできなくなります。記録は管理画面に残ります。` : `${next}から休会になり、月謝も止まります。`,
      `${fmtMonthShort(thisMonth)}中のレッスンは、これまでどおり予約できます。${left > 0 ? `残りの${left}回は、${fmtMonthShort(shiftMonthKey(thisMonth, 1))}には使えません。` : ''}`,
      '支払い済みの月謝は返金しません。',
      ...(d.laterReservations > 0 ? [`${next}以降の予約${d.laterReservations}件（${laterOf(d).join('、')}）を今すぐ取り消し、生徒にメールでお知らせします。`] : []),
    ];
  }
  if (target === 'active' && d.status === 'suspended') return ['今日から予約できる状態に戻ります。', `月謝は${next}から再開します。今月分の回数は付かないので、必要なら「回数を調整する」で足してください。`];
  if (target === 'active' && d.status !== 'enrolling')
    return ['入会の手続きをしないまま在籍中になります。今月分の月謝は、未払いとして作られます。', ...late, '入会のお支払いを受けるときは、先に「入会手続き中」にしてから、「入金」の「現金の入金を記録する」で記録してください。'];
  if (target === 'active') return ['今月分の月謝が、未払いとして作られます。', ...late, '入会のお支払いを記録しないまま在籍中にすると、回数は付きません。', '現金で受け取ったときは、「入金」の「現金の入金を記録する」から記録してください。自動で在籍中になり、回数が付きます。'];
  if (target === 'enrolling') return ['生徒のアプリに入会手続きが出ます。お支払いが済むまで、予約はできません。'];
  return ['体験の状態では、予約はできません。'];
}

/** 状態の行に置く操作。選ぶところから確かめるところまで、1つの窓で済ませる */
function StatusControl({ d, onChanged }: { d: Detail; onChanged: () => void }) {
  const toast = useToast();
  const [target, setTarget] = useState<StudentStatus | ''>('');
  const [open, setOpen] = useState<'change' | 'undo' | null>(null);
  const undo = open === 'undo';
  const fromNextMonth = target === 'withdrawn' || target === 'suspended';
  const label = target ? STUDENT_STATUS_LABEL[target]!.replace(/中$/, '') : '';
  /** 予約が消える（UI-15） */
  const losing = !undo && fromNextMonth && d.laterReservations > 0;
  const planned = d.scheduledStatus ? STUDENT_STATUS_LABEL[d.scheduledStatus]!.replace(/中$/, '') : '';
  const change = useAction(async (status: StudentStatus) => {
    try {
      await api.post(`/students/${d.id}/status`, { status });
      toast(undo ? `${planned}の予定を取りやめました` : fromNextMonth ? `翌月1日から${label}になります` : `${STUDENT_STATUS_LABEL[status]}にしました`);
      setOpen(null);
      setTarget('');
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });
  const effects = undo ? statusEffects(d, d.status, true) : target ? statusEffects(d, target, false) : [];
  return (
    <>
      <button type="button" className="link-btn" onClick={() => (setTarget(''), setOpen(planned ? 'undo' : 'change'))}>
        {planned ? `${planned}の予定を取りやめる` : '状態を変更する'}
      </button>
      <ConfirmDialog
        open={open !== null}
        title={undo ? `${d.name}さんの${planned}の予定を取りやめますか` : `${d.name}さんの状態を変更する`}
        destructive={losing}
        confirmLabel={undo ? '予定を取りやめる' : target ? (losing ? `${d.laterReservations}件を取り消して${label}にする` : `${label}にする`) : '状態を変更する'}
        confirmDisabled={!undo && !target}
        pending={change.pending}
        onCancel={() => setOpen(null)}
        onConfirm={() => void change.run(undo ? d.status : (target as StudentStatus))}
      >
        <div className="stack">
          {!undo && (
            <Select label="新しい状態" hint={d.autopay && !target ? 'カードの自動引き落としが続いています。止めるときは、休会か退会を選んでください。' : undefined} value={target} onChange={(e) => setTarget(e.target.value as StudentStatus | '')}>
              <option value="">選んでください（今は{STUDENT_STATUS_LABEL[d.status]}）</option>
              {(['active', 'suspended', 'withdrawn', 'enrolling', 'trial'] as const)
                .filter((s) => s !== d.status && !(d.autopay && (s === 'enrolling' || s === 'trial')))
                .map((s) => (
                  <option key={s} value={s}>
                    {STUDENT_STATUS_LABEL[s]}
                    {(s === 'suspended' || s === 'withdrawn') && '（翌月から）'}
                  </option>
                ))}
            </Select>
          )}
          {effects.length > 0 && (
            <ul className="effects">
              {effects.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
        </div>
      </ConfirmDialog>
    </>
  );
}

/** ログインに使うメール。打ち間違いを直すのと、届かなかった招待を送り直すのと（ST-01、OP-06） */
function LoginMail({ d, onChanged }: { d: Detail; onChanged: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState<'edit' | 'resend' | null>(null);
  const [email, setEmail] = useState('');
  const changed = email.trim() !== '' && email.trim() !== d.accountEmail;
  const save = useAction(async (to: string) => {
    try {
      const r = await api.post<{ invited: boolean }>(`/students/${d.id}/login-email`, { email: to });
      toast(r.invited ? `${to}に招待を送りました` : 'ログイン用のメールアドレスを変更しました');
      setOpen(null);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });
  return (
    <>
      {d.accountEmail && <MailText>{d.accountEmail}</MailText>}
      {d.invitePending && <span className="list-meta">招待を送りましたが、まだパスワードが決まっていません。</span>}
      <span className="row fact-actions">
        {d.invitePending && (
          <button type="button" className="link-btn" onClick={() => setOpen('resend')}>
            招待を送り直す
          </button>
        )}
        <button type="button" className="link-btn" aria-label="ログイン用のメールアドレスを変更する" onClick={() => (setEmail(d.accountEmail ?? ''), setOpen('edit'))}>
          変更する
        </button>
      </span>
      <ConfirmDialog open={open === 'edit'} title="ログイン用のメールアドレスを変更する" confirmLabel={d.invitePending ? '変更して招待を送る' : 'このメールアドレスに変更する'} confirmDisabled={!changed} pending={save.pending} onCancel={() => setOpen(null)} onConfirm={() => void save.run(email.trim())}>
        <div className="stack">
          <TextField label="新しいメールアドレス" type="email" inputMode="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          <p>{d.invitePending ? '新しいメールアドレスに招待を送ります。前に送った招待のリンクは使えなくなります。' : '次からは、新しいメールアドレスでログインします。パスワードは変わりません。変更したことは、直接お伝えください。'}</p>
          {d.siblings.length > 0 && <p className="strong">同じログインを使っている、きょうだいの{d.siblings.join('さん、')}さんのログインも変わります。</p>}
        </div>
      </ConfirmDialog>
      <ConfirmDialog open={open === 'resend'} title="招待を送り直しますか" confirmLabel="招待を送り直す" pending={save.pending} onCancel={() => setOpen(null)} onConfirm={() => d.accountEmail && void save.run(d.accountEmail)}>
        <p>{d.accountEmail && <MailText>{d.accountEmail}</MailText>}に送ります。前に送った招待のリンクは使えなくなります。</p>
      </ConfirmDialog>
    </>
  );
}

export function InfoSection({ d, courses, onSaved }: { d: Detail; courses: Course[]; onSaved: () => void }) {
  const toast = useToast();
  const saved = {
    name: d.name,
    guardianName: d.guardianName ?? '',
    phone: d.phone ?? '',
    email: d.email ?? '',
    address: d.address ?? '',
    courseId: d.courseId ?? '',
    billingMethod: d.billingMethod,
  };
  const [form, setForm] = useState(saved);
  const [confirming, setConfirming] = useState(false);
  // お金に関わる変更は、保存の前に何が変わるかを確かめてもらう
  const courseChanged = form.courseId !== saved.courseId;
  const methodChanged = form.billingMethod !== saved.billingMethod;
  const saving = courses.find((c) => c.id === form.courseId)?.amount ?? null;
  const thisMonth = monthKey(new Date());
  const courseName = (id: string) => courses.find((c) => c.id === id)?.name ?? '未設定';
  const billingOptions = useBillingOptions(d.billingMethod);
  const [editing, setEditing] = useState(false);
  useUnsaved(editing && JSON.stringify(form) !== JSON.stringify(saved));
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = useAction(async () => {
    try {
      await api.patch(`/students/${d.id}`, {
        ...form,
        courseId: form.courseId || null,
      });
      toast('基本情報を保存しました');
      setConfirming(false);
      setEditing(false);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存できませんでした', 'error');
    }
  });
  if (!editing) {
    const rows: [string, ReactNode][] = [
      [
        '状態',
        <>
          {STUDENT_STATUS_LABEL[d.status]}
          {d.scheduledStatus && d.scheduledStatusAt && `（${fmtDate(d.scheduledStatusAt)}から${STUDENT_STATUS_LABEL[d.scheduledStatus]!.replace(/中$/, '')}）`}
          <span className="row fact-actions">
            <StatusControl d={d} onChanged={onSaved} />
          </span>
        </>,
      ],
      ['保護者', d.guardianName],
      ['ログイン用のメールアドレス', <LoginMail d={d} onChanged={onSaved} />],
      ['生徒のメール', d.email && <MailText>{d.email}</MailText>],
      ['住所', d.address],
      ['支払い方法', METHOD_LABEL[d.billingMethod]],
    ];
    return (
      <Panel
        title="基本情報"
        flush
        actions={
          <button type="button" className="link-btn" aria-label="基本情報を編集する" onClick={() => (setForm(saved), setEditing(true))}>
            編集する
          </button>
        }
      >
        <dl className="facts">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v || <span className="muted">登録なし</span>}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    );
  }
  return (
    <Panel
      title="基本情報"
      footer={
        <Button onClick={() => (courseChanged || methodChanged ? setConfirming(true) : void save.run())} pending={save.pending}>
          保存する
        </Button>
      }
      onClose={() => discard(JSON.stringify(form) !== JSON.stringify(saved), () => setEditing(false))}
    >
      <div className="stack">
        <TextField label="名前" value={form.name} onChange={set('name')} />
        <TextField label="保護者" optional value={form.guardianName} onChange={set('guardianName')} />
        <TextField label="電話番号" optional type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} />
        <TextField label="生徒のメール" optional hint={STUDENT_EMAIL_HINT} type="email" inputMode="email" value={form.email} onChange={set('email')} />
        <TextField label="住所" optional value={form.address} onChange={set('address')} />
        <Select label="月額コース" value={form.courseId} onChange={set('courseId')}>
          {!(d.status === 'active' && saved.courseId) && <option value="">未設定</option>}
          {courses.filter((c) => c.active || c.id === saved.courseId).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select label="支払い方法" value={form.billingMethod} onChange={set('billingMethod')}>
          {billingOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </div>
      <ConfirmDialog open={confirming} title="この内容に変更しますか" confirmLabel="この内容で保存する" cancelLabel="戻る" pending={save.pending} onCancel={() => setConfirming(false)} onConfirm={() => void save.run()}>
        <div className="stack">
          <dl className="summary">
            {courseChanged && (
              <div>
                <dt>コース</dt>
                <dd>
                  <span className="unit regular">{courseName(saved.courseId)}</span> <span className="unit">→ {courseName(form.courseId)}</span>
                </dd>
              </div>
            )}
            {courseChanged && saving !== null && (
              <div>
                <dt>月謝</dt>
                <dd className="num">
                  {d.monthlyAmount !== null && <span className="unit regular">{fmtYen(d.monthlyAmount)}</span>} <span className="unit">{d.monthlyAmount !== null && '→ '}{fmtYen(saving)}（税込）</span>
                </dd>
              </div>
            )}
            {methodChanged && (
              <div>
                <dt>支払い方法</dt>
                <dd>
                  <span className="unit regular">{METHOD_LABEL[saved.billingMethod]}</span> <span className="unit">→ {METHOD_LABEL[form.billingMethod]}</span>
                </dd>
              </div>
            )}
          </dl>
          <ul className="effects">
            {courseChanged && <li>{fmtMonthShort(shiftMonthKey(thisMonth, 1))}分の月謝から変わります。{fmtMonthShort(thisMonth)}の回数は変わりません。</li>}
            {methodChanged && saved.billingMethod === 'card' && <li>カードの自動引き落としを、今月末で止めます。</li>}
            {methodChanged && form.billingMethod === 'card' && d.status === 'active' && <li>カード登録のお願いをメールで送ります。登録が済むと、翌月1日から引き落とします。今月分が未払いなら、登録と一緒に支払われます。</li>}
          </ul>
        </div>
      </ConfirmDialog>
    </Panel>
  );
}
