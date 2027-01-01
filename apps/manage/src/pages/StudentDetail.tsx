import { useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Loadable,
  PageHeader,
  Panel,
  METHOD_LABEL,
  STUDENT_STATUS_LABEL,
  Select,
  Skeleton,
  TextArea,
  TextField,
  fmtDate,
  fmtDateTime,
  fmtMonth,
  fmtMonthShort,
  fmtYen,
  monthKey,
  useAction,
  Warning,
  useLoad,
  useToast,
} from '@hanamaru/ui';
import { api, type AuditEntry, useBillingOptions, type Course, type Package, type StudentStatus, type Teacher } from '../api.js';
import { Flag, None, backTo } from '../parts.js';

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
  /** カード払いなのにカードが未登録（PY-03） */
  needsCard: boolean;
  adminNote: string;
  teacherNote: string;
  accountEmail: string | null;
  teachers: { id: string; name: string }[];
  lessonRecords: {
    id: string;
    startsAt: string;
    teacherName: string;
    content: string;
    progress: string;
  }[];
  creditLedger: {
    id: string;
    month: string;
    delta: number;
    reason: string;
    note: string;
    createdAt: string;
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
  grant_monthly: '月額',
  consume: '予約',
  refund: '返却',
  expire: '失効',
  carryover: '繰越',
  adjust: '手動調整',
};
const PAY_STATUS: Record<string, string> = {
  pending: '未払い',
  succeeded: '入金済み',
  failed: '決済失敗',
  cancelled: '取消',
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
  return (
    <Loadable state={state} reload={reload} skeleton={<Skeleton lines={12} />}>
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
          />
          <div className="stack-lg">
            {!d.approved && <ApproveNotice studentId={d.id} onChanged={reload} />}
            {d.needsCard && <CardRequest studentId={d.id} />}
            <Overview d={d} courses={courses} />
            <div className="detail-cols">
              <div className="stack-xl">
                <CreditsSection d={d} onChanged={reload} />
                <PaymentsSection d={d} packages={packages} onChanged={reload} />
                <Panel title="レッスン記録" flush>
                  {d.lessonRecords.length === 0 ? (
                    <None>記録はまだありません</None>
                  ) : (
                    <ul className="list">
                      {[...d.lessonRecords].reverse().map((r) => (
                        <li key={r.id}>
                          <p className="small muted num">
                            {fmtDateTime(r.startsAt)}・{r.teacherName}
                          </p>
                          <p className="pre">{r.content}</p>
                          {r.progress && <p className="small">進み具合: {r.progress}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>
              <div className="stack-xl">
                <NotesSection d={d} />
                <InfoSection d={d} courses={courses} onSaved={reload} />
                <TeachersSection d={d} teachers={teachers} onSaved={reload} />
                <StatusSection d={d} onChanged={reload} />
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

/** その月の残り回数 */
const balance = (d: Detail, month: string) => d.creditLedger.filter((l) => l.month === month).reduce((n, l) => n + l.delta, 0);

/** いちばん先に知りたいこと。残り・コース・今月の入金・連絡先 */
function Overview({ d, courses }: { d: Detail; courses: Course[] }) {
  const month = monthKey(new Date());
  const paid = d.payments.find((p) => p.month === month && p.kind === 'monthly');
  const phone = d.phone;
  return (
    <dl className="overview">
      <div>
        <dt>{fmtMonthShort(month)}の残り</dt>
        <dd className="num">
          <strong>{balance(d, month)}</strong>回
        </dd>
      </div>
      <div>
        <dt>{fmtMonthShort(month)}の月謝</dt>
        <dd>{paid ? paid.status === 'failed' || paid.status === 'pending' ? <Flag>{PAY_STATUS[paid.status]}</Flag> : PAY_STATUS[paid.status] : '請求なし'}</dd>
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
      <p>承認すると、入会手続きと予約ができるようになります。</p>
      <Button onClick={() => void approve.run()} pending={approve.pending}>
        登録を承認する
      </Button>
    </Warning>
  );
}

function StatusSection({ d, onChanged }: { d: Detail; onChanged: () => void }) {
  const toast = useToast();
  const [target, setTarget] = useState<StudentStatus | ''>('');
  const [confirming, setConfirming] = useState(false);
  const fromNextMonth = target === 'withdrawn' || target === 'suspended';
  const label = target ? STUDENT_STATUS_LABEL[target]!.replace(/中$/, '') : '';
  const change = useAction(async (status: StudentStatus) => {
    try {
      await api.post(`/students/${d.id}/status`, { status });
      toast(fromNextMonth ? `翌月1日から${label}になります` : `${STUDENT_STATUS_LABEL[status]}にしました`);
      setConfirming(false);
      setTarget('');
      onChanged();
    } catch (e) {
      setConfirming(false);
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });
  return (
    <Panel title="状態を変える">
      <div className="stack-sm">
        <Select label="新しい状態" value={target} onChange={(e) => setTarget(e.target.value as StudentStatus | '')}>
          <option value="">選んでください</option>
          {(['active', 'suspended', 'withdrawn', 'enrolling', 'trial'] as const)
            .filter((s) => s !== d.status)
            .map((s) => (
              <option key={s} value={s}>
                {STUDENT_STATUS_LABEL[s]}
                {(s === 'suspended' || s === 'withdrawn') && '（翌月から）'}
              </option>
            ))}
        </Select>
        <Button variant="secondary" disabled={!target} onClick={() => setConfirming(true)}>
          状態を変える
        </Button>
        <ConfirmDialog
          open={confirming}
          title={`${d.name}さんを${label}にしますか`}
          confirmLabel={`${label}にする`}
          pending={change.pending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => target && void change.run(target)}
        >
          {fromNextMonth && (
            <p>
              翌月1日からです。今月末までは予約でき、返金はしません。翌月から課金を止めます。
              {target === 'withdrawn' ? '翌月になるとログインできなくなります。' : '休会中は予約できません。'}
            </p>
          )}
        </ConfirmDialog>
      </div>
    </Panel>
  );
}

function InfoSection({ d, courses, onSaved }: { d: Detail; courses: Course[]; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({
    name: d.name,
    guardianName: d.guardianName ?? '',
    phone: d.phone ?? '',
    email: d.email ?? '',
    address: d.address ?? '',
    courseId: d.courseId ?? '',
    billingMethod: d.billingMethod,
  });
  const billingOptions = useBillingOptions(d.billingMethod);
  const [editing, setEditing] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = useAction(async () => {
    try {
      await api.patch(`/students/${d.id}`, {
        ...form,
        courseId: form.courseId || null,
      });
      toast('基本情報を保存しました');
      setEditing(false);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存できませんでした', 'error');
    }
  });
  if (!editing) {
    const rows: [string, string | null | undefined][] = [
      ['保護者', d.guardianName],
      ['ログインメール', d.accountEmail],
      ['生徒のメール', d.email],
      ['住所', d.address],
      ['支払い方法', METHOD_LABEL[d.billingMethod]],
    ];
    return (
      <Panel
        title="基本情報"
        flush
        actions={
          <button type="button" className="link-btn" onClick={() => setEditing(true)}>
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
        <>
          <Button onClick={() => void save.run()} pending={save.pending}>
            保存する
          </Button>
          <Button variant="quiet" onClick={() => setEditing(false)}>
            やめる
          </Button>
        </>
      }
    >
      <div className="stack">
        <TextField label="名前" value={form.name} onChange={set('name')} />
        <TextField label="保護者" optional value={form.guardianName} onChange={set('guardianName')} />
        <TextField label="電話番号" optional type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} />
        <TextField label="生徒のメール" optional type="email" inputMode="email" value={form.email} onChange={set('email')} />
        <TextField label="住所" optional value={form.address} onChange={set('address')} />
        <Select label="月額コース" value={form.courseId} onChange={set('courseId')}>
          <option value="">未設定</option>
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
    </Panel>
  );
}

function TeachersSection({ d, teachers, onSaved }: { d: Detail; teachers: Teacher[]; onSaved: () => void }) {
  const toast = useToast();
  const [ids, setIds] = useState(d.teachers.map((t) => t.id));
  const save = useAction(async () => {
    try {
      await api.put(`/students/${d.id}/teachers`, { teacherIds: ids });
      toast('担当講師を保存しました');
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : '担当講師を保存できませんでした', 'error');
    }
  });
  const changed = ids.length !== d.teachers.length || d.teachers.some((t) => !ids.includes(t.id));
  return (
    <Panel
      title="担当講師"
      footer={
        <Button variant="secondary" onClick={() => void save.run()} pending={save.pending} disabled={!changed}>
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

function NotesSection({ d }: { d: Detail }) {
  const toast = useToast();
  const [admin, setAdmin] = useState(d.adminNote);
  const [teacher, setTeacher] = useState(d.teacherNote);
  const [saved, setSaved] = useState({ admin: d.adminNote, teacher: d.teacherNote });
  const save = useAction(async () => {
    try {
      await api.put(`/students/${d.id}/notes/admin`, { text: admin });
      await api.put(`/students/${d.id}/notes/teacher`, { text: teacher });
      setSaved({ admin, teacher });
      toast('備考を保存しました');
    } catch (e) {
      toast(e instanceof Error ? e.message : '備考を保存できませんでした', 'error');
    }
  });
  return (
    <Panel
      title="備考"
      footer={
        <Button variant="secondary" onClick={() => void save.run()} pending={save.pending} disabled={admin === saved.admin && teacher === saved.teacher}>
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
  const byMonth = new Map<string, number>();
  for (const l of d.creditLedger) byMonth.set(l.month, (byMonth.get(l.month) ?? 0) + l.delta);
  const [month, setMonth] = useState(monthKey(new Date()));
  const [delta, setDelta] = useState('1');
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const adjust = useAction(async () => {
    try {
      await api.post(`/students/${d.id}/credits`, {
        month,
        delta: Number(delta),
        note,
      });
      toast('回数を調整しました');
      setNote('');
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
      {byMonth.size === 0 ? (
        <None>回数はまだ付いていません</None>
      ) : (
        <>
          <dl className="facts">
            {[...byMonth]
              .sort()
              .reverse()
              .slice(0, 3)
              .map(([m, n]) => (
                <div key={m}>
                  <dt>{fmtMonth(m)}</dt>
                  <dd className="num">残り{n}回</dd>
                </div>
              ))}
          </dl>
          <details>
            <summary>回数の履歴（{d.creditLedger.length}件）</summary>
            <table className="table rows-sm" aria-label="回数の履歴">
              <thead>
                <tr>
                  <th scope="col">対象月</th>
                  <th scope="col">理由</th>
                  <th scope="col" className="num">
                    増減
                  </th>
                  <th scope="col">メモ</th>
                  <th scope="col">日時</th>
                </tr>
              </thead>
              <tbody>
                {d.creditLedger.map((l) => (
                  <tr key={l.id} role="row">
                    <td role="cell" className="short">{fmtMonth(l.month)}</td>
                    <td role="cell" data-m="title">
                      {REASON[l.reason] ?? l.reason}
                    </td>
                    <td role="cell" data-m="end" className="num strong">
                      {l.delta > 0 ? `+${l.delta}` : `−${Math.abs(l.delta)}`}
                    </td>
                    <td role="cell">{l.note}</td>
                    <td role="cell" className="nowrap muted">
                      {fmtDateTime(l.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
      <ConfirmDialog open={open} title="回数を調整する" confirmLabel="調整する" pending={adjust.pending} confirmDisabled={!note.trim() || !Number(delta)} onCancel={() => setOpen(false)} onConfirm={() => void adjust.run()}>
        <div className="stack">
          <TextField label="対象月" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          <TextField label="増減する回数" type="number" unit="回" hint="減らすときは -1 のように入れます" value={delta} onChange={(e) => setDelta(e.target.value)} />
          <TextField label="理由" hint="履歴に残ります（例: 振替レッスン分）" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </ConfirmDialog>
    </Panel>
  );
}

function PaymentsSection({ d, packages, onChanged }: { d: Detail; packages: Package[]; onChanged: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState<'monthly' | 'enrollment' | null>(null);
  const [month, setMonth] = useState(monthKey(new Date()));
  const [pkg, setPkg] = useState(packages[0]?.id ?? '');
  const cash = useAction(async () => {
    try {
      if (open === 'enrollment') {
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
  return (
    <Panel
      title="入金"
      flush
      actions={
        <button type="button" className="link-btn" onClick={() => setOpen(d.status === 'enrolling' ? 'enrollment' : 'monthly')}>
          現金で受け取った
        </button>
      }
    >
      {d.payments.length === 0 ? (
        <None>入金の記録はありません</None>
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
              <tr key={p.id} role="row">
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
      <ConfirmDialog
        open={open !== null}
        title="現金で受け取った分を記録する"
        confirmLabel="入金済みにする"
        pending={cash.pending}
        confirmDisabled={open === 'enrollment' && !pkg}
        onCancel={() => setOpen(null)}
        onConfirm={() => void cash.run()}
      >
        <div className="stack">
          {open === 'enrollment' ? (
            <Select label="入会セット" value={pkg} onChange={(e) => setPkg(e.target.value)}>
              {packages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}（{fmtYen(p.admissionFee + p.lessonsPrice)}）
                </option>
              ))}
            </Select>
          ) : (
            <TextField label="どの月の月謝ですか" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          )}
          <p>{d.name}さんに回数が付きます。日時と、操作した人が記録に残ります。</p>
        </div>
      </ConfirmDialog>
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
