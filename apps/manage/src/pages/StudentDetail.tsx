import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  Checkbox,
  ColumnsSkeleton,
  ConfirmDialog,
  Loadable,
  MailText,
  PageHeader,
  Panel,
  METHOD_LABEL,
  STUDENT_STATUS_LABEL,
  Segmented,
  Select,
  Skeleton,
  TextArea,
  TextField,
  dateKey,
  fmtDate,
  fmtDateKey,
  fmtDateTime,
  fmtMonth,
  fmtMonthShort,
  fmtTime,
  fmtYen,
  monthKey,
  shiftMonthKey,
  useAction,
  Warning,
  useLoad,
  useToast,
  useUnsaved,
  okToDiscard,
} from '@hanamaru/ui';
import { api, type AuditEntry, useBillingOptions, type Course, type Package, type StudentStatus, type Teacher } from '../api.js';
import { CashDialog, Flag, MonthSelect, None, STUDENT_EMAIL_HINT, UnpaidNotice, backTo, type Credit } from '../parts.js';

// 生徒の詳細（4.1）: 基本情報、状態、管理用備考、講師用備考、レッスン記録、回数の履歴、入金記録

interface Detail {
  id: string;
  name: string;
  guardianName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  status: StudentStatus;
  approved: boolean;
  scheduledStatus: StudentStatus | null;
  scheduledStatusAt: string | null;
  courseId: string | null;
  billingMethod: string;
  /** この生徒の月謝。コースが未設定なら null */
  monthlyAmount: number | null;
  /** 翌月以降に入っている予約の数（休会・退会にすると取り消される） */
  laterReservations: number;
  /** カード払いなのにカードが未登録（PY-03） */
  needsCard: boolean;
  /** カードの自動引き落としが動いている */
  autopay: boolean;
  adminNote: string;
  teacherNote: string;
  accountEmail: string | null;
  /** まだパスワードを決めていない（招待を送り直せる） */
  invitePending: boolean;
  /** 同じログインを使う、きょうだいの名前 */
  siblings: string[];
  /** 単発の請求（PY-17） */
  charges: { id: string; title: string; amount: number; dueDate: string | null; paid: boolean }[];
  teachers: { id: string; name: string }[];
  lessonRecords: {
    id: string;
    startsAt: string;
    teacherName: string;
    content: string;
    progress: string;
  }[];
  /** 今月から先の、月ごとの残り回数（先に使える翌月分も含む） */
  credits: Credit[];
  /** 月謝が未払いのまま猶予を過ぎた月 */
  unpaidMonths: string[];
  /** 今月分の月謝の猶予の最後の日（'YYYY-MM-DD'） */
  graceUntil: string;
  creditLedger: {
    id: string;
    month: string;
    delta: number;
    reason: string;
    note: string;
    createdAt: string;
    /** どのレッスンの分か（予約と、その取り消し） */
    lessonAt: string | null;
    /** 予約した回数が、そのあとどうなったか。取り消して回数が戻ったものは null */
    outcome: string | null;
  }[];
  payments: {
    id: string;
    kind: string;
    method: string;
    month: string | null;
    amount: number;
    status: string;
    paidAt: string | null;
  }[];
}

const REASON: Record<string, string> = {
  grant_enrollment: '入会セット',
  grant_monthly: '月謝',
  consume: '予約',
  refund: '予約の取り消し',
  expire: '失効',
  carryover: '繰り越し',
  adjust: '手動調整',
};
/** 履歴の1行の名前。予約で使った回は、そのあとどうなったか（欠席・締切後の取り消し）まで書く */
const OUTCOME: Record<string, string> = { attended: '受講', absent: '欠席', late_cancel: '締切後の取り消し' };
const reasonOf = (l: Detail['creditLedger'][number]) => (l.reason === 'consume' && l.outcome && OUTCOME[l.outcome]) || (REASON[l.reason] ?? l.reason);
const PAY_STATUS: Record<string, string> = {
  pending: '未払い',
  succeeded: '入金済み',
  failed: '決済失敗',
  cancelled: '取り消し',
};
const KIND: Record<string, string> = {
  enrollment: '入会',
  monthly: '月謝',
  one_off: '単発',
};

export function StudentDetail() {
  const { id } = useParams();
  const { state, reload } = useLoad(
    () =>
      Promise.all([
        api.get<Detail>(`/students/${id}`),
        api.get<Teacher[]>('/teachers'),
        api.get<Course[]>('/courses'),
        api.get<Package[]>('/packages'),
        api.get<AuditEntry[]>(`/audit-logs?targetType=student&targetId=${id}`),
      ]),
    [id],
  );
  const [cash, setCash] = useState<CashTarget | null>(null);
  return (
    <Loadable state={state} reload={reload} skeleton={<ColumnsSkeleton head={<Skeleton lines={3} />} />}>
      {([d, teachers, courses, packages, logs]) => (
        <div>
          <PageHeader
            back={backTo('/students', '生徒の一覧')}
            title={d.name}
            description={
              <>
                {STUDENT_STATUS_LABEL[d.status]}
                {d.scheduledStatus && d.scheduledStatusAt && `（${fmtDate(d.scheduledStatusAt)}から${STUDENT_STATUS_LABEL[d.scheduledStatus]}）`} {!d.approved && <Flag>承認待ち</Flag>} {d.needsCard && <Flag>カード未登録</Flag>}
              </>
            }
            actions={
              d.status === 'active' &&
              d.approved && (
                <>
                  <Link className="btn btn-secondary" to={`/calendar?series=${d.id}`}>
                    繰り返し予約する
                  </Link>
                  <Link className="btn btn-primary" to={`/calendar?book=${d.id}`}>
                    代理予約する
                  </Link>
                </>
              )
            }
          />
          <div className="stack-lg">
            {!d.approved && <ApproveNotice studentId={d.id} onChanged={reload} />}
            {d.needsCard && <CardRequest studentId={d.id} />}
            {d.unpaidMonths.length > 0 && <UnpaidNotice months={d.unpaidMonths} onRecord={(month) => setCash({ kind: 'monthly', month })} />}
            <Overview d={d} courses={courses} />
            {/* 並びは、スマホで1列にしたときによく使う順。広い画面では左右に分ける */}
            <div className="detail-cols">
              <div className="stack-xl">
                <CreditsSection d={d} onChanged={reload} />
                <PaymentsSection d={d} packages={packages} open={cash} setOpen={setCash} onChanged={reload} />
                <RecordsSection records={d.lessonRecords} />
              </div>
              <div className="stack-xl">
                <NotesSection d={d} onSaved={reload} />
                <TeachersSection d={d} teachers={teachers} onSaved={reload} />
                <InfoSection d={d} courses={courses} onSaved={reload} />
              </div>
            </div>
            <details>
              <summary>操作記録（{logs.length}件）</summary>
              {logs.length === 0 ? (
                <None>操作記録はありません</None>
              ) : (
                <ul className="list">
                  {logs.map((l) => (
                    <li key={l.id}>
                      <p className="list-title">{l.label}</p>
                      {l.summary && <p className="small">{l.summary}</p>}
                      <p className="list-meta num">
                        {fmtDateTime(l.createdAt)}・{l.actorName}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </details>
          </div>
        </div>
      )}
    </Loadable>
  );
}

/** その月の残り回数。今月から先は API の値（先に使える翌月分も含む）、過ぎた月は履歴の合計 */
const balance = (d: Detail, month: string) => d.credits.find((c) => c.month === month)?.remaining ?? d.creditLedger.filter((l) => l.month === month).reduce((n, l) => n + l.delta, 0);

/** レッスン記録。新しい順に3件を出し、残りは押して出す */
function RecordsSection({ records }: { records: Detail['lessonRecords'] }) {
  const [all, setAll] = useState(false);
  const list = [...records].reverse();
  return (
    <Panel title="レッスン記録" flush>
      {list.length === 0 ? (
        <None>記録はまだありません</None>
      ) : (
        <>
          <ul className="list">
            {(all ? list : list.slice(0, 3)).map((r) => (
              <li key={r.id}>
                <p className="small muted num">
                  {fmtDateTime(r.startsAt)}・{r.teacherName}
                </p>
                <p className="pre">{r.content}</p>
                {r.progress && <p className="small">進み具合: {r.progress}</p>}
              </li>
            ))}
          </ul>
          {!all && list.length > 3 && (
            <button type="button" className="link-btn" onClick={() => setAll(true)}>
              すべて見る（{list.length}件）
            </button>
          )}
        </>
      )}
    </Panel>
  );
}

/** 今月の回数券を、生徒の画面と同じ並びで小さく出す。塗り＝使った分、枠＝予約、空き＝残り */
const USED: [string, string][] = [
  ['attended', '受講'],
  ['absent', '欠席'],
  ['late_cancel', '締切後の取り消し'],
];
function MiniTicket({ d, month }: { d: Detail; month: string }) {
  const taken = d.creditLedger.filter((l) => l.month === month && l.reason === 'consume' && l.outcome);
  const count = (o: string) => taken.filter((l) => l.outcome === o).length;
  const used = USED.map(([o, label]) => [label, count(o)] as const).filter(([, n]) => n > 0);
  const spent = used.reduce((n, [, x]) => n + x, 0);
  const left = Math.max(0, balance(d, month));
  const marks = [...Array<string>(spent).fill('used'), ...Array<string>(taken.length - spent).fill('booked'), ...Array<string>(left).fill('')];
  if (marks.length === 0) return null;
  const words = [...used, ['予約', taken.length - spent] as const].filter(([, n]) => n > 0).map(([label, n]) => `${label}${n}回`);
  return (
    <>
      <span className="mini-ticket" aria-hidden="true">
        {marks.map((m, i) => (
          <span key={i} className={m || undefined} />
        ))}
      </span>
      {words.length > 0 && <span className="list-meta">{words.join('、')}</span>}
    </>
  );
}

/** いちばん先に知りたいこと。残り・コース・今月の入金・連絡先 */
function Overview({ d, courses }: { d: Detail; courses: Course[] }) {
  const month = monthKey(new Date());
  const paid = d.payments.find((p) => p.month === month && p.kind === 'monthly');
  const phone = d.phone;
  // 電話で「次はいつですか」と聞かれたときに、その場で答えられるように
  const coming = d.creditLedger
    .filter((l) => l.reason === 'consume' && l.lessonAt && (l.outcome === 'booked' || l.outcome === 'pending') && new Date(l.lessonAt) > new Date())
    .map((l) => l.lessonAt!)
    .sort();
  return (
    <dl className="overview">
      <div>
        <dt>{fmtMonthShort(month)}の残り</dt>
        <dd className="num">
          <strong>{balance(d, month)}</strong>回
          <MiniTicket d={d} month={month} />
        </dd>
      </div>
      <div>
        <dt>{fmtMonthShort(month)}の月謝</dt>
        <dd>{paid ? paid.status === 'failed' || paid.status === 'pending' ? <Flag>{PAY_STATUS[paid.status]}</Flag> : PAY_STATUS[paid.status] : '請求なし'}</dd>
      </div>
      <div>
        <dt>次の予約</dt>
        <dd>
          {coming.length === 0
            ? 'なし'
            : coming.slice(0, 3).map((at) => (
                <Link key={at} className="next-at num" to={`/calendar?date=${dateKey(at)}`}>
                  {fmtDate(at)}
                  {fmtTime(at)}
                </Link>
              ))}
          {coming.length > 3 && <span className="list-meta">ほか{coming.length - 3}件</span>}
        </dd>
      </div>
      <div>
        <dt>コース</dt>
        <dd>{courses.find((c) => c.id === d.courseId)?.name ?? '未設定'}</dd>
      </div>
      <div>
        <dt>電話</dt>
        <dd>{phone ? <a href={`tel:${phone}`}>{phone}</a> : '登録なし'}</dd>
      </div>
    </dl>
  );
}

function ApproveNotice({ studentId, onChanged }: { studentId: string; onChanged: () => void }) {
  const toast = useToast();
  const approve = useAction(async () => {
    try {
      await api.post(`/students/${studentId}/approve`);
      toast('承認しました');
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '承認できませんでした。もう一度お試しください', 'error');
    }
  });
  return (
    <Warning title="この生徒は承認待ちです">
      <p>承認すると、入会手続きと予約ができるようになります。メールは送らないので、直接お伝えください。</p>
      <Button onClick={() => void approve.run()} pending={approve.pending}>
        登録を承認する
      </Button>
    </Warning>
  );
}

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
      `${STUDENT_STATUS_LABEL[target]!.replace(/中$/, '')}は${next}からです。今月末までは予約できます。返金はしません。`,
      `${next}から月謝を止めます。${target === 'withdrawn' ? 'この生徒の画面は使えなくなります。' : '休会中は予約できません。'}`,
      ...(left > 0 ? [`今月の残り${left}回は、${fmtMonthShort(thisMonth)}末を過ぎると使えなくなります。`] : []),
      d.laterReservations > 0 ? `${next}以降の予約${d.laterReservations}件を今すぐ取り消し、生徒にメールでお知らせします。` : `${next}以降の予約は入っていません。`,
    ];
  }
  if (target === 'active' && d.status === 'suspended') return ['今日から予約できる状態に戻ります。', `月謝は${next}から再開します。今月分の回数は付かないので、必要なら「回数を調整する」で足してください。`];
  if (target === 'active' && d.status !== 'enrolling')
    return ['入会の手続きをしないまま在籍中になります。今月分の月謝は、未払いとして作られます。', ...late, '入会のお支払いを受けるときは、先に「入会手続き中」にしてから、「入金」の「現金の入金を記録する」で記録してください。'];
  if (target === 'active') return ['今月分の月謝が、未払いとして作られます。', ...late, '入会のお支払いを記録しないまま在籍中にすると、回数は付きません。', '現金で受け取ったときは、「入金」の「現金の入金を記録する」から記録してください。自動で在籍中になり、回数が付きます。'];
  if (target === 'enrolling') return ['生徒の画面に入会手続きが出ます。お支払いが済むまで、予約はできません。'];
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
        confirmLabel={undo ? '予定を取りやめる' : target ? `${label}にする` : '状態を変更する'}
        confirmDisabled={!undo && !target}
        pending={change.pending}
        onCancel={() => setOpen(null)}
        onConfirm={() => void change.run(undo ? d.status : (target as StudentStatus))}
      >
        <div className="stack">
          {!undo && (
            <Select label="新しい状態" hint={d.autopay ? 'カードの自動引き落としが続いています。止めるときは、休会か退会を選んでください。' : undefined} value={target} onChange={(e) => setTarget(e.target.value as StudentStatus | '')}>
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
      toast(r.invited ? `${to}に招待を送りました` : 'ログインメールを変更しました');
      setOpen(null);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });
  return (
    <>
      {d.accountEmail && <MailText>{d.accountEmail}</MailText>}
      {d.invitePending && <span className="list-meta">招待を送りましたが、まだパスワードが決まっていません</span>}
      <span className="row fact-actions">
        {d.invitePending && (
          <button type="button" className="link-btn" onClick={() => setOpen('resend')}>
            招待を送り直す
          </button>
        )}
        <button type="button" className="link-btn" aria-label="ログインメールを変更する" onClick={() => (setEmail(d.accountEmail ?? ''), setOpen('edit'))}>
          変更する
        </button>
      </span>
      <ConfirmDialog open={open === 'edit'} title="ログインメールを変更する" confirmLabel={d.invitePending ? '変更して招待を送る' : 'このメールに変更する'} confirmDisabled={!changed} pending={save.pending} onCancel={() => setOpen(null)} onConfirm={() => void save.run(email.trim())}>
        <div className="stack">
          <TextField label="新しいログインメール" type="email" inputMode="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          <p>{d.invitePending ? '新しいメールに招待を送ります。前に送った招待のリンクは使えなくなります。' : '次からは、新しいメールでログインします。パスワードは変わりません。変更したことは、直接お伝えください。'}</p>
          {d.siblings.length > 0 && <p className="strong">同じログインを使っている、きょうだいの{d.siblings.join('さん、')}さんのログインも変わります。</p>}
        </div>
      </ConfirmDialog>
      <ConfirmDialog open={open === 'resend'} title="招待を送り直しますか" confirmLabel="招待を送り直す" pending={save.pending} onCancel={() => setOpen(null)} onConfirm={() => d.accountEmail && void save.run(d.accountEmail)}>
        <p>{d.accountEmail}に送ります。前に送った招待のリンクは使えなくなります。</p>
      </ConfirmDialog>
    </>
  );
}

function InfoSection({ d, courses, onSaved }: { d: Detail; courses: Course[]; onSaved: () => void }) {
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
      ['ログインメール', <LoginMail d={d} onChanged={onSaved} />],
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
      onClose={() => okToDiscard(JSON.stringify(form) !== JSON.stringify(saved)) && setEditing(false)}
    >
      <div className="stack">
        <TextField label="名前" value={form.name} onChange={set('name')} />
        <TextField label="保護者" optional value={form.guardianName} onChange={set('guardianName')} />
        <TextField label="電話番号" optional type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} />
        <TextField label="生徒のメール" optional hint={STUDENT_EMAIL_HINT} type="email" inputMode="email" value={form.email} onChange={set('email')} />
        <TextField label="住所" optional value={form.address} onChange={set('address')} />
        <Select label="月額コース" value={form.courseId} onChange={set('courseId')}>
          {!(d.status === 'active' && saved.courseId) && <option value="">未設定</option>}
          {courses.map((c) => (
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
            {methodChanged && form.billingMethod === 'card' && d.status === 'active' && <li>カード登録のお願いをメールで送ります。登録が済むと、翌月1日から引き落とします。</li>}
          </ul>
        </div>
      </ConfirmDialog>
    </Panel>
  );
}

function TeachersSection({ d, teachers, onSaved }: { d: Detail; teachers: Teacher[]; onSaved: () => void }) {
  const toast = useToast();
  const current = d.teachers.map((t) => t.id);
  const [editing, setEditing] = useState(false);
  const [ids, setIds] = useState(current);
  const changed = ids.length !== current.length || current.some((t) => !ids.includes(t));
  useUnsaved(editing && changed);
  const save = useAction(async () => {
    try {
      await api.put(`/students/${d.id}/teachers`, { teacherIds: ids });
      toast('担当講師を保存しました');
      setEditing(false);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : '担当講師を保存できませんでした', 'error');
    }
  });
  if (!editing)
    return (
      <Panel
        title="担当講師"
        flush
        actions={
          <button type="button" className="link-btn" aria-label={current.length ? '担当講師を変更する' : '担当講師を決める'} onClick={() => (setIds(current), setEditing(true))}>
            {current.length ? '変更する' : '決める'}
          </button>
        }
      >
        <p className="fact-line">{d.teachers.length > 0 ? d.teachers.map((t) => t.name).join('、') : <strong>まだ決まっていません。決めるまで、予約はできません。</strong>}</p>
      </Panel>
    );
  return (
    <Panel
      title="担当講師"
      onClose={() => okToDiscard(changed) && setEditing(false)}
      footer={
        <Button onClick={() => void save.run()} pending={save.pending} disabled={!changed}>
          担当講師を保存する
        </Button>
      }
    >
      <div>
        {teachers.map((t) => (
          <Checkbox
            key={t.id}
            label={t.active ? t.name : `${t.name}（停止中）`}
            checked={ids.includes(t.id)}
            onChange={(e) => setIds(e.target.checked ? [...ids, t.id] : ids.filter((x) => x !== t.id))}
          />
        ))}
        <p className="small muted">外しても、入っている予約は残ります。</p>
      </div>
    </Panel>
  );
}

function NotesSection({ d, onSaved }: { d: Detail; onSaved: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [admin, setAdmin] = useState(d.adminNote);
  const [teacher, setTeacher] = useState(d.teacherNote);
  const changed = admin !== d.adminNote || teacher !== d.teacherNote;
  useUnsaved(editing && changed);
  const save = useAction(async () => {
    try {
      // 直したほうだけを送る。講師が同時に書き足した内容を、古い内容で上書きしない
      if (admin !== d.adminNote) await api.put(`/students/${d.id}/notes/admin`, { text: admin });
      if (teacher !== d.teacherNote) await api.put(`/students/${d.id}/notes/teacher`, { text: teacher });
      toast('備考を保存しました');
      setEditing(false);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : '備考を保存できませんでした', 'error');
    }
  });
  if (!editing)
    return (
      <Panel
        title="備考"
        flush
        actions={
          <button type="button" className="link-btn" aria-label="備考を編集する" onClick={() => (setAdmin(d.adminNote), setTeacher(d.teacherNote), setEditing(true))}>
            編集する
          </button>
        }
      >
        <dl className="facts">
          {(
            [
              ['管理用', d.adminNote],
              ['講師用', d.teacherNote],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="pre">{v || <span className="muted">なし</span>}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    );
  return (
    <Panel
      title="備考"
      onClose={() => okToDiscard(changed) && setEditing(false)}
      footer={
        <Button onClick={() => void save.run()} pending={save.pending} disabled={!changed}>
          備考を保存する
        </Button>
      }
    >
      <div className="stack">
        <TextArea label="管理用備考" hint="講師には見えません" value={admin} onChange={(e) => setAdmin(e.target.value)} />
        <TextArea label="講師用備考" hint="担当講師全員が読み書きできます" value={teacher} onChange={(e) => setTeacher(e.target.value)} />
      </div>
    </Panel>
  );
}

function CreditsSection({ d, onChanged }: { d: Detail; onChanged: () => void }) {
  const toast = useToast();
  const [month, setMonth] = useState(monthKey(new Date()));
  const [sign, setSign] = useState<'plus' | 'minus'>('plus');
  const [amount, setAmount] = useState('1');
  const delta = (sign === 'plus' ? 1 : -1) * Number(amount);
  const now = balance(d, month);
  const after = now + delta;
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const adjust = useAction(async () => {
    try {
      await api.post(`/students/${d.id}/credits`, {
        month,
        delta,
        note,
      });
      toast('回数を調整しました');
      setNote('');
      setAmount('1');
      setSign('plus');
      setOpen(false);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '調整できませんでした', 'error');
    }
  });
  return (
    <Panel
      title="回数"
      flush
      actions={
        <button type="button" className="link-btn" onClick={() => setOpen(true)}>
          回数を調整する
        </button>
      }
    >
      {d.creditLedger.length === 0 && d.credits.every((c) => c.remaining === 0) ? (
        <None>回数はまだ付いていません</None>
      ) : (
        <>
          <dl className="facts">
            {d.credits.map((c) => (
              <div key={c.month}>
                <dt>{fmtMonth(c.month)}</dt>
                <dd className="num">
                  残り{c.remaining}回
                  {c.advance > 0 && (
                    <span className="summary-note">
                      コースの{c.advance}回は{fmtMonthShort(c.month)}1日に付きますが、先に予約できます
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <details>
            <summary>回数の履歴（{d.creditLedger.length}件）</summary>
            <div className="table-wrap">
            <table className="table rows-sm" aria-label="回数の履歴">
              <thead>
                <tr>
                  <th scope="col">対象月</th>
                  <th scope="col">理由</th>
                  <th scope="col" className="num">
                    増減
                  </th>
                  <th scope="col">記録した日時</th>
                </tr>
              </thead>
              <tbody>
                {d.creditLedger.map((l) => (
                  <tr key={l.id} role="row" className="inline">
                    <td role="cell" className="short">{fmtMonth(l.month)}分</td>
                    <td role="cell" data-m="title">
                      {reasonOf(l)}
                      {l.lessonAt && <span className="list-meta num">{fmtDateTime(l.lessonAt)}のレッスン</span>}
                      {l.note && <span className="list-meta break">メモ: {l.note}</span>}
                    </td>
                    <td role="cell" data-m="end" className="num strong">
                      {l.delta > 0 ? `+${l.delta}` : `−${Math.abs(l.delta)}`}
                    </td>
                    <td role="cell" data-label="記録" className="nowrap muted">
                      {fmtDateTime(l.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </details>
        </>
      )}
      <ConfirmDialog open={open} title="回数を調整する" confirmLabel="調整する" pending={adjust.pending} confirmDisabled={!note.trim() || !delta || !month || (sign === 'minus' && after < 0)} onCancel={() => setOpen(false)} onConfirm={() => void adjust.run()}>
        <div className="stack">
          <MonthSelect label="対象月" from={-1} to={3} value={month} onChange={setMonth} />
          <Segmented label="増やすか減らすか" full value={sign} options={[['plus', '増やす'], ['minus', '減らす']] as const} onChange={setSign} />
          <TextField label="回数" unit="回" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />
          {month && (
            <p className="before-after num" aria-live="polite">
              <span>{fmtMonth(month)}の残り</span>
              <span>
                {now}回 → <strong>{after}回</strong>
              </span>
            </p>
          )}
          {sign === 'minus' && after < 0 && <p className="strong">残りより多くは減らせません。</p>}
          <TextField label="理由" hint="履歴に残ります（例: 振替レッスン分）" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </ConfirmDialog>
    </Panel>
  );
}

/** 現金の入金を記録する窓で、何を記録するか */
type CashTarget = { kind: 'monthly'; month: string } | { kind: 'enrollment' };

function PaymentsSection({ d, packages, open, setOpen, onChanged }: { d: Detail; packages: Package[]; open: CashTarget | null; setOpen: (t: CashTarget | null) => void; onChanged: () => void }) {
  const toast = useToast();
  const kind = open?.kind;
  // 未払いがあれば、いちばん古い月から記録する（今月分と取り違えないように）
  const monthly = d.payments.filter((p) => p.kind === 'monthly' && p.month);
  const oldest = monthly
    .filter((p) => p.status === 'pending' || p.status === 'failed')
    .map((p) => p.month!)
    .sort()[0];
  // 入会のお支払いには、その月の回数が含まれている。同じ月の月謝は受け取らない
  const covered = (m: string) => d.payments.some((p) => p.kind === 'enrollment' && p.status === 'succeeded' && p.month === m);
  const thisMonth = monthKey(new Date());
  const firstMonth = oldest ?? (covered(thisMonth) ? shiftMonthKey(thisMonth, 1) : thisMonth);
  const month = open?.kind === 'monthly' ? open.month : firstMonth;
  const [pkg, setPkg] = useState('');
  const record = monthly.find((p) => p.month === month);
  const alreadyPaid = record?.status === 'succeeded';
  const included = kind === 'monthly' && covered(month);
  // カードで引き落とす先の月。現金でも受け取ると二重になる（API も止める）
  const byCard = kind === 'monthly' && d.autopay && !d.scheduledStatus && !record && month > thisMonth;
  const chosen = packages.find((p) => p.id === pkg);
  const amount = kind === 'enrollment' ? (chosen ? chosen.admissionFee + chosen.lessonsPrice : null) : (record?.amount ?? d.monthlyAmount);
  const cash = useAction(async () => {
    try {
      if (kind === 'enrollment') {
        await api.post(`/students/${d.id}/enrollment/cash`, { packageId: pkg });
        toast('入会セットを入金済みにしました');
      } else {
        await api.post('/payments/cash', { studentId: d.id, month });
        toast('入金済みにしました。回数を付けました');
      }
      setOpen(null);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '記録できませんでした', 'error');
    }
  });
  // 単発の請求（教材費・発表会費など）の、まだ受け取っていない分
  const unpaid = d.charges.filter((c) => !c.paid);
  const [charge, setCharge] = useState<Detail['charges'][number] | null>(null);
  const payCharge = useAction(async (c: Detail['charges'][number]) => {
    try {
      await api.post(`/charge-items/${c.id}/paid`);
      toast(`「${c.title}」を入金済みにしました`);
      setCharge(null);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '記録できませんでした', 'error');
    }
  });
  const family = d.siblings.length > 0 ? `きょうだい（${d.siblings.join('さん、')}さん）の分と、取り違えていないか確かめてください。` : undefined;
  return (
    <Panel
      title="入金"
      flush
      actions={
        <button type="button" className="link-btn" onClick={() => (setPkg(''), setOpen(d.status === 'enrolling' ? { kind: 'enrollment' } : { kind: 'monthly', month: firstMonth }))}>
          現金の入金を記録する
        </button>
      }
    >
      {unpaid.length > 0 && (
        <ul className="list charge-due" aria-label="未払いの単発の請求">
          {unpaid.map((c) => (
            <li key={c.id} className="list-row">
              <span className="list-row-main">
                <span className="list-title">
                  {c.title}　<span className="num">{fmtYen(c.amount)}</span>
                </span>
                <span className="list-meta">
                  <Flag>未払い</Flag> {c.dueDate && `期限 ${fmtDateKey(c.dueDate)}`}
                </span>
              </span>
              <Button variant="secondary" aria-label={`${c.title}を入金済みにする`} onClick={() => setCharge(c)}>
                入金済みにする
              </Button>
            </li>
          ))}
        </ul>
      )}
      <CashDialog open={!!charge} studentName={d.name} what={charge?.title} amount={charge?.amount ?? null} effect={[]} note={family} pending={payCharge.pending} onCancel={() => setCharge(null)} onConfirm={() => charge && void payCharge.run(charge)} />
      {d.payments.length === 0 ? (
        unpaid.length === 0 && <None>入金の記録はありません</None>
      ) : (
        <table className="table rows-sm" aria-label="入金の記録">
          <thead>
            <tr>
              <th scope="col">内容</th>
              <th scope="col" className="num">
                金額（税込）
              </th>
              <th scope="col">方法</th>
              <th scope="col">状態</th>
              <th scope="col">入金日</th>
            </tr>
          </thead>
          <tbody>
            {d.payments.map((p) => (
              <tr key={p.id} role="row" className="inline">
                <td role="cell" data-m="title" className="short">
                  {p.month && `${fmtMonth(p.month)}の`}
                  {KIND[p.kind]}
                </td>
                <td role="cell" data-m="end" className="num strong">
                  {fmtYen(p.amount)}
                </td>
                <td role="cell" className="short">{METHOD_LABEL[p.method]}</td>
                <td role="cell" className="short">{p.status === 'failed' || p.status === 'pending' ? <Flag>{PAY_STATUS[p.status]}</Flag> : PAY_STATUS[p.status]}</td>
                <td role="cell" className="nowrap muted">
                  {p.paidAt && fmtDate(p.paidAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <CashDialog
        open={open !== null}
        title={kind === 'enrollment' ? '入会のお支払いを現金で記録する' : undefined}
        studentName={d.name}
        what={kind === 'enrollment' ? chosen?.name : `${fmtMonth(month)}分の月謝`}
        amount={amount}
        effect={kind === 'enrollment' ? ['回数が付き、状態が「在籍中」になります。', '生徒に確認のメールが届きます。'] : ['回数が付き、生徒に確認のメールが届きます。', ...(d.billingMethod === 'card' ? ['カードの請求が残っていれば取り消します。'] : [])]}
        card={kind === 'monthly' && d.billingMethod === 'card'}
        note={family}
        blocked={
          included
            ? `${fmtMonth(month)}分は、入会のお支払いに含まれています。`
            : kind === 'monthly' && alreadyPaid
              ? `${fmtMonth(month)}分は入金済みです。`
              : byCard
                ? `${fmtMonthShort(month)}分は、${fmtMonthShort(month)}1日にカードから引き落とします。現金で受け取るときは、先に「基本情報」で支払い方法を現金に変えてください。`
                : kind === 'monthly' && amount === null
                  ? '月額コースが決まっていません。先に「基本情報」でコースを選んでください。'
                  : undefined
        }
        pending={cash.pending}
        onCancel={() => setOpen(null)}
        onConfirm={() => void cash.run()}
      >
        {kind === 'enrollment' ? (
          <Select label="入会セット" value={pkg} onChange={(e) => setPkg(e.target.value)}>
            <option value="">選んでください</option>
            {packages.filter((p) => p.active).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}（{fmtYen(p.admissionFee + p.lessonsPrice)}）
              </option>
            ))}
          </Select>
        ) : (
          <MonthSelect label="どの月の月謝ですか" value={month} onChange={(m) => setOpen({ kind: 'monthly', month: m })} />
        )}
      </CashDialog>
    </Panel>
  );
}

/** カード払いなのにカードがない生徒に、登録のお願いを送る（PY-03） */
function CardRequest({ studentId }: { studentId: string }) {
  const toast = useToast();
  const send = useAction(async () => {
    try {
      await api.post(`/students/${studentId}/card-request`);
      toast('カード登録のお願いを送りました');
    } catch (e) {
      toast(e instanceof Error ? e.message : '送れませんでした', 'error');
    }
  });
  return (
    <Warning title="カードが登録されていません">
      <p>月謝の自動引き落としが始まっていません。生徒がホーム画面でカードを登録すると、翌月1日から引き落とします。</p>
      <Button variant="secondary" onClick={() => void send.run()} pending={send.pending}>
        カード登録のお願いを送る
      </Button>
    </Warning>
  );
}
