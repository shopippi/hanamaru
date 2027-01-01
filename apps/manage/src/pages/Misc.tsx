import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Empty,
  Loadable,
  MailText,
  PageHeader,
  Panel,
  RowsSkeleton,
  SaveBar,
  Select,
  Skeleton,
  TextField,
  Warning,
  addDaysKey,
  dateKey,
  fmtDate,
  fmtDateKey,
  fmtDateTime,
  fmtTime,
  fmtTimeRange,
  useAction,
  useLoad,
  useToast,
  useUnsaved,
} from '@hanamaru/ui';
import { api, type AuditEntry, type LessonType, type ReservationRow, type StudentRow, type Teacher, whoOf } from '../api.js';
import { Flag, None, SlotPicker } from '../parts.js';

// 体験の申込（TR-01）、休講（AV-04）、設定（3.8）、操作記録（OP-03）

interface TrialRequest {
  id: string;
  name: string;
  guardianName: string | null;
  email: string;
  phone: string | null;
  instrument: string | null;
  preferredTimes: string;
  message: string;
  status: 'new' | 'scheduled' | 'done' | 'cancelled';
  createdAt: string;
  /** 決まっている日時 */
  reservation: { startsAt: string; endsAt: string; teacherName: string; lessonTypeName: string } | null;
}
const TRIAL_STATUS = { new: '日時未定', scheduled: '日時確定', done: '実施済み', cancelled: '取り消し' };

export function Trials() {
  const toast = useToast();
  const { state, reload } = useLoad(() => Promise.all([api.get<TrialRequest[]>('/trial-requests'), api.get<Teacher[]>('/teachers'), api.get<LessonType[]>('/lesson-types')]), []);
  const [booking, setBooking] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TrialRequest | null>(null);
  const [chosen, setChosen] = useState('');
  // 予約の画面から来たときは、その申し込みまで送る（/trials#t-…）。1度だけ
  const jumped = useRef(false);
  const jump = (el: HTMLElement | null) => {
    if (!el || jumped.current || location.hash !== `#${el.id}`) return;
    jumped.current = true;
    el.scrollIntoView({ block: 'start' });
  };
  const act = useAction(async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      setBooking(null);
      setCancelTarget(null);
      reload();
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作できませんでした', 'error');
      return false;
    }
  });
  return (
    <div>
      <PageHeader title="体験" description="日時を決めると、申し込んだ方に確定のメールを送ります。" />
      <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={4} />}>
        {([list, teachers, types]) => {
          const active = teachers.filter((x) => x.active);
          // 講師が1人だけなら、選ぶ手間をなくす
          const teacherId = chosen || (active.length === 1 ? active[0]!.id : '');
          const item = (t: TrialRequest) => (
            <li key={t.id} id={`t-${t.id}`} ref={jump} className="trial">
              <div className="spread">
                <h2>{t.name}</h2>
                <span>{t.status === 'new' ? <Flag>日時未定</Flag> : TRIAL_STATUS[t.status]}</span>
              </div>
              <dl className="facts">
                {(
                  [
                    [
                      '決まった日時',
                      t.reservation && (
                        <strong className="num">
                          <span className="nowrap">{fmtDate(t.reservation.startsAt)}</span>
                          <span className="nowrap">{fmtTimeRange(t.reservation.startsAt, t.reservation.endsAt)}</span>
                          <span className="summary-note">
                            {t.reservation.teacherName}・{t.reservation.lessonTypeName}
                          </span>
                        </strong>
                      ),
                    ],
                    ['希望の日時', t.preferredTimes],
                    ['楽器', t.instrument],
                    ['保護者', t.guardianName],
                    ['電話', t.phone && <a href={`tel:${t.phone}`}>{t.phone}</a>],
                    ['メール', <a href={`mailto:${t.email}`}><MailText>{t.email}</MailText></a>],
                    ['メッセージ', t.message && <span className="pre">{t.message}</span>],
                    ['申し込み', fmtDateTime(t.createdAt)],
                  ] as const
                ).map(
                  ([k, v]) =>
                    v && (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ),
                )}
              </dl>
              {(t.status === 'new' || t.status === 'scheduled') && (
                <div className="row">
                  {t.status === 'new' ? (
                    <Button variant={booking === t.id ? 'secondary' : 'primary'} aria-label={booking === t.id ? undefined : `${t.name}さんの日時を決める`} aria-expanded={booking === t.id} onClick={() => setBooking(booking === t.id ? null : t.id)}>
                      {booking === t.id ? '閉じる' : '日時を決める'}
                    </Button>
                  ) : (
                    // 体験の時間が来るまでは出さない
                    (!t.reservation || new Date(t.reservation.startsAt) < new Date()) && (
                      <Button variant="secondary" aria-label={`${t.name}さんの体験を実施済みにする`} pending={act.pending} onClick={() => void act.run(() => api.post(`/trial-requests/${t.id}/status`, { status: 'done' }), '実施済みにしました')}>
                        実施済みにする
                      </Button>
                    )
                  )}
                  <button type="button" className="link-btn quiet" aria-label={`${t.name}さんの申し込みを取り消す`} onClick={() => setCancelTarget(t)}>
                    申し込みを取り消す
                  </button>
                </div>
              )}
              {t.status === 'scheduled' && t.reservation && new Date(t.reservation.startsAt) > new Date() && (
                <p className="small muted">
                  日時を変更するときは、<Link to={`/calendar?date=${dateKey(t.reservation.startsAt)}`}>予約の画面</Link>で今の予約を取り消してから、決め直してください。
                </p>
              )}
              {booking === t.id && (
                <div className="stack">
                  <div className="grid-form">
                    <Select label="講師" value={teacherId} onChange={(e) => setChosen(e.target.value)}>
                      <option value="">選んでください</option>
                      {active.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                          {x.instruments.length > 0 && `（${x.instruments.join('・')}）`}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {teacherId && (
                    <SlotPicker
                      key={teacherId}
                      trial
                      teacherId={teacherId}
                      teacherName={teachers.find((x) => x.id === teacherId)?.name ?? ''}
                      types={types}
                      personLabel="お名前"
                      personName={t.name}
                      title="この日時で決めますか"
                      note={`${t.name}さんに、確定のメールを送ります。`}
                      confirmLabel="決めてメールを送る"
                      pending={act.pending}
                      onBook={(x) =>
                        act.run(
                          () => api.post(`/trial-requests/${t.id}/reservations`, { teacherId, lessonTypeId: x.lessonTypeId, startsAt: x.startsAt }),
                          '日時を決めました。申し込んだ方に確定のメールを送りました',
                        )
                      }
                    />
                  )}
                </div>
              )}
            </li>
          );
          // 済んだものは畳む。対応が要るものだけを並べる
          const over = list.filter((t) => t.status === 'done' || t.status === 'cancelled');
          const live = list.filter((t) => !over.includes(t));
          return list.length === 0 ? (
            <Empty message="体験の申し込みはまだありません" />
          ) : (
            <div className="stack-lg">
              {live.length > 0 ? <ul className="list ruled">{live.map(item)}</ul> : <None>対応が必要な申し込みはありません</None>}
              {over.length > 0 && (
                <details>
                  <summary>終わった申し込み（{over.length}件）</summary>
                  <ul className="list ruled">{over.map(item)}</ul>
                </details>
              )}
            </div>
          );
        }}
      </Loadable>
      <ConfirmDialog
        open={!!cancelTarget}
        title={`${cancelTarget?.name ?? ''}さんの体験を取り消しますか`}
        confirmLabel="取り消す"
        pending={act.pending}
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => {
          const t = cancelTarget!;
          void act.run(() => api.post(`/trial-requests/${t.id}/status`, { status: 'cancelled' }), '取り消しました');
        }}
      >
        {cancelTarget?.reservation && new Date(cancelTarget.reservation.startsAt) > new Date() ? (
          <div className="stack-sm">
            <p>
              {fmtDate(cancelTarget.reservation.startsAt)}
              {fmtTime(cancelTarget.reservation.startsAt)}の予約も取り消し、申し込んだ方に次のメールを送ります。
            </p>
            <p className="last-record small">「次の体験レッスンの予約をキャンセルしました。またのお申し込みをお待ちしています。」</p>
            <p>日時だけを変えるときは、<Link to={`/calendar?date=${dateKey(cancelTarget.reservation.startsAt)}`}>予約の画面</Link>で今の予約を取り消すと、決め直せます。</p>
          </div>
        ) : (
          <p>取り消しのメールは送りません。必要なら、電話かメールで直接お伝えください。</p>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** 休講で取り消した予約と電話番号。あとから見直して、電話で伝えられるようにする */
function CancelledBy({ closure }: { closure: { date: string } }) {
  const [open, setOpen] = useState(false);
  const { state, reload } = useLoad(
    () => (open ? api.get<ReservationRow[]>(`/reservations?from=${closure.date}&to=${closure.date}&cancelled=1`).then((rs) => rs.filter((r) => r.cancelKind === 'school')) : Promise.resolve([] as ReservationRow[])),
    [open, closure.date],
  );
  return (
    <>
      <button type="button" className="link-btn quiet" aria-expanded={open} aria-label={`${fmtDateKey(closure.date)}に取り消した予約を見る`} onClick={() => setOpen(!open)}>
        {open ? '閉じる' : '取り消した予約'}
      </button>
      {open && (
        <div className="cancelled-by">
          <Loadable state={state} reload={reload} skeleton={<Skeleton lines={2} />}>
            {(rs) =>
              rs.length === 0 ? (
                <p className="muted">この日に休講で取り消した予約はありません。</p>
              ) : (
                <ul className="list">
                  {rs.map((r) => (
                    <li key={r.id} className="list-row">
                      <span className="time-cell num">{fmtTimeRange(r.startsAt, r.endsAt)}</span>
                      <span className="list-row-main">{whoOf(r)}</span>
                      {r.phone ? (
                        <a className="nowrap" href={`tel:${r.phone}`}>
                          {r.phone}
                        </a>
                      ) : (
                        <span className="muted">電話の登録なし</span>
                      )}
                    </li>
                  ))}
                </ul>
              )
            }
          </Loadable>
        </div>
      )}
    </>
  );
}

export function Closures() {
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<{ id: string; date: string; startTime: string | null; endTime: string | null; reason: string }[]>('/closures'), []);
  const [form, setForm] = useState({ date: '', allDay: true, startTime: '10:00', endTime: '12:00', reason: '' });
  const [confirm, setConfirm] = useState(false);
  // 取り消される予約を、実行の前に並べて見せる（AV-04）。重なりの判定は API と同じ（開始より後に終わり、終了より前に始まる）
  const affected = useLoad(() => (confirm && form.date ? api.get<ReservationRow[]>(`/reservations?from=${form.date}&to=${form.date}`).then((rows) => ({ date: form.date, rows })) : Promise.resolve({ date: '', rows: [] as ReservationRow[] })), [confirm, form.date]);
  // 日付を変えた直後に、前の日の一覧を見せない
  const loaded = affected.data?.date === form.date ? affected.data.rows : null;
  const hit = (loaded ?? []).filter((r) => new Date(r.startsAt) > new Date()).filter((r) => form.allDay || (fmtTime(r.startsAt) < form.endTime && fmtTime(r.endsAt) > form.startTime));
  // 取り消した予約の一覧。メールのほかに電話もできるよう、閉じるまで残す
  const [done, setDone] = useState<{ date: string; rows: ReservationRow[] } | null>(null);
  const phones = useLoad(
    () =>
      done
        ? Promise.all([api.get<StudentRow[]>('/students'), api.get<TrialRequest[]>('/trial-requests')]).then(([ss, ts]) => new Map<string | null, string | null>([...ss.map((x) => [x.id, x.phone] as const), ...ts.map((x) => [x.id, x.phone] as const)]))
        : Promise.resolve(new Map<string | null, string | null>()),
    [done?.date],
  );
  const create = useAction(async () => {
    try {
      const rows = hit;
      const r = await api.post<{ cancelled: number }>('/closures', {
        date: form.date,
        startTime: form.allDay ? null : form.startTime,
        endTime: form.allDay ? null : form.endTime,
        reason: form.reason,
      });
      toast(r.cancelled ? `休講にしました。${r.cancelled}件の予約を取り消し、回数を戻しました` : '休講にしました');
      setDone(rows.length ? { date: form.date, rows } : null);
      setForm({ ...form, date: '', reason: '' });
      setConfirm(false);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '設定できませんでした', 'error');
    }
  });
  const [target, setTarget] = useState<{ id: string; date: string } | null>(null);
  const remove = useAction(async (id: string) => {
    try {
      await api.del(`/closures/${id}`);
      toast('休講を取り消しました');
      setTarget(null);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '休講を取り消せませんでした', 'error');
    }
  });
  return (
    <div>
      <PageHeader title="休講" description="対面もオンラインも、その時間の予約をすべて取り消し、回数を戻します。" />
      <div className="stack-lg">
        {done && (
          <Panel title={`取り消した予約（${done.rows.length}件）`} flush onClose={() => setDone(null)}>
            <p className="none-yet">{fmtDateKey(done.date)}の休講を、メールでお知らせしました。急ぐときは電話でもお伝えください。</p>
            <ul className="list">
              {done.rows.map((r) => {
                const phone = phones.data?.get(r.studentId ?? r.trialRequestId);
                return (
                  <li key={r.id} className="list-row">
                    <span className="time-cell num">{fmtTimeRange(r.startsAt, r.endsAt)}</span>
                    <span className="list-row-main">
                      <span className="list-title">{whoOf(r)}</span>
                      <span className="list-meta">{r.teacherName}</span>
                    </span>
                    {phones.data && (phone ? <a className="nowrap" href={`tel:${phone}`}>{phone}</a> : <span className="muted">電話の登録なし</span>)}
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
        <Panel
          title="休講にする日"
          footer={
            <Button onClick={() => setConfirm(true)} disabled={!form.date}>
              休講にする
            </Button>
          }
        >
          <div className="stack">
            <div className="grid-form">
              <div className="field-date">
                <TextField label="日付" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
                {/* 台風や急な体調不良で、その場で休みにすることが多い */}
                <div className="row quick-dates">
                  {([['今日', dateKey(new Date())], ['明日', addDaysKey(dateKey(new Date()), 1)]] as const).map(([label, day]) => (
                    <button key={label} type="button" className="link-btn" aria-pressed={form.date === day} onClick={() => setForm({ ...form, date: day })}>
                      {label}にする
                    </button>
                  ))}
                </div>
              </div>
              <TextField label="理由" optional hint="教室だけが見るメモです（例: 台風のため）" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            </div>
            <Checkbox label="終日" checked={form.allDay} onChange={(e) => setForm({ ...form, allDay: e.target.checked })} />
            {!form.allDay && (
              <div className="time-pair">
                <input aria-label="開始" type="time" step={900} className="input" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
                <span>〜</span>
                <input aria-label="終了" type="time" step={900} className="input" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
              </div>
            )}
          </div>
        </Panel>
        <p className="small muted">何日も続けて休むときは、<Link to="/school-hours">受付日</Link>で日付をまとめて選べます。</p>
        <Panel title="登録済みの休講" flush>
          <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={3} />}>
            {(list) =>
              list.length === 0 ? (
                <None>休講はありません</None>
              ) : (
                <ul className="list">
                  {list.map((c) => (
                    <li key={c.id} className="list-row">
                      <span className="list-row-main">
                        <span className="list-title">
                          {fmtDateKey(c.date)}　<span className="num">{c.startTime ? `${c.startTime}〜${c.endTime}` : '終日'}</span>
                        </span>
                        {c.reason && <span className="list-meta">{c.reason}</span>}
                      </span>
                      <CancelledBy closure={c} />
                      <button type="button" className="link-btn quiet" aria-label={`${fmtDateKey(c.date)}の休講を取り消す`} onClick={() => setTarget(c)}>
                        休講を取り消す
                      </button>
                    </li>
                  ))}
                </ul>
              )
            }
          </Loadable>
        </Panel>
      </div>
      <ConfirmDialog open={confirm} title={`${form.date ? fmtDateKey(form.date) : ''}を休講にしますか`} confirmLabel={hit.length ? `${hit.length}件を取り消して休講にする` : '休講にする'} confirmDisabled={!loaded} pending={create.pending} onCancel={() => setConfirm(false)} onConfirm={() => void create.run()}>
        <Loadable state={affected.state} reload={affected.reload} skeleton={<Skeleton lines={3} />}>
          {() =>
            !loaded ? (
              <Skeleton lines={3} />
            ) : hit.length === 0 ? (
              <p>{form.allDay ? 'この日' : `${form.startTime}〜${form.endTime}`}に予約はありません。</p>
            ) : (
              <Warning title={`${hit.length}件の予約が取り消されます`}>
                <ul className="todo-list">
                  {hit.map((r) => (
                    <li key={r.id}>
                      <span className="num">{fmtTime(r.startsAt)}</span>　<strong>{whoOf(r)}</strong>（{r.teacherName}）
                    </li>
                  ))}
                </ul>
                <p>回数を戻し、メールでお知らせします。あとで休講を取り消しても、取り消した予約は戻りません。</p>
              </Warning>
            )
          }
        </Loadable>
      </ConfirmDialog>
      <ConfirmDialog open={!!target} title={`${target ? fmtDateKey(target.date) : ''}の休講を取り消しますか`} confirmLabel="休講を取り消す" pending={remove.pending} onCancel={() => setTarget(null)} onConfirm={() => target && void remove.run(target.id)}>
        <p>また予約を受け付けます。取り消した予約は元に戻りません。</p>
      </ConfirmDialog>
    </div>
  );
}

type Settings = {
  contactPhone: string;
  contactEmail: string;
  publishWeeks: number;
  seriesMaxWeeks: number;
  reserveDeadlineHours: number;
  changeDeadlineHours: number;
  cancelDeadlineHours: number;
  cancelDeadlineMode: 'hoursBefore' | 'previousDayAt';
  cancelDeadlinePrevDayHour: number;
  approvalRequired: boolean;
  graceDays: number;
  carryoverEnabled: boolean;
  carryoverMax: number;
  selfRegistration: boolean;
  inviteCodeRegistration: boolean;
  trialPublicSlots: boolean;
  konbiniEnabled: boolean;
  paypayEnabled: boolean;
  notifications: Record<string, boolean>;
  sessionDays: number;
  maxFailedLogins: number;
  lockMinutes: number;
  resetTokenMinutes: number;
  inviteTokenDays: number;
  reminderHour: number;
  teacherPhotoRecommendedKB: number;
  teacherPhotoHardMaxMB: number;
  systemAlertIntervalHours: number;
  stripeEventRetentionDays: number;
  notificationBodyRetentionDays: number;
};

/** 送るかどうかを選べるメール。招待・パスワード再設定・システムの要確認は常に送る（API の ALWAYS_SENT、NT-02） */
const NOTIFY_GROUPS: [string, [string, string][]][] = [
  [
    '予約',
    [
      ['reservation_confirmed', '予約の確定'],
      ['reservation_changed', '予約の変更'],
      ['reservation_cancelled', '予約のキャンセル'],
      ['reservation_reminder', '前日のお知らせ'],
    ],
  ],
  [
    'お支払い',
    [
      ['payment_succeeded', 'お支払いの確認'],
      ['payment_failed', 'お支払いの失敗'],
      ['payment_link', 'コンビニ・PayPayの支払いリンク'],
      ['card_registration', 'カード登録のお願い'],
    ],
  ],
  ['その他', [['trial_request', '体験の申し込み']]],
];

export function SettingsPage() {
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<Settings>('/settings'), []);
  const [draft, setDraft] = useState<Settings | null>(null);
  useUnsaved(draft !== null);
  const [shortening, setShortening] = useState(false);
  const save = useAction(async (s: Settings) => {
    try {
      await api.patch('/settings', s);
      toast('設定を保存しました');
      setDraft(null);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存できませんでした', 'error');
    }
  });
  return (
    <div>
      <PageHeader title="設定" />
      <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={9} />}>
        {(loaded) => {
          const s = draft ?? loaded;
          const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft({ ...s, [k]: v });
          const numField = (k: keyof Settings, label: string, unit: string, hint?: string) => (
            <TextField label={label} unit={unit} hint={hint} inputMode="numeric" value={String(s[k])} error={(s[k] as unknown) === '' ? '数字を入力してください' : undefined} onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '');
              // 消した途中を 0 として保存しない
              set(k, (v === '' ? '' : Number(v)) as never);
            }} />
          );
          const check = (k: keyof Settings, label: string) => <Checkbox label={label} checked={s[k] as boolean} onChange={(e) => set(k, e.target.checked as never)} />;
          const blank = Object.entries(s).some(([k, v]) => (v as unknown) === '' && k !== 'contactPhone' && k !== 'contactEmail');
          return (
            <div className="stack-xl settings">
              <Panel title="教室の連絡先">
                <div className="stack">
                  <TextField label="電話番号" optional type="tel" inputMode="tel" value={s.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} />
                  <TextField label="メールアドレス" optional type="email" inputMode="email" value={s.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} />
                  <p className="small muted">入力したものだけを、生徒の画面とお知らせのメールに出します。</p>
                </div>
              </Panel>
              <Panel title="予約">
                <div className="stack">
                  {numField('publishWeeks', '生徒が予約できる期間', '週間先まで')}
                  {numField('reserveDeadlineHours', '予約の締切', '時間前まで')}
                  {numField('changeDeadlineHours', '変更の締切', '時間前まで')}
                  <Select
                    label="キャンセルの締切"
                    hint="これより後のキャンセルは、回数が戻りません"
                    value={s.cancelDeadlineMode}
                    onChange={(e) => set('cancelDeadlineMode', e.target.value as Settings['cancelDeadlineMode'])}
                  >
                    <option value="previousDayAt">前日の決まった時刻まで</option>
                    <option value="hoursBefore">レッスンの何時間前まで</option>
                  </Select>
                  {s.cancelDeadlineMode === 'previousDayAt' ? numField('cancelDeadlinePrevDayHour', '締切の時刻', '時まで') : numField('cancelDeadlineHours', '締切の時間', '時間前まで')}
                  {check('approvalRequired', '予約は、管理者が承認してから確定する')}
                </div>
              </Panel>
              <Panel title="回数とお支払い">
                <div className="stack">
                  {check('carryoverEnabled', '余った回数を翌月に繰り越す')}
                  {s.carryoverEnabled && numField('carryoverMax', '繰り越せる回数', '回まで')}
                  {numField('graceDays', '未払いの猶予', '日間', '毎月1日から数えます。過ぎると、その月の予約を自動で取り消し、生徒にメールします。入金を確認するまで、新しい予約もできません。')}
                  <div>
                    {check('konbiniEnabled', 'コンビニ払いを使う')}
                    {check('paypayEnabled', 'PayPayを使う')}
                    <p className="small muted">カードと現金は、いつでも使えます。コンビニ払いとPayPayは、Stripeの審査が通ってから選んでください。</p>
                  </div>
                </div>
              </Panel>
              <Panel title="生徒の登録">
                {check('selfRegistration', '生徒が自分で登録できるようにする（管理者の承認が必要）')}
                {check('inviteCodeRegistration', '招待コードで登録できるようにする')}
                {check('trialPublicSlots', '体験専用の時間を、だれでも予約できるようにする')}
              </Panel>
              <Panel title="メールのお知らせ">
                <div className="stack notify">
                  {NOTIFY_GROUPS.map(([group, items]) => (
                    <fieldset key={group}>
                      <legend className="field-label">{group}</legend>
                      {items.map(([k, label]) => (
                        <Checkbox key={k} label={label} checked={s.notifications[k] !== false} onChange={(e) => set('notifications', { ...s.notifications, [k]: e.target.checked })} />
                      ))}
                    </fieldset>
                  ))}
                  {numField('reminderHour', '前日のお知らせを送る時刻', '時')}
                  <p className="small muted">招待、パスワードの再設定、システムの不具合のお知らせは、設定にかかわらず送ります。</p>
                </div>
              </Panel>
              <details>
                <summary>ふだん変えない設定</summary>
                <div className="stack">
                  {numField('seriesMaxWeeks', '繰り返し予約で一度に作れる期間', '週間')}
                  {numField('sessionDays', 'ログインしたままにする期間', '日間')}
                  {numField('maxFailedLogins', 'ログインを止めるまでの失敗回数', '回')}
                  {numField('lockMinutes', 'ログインを止める時間', '分間')}
                  {numField('resetTokenMinutes', 'パスワード再設定のリンクが使える時間', '分間')}
                  {numField('inviteTokenDays', '招待のリンクが使える期間', '日間')}
                  {numField('teacherPhotoRecommendedKB', '講師の写真のおすすめの大きさ', 'KBまで', '超えると、編集画面に「画質を下げる」を出します。')}
                  {numField('teacherPhotoHardMaxMB', '講師の写真の上限', 'MBまで')}
                  {numField('systemAlertIntervalHours', 'システムの失敗が続くときに、もう一度知らせる間隔', '時間ごと')}
                  {numField('stripeEventRetentionDays', 'Stripeの通知の記録を残す期間', '日間')}
                  {numField('notificationBodyRetentionDays', '送ったメールの本文を残す期間', '日間', '過ぎたら本文だけを消し、送った記録は残します。')}
                </div>
              </details>
              <SaveBar changed={draft !== null} pending={save.pending} disabled={blank} onSave={() => (Number(s.graceDays) < loaded.graceDays ? setShortening(true) : void save.run(s))} onReset={() => setDraft(null)} />
              <ConfirmDialog
                open={shortening}
                title="予約が取り消される生徒がいないか、確かめてください"
                confirmLabel="短くして保存する"
                pending={save.pending}
                onCancel={() => setShortening(false)}
                onConfirm={() => void save.run(s).finally(() => setShortening(false))}
              >
                <p>
                  未払いの猶予を、{loaded.graceDays}日から{s.graceDays}日に短くします。すでに{s.graceDays}日を過ぎている未払いの生徒は、このあとすぐにその月の予約が取り消され、メールが届きます。
                </p>
              </ConfirmDialog>
              <Catalog />
              <InviteCodes />
            </div>
          );
        }}
      </Loadable>
    </div>
  );
}

function Catalog() {
  const toast = useToast();
  const { state, reload } = useLoad(() => Promise.all([api.get<LessonType[]>('/lesson-types'), api.get<{ id: string; name: string; active: boolean }[]>('/rooms')]), []);
  const [lt, setLt] = useState({ name: '', kind: 'private', durationMinutes: '60', capacity: '1', online: false });
  const [room, setRoom] = useState('');
  const run = useAction(async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存できませんでした', 'error');
    }
  });
  const [adding, setAdding] = useState<'type' | 'room' | null>(null);
  return (
    <Loadable state={state} reload={reload} skeleton={<Skeleton lines={6} />}>
      {([types, rooms]) => (
        <>
          <Panel
            title="レッスンの種類"
            flush
            actions={
              <button type="button" className="link-btn" aria-label="レッスンの種類を追加する" onClick={() => setAdding('type')}>
                追加する
              </button>
            }
          >
            {types.length === 0 ? (
              <None>レッスンの種類はまだありません</None>
            ) : (
              <ul className="list">
                {types.map((t) => (
                  <li key={t.id} className="list-row">
                    <span className="list-row-main">
                      <span className="list-title">
                        {t.name}
                        {!t.active && '（停止中）'}
                      </span>
                      <span className="list-meta">
                        {t.kind === 'group' ? `グループ（定員${t.capacity}人）` : '個人'}・{t.durationMinutes}分{t.online ? '・オンライン' : ''}
                      </span>
                    </span>
                    <button type="button" className={t.active ? 'link-btn quiet' : 'link-btn'} aria-label={`${t.name}を${t.active ? '停止する' : '再開する'}`} disabled={run.pending} onClick={() => void run.run(() => api.patch(`/lesson-types/${t.id}`, { ...t, active: !t.active }), t.active ? `${t.name}を停止しました` : `${t.name}を再開しました`)}>
                      {t.active ? '停止する' : '再開する'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel
            title="部屋"
            flush
            actions={
              <button type="button" className="link-btn" aria-label="部屋を追加する" onClick={() => setAdding('room')}>
                追加する
              </button>
            }
          >
            {rooms.length === 0 ? (
              <None>部屋はまだありません</None>
            ) : (
              <ul className="list">
                {rooms.map((r) => (
                  <li key={r.id} className="list-row">
                    <span className="list-row-main">
                      <span className="list-title">
                        {r.name}
                        {!r.active && '（停止中）'}
                      </span>
                    </span>
                    <button type="button" className={r.active ? 'link-btn quiet' : 'link-btn'} aria-label={`${r.name}を${r.active ? '停止する' : '再開する'}`} disabled={run.pending} onClick={() => void run.run(() => api.patch(`/rooms/${r.id}`, { name: r.name, active: !r.active }), r.active ? `${r.name}を停止しました` : `${r.name}を再開しました`)}>
                      {r.active ? '停止する' : '再開する'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <ConfirmDialog
            open={adding === 'type'}
            title="レッスンの種類を追加する"
            confirmLabel="追加する"
            pending={run.pending}
            confirmDisabled={!lt.name.trim() || !Number(lt.durationMinutes)}
            onCancel={() => setAdding(null)}
            onConfirm={() =>
              void run.run(async () => {
                await api.post('/lesson-types', { name: lt.name, kind: lt.kind, durationMinutes: Number(lt.durationMinutes), capacity: Number(lt.capacity), online: lt.online });
                setLt({ name: '', kind: 'private', durationMinutes: '60', capacity: '1', online: false });
                setAdding(null);
              }, 'レッスンの種類を追加しました')
            }
          >
            <div className="stack">
              <TextField label="名前" hint="例: ピアノ（対面）60分" value={lt.name} onChange={(e) => setLt({ ...lt, name: e.target.value })} />
              <Select label="人数" value={lt.kind} onChange={(e) => setLt({ ...lt, kind: e.target.value })}>
                <option value="private">個人</option>
                <option value="group">グループ</option>
              </Select>
              {lt.kind === 'group' && <TextField label="定員" unit="人" inputMode="numeric" value={lt.capacity} onChange={(e) => setLt({ ...lt, capacity: e.target.value.replace(/\D/g, '') })} />}
              <TextField label="時間" unit="分" inputMode="numeric" value={lt.durationMinutes} onChange={(e) => setLt({ ...lt, durationMinutes: e.target.value.replace(/\D/g, '') })} />
              <div>
                <Checkbox label="オンラインのレッスン" checked={lt.online} onChange={(e) => setLt({ ...lt, online: e.target.checked })} />
                <p className="small muted">教室の受付時間に関係なく、講師の空き時間で予約できます。</p>
              </div>
            </div>
          </ConfirmDialog>
          <ConfirmDialog
            open={adding === 'room'}
            title="部屋を追加する"
            confirmLabel="追加する"
            pending={run.pending}
            confirmDisabled={!room.trim()}
            onCancel={() => setAdding(null)}
            onConfirm={() =>
              void run.run(async () => {
                await api.post('/rooms', { name: room });
                setRoom('');
                setAdding(null);
              }, '部屋を追加しました')
            }
          >
            <TextField label="部屋の名前" value={room} onChange={(e) => setRoom(e.target.value)} />
          </ConfirmDialog>
        </>
      )}
    </Loadable>
  );
}

function InviteCodes() {
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<{ id: string; code: string; expiresAt: string | null; maxUses: number | null; usedCount: number; active: boolean }[]>('/invite-codes'), []);
  const create = useAction(async () => {
    try {
      await api.post('/invite-codes', { validDays: 30 });
      toast('招待コードを作りました（30日間有効）');
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '招待コードを作れませんでした', 'error');
    }
  });
  const [target, setTarget] = useState<{ id: string; code: string } | null>(null);
  const stop = useAction(async (id: string) => {
    try {
      await api.del(`/invite-codes/${id}`);
      toast('招待コードを停止しました');
      setTarget(null);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '停止できませんでした', 'error');
    }
  });
  return (
    <Panel
      title="招待コード"
      flush
      actions={
        <button type="button" className="link-btn" disabled={create.pending} onClick={() => void create.run()}>
          招待コードを作る
        </button>
      }
    >
      <Loadable state={state} reload={reload} skeleton={<Skeleton lines={3} />}>
        {(list) =>
          list.length === 0 ? (
            <None>招待コードはまだありません。「招待コードで登録できるようにする」を選ぶと使えます。</None>
          ) : (
            <ul className="list">
              {list.map((c) => (
                <li key={c.id} className="list-row">
                  <span className="list-row-main">
                    <code className="list-title">{c.code}</code>
                    <span className="list-meta">
                      {c.active ? (c.expiresAt ? `${fmtDateTime(c.expiresAt)}まで` : '期限なし') : '停止中'}・{c.usedCount}回使用
                    </span>
                  </span>
                  {c.active && (
                    <button type="button" className="link-btn quiet" aria-label={`招待コード ${c.code} を停止する`} onClick={() => setTarget(c)}>
                      停止する
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Loadable>
      <ConfirmDialog open={!!target} title="この招待コードを停止しますか" confirmLabel="停止する" pending={stop.pending} onCancel={() => setTarget(null)} onConfirm={() => target && void stop.run(target.id)}>
        <p>
          <code>{target?.code}</code>では登録できなくなります。元には戻せません。
        </p>
      </ConfirmDialog>
    </Panel>
  );
}

export function Audit() {
  const { state, reload } = useLoad(() => api.get<AuditEntry[]>('/audit-logs'), []);
  return (
    <div>
      <PageHeader title="操作記録" description="最新500件" />
      <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={8} />}>
        {(list) =>
          list.length === 0 ? (
            <Empty message="操作記録はありません" />
          ) : (
            <table className="table rows-sm" aria-label="操作記録">
              <thead>
                <tr>
                  <th scope="col">日時</th>
                  <th scope="col">操作</th>
                  <th scope="col">対象</th>
                  <th scope="col">内容</th>
                  <th scope="col">操作した人</th>
                </tr>
              </thead>
              <tbody>
                {list.map((l) => (
                  <tr key={l.id} role="row">
                    <td role="cell" className="nowrap">
                      {fmtDateTime(l.createdAt)}
                    </td>
                    <td role="cell" data-m="title">
                      <strong>{l.label}</strong>
                    </td>
                    <td role="cell">{l.targetName}</td>
                    <td role="cell" className="break">
                      {l.summary}
                    </td>
                    <td role="cell" data-m="end" className="short">
                      {l.byAdmin ? l.actorName : '自動処理'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </Loadable>
    </div>
  );
}
