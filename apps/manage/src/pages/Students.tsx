import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  ConfirmDialog,
  Empty,
  Loadable,
  IconUpload,
  PageHeader,
  RowsSkeleton,
  dateKey,
  useReturnFocus,
  useSideScroll,
  STUDENT_STATUS_LABEL,
  Select,
  Skeleton,
  TextArea,
  TextField,
  Warning,
  fieldErrors,
  focusFirstError,
  fmtDate,
  useAction,
  useLoad,
  readTextFile,
  useToast,
  useUnsaved,
  discard,
  MailText,
} from '@hanamaru/ui';
import { api, useBillingOptions, type Course, type StudentRow, type Teacher } from '../api.js';
import { FILTER_FROM, Flag, STUDENT_EMAIL_HINT, nameMatches, UrgentFlag } from '../parts.js';

// 生徒の一覧・登録（ST-01、ST-02、DB-01 の移動先）

export function Students() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const pending = params.get('pending') === '1';
  const { state, reload } = useLoad(
    () => api.get<StudentRow[]>(`/students?${status ? `status=${status}` : ''}${pending ? '&pendingApproval=1' : ''}`),
    [status, pending],
  );
  const [mode, setMode] = useState<'list' | 'new' | 'csv'>('list');
  const [q, setQ] = useState('');
  // 文字を大きくして入りきらないとき、横に続きがあることを示す
  const tabs = useSideScroll<HTMLDivElement>([]);

  return (
    <div>
      <PageHeader
        title="生徒"
        actions={
          <>
            <Button variant="secondary" onClick={() => setMode(mode === 'csv' ? 'list' : 'csv')} aria-expanded={mode === 'csv'}>
              CSVで登録する
            </Button>
            <Button variant={mode === 'list' ? 'primary' : 'secondary'} onClick={() => setMode(mode === 'new' ? 'list' : 'new')} aria-expanded={mode === 'new'}>
              生徒を登録する
            </Button>
          </>
        }
      />
      <div className="stack-lg">
        {mode === 'new' && <NewStudent onDone={() => (setMode('list'), reload())} onCancel={() => setMode('list')} />}
        {mode === 'csv' && <CsvImport onDone={() => (setMode('list'), reload())} onCancel={() => setMode('list')} />}
        <div ref={tabs.ref} className={['tabs', tabs.left ? 'more-left' : '', tabs.right ? 'more-right' : ''].join(' ').trim()} role="group" aria-label="状態で絞り込む">
          {[['', 'すべて'], ...Object.entries(STUDENT_STATUS_LABEL)].map(([k, label]) => (
            <button key={k} type="button" aria-pressed={!pending && status === k} onClick={() => setParams(k ? { status: k } : {})}>
              {label}
            </button>
          ))}
          <button type="button" aria-pressed={pending} onClick={() => setParams({ pending: '1' })}>
            承認待ち
          </button>
        </div>
        <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={8} tools />}>
          {(everyone) => {
            const list = everyone.filter((s) => nameMatches(s.name, q) || nameMatches(s.guardianName ?? '', q));
            return (
            <div className="stack">
            <p className="visually-hidden" role="status">
              {q ? `${list.length}人が当てはまります` : ''}
            </p>
            {(everyone.length > FILTER_FROM || q) && (
              <div className="name-filter">
                <TextField label="名前で絞り込む" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            )}
            {everyone.length > 0 && list.length === 0 ? (
              <Empty message={`「${q}」に当てはまる生徒はいません`} action={<Button variant="secondary" onClick={() => setQ('')}>絞り込みをやめる</Button>} />
            ) : list.length === 0 ? (
              <Empty message="該当する生徒はいません" text="上の状態を切り替えると、ほかの生徒が出ます。" />
            ) : (
              <table role="table" className="table rows-sm" aria-label="生徒の一覧">
                <caption className="table-caption">{q ? `${everyone.length}人中${list.length}人` : `${list.length}人`}</caption>
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">名前</th>
                    <th role="columnheader" scope="col">状態</th>
                    <th role="columnheader" scope="col">保護者</th>
                    <th role="columnheader" scope="col">電話</th>
                    <th role="columnheader" scope="col">月額コース</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {list.map((s) => (
                    <tr key={s.id} role="row" className="row-link">
                      <td role="cell" data-m="title">
                        <Link to={`/students/${s.id}`}>{s.name}</Link>
                      </td>
                      <td role="cell" data-m="end" className="short">
                        {s.approved ? STUDENT_STATUS_LABEL[s.status] : <Flag>承認待ち</Flag>}
                        {s.overdue && (
                          <span className="also">
                            <UrgentFlag>{s.overdueFailed ? '決済失敗' : '未払い'}</UrgentFlag>
                          </span>
                        )}
                        {s.scheduledStatus && s.scheduledStatusAt && (
                          <span className="list-meta">
                            {fmtDate(s.scheduledStatusAt)}から{STUDENT_STATUS_LABEL[s.scheduledStatus]}
                          </span>
                        )}
                      </td>
                      <td role="cell" data-m="sub-end" data-label="保護者">
                        {s.guardianName}
                      </td>
                      <td role="cell" data-m="sub" className="nowrap">
                        {s.phone && <a href={`tel:${s.phone}`}>{s.phone}</a>}
                      </td>
                      <td role="cell" data-m="hide">{s.courseName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            </div>
            );
          }}
        </Loadable>
      </div>
    </div>
  );
}

function NewStudent({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  useReturnFocus();
  const settings = useLoad(() => api.get<{ graceDays: number }>('/settings'), []);
  // 月の途中で「在籍中」として登録すると、今月分が猶予を過ぎた未払いになることがある（PY-10）
  const pastGrace = settings.data ? Number(dateKey(new Date()).slice(8)) > settings.data.graceDays : false;
  const navigate = useNavigate();
  const refs = useLoad(() => Promise.all([api.get<Teacher[]>('/teachers'), api.get<Course[]>('/courses')]), []);
  const [form, setForm] = useState({ accountEmail: '', guardianName: '', name: '', phone: '', email: '', address: '', status: 'enrolling', courseId: '', billingMethod: 'card' });
  const [teacherIds, setTeacherIds] = useState<string[]>([]);
  // 講師が1人だけなら、選ぶ手間をなくす
  useEffect(() => {
    const active = refs.data?.[0].filter((t) => t.active) ?? [];
    if (active.length === 1) setTeacherIds([active[0]!.id]);
  }, [refs.data]);
  const billingOptions = useBillingOptions();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const dirty = !!(form.name || form.accountEmail || form.guardianName || form.phone || form.email || form.address);
  const [done, setDone] = useState(false);
  useUnsaved(dirty && !done);
  const save = useAction(async () => {
    setError(null);
    try {
      const s = await api.post<{ id: string }>('/students', { ...form, courseId: form.courseId || null, teacherIds });
      toast('登録しました。招待メールを送りました');
      // 確かめる窓を出さずに、登録した生徒の画面へ移る
      setDone(true);
      setTimeout(() => {
        onDone();
        navigate(`/students/${s.id}`);
      }, 50);
    } catch (e) {
      const fields = fieldErrors(e);
      setErrors(fields);
      focusFirstError();
      if (Object.keys(fields).length === 0) setError(e instanceof Error ? e.message : '登録できませんでした');
    }
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!form.name.trim()) local.name = '生徒の名前を入力してください';
    if (!form.accountEmail.trim()) local.accountEmail = 'ログイン用のメールアドレスを入力してください';
    else if (!form.accountEmail.includes('@')) local.accountEmail = 'メールアドレスの形式が正しくありません';
    setErrors(local);
    focusFirstError();
    if (!Object.keys(local).length) void save.run();
  };
  return (
    <form className="panel" onSubmit={submit} noValidate>
      <div className="panel-header">
        <h2>生徒を登録する</h2>
        <button type="button" className="link-btn" onClick={() => discard(dirty, () => onCancel())}>
          閉じる
        </button>
      </div>
      <div className="panel-body stack">
      <p>登録すると、ログイン用のメールアドレスに招待が届きます。きょうだいは、同じメールアドレスで登録してください。</p>
      <div className="grid-form">
        <TextField label="生徒の名前" required value={form.name} error={errors.name} onChange={set('name')} />
        <TextField label="保護者の名前" optional value={form.guardianName} onChange={set('guardianName')} />
        <TextField label="ログイン用のメールアドレス" required hint="保護者、または本人のメールアドレス" type="email" inputMode="email" value={form.accountEmail} error={errors.accountEmail} onChange={set('accountEmail')} />
        <TextField label="生徒のメール" optional hint={STUDENT_EMAIL_HINT} type="email" inputMode="email" value={form.email} error={errors.email} onChange={set('email')} />
        <TextField label="電話番号" optional type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} />
        <TextField label="住所" optional autoComplete="street-address" value={form.address} onChange={set('address')} />
        <Select
          label="状態"
          value={form.status}
          onChange={set('status')}
          hint={form.status === 'active' ? `今月分の月謝が、未払いとして作られます。${pastGrace ? `猶予（${settings.data!.graceDays}日）を過ぎているため、入金を記録するまで今月の予約はできません。` : ''}` : undefined}
        >
          <option value="trial">体験</option>
          <option value="enrolling">入会手続き中</option>
          <option value="active">在籍中</option>
        </Select>
        <Select label="支払い方法" value={form.billingMethod} onChange={set('billingMethod')}>
          {billingOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </div>
      <Loadable state={refs.state} reload={refs.reload} skeleton={<Skeleton lines={3} />}>
        {([teachers, courses]) => (
          <div className="grid-form">
            <Select label="月額コース" value={form.courseId} onChange={set('courseId')}>
              <option value="">あとで決める</option>
              {courses.filter((c) => c.active).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <fieldset>
              <legend className="field-label">担当講師</legend>
              {teachers.filter((t) => t.active).map((t) => (
                <label key={t.id} className="checkbox">
                  <input
                    type="checkbox"
                    checked={teacherIds.includes(t.id)}
                    onChange={(e) => setTeacherIds(e.target.checked ? [...teacherIds, t.id] : teacherIds.filter((x) => x !== t.id))}
                  />
                  {t.name}
                </label>
              ))}
              {teacherIds.length === 0 && <p className="small muted">担当講師を決めるまで、生徒は予約できません。</p>}
            </fieldset>
          </div>
        )}
      </Loadable>
      </div>
      <div className="panel-footer">
        {error && <Warning live title={error} />}
        <Button type="submit" pending={save.pending}>
          登録して招待メールを送る
        </Button>
      </div>
    </form>
  );
}

/** CSV の1行を、欄ごとに分ける（「"」で囲んだ欄の中の「,」は区切りにしない） */
const cells = (line: string) => (line.replace(/^\uFEFF/, '').match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim());

/** 見本の CSV。Excel で開いても文字化けしないように、先頭に印（BOM）を付ける */
const SAMPLE_CSV = `data:text/csv;charset=utf-8,${encodeURIComponent(
  '\uFEFFログイン用のメールアドレス,保護者名,生徒名,電話番号,生徒のメール,住所,月額コース,担当講師\r\nparent@example.com,見本 花子,見本 太郎,090-0000-0000,,,,\r\n',
)}`;

function CsvImport({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  useReturnFocus();
  const [csv, setCsv] = useState('');
  const [confirming, setConfirming] = useState(false);
  // 見出しの行を除いた、空でない行の数
  const lines = csv.split(/\r?\n/).filter((l) => l.replace(/,/g, '').trim());
  const count = Math.max(0, lines.length - 1);
  // 確かめる画面に、はじめの数人を出す（違うファイルや、列のずれに気づけるように）
  const head = cells(lines[0] ?? '');
  const first = lines.slice(1, 4).map((l) => {
    const row = cells(l);
    const at = (name: string) => row[head.indexOf(name)] ?? '';
    return { name: at('生徒名'), email: at('ログインメール'), course: at('月額コース') };
  });
  /** その列が空の人数（列そのものがなければ全員） */
  const without = (name: string) => lines.slice(1).filter((l) => !cells(l)[head.indexOf(name)]).length;
  const names = useLoad(() => Promise.all([api.get<Course[]>('/courses'), api.get<Teacher[]>('/teachers')]), []);
  const [result, setResult] = useState<{ created: number; errors: { line: number; message: string }[] } | null>(null);
  const run = useAction(async () => {
    try {
      const r = await api.post<{ created: number; errors: { line: number; message: string }[] }>('/students/import', { csv });
      setResult(r);
      setConfirming(false);
      if (r.errors.length === 0) {
        toast(`${r.created}人を登録し、招待メールを送りました`);
        onDone();
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : '登録できませんでした', 'error');
    }
  });
  return (
    <div className="panel">
      <div className="panel-header">
        <h2>CSVで登録する</h2>
        <button type="button" className="link-btn" onClick={() => discard(!!csv.trim(), () => onCancel())}>
          閉じる
        </button>
      </div>
      <div className="panel-body stack">
      <ul className="effects">
        <li>1行目は見出しです。見本のファイルに書き足すと、列の順番を間違えません。</li>
        <li>コースと担当講師は名前で書きます。担当講師が複数のときは「、」で区切ります。空欄のままでも登録できます。</li>
        {names.data && (
          <li>
            使えるコースの名前: {names.data[0].filter((c) => c.active).map((c) => c.name).join('、') || 'まだありません'}
            <br />
            使える講師の名前: {names.data[1].filter((t) => t.active).map((t) => t.name).join('、') || 'まだありません'}
          </li>
        )}
        <li>ログイン用のメールアドレスは、「ログインメール」の列に書きます。</li>
        <li>「ログインメール」が同じ行は、同じ家庭のきょうだいとして登録します。「生徒のメール」は、保護者と別のアドレスに知らせるときだけ書きます。</li>
      </ul>
      <div className="row">
        <a className="btn btn-secondary" href={SAMPLE_CSV} download="生徒の登録の見本.csv">
          見本をダウンロードする
        </a>
        <label className="btn btn-secondary">
        <IconUpload size={18} />
        ファイルを選ぶ
        <input
          type="file"
          accept=".csv,text/csv"
          className="visually-hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            // Excel で保存した Shift_JIS の CSV もそのまま読める
            if (f) setCsv(await readTextFile(f));
          }}
        />
        </label>
      </div>
      <TextArea label="CSVの内容" value={csv} onChange={(e) => setCsv(e.target.value)} />
      {result && result.errors.length > 0 && (
        <Warning live title="誤りがあるため、登録していません">
          <ul className="todo-list">
            {result.errors.map((e) => (
              <li key={e.line}>
                {e.line}行目: {e.message}
              </li>
            ))}
          </ul>
        </Warning>
      )}
      </div>
      <div className="panel-footer">
        <Button onClick={() => setConfirming(true)} pending={run.pending} disabled={count === 0}>
          {count > 0 ? `${count}人を登録する` : '登録する'}
        </Button>
      </div>
      <ConfirmDialog open={confirming} title={`${count}人を登録しますか`} confirmLabel="登録して招待メールを送る" pending={run.pending} onCancel={() => setConfirming(false)} onConfirm={() => void run.run()}>
        {head.includes('生徒名') && (
          <dl className="summary">
            {first.map((f, i) => (
              <div key={i}>
                <dt>{f.name || '（名前なし）'}</dt>
                <dd className="regular">
                  {f.email || 'ログインメールなし'}
                  <span className="summary-note">{f.course || 'コースなし'}</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
        {count > first.length && <p>ほか{count - first.length}人</p>}
        <ul className="effects">
          <li>全員が「入会手続き中」・カード払いで登録されます。</li>
          {without('月額コース') > 0 && <li>月額コースが空の人が{without('月額コース')}人います。登録のあとで、1人ずつ決めてください。</li>}
          {without('担当講師') > 0 && <li>担当講師が空の人が{without('担当講師')}人います。決めるまで、予約できません。</li>}
          <li>登録するとすぐに、それぞれのログインメールへ招待を送ります。</li>
        </ul>
      </ConfirmDialog>
    </div>
  );
}
