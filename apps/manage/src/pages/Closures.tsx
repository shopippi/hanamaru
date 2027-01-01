import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Loadable,
  PageHeader,
  Panel,
  RowsSkeleton,
  Skeleton,
  TextField,
  Warning,
  addDaysKey,
  dateKey,
  fmtDateKey,
  fmtTime,
  fmtTimeRange,
  useAction,
  useLoad,
  useToast,
} from '@hanamaru/ui';
import { api, type ReservationRow, type StudentRow, whoOf } from '../api.js';
import { None } from '../parts.js';
import { type TrialRequest } from './Trials.js';

// 休講（AV-04）

/** 休講で取り消した予約と電話番号。あとから見直して、電話で伝えられるようにする */
function CancelledBy({ closure, action }: { closure: { date: string }; /** 右に並べる操作 */ action: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { state, reload } = useLoad(
    () => (open ? api.get<ReservationRow[]>(`/reservations?from=${closure.date}&to=${closure.date}&cancelled=1`).then((rs) => rs.filter((r) => r.cancelKind === 'school')) : Promise.resolve([] as ReservationRow[])),
    [open, closure.date],
  );
  return (
    <>
      <span className="reservation-actions">
        <button type="button" className="link-btn quiet" aria-expanded={open} aria-label={`${fmtDateKey(closure.date)}に取り消した予約を見る`} onClick={() => setOpen(!open)}>
          {open ? '閉じる' : '取り消した予約'}
        </button>
        {action}
      </span>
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
        <p className="small muted">対面だけを何日も休むときは、<Link to="/school-hours">受付日</Link>でまとめて選べます。オンラインも休むときは、ここで1日ずつ休講にしてください。</p>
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
                      <CancelledBy
                        closure={c}
                        action={
                          <button type="button" className="link-btn quiet" aria-label={`${fmtDateKey(c.date)}の休講を取り消す`} onClick={() => setTarget(c)}>
                            休講を取り消す
                          </button>
                        }
                      />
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
