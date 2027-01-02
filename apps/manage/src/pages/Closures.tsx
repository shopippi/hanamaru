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
  fmtDate,
  fmtDateKey,
  fmtDayRange,
  fmtTime,
  fmtTimeRange,
  useAction,
  useLoad,
  useToast,
} from '@hanamaru/ui';
import { api, type ReservationRow, whoOf } from '../api.js';
import { CancelledPanel, None, useMailNote } from '../parts.js';

// 休講（AV-04）

interface Closure {
  id: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  reason: string;
}
/** 続いた日の同じ休講（夏休みなど）は、1つにまとめて見せる */
interface Span {
  ids: string[];
  from: string;
  to: string;
  startTime: string | null;
  endTime: string | null;
  reason: string;
}
function spansOf(list: Closure[]): Span[] {
  const out: Span[] = [];
  for (const c of [...list].sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? ''))) {
    const last = out.at(-1);
    if (last && !c.startTime && !last.startTime && last.reason === c.reason && addDaysKey(last.to, 1) === c.date) {
      last.ids.push(c.id);
      last.to = c.date;
    } else out.push({ ids: [c.id], from: c.date, to: c.date, startTime: c.startTime, endTime: c.endTime, reason: c.reason });
  }
  return out;
}
const spanLabel = (s: Span) => (s.from === s.to ? fmtDateKey(s.from) : fmtDayRange(s.from, s.to));

/** 休講で取り消した予約と電話番号。あとから見直して、電話で伝えられるようにする */
function CancelledBy({ span, action }: { span: Span; /** 右に並べる操作 */ action: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { state, reload } = useLoad(
    () => (open ? api.get<ReservationRow[]>(`/reservations?from=${span.from}&to=${span.to}&cancelled=1`).then((rs) => rs.filter((r) => r.cancelKind === 'school')) : Promise.resolve([] as ReservationRow[])),
    [open, span.from, span.to],
  );
  return (
    <>
      <span className="reservation-actions">
        <button type="button" className="link-btn" aria-expanded={open} aria-label={`${spanLabel(span)}に取り消した予約を見る`} onClick={() => setOpen(!open)}>
          {open ? '閉じる' : '取り消した予約'}
        </button>
        {action}
      </span>
      {open && (
        <div className="cancelled-by">
          <Loadable state={state} reload={reload} skeleton={<Skeleton lines={2} />}>
            {(rs) =>
              rs.length === 0 ? (
                <p className="muted">休講で取り消した予約はありません。</p>
              ) : (
                <ul className="list">
                  {rs.map((r) => (
                    <li key={r.id} className="list-row">
                      <span className="time-cell num">
                        {span.from !== span.to && <span className="list-meta">{fmtDate(r.startsAt)}</span>}
                        {fmtTimeRange(r.startsAt, r.endsAt)}
                      </span>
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
  const mail = useMailNote();
  const { state, reload } = useLoad(() => api.get<Closure[]>('/closures'), []);
  const [form, setForm] = useState({ date: '', until: '', allDay: true, startTime: '10:00', endTime: '12:00', reason: '' });
  const [confirm, setConfirm] = useState(false);
  // 何日も続けて休むときは「最後の日」まで。1日だけなら空のまま
  const last = form.allDay && form.until ? form.until : form.date;
  const many = last > form.date;
  const span = many ? fmtDayRange(form.date, last) : form.date ? fmtDateKey(form.date) : '';
  // 取り消される予約を、実行の前に並べて見せる（AV-04）。重なりの判定は API と同じ（開始より後に終わり、終了より前に始まる）
  const affected = useLoad(() => (confirm && form.date ? api.get<ReservationRow[]>(`/reservations?from=${form.date}&to=${last}`).then((rows) => ({ date: span, rows })) : Promise.resolve({ date: '', rows: [] as ReservationRow[] })), [confirm, span]);
  // 日付を変えた直後に、前の日の一覧を見せない
  const loaded = affected.data?.date === span ? affected.data.rows : null;
  /** すでに始まったレッスン。取り消さないことを、確かめる窓に書く */
  const begun = (loaded ?? []).filter((r) => new Date(r.startsAt) <= new Date()).filter((r) => form.allDay || (fmtTime(r.startsAt) < form.endTime && fmtTime(r.endsAt) > form.startTime));
  const hit = (loaded ?? []).filter((r) => new Date(r.startsAt) > new Date()).filter((r) => form.allDay || (fmtTime(r.startsAt) < form.endTime && fmtTime(r.endsAt) > form.startTime));
  // 取り消した予約の一覧。メールのほかに電話もできるよう、閉じるまで残す
  const [done, setDone] = useState<{ date: string; rows: ReservationRow[] } | null>(null);
  const create = useAction(async () => {
    try {
      const rows = hit;
      const r = await api.post<{ cancelled: number }>('/closures', {
        date: form.date,
        until: many ? last : null,
        startTime: form.allDay ? null : form.startTime,
        endTime: form.allDay ? null : form.endTime,
        reason: form.reason,
      });
      toast(r.cancelled ? `休講にしました。${r.cancelled}件の予約を取り消し、回数を戻しました` : '休講にしました');
      setDone(rows.length ? { date: span, rows } : null);
      setForm({ ...form, date: '', until: '', reason: '' });
      setConfirm(false);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '設定できませんでした', 'error');
    }
  });
  const [target, setTarget] = useState<Span | null>(null);
  const remove = useAction(async (ids: string[]) => {
    try {
      await api.post('/closures/remove', { ids });
      toast('休講を取り消しました');
      setTarget(null);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '休講を取り消せませんでした', 'error');
    }
  });
  return (
    <div>
      <PageHeader title="休講" description="休講にすると、その時間の予約を対面・オンラインともすべて取り消し、回数を戻します。" />
      <div className="stack-lg">
        {done && (
          <CancelledPanel affected={done.rows.map((r) => ({ reservationId: r.id, startsAt: r.startsAt }))} lead={`${done.date}の休講を、`} onClose={() => setDone(null)} />
        )}
        <div className="narrow">
        <Panel
          title="休講にする日"
          footer={
            <Button onClick={() => setConfirm(true)} disabled={!form.date || last < form.date}>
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
              {form.allDay && (
                <div className="field-date">
                  <TextField label="最後の日" optional type="date" min={form.date || undefined} hint="何日も続けて休むとき" value={form.until} error={last < form.date ? '日付より後の日にしてください' : undefined} onChange={(e) => setForm({ ...form, until: e.target.value })} />
                </div>
              )}
            </div>
            <Checkbox label="終日" checked={form.allDay} onChange={(e) => setForm({ ...form, allDay: e.target.checked })} />
            {!form.allDay && (
              <div className="time-pair">
                <input aria-label="開始" type="time" step={900} className="input" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
                <span>〜</span>
                <input aria-label="終了" type="time" step={900} className="input" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
              </div>
            )}
            <TextField label="理由" optional hint="教室だけが見るメモです（例: 台風のため）" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </div>
        </Panel>
        </div>
        <p className="small muted">対面だけを休むときは、<Link to="/school-hours">受付日</Link>で「休みにする」を選んでください。オンラインの予約は残ります。</p>
        <Panel title="登録済みの休講" flush>
          <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={3} />}>
            {(list) => {
              const today = dateKey(new Date());
              const spans = spansOf(list);
              const past = spans.filter((s) => s.to < today).reverse();
              const coming = spans.filter((s) => s.to >= today);
              const row = (s: Span) => (
                <li key={s.ids[0]} className="list-row">
                  <span className="list-row-main">
                    <span className="list-title">
                      {spanLabel(s)}　<span className="num">{s.startTime ? `${s.startTime}〜${s.endTime}` : s.from === s.to ? '終日' : `${s.ids.length}日間`}</span>
                    </span>
                    {s.reason && <span className="list-meta">{s.reason}</span>}
                  </span>
                  <CancelledBy
                    span={s}
                    action={
                      s.to >= today && (
                        <button type="button" className="link-btn quiet" aria-label={`${spanLabel(s)}の休講を取り消す`} onClick={() => setTarget(s)}>
                          休講を取り消す
                        </button>
                      )
                    }
                  />
                </li>
              );
              return (
                <>
                  {coming.length === 0 ? <None>これからの休講はありません</None> : <ul className="list">{coming.map(row)}</ul>}
                  {past.length > 0 && (
                    <details>
                      <summary>過去の休講（{past.length}件）</summary>
                      <ul className="list">{past.map(row)}</ul>
                    </details>
                  )}
                </>
              );
            }}
          </Loadable>
        </Panel>
      </div>
      <ConfirmDialog open={confirm} destructive={hit.length > 0} title={`${span}を休講にしますか`} confirmLabel={hit.length ? `${hit.length}件を取り消して休講にする` : '休講にする'} confirmDisabled={!loaded} pending={create.pending} onCancel={() => setConfirm(false)} onConfirm={() => void create.run()}>
        {begun.length > 0 && <p>すでに始まったレッスン（{begun.map((r) => `${many ? fmtDate(r.startsAt) : ''}${fmtTime(r.startsAt)} ${whoOf(r)}`).join('、')}）は取り消しません。</p>}
        <Loadable state={affected.state} reload={affected.reload} skeleton={<Skeleton lines={3} />}>
          {() =>
            !loaded ? (
              <Skeleton lines={3} />
            ) : hit.length === 0 ? (
              <p>{many ? 'この間' : form.allDay ? 'この日' : `${form.startTime}〜${form.endTime}`}に予約はありません。</p>
            ) : (
              <Warning title={`${hit.length}件の予約が取り消されます`}>
                <ul className="todo-list">
                  {hit.map((r) => (
                    <li key={r.id}>
                      <span className="num">{many && fmtDate(r.startsAt)}{fmtTime(r.startsAt)}</span>　<strong>{whoOf(r)}</strong>（{r.teacherName}）
                    </li>
                  ))}
                </ul>
                <p>回数を戻します。{mail('reservation_cancelled', '生徒にメールでお知らせします。')}あとで休講を取り消しても、取り消した予約は戻りません。</p>
              </Warning>
            )
          }
        </Loadable>
      </ConfirmDialog>
      <ConfirmDialog open={!!target} title={`${target ? spanLabel(target) : ''}の休講を取り消しますか`} confirmLabel="休講を取り消す" pending={remove.pending} onCancel={() => setTarget(null)} onConfirm={() => target && void remove.run(target.ids)}>
        <p>また予約を受け付けます。取り消した予約は元に戻りません。</p>
      </ConfirmDialog>
    </div>
  );
}
