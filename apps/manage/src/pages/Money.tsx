import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Empty,
  IconChevronDown,
  Loadable,
  METHOD_LABEL,
  PageHeader,
  Panel,
  RowsSkeleton,
  Skeleton,
  Stepper,
  TextField,
  addDaysKey,
  dateKey,
  fmtDate,
  fmtDateKey,
  fmtDateTime,
  fmtMonth,
  fmtMonthShort,
  fmtYen,
  monthKey,
  shiftMonthKey,
  useAction,
  useLoad,
  useToast,
  useUnsaved,
  discard,
} from '@hanamaru/ui';
import { api, type Course, type Package, type StudentRow } from '../api.js';
import { CashDialog, FILTER_FROM, Flag, MonthSelect, None, UnpaidFlag, personMatches } from '../parts.js';

// 入金状況（PY-09）、現金の入金（PY-06）、CSV（PY-15）、単発の請求（PY-17）、料金（PY-01、PY-02、PY-14）

interface PaymentRow {
  paymentId: string;
  studentId: string;
  studentName: string;
  phone: string | null;
  method: string;
  amount: number;
  status: string;
  paidAt: string | null;
  graceDaysLeft: number | null;
  /** 支払えなかったことを知らせるメールの記録。送っていなければ null */
  failureMail: { status: string; sentAt: string | null } | null;
}
/** 未払いの一覧（どの月のものか付き） */
type UnpaidRow = PaymentRow & { month: string };

/** 支払えなかったことを、生徒に伝えてあるか。届いていないのに「送りました」と書かない */
const failureNote = (m: PaymentRow['failureMail']) => (m?.status === 'sent' && m.sentAt ? `${fmtDate(m.sentAt)}に、お支払いのお願いをメールで送りました。` : m?.status === 'pending' ? 'お支払いのお願いのメールを送っています。' : 'メールが届いていません。電話でお伝えください。');

/** まだの分を先に言う。済んだ分は続けて小さく */
function PaymentTotals({ rows }: { rows: PaymentRow[] }) {
  const open = rows.filter((r) => r.status !== 'succeeded');
  const paid = rows.length - open.length;
  const yen = (list: PaymentRow[]) => fmtYen(list.reduce((n, r) => n + r.amount, 0));
  return (
    <dl className="sums">
      {open.length > 0 && (
        <div>
          <dt>月謝の未払い・決済失敗</dt>
          <dd className="num">
            <span>
              <strong>{open.length}</strong>件
            </span>
            <span>{yen(open)}</span>
          </dd>
        </div>
      )}
      {paid > 0 && (
        <div>
          <dt>月謝の入金済み</dt>
          <dd className="num">
            <span>
              <strong>{paid}</strong>件{open.length === 0 && '（全員）'}
            </span>
            <span>{yen(rows.filter((r) => r.status === 'succeeded'))}</span>
          </dd>
        </div>
      )}
    </dl>
  );
}

export function Payments() {
  const toast = useToast();
  // 見ている月は URL に持つ。生徒の詳細から戻っても、同じ月が開く
  const [params, setParams] = useSearchParams();
  const asked = params.get('month') ?? '';
  const thisMonth = monthKey(new Date());
  const urlMonth = /^\d{4}-\d{2}$/.test(asked) ? asked : thisMonth;
  const urlUnpaid = params.get('unpaid') === '1';
  // URL の書き換えは一拍遅れて届くので、押した結果は手元の値ですぐ見せる
  const [{ month, unpaid }, setView] = useState({ month: urlMonth, unpaid: urlUnpaid });
  useEffect(() => setView({ month: urlMonth, unpaid: urlUnpaid }), [urlMonth, urlUnpaid]);
  const show = (m: string, u: boolean) => {
    setView({ month: m, unpaid: u });
    setParams({ ...(m === thisMonth ? {} : { month: m }), ...(u ? { unpaid: '1' } : {}) }, { replace: true });
  };
  const open = useLoad(() => api.get<UnpaidRow[]>('/payments/unpaid'), []);
  // 見ている月のほかに、未払いが残っている月（古い順）
  const others = [...new Set((open.data ?? []).map((u) => u.month))].filter((m) => m !== month).sort();
  // 単発の請求（教材費・発表会費など）の未払い。別の画面にあるので、ここからも気づけるようにする
  const charges = useLoad(() => api.get<{ amount: number; total: number; paid: number }[]>('/charges'), []);
  const due = (charges.data ?? []).reduce((a, c) => ({ n: a.n + c.total - c.paid, yen: a.yen + (c.total - c.paid) * c.amount }), { n: 0, yen: 0 });
  const { state, reload, data } = useLoad(() => api.get<PaymentRow[]>(`/payments?month=${month}${unpaid ? '&unpaid=1' : ''}`), [month, unpaid]);
  // どの月の行を押したかを、行と一緒に持つ。確かめている間に月を切り替えても、別の月を入金済みにしない
  const [target, setTarget] = useState<(PaymentRow & { month: string }) | null>(null);
  const cash = useAction(async (p: PaymentRow & { month: string }) => {
    try {
      await api.post('/payments/cash', { studentId: p.studentId, month: p.month });
      toast(`${p.studentName}さんの${fmtMonthShort(p.month)}分を入金済みにしました`);
      setTarget(null);
      reload();
      open.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '記録できませんでした', 'error');
    }
  });
  // 同じ金額の未払いがほかにもあるときは、生徒を取り違えやすい
  const same = target ? (data ?? []).filter((r) => r.status !== 'succeeded' && r.amount === target.amount && r.studentId !== target.studentId).map((r) => `${r.studentName}さん`) : [];
  const [from, setFrom] = useState(`${thisMonth}-01`);
  const [to, setTo] = useState(dateKey(new Date()));
  // ほかの月と、単発の請求の未払い。数字のすぐ下に小さく添える
  const links = (others.length > 0 || due.n > 0) && (
    <div>
      {others.length > 0 && (
        <p className="other-months">
          ほかの月の未払い:
          {others.map((m) => (
            <Link key={m} to={`/payments?month=${m}&unpaid=1`}>
              {fmtMonth(m)} {open.data!.filter((u) => u.month === m).length}件
            </Link>
          ))}
        </p>
      )}
      {due.n > 0 && (
        <p className="other-months">
          <Link to="/charges">
            単発の請求の未払い{'\u00a0'}<span className="nowrap">{due.n}件・{fmtYen(due.yen)}</span>
          </Link>
        </p>
      )}
    </div>
  );
  return (
    <div>
      <PageHeader title="入金" />
      <div className="stack-lg">
        <div className="row filters">
          <Stepper label={fmtMonth(month)} prev="前の月" next="次の月" onPrev={() => show(shiftMonthKey(month, -1), unpaid)} onNext={() => show(shiftMonthKey(month, 1), unpaid)} />
          <Checkbox label="未払い・決済失敗だけ" checked={unpaid} onChange={(e) => show(month, e.target.checked)} />
        </div>
        <p className="visually-hidden" role="status">
          {data && state.kind === 'ready' && !state.stale ? `${fmtMonth(month)} ${unpaid ? '未払い・決済失敗だけ ' : ''}${data.length}件` : ''}
        </p>
        <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={6} />}>
          {(rows) => (
            <div className="stack-lg">
            {(rows.length > 0 || links) && (
              <div className="stack-sm">
                {rows.length > 0 && <PaymentTotals rows={rows} />}
                {links}
              </div>
            )}
            {rows.length === 0 ? (
              unpaid ? (
                <Empty message="未払いの生徒はいません" />
              ) : (
                <Empty message={`${fmtMonth(month)}の請求はまだありません`} text="月謝の請求は、毎月1日に作られます。" />
              )
            ) : (
              <table role="table" className="table rows-sm" aria-label="入金状況">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">生徒</th>
                    <th role="columnheader" scope="col" className="num">
                      金額（税込）
                    </th>
                    <th role="columnheader" scope="col">方法</th>
                    <th role="columnheader" scope="col">状態</th>
                    <th role="columnheader" scope="col">
                      <span className="visually-hidden">操作</span>
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {rows.map((p) => (
                    <tr key={p.paymentId} role="row">
                      <td role="cell" data-m="title">
                        <Link to={`/students/${p.studentId}`}>{p.studentName}</Link>
                      </td>
                      <td role="cell" data-m="end" className="num strong">
                        {fmtYen(p.amount)}
                      </td>
                      <td role="cell" className="short">{METHOD_LABEL[p.method]}</td>
                      <td role="cell" data-m="rest">
                        {p.status === 'succeeded' ? (
                          <span className="flag-note">
                            <span>入金済み</span>
                            {p.paidAt && <span className="muted">{fmtDateTime(p.paidAt)}</span>}
                          </span>
                        ) : (
                          <>
                            <UnpaidFlag status={p.status} graceDaysLeft={p.graceDaysLeft} />
                            {/* カードの失敗は、生徒に何を伝えてあるかを書く。同じことを電話で言い直さなくてよいように */}
                            {p.status === 'failed' && p.method === 'card' && (
                              <span className="list-meta">{failureNote(p.failureMail)}</span>
                            )}
                            {/* 連絡しないと進まない行だけ、電話を出す */}
                            {(p.status === 'failed' || p.graceDaysLeft === 0) && p.phone && (
                              <span className="list-meta">
                                電話 <a href={`tel:${p.phone}`}>{p.phone}</a>
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td role="cell" data-m="action" className="right fit">
                        {p.status !== 'succeeded' && (
                          <Button variant="secondary" aria-label={`${p.studentName}さんの現金の入金を記録する`} onClick={() => setTarget({ ...p, month })}>
                            入金を記録する
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            </div>
          )}
        </Loadable>
        <p className="small muted">入会と単発の入金は、ここには出ません。生徒の詳細とCSVで確かめられます。</p>
        <details>
          <summary>入金履歴をCSVで書き出す</summary>
          <div className="stack">
            <div className="row">
              <input aria-label="開始日" type="date" className="input inline" value={from} onChange={(e) => setFrom(e.target.value)} />
              <span className="date-end">
                <span>〜</span>
                <input aria-label="終了日" type="date" className="input inline" value={to} onChange={(e) => setTo(e.target.value)} />
              </span>
            </div>
            <a className="btn btn-secondary" href={`/api/payments.csv?from=${from}&to=${to}`} download>
              CSVを書き出す
            </a>
          </div>
        </details>
      </div>
      <CashDialog
        open={!!target}
        studentName={target?.studentName ?? ''}
        what={target ? `${fmtMonth(target.month)}分の月謝` : ''}
        amount={target?.amount ?? null}
        effect={['回数が付き、生徒に確認のメールが届きます。', ...(target?.method === 'card' ? ['カードの請求は取り消します。'] : [])]}
        card={target?.method === 'card'}
        note={same.length > 0 ? `同じ金額の未払いが、${same.slice(0, 3).join('、')}${same.length > 3 ? `、ほか${same.length - 3}人` : ''}にもあります。生徒を取り違えていないか確かめてください。` : undefined}
        pending={cash.pending}
        onCancel={() => setTarget(null)}
        onConfirm={() => target && void cash.run(target)}
      />
    </div>
  );
}

export function Charges() {
  const toast = useToast();
  const list = useLoad(() => api.get<{ id: string; title: string; amount: number; dueDate: string | null; total: number; paid: number }[]>('/charges'), []);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <div>
      <PageHeader
        title="単発の請求"
        actions={
          <Button variant={creating ? 'secondary' : 'primary'} onClick={() => setCreating(!creating)} aria-expanded={creating}>
            請求を作る
          </Button>
        }
      />
      <div className="stack-lg">
        {creating && <NewCharge onDone={(message) => (setCreating(false), list.reload(), toast(message))} onCancel={() => setCreating(false)} />}
        <Loadable state={list.state} reload={list.reload} skeleton={<RowsSkeleton rows={4} />}>
          {(rows) =>
            rows.length === 0 ? (
              <Empty message="単発の請求はありません" text="教材費や発表会費など、月謝とは別の請求をここから作れます。" />
            ) : (
              <ul className="list ruled">
                {rows.map((c) => (
                  <li key={c.id}>
                    <button type="button" className="list-row disclosure" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>
                      <span className="list-row-main">
                        <span className="list-title">{c.title}</span>
                        <span className="list-meta parts">
                          <span className="unit">
                            {c.paid === c.total ? `${c.total}人全員が入金済み` : `${c.total}人中${c.paid}人が入金済み`}
                          </span>
                          {c.dueDate && <span className="unit">期限 {fmtDateKey(c.dueDate)}</span>}
                          {c.dueDate && c.dueDate < dateKey(new Date()) && c.paid < c.total && <Flag>期限切れ {c.total - c.paid}人</Flag>}
                        </span>
                      </span>
                      <span className="num">1人 <strong>{fmtYen(c.amount)}</strong>（税込）</span>
                      <IconChevronDown />
                    </button>
                    {open === c.id && <ChargeItems chargeId={c.id} title={c.title} onChanged={list.reload} />}
                  </li>
                ))}
              </ul>
            )
          }
        </Loadable>
      </div>
    </div>
  );
}

function ChargeItems({ chargeId, title, onChanged }: { chargeId: string; title: string; onChanged: () => void }) {
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<{ items: { id: string; studentId: string; studentName: string; amount: number; paid: boolean }[] }>(`/charges/${chargeId}`), [chargeId]);
  const [target, setTarget] = useState<{ id: string; studentName: string; amount: number } | null>(null);
  const pay = useAction(async (id: string) => {
    try {
      await api.post(`/charge-items/${id}/paid`);
      toast('入金を記録しました');
      setTarget(null);
      reload();
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '記録できませんでした', 'error');
    }
  });
  return (
    <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={3} />}>
      {(d) => (
        <ul className="list charge-items">
          {d.items.map((i) => (
            <li key={i.id} className="list-row">
              <span className="list-row-main">
                <span className="list-title">
                  <Link to={`/students/${i.studentId}`}>{i.studentName}</Link>
                </span>
              </span>
              {i.paid ? (
                <span>入金済み</span>
              ) : (
                <>
                  <Flag>未払い</Flag>
                  <Button variant="secondary" aria-label={`${i.studentName}さんの現金の入金を記録する`} onClick={() => setTarget(i)}>
                    入金を記録する
                  </Button>
                </>
              )}
            </li>
          ))}
          <CashDialog open={!!target} studentName={target?.studentName ?? ''} what={title} amount={target?.amount ?? null} effect={[]} kept="生徒の詳細とCSV" pending={pay.pending} onCancel={() => setTarget(null)} onConfirm={() => target && void pay.run(target.id)} />
        </ul>
      )}
    </Loadable>
  );
}

function NewCharge({ onDone, onCancel }: { onDone: (message: string) => void; onCancel: () => void }) {
  const toast = useToast();
  const students = useLoad(() => api.get<StudentRow[]>('/students?status=active'), []);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState(addDaysKey(dateKey(new Date()), 14));
  const [ids, setIds] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [confirming, setConfirming] = useState(false);
  const total = Number(amount) * ids.length;
  const dirty = !!(title || amount || ids.length);
  const [sent, setSent] = useState(false);
  useUnsaved(dirty && !sent);
  // この請求の番号。通信が切れて送り直しても、同じ請求が2つできない
  const [id] = useState(() => crypto.randomUUID());
  const save = useAction(async () => {
    try {
      await api.post('/charges', { id, title, amount: Number(amount), dueDate, studentIds: ids });
      setSent(true);
      onDone(`${ids.length}人に「${title}」を請求しました`);
    } catch (e) {
      toast(e instanceof Error ? e.message : '作れませんでした', 'error');
    }
  });
  return (
    <Panel
      title="請求を作る"
      onClose={() => discard(dirty, () => onCancel())}
      footer={
        <Button onClick={() => setConfirming(true)} disabled={!title.trim() || !Number(amount) || !dueDate || ids.length === 0}>
          内容を確かめる
        </Button>
      }
    >
      <div className="stack">
      <div className="grid-form">
      <TextField label="請求の名前" required hint="例: 発表会参加費" value={title} onChange={(e) => setTitle(e.target.value)} />
      <TextField label="1人あたりの金額（税込）" required unit="円" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />
      <div className="field-date">
        <TextField label="期限" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      </div>
      </div>
      <Loadable state={students.state} reload={students.reload} skeleton={<Skeleton lines={4} />}>
        {(list) => (
          <fieldset>
            <legend className="field-label">請求する生徒</legend>
            <div className="spread">
              <span className="small muted">
                {ids.length}人を選択中
                {ids.length > 0 && ids.length < list.length && `（${list.filter((s) => ids.includes(s.id)).map((s) => s.name).join('、')}）`}
              </span>
              <button type="button" className="link-btn" onClick={() => setIds(ids.length === list.length ? [] : list.map((s) => s.id))}>
                {ids.length === list.length ? 'すべて外す' : 'すべて選ぶ'}
              </button>
            </div>
            {list.length > FILTER_FROM && (
              <div className="name-filter">
                <TextField label="生徒を名前で絞り込む" hint="保護者の名前でも探せます" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            )}
            <div className="check-grid">
              {list.filter((s) => !q.trim() || personMatches(s, q)).map((s) => (
                <Checkbox key={s.id} label={s.name} checked={ids.includes(s.id)} onChange={(e) => setIds(e.target.checked ? [...ids, s.id] : ids.filter((x) => x !== s.id))} />
              ))}
            </div>
          </fieldset>
        )}
      </Loadable>
      </div>
      <ConfirmDialog open={confirming} title="この内容で請求しますか" confirmLabel="請求する" pending={save.pending} onCancel={() => setConfirming(false)} onConfirm={() => void save.run()}>
        <dl className="summary">
          <div>
            <dt>請求の名前</dt>
            <dd className="regular">{title}</dd>
          </div>
          <div>
            <dt>金額（税込）</dt>
            <dd className="num">
              {fmtYen(Number(amount))} × {ids.length}人 = {fmtYen(total)}
            </dd>
          </div>
          <div>
            <dt>期限</dt>
            <dd className="regular num">{dueDate && fmtDateKey(dueDate)}</dd>
          </div>
        </dl>
        <div className="stack-sm">
          <p>{(students.data ?? []).filter((s) => ids.includes(s.id)).map((s) => `${s.name}さん`).join('、')}に請求します。</p>
          <p>作ったあとは直せず、消すこともできません。間違えると、入金の画面に未払いとして残り続けます。名前・金額・人数を確かめてください。</p>
          <p>生徒にメールは送らないので、別にお知らせください。</p>
        </div>
      </ConfirmDialog>
    </Panel>
  );
}

export function Pricing() {
  const toast = useToast();
  const { state, reload } = useLoad(() => Promise.all([api.get<Package[]>('/packages'), api.get<Course[]>('/courses')]), []);
  const [pkg, setPkg] = useState({ name: '', admissionFee: '', lessonCount: '', lessonsPrice: '' });
  const [course, setCourse] = useState({ name: '', lessonsPerMonth: '', amount: '' });
  const [revise, setRevise] = useState<{ courseId: string; name: string; current: number | null; planned: Course['plannedChange']; amount: string; applyToExisting: boolean; effectiveMonth: string } | null>(null);
  // コースの名前を直す・新しい生徒に出さないようにする
  const [edit, setEdit] = useState<{ id: string; was: Course; name: string; active: boolean } | null>(null);
  // 今の生徒への改定の予定を取りやめる（PY-14）
  const [unplan, setUnplan] = useState<Course | null>(null);
  // 料金の改定は、数字を入れたあとに、だれの月謝がいくらに変わるかをもう一度見せる
  const [revising, setRevising] = useState(false);
  // 改定は、休会中の生徒にも当てはまる（再開したときの月謝になる）
  const students = useLoad(() => api.get<StudentRow[]>('/students').then((l) => l.filter((s) => s.status === 'active' || s.status === 'suspended')), []);
  const run = useAction(async (fn: () => Promise<unknown>, message: string) => {
    try {
      await fn();
      toast(message);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存できませんでした', 'error');
    }
  });
  const num = (s: string) => Number(s.replace(/\D/g, ''));
  const peopleOf = (courseId: string) => {
    const all = (students.data ?? []).filter((s) => s.courseId === courseId);
    const away = all.filter((s) => s.status === 'suspended').length;
    return `${all.length}人${away > 0 ? `（休会中の${away}人を含む）` : ''}`;
  };
  const [adding, setAdding] = useState<'package' | 'course' | null>(null);
  const number = (v: string) => v.replace(/\D/g, '');
  return (
    <div>
      <PageHeader title="料金" />
      <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={6} />}>
        {([packages, courses]) => (
          <div className="stack-xl">
            <Panel
              title="入会セット（税込）"
              flush
              actions={
                <button type="button" className="link-btn" aria-label="入会セットを追加する" onClick={() => setAdding('package')}>
                  追加する
                </button>
              }
            >
              {packages.length === 0 ? (
                <None>入会セットはまだありません</None>
              ) : (
                <table role="table" className="table rows-sm prices" aria-label="入会セット">
                  <thead role="rowgroup">
                    <tr role="row">
                      <th role="columnheader" scope="col">名前</th>
                      <th role="columnheader" scope="col" className="num">
                        回数
                      </th>
                      <th role="columnheader" scope="col" className="num">
                        入会金
                      </th>
                      <th role="columnheader" scope="col" className="num">
                        合計
                      </th>
                      <th role="columnheader" scope="col">
                        <span className="visually-hidden">操作</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {[...packages]
                      .sort((a, b) => Number(b.active) - Number(a.active) || a.lessonCount - b.lessonCount)
                      .map((p) => (
                        <tr key={p.id} role="row" className={p.active ? undefined : 'off'}>
                          <td role="cell" data-m="title">
                            {p.name}
                            {!p.active && '（非表示）'}
                          </td>
                          <td role="cell" data-m="hide" className="num">
                            {p.lessonCount}回
                          </td>
                          <td role="cell" data-label="入会金" className="num">
                            {p.admissionFee > 0 ? fmtYen(p.admissionFee) : 'なし'}
                          </td>
                          <td role="cell" data-m="end" className="num strong">
                            {fmtYen(p.admissionFee + p.lessonsPrice)}
                          </td>
                          <td role="cell" data-m="action" className="fit right">
                            <button
                              type="button"
                              className={p.active ? 'link-btn quiet' : 'link-btn'}
                              aria-label={`${p.name}を${p.active ? '非表示にする' : '表示する'}`}
                              disabled={run.pending}
                              onClick={() => void run.run(() => api.patch(`/packages/${p.id}`, { ...p, active: !p.active }), p.active ? '入会画面に出さないようにしました' : '入会画面に出しました')}
                            >
                              {p.active ? '非表示にする' : '表示する'}
                            </button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </Panel>
            <Panel
              title="月額コース（税込）"
              flush
              actions={
                <button type="button" className="link-btn" aria-label="月額コースを追加する" onClick={() => setAdding('course')}>
                  追加する
                </button>
              }
            >
              {courses.length === 0 ? (
                <None>月額コースはまだありません</None>
              ) : (
                <table role="table" className="table rows-sm prices" aria-label="月額コース">
                  <thead role="rowgroup">
                    <tr role="row">
                      <th role="columnheader" scope="col">名前</th>
                      <th role="columnheader" scope="col" className="num">
                        月の回数
                      </th>
                      <th role="columnheader" scope="col" className="num">
                        月額
                      </th>
                      <th role="columnheader" scope="col">
                        <span className="visually-hidden">操作</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {[...courses]
                      .sort((a, b) => Number(b.active) - Number(a.active) || a.lessonsPerMonth - b.lessonsPerMonth)
                      .map((c) => (
                        <tr key={c.id} role="row" className={c.active ? undefined : 'off'}>
                          <td role="cell" data-m="title">
                            {c.name}
                            {!c.active && '（非表示）'}
                            {c.plannedChange && (
                              <span className="planned">
                                <span>
                                  今の生徒は{fmtMonthShort(c.plannedChange.effectiveMonth)}分から{fmtYen(c.plannedChange.amount)}
                                </span>
                                <button type="button" className="link-btn quiet" aria-label={`${c.name}の改定の予定を取りやめる`} onClick={() => setUnplan(c)}>
                                  予定を取りやめる
                                </button>
                              </span>
                            )}
                          </td>
                          <td role="cell" data-m="hide" className="num">
                            {c.lessonsPerMonth}回
                          </td>
                          <td role="cell" data-m="end" className="num strong">
                            {c.amount !== null ? fmtYen(c.amount) : '未設定'}
                          </td>
                          <td role="cell" data-m="action" className="fit right">
                            <button
                              type="button"
                              className="link-btn"
                              aria-label={`${c.name}の料金を改定する`}
                              onClick={() => setRevise({ courseId: c.id, name: c.name, current: c.amount, planned: c.plannedChange, amount: '', applyToExisting: false, effectiveMonth: '' })}
                            >
                              料金を改定する
                            </button>
                            <button type="button" className="link-btn" aria-label={`${c.name}を編集する`} onClick={() => setEdit({ id: c.id, was: c, name: c.name, active: c.active })}>
                              編集する
                            </button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </Panel>
          </div>
        )}
      </Loadable>
      <ConfirmDialog
        open={adding === 'package'}
        title="入会セットを追加する"
        confirmLabel="追加する"
        pending={run.pending}
        confirmDisabled={!pkg.name || !pkg.lessonCount || !pkg.lessonsPrice}
        onCancel={() => setAdding(null)}
        onConfirm={() =>
          void run.run(async () => {
            await api.post('/packages', { name: pkg.name, admissionFee: num(pkg.admissionFee), lessonCount: num(pkg.lessonCount), lessonsPrice: num(pkg.lessonsPrice) });
            setPkg({ name: '', admissionFee: '', lessonCount: '', lessonsPrice: '' });
            setAdding(null);
          }, '入会セットを追加しました')
        }
      >
        <div className="stack">
          <TextField label="名前" hint="例: 60分×月3回（最初の月）" value={pkg.name} onChange={(e) => setPkg({ ...pkg, name: e.target.value })} />
          <TextField label="レッスンの回数" unit="回" inputMode="numeric" value={pkg.lessonCount} onChange={(e) => setPkg({ ...pkg, lessonCount: number(e.target.value) })} />
          <TextField label="レッスン代（税込）" unit="円" inputMode="numeric" value={pkg.lessonsPrice} onChange={(e) => setPkg({ ...pkg, lessonsPrice: number(e.target.value) })} />
          <TextField label="入会金（税込）" optional unit="円" inputMode="numeric" value={pkg.admissionFee} onChange={(e) => setPkg({ ...pkg, admissionFee: number(e.target.value) })} />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={adding === 'course'}
        title="月額コースを追加する"
        confirmLabel="追加する"
        pending={run.pending}
        confirmDisabled={!course.name || !course.lessonsPerMonth || !course.amount}
        onCancel={() => setAdding(null)}
        onConfirm={() =>
          void run.run(async () => {
            await api.post('/courses', { name: course.name, lessonsPerMonth: num(course.lessonsPerMonth), amount: num(course.amount) });
            setCourse({ name: '', lessonsPerMonth: '', amount: '' });
            setAdding(null);
          }, '月額コースを追加しました')
        }
      >
        <div className="stack">
          <TextField label="名前" hint="例: 60分×月4回コース" value={course.name} onChange={(e) => setCourse({ ...course, name: e.target.value })} />
          <TextField label="月のレッスン回数" unit="回" inputMode="numeric" value={course.lessonsPerMonth} onChange={(e) => setCourse({ ...course, lessonsPerMonth: number(e.target.value) })} />
          <TextField label="月額（税込）" unit="円" inputMode="numeric" value={course.amount} onChange={(e) => setCourse({ ...course, amount: number(e.target.value) })} />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={!!unplan}
        title={`${unplan?.name ?? ''}の改定の予定を取りやめますか`}
        confirmLabel="予定を取りやめる"
        pending={run.pending}
        onCancel={() => setUnplan(null)}
        onConfirm={() =>
          unplan &&
          void run.run(async () => {
            await api.del(`/courses/${unplan.id}/price-change`);
            setUnplan(null);
          }, '改定の予定を取りやめました')
        }
      >
        {unplan?.plannedChange && (
          <div className="stack-sm">
            <p>
              今の生徒の月謝は変わりません。{fmtMonthShort(unplan.plannedChange.effectiveMonth)}分から{fmtYen(unplan.plannedChange.amount)}にする予定を取りやめます。
            </p>
            {unplan.amount !== null && <p>これから入会する生徒の月額は、{fmtYen(unplan.amount)}のままです。直すときは「料金を改定する」を使ってください。</p>}
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!edit}
        title="月額コースを編集する"
        confirmLabel="保存する"
        pending={run.pending}
        confirmDisabled={!edit?.name.trim() || (edit.name === edit.was.name && edit.active === edit.was.active)}
        onCancel={() => setEdit(null)}
        onConfirm={() =>
          edit &&
          void run.run(async () => {
            await api.patch(`/courses/${edit.id}`, { name: edit.name, active: edit.active });
            setEdit(null);
          }, '月額コースを保存しました')
        }
      >
        {edit && (
          <div className="stack">
            <TextField label="名前" hint="生徒のアプリとメールにも、この名前が出ます" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            <Checkbox label="非表示にする" checked={!edit.active} onChange={(e) => setEdit({ ...edit, active: !e.target.checked })} />
            {!edit.active && <p>生徒の登録とコースの変更で、選べなくなります。{students.data?.some((s) => s.courseId === edit.id) && `今このコースの${peopleOf(edit.id)}は、そのまま続きます。`}</p>}
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!revise}
        title={`${revise?.name ?? ''}の料金を改定する`}
        confirmLabel={revising ? '改定する' : '内容を確かめる'}
        pending={run.pending}
        confirmDisabled={!revise?.amount || num(revise.amount) === revise.current || (revise.applyToExisting && !revise.effectiveMonth)}
        onCancel={() => (revising ? setRevising(false) : setRevise(null))}
        onConfirm={() =>
          revise &&
          (!revising
            ? setRevising(true)
            : void run.run(async () => {
            await api.post(`/courses/${revise.courseId}/price`, { amount: num(revise.amount), applyToExisting: revise.applyToExisting, effectiveMonth: revise.effectiveMonth || undefined });
            setRevise(null);
            setRevising(false);
          }, '料金を改定しました'))
        }
      >
        {revise && revising && (
          <div className="stack">
            <dl className="summary">
              <div>
                <dt>月額（税込）</dt>
                <dd className="num">
                  {revise.current !== null && `${fmtYen(revise.current)} → `}
                  {fmtYen(num(revise.amount))}
                  {revise.current !== null && (
                    <span className="summary-note">
                      {num(revise.amount) > revise.current ? `${fmtYen(num(revise.amount) - revise.current)}の値上げ` : `${fmtYen(revise.current - num(revise.amount))}の値下げ`}
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>これから入会する生徒</dt>
                <dd className="regular">今日から新しい料金</dd>
              </div>
              <div>
                <dt>今の生徒</dt>
                <dd className="regular">{revise.applyToExisting ? `${peopleOf(revise.courseId)}が${fmtMonth(revise.effectiveMonth)}分から新しい料金` : '変わりません'}</dd>
              </div>
            </dl>
            {revise.planned && (
              <p>
                {revise.applyToExisting
                  ? `前に入れた「${fmtMonthShort(revise.planned.effectiveMonth)}分から${fmtYen(revise.planned.amount)}」の予定は取りやめ、この内容に置き換えます。`
                  : `前に入れた、今の生徒への「${fmtMonthShort(revise.planned.effectiveMonth)}分から${fmtYen(revise.planned.amount)}」の予定は、そのまま残ります。`}
              </p>
            )}
            <p>入会セットの金額は変わりません。必要なら、このあと「入会セット」で直してください。</p>
            {revise.applyToExisting && <p>生徒へのお知らせは送りません。別にお伝えください。</p>}
          </div>
        )}
        {revise && !revising && (
          <div className="stack">
            {revise.current !== null && (
              <p className="before-after num">
                <span>今の月額</span>
                <strong>{fmtYen(revise.current)}</strong>
              </p>
            )}
            <TextField label="新しい月額（税込）" unit="円" inputMode="numeric" value={revise.amount} onChange={(e) => setRevise({ ...revise, amount: number(e.target.value) })} />
            <fieldset>
              <legend className="field-label">だれに適用しますか</legend>
              <div className="choices">
                {(
                  [
                    [false, 'これから入会する生徒だけ', '今の生徒の月謝は変わりません'],
                    [true, '今の生徒にも', '選んだ月の月謝から変わります'],
                  ] as const
                ).map(([all, label, text]) => (
                  <label key={label} className="choice">
                    <input type="radio" name="apply" checked={revise.applyToExisting === all} onChange={() => setRevise({ ...revise, applyToExisting: all, effectiveMonth: all ? revise.effectiveMonth || shiftMonthKey(monthKey(new Date()), 1) : '' })} />
                    <span>
                      <span className="list-title">{label}</span>
                      <span className="list-meta">{text}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            {revise.applyToExisting && (
              <MonthSelect label="適用する月" from={1} to={12} hint="この月の月謝から、新しい料金になります" value={revise.effectiveMonth} onChange={(m) => setRevise({ ...revise, effectiveMonth: m })} />
            )}
            <p className="small muted">入会セットの金額は変わりません。変更するときは、新しいセットを追加して、古いセットを非表示にしてください。</p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
