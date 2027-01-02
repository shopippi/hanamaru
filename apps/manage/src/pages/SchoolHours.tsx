import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  ConfirmDialog,
  IconPlus,
  Loadable,
  MonthCalendar,
  PageHeader,
  Panel,
  CalendarSkeleton,
  focusNextRow,
  discard,
  useUnsaved,
  WEEKDAY_LABELS,
  Warning,
  CalLine,
  BookedList,
  CalKey,
  CalTimes,
  mergeRanges,
  datesOfMonth,
  fmtDateKey,
  fmtDateTime,
  monthKey,
  useAction,
  useLoad,
  useToast,
  weekdayOfKey,
} from '@hanamaru/ui';
import { api } from '../api.js';
import { CancelledPanel, useMailNote } from '../parts.js';

// 教室の受付日（AV-06）。不定休なので、カレンダーで日付ごとに受け付ける時間を決める。
// 受付時間のない日は予約を受け付けない。予約できるのは、講師の空き時間と重なる時間だけ（AV-08）

interface Day {
  date: string;
  windows: { startTime: string; endTime: string }[];
  closures: { startTime: string | null; endTime: string | null; reason: string }[];
  reservations: number;
  booked: { startsAt: string; name: string }[];
}
interface Calendar {
  month: string;
  today: string;
  days: Day[];
}
interface Result {
  applied: boolean;
  affected: { reservationId: string; studentName: string; startsAt: string }[];
  /** 受付時間の外になっても残る、オンラインの予約の数 */
  onlineLeft: number;
}
type Window = { startTime: string; endTime: string };

const DEFAULT_WINDOW: Window = { startTime: '10:00', endTime: '21:00' };

export function SchoolHours() {
  const toast = useToast();
  const mail = useMailNote();
  // 「2月の受付日がまだ決まっていません」から来たときは、その月を開く（?month=）
  const asked = useSearchParams()[0].get('month') ?? '';
  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}$/.test(asked) ? asked : monthKey(new Date())));
  const editor = useRef<HTMLDivElement>(null);
  const { state, reload } = useLoad(() => api.get<Calendar>(`/school-hours?month=${month}`), [month], { hold: true });
  const [selected, setSelected] = useState<string[]>([]);
  const [windows, setWindowsRaw] = useState<Window[]>([DEFAULT_WINDOW]);
  // 時間を手で直したあとは、日を足しても上書きしない
  const [edited, setEdited] = useState(false);
  useUnsaved(edited);
  const setWindows = (w: Window[]) => (setEdited(true), setWindowsRaw(w));
  const [pending, setPending] = useState<{ body: { dates: string[]; windows: Window[] }; affected: Result['affected']; onlineLeft: number } | null>(null);

  // 取り消した予約の一覧。電話でも伝えられるよう、閉じるまで残す
  const [done, setDone] = useState<Result['affected'] | null>(null);
  const apply = useAction(async (body: { dates: string[]; windows: Window[] }, confirm: boolean) => {
    try {
      const res = await api.put<Result>('/school-hours', { ...body, confirm });
      if (!res.applied) {
        setPending({ body, affected: res.affected, onlineLeft: res.onlineLeft });
        return;
      }
      setPending(null);
      const what = body.windows.length ? '受付時間を設定しました' : '休みにしました';
      toast([`${body.dates.length}日の${what}`, res.affected.length ? `${res.affected.length}件の予約を、教室の都合で取り消しました` : '', res.onlineLeft ? `オンラインの予約${res.onlineLeft}件は残っています` : ''].filter(Boolean).join('。'));
      if (res.affected.length) setDone(res.affected);
      setSelected([]);
      setEdited(false);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });

  const updateWindow = (i: number, patch: Partial<Window>) => setWindows(windows.map((w, j) => (j === i ? { ...w, ...patch } : w)));

  return (
    <div>
      <PageHeader title="受付日" description="受付時間を設定していない日は、対面の予約を受け付けません。オンラインは、講師の空き時間で受け付けます。" />
      {done && (
        <div className="stack">
          <CancelledPanel affected={done} lead="教室の都合でお休みになったことを、" onClose={() => setDone(null)} />
        </div>
      )}
      <Loadable state={state} reload={reload} skeleton={<CalendarSkeleton />}>
        {(cal) => {
          const byDate = new Map(cal.days.map((d) => [d.date, d]));
          const future = datesOfMonth(month).filter((d) => d >= cal.today);
          const hoursOf = (d: string) => (byDate.get(d)?.windows ?? []).map((w) => `${w.startTime}〜${w.endTime}`).join('、');
          /** 選んだ日の受付時間がそろっていれば、それを編集の初めの値にする */
          const choose = (next: string[]) => {
            setSelected(next);
            if (next.length === 0) setEdited(false);
            if (next.length === 0 || edited) return;
            const w = new Set(next.map(hoursOf)).size === 1 ? (byDate.get(next[0]!)?.windows ?? []) : [];
            setWindowsRaw(w.length ? w.map(({ startTime, endTime }) => ({ startTime, endTime })) : [DEFAULT_WINDOW]);
          };
          const mixed = new Set(selected.map(hoursOf)).size > 1;
          const toggle = (d: string) => choose(selected.includes(d) ? selected.filter((x) => x !== d) : [...selected, d].sort());
          const selectWeekday = (wd: number) => {
            const ds = future.filter((d) => weekdayOfKey(d) === wd);
            const all = ds.every((d) => selected.includes(d));
            choose(all ? selected.filter((d) => !ds.includes(d)) : [...new Set([...selected, ...ds])].sort());
          };
          const affectedCount = selected.reduce((n, d) => n + (byDate.get(d)?.reservations ?? 0), 0);
          return (
            <div className="cal-area">
            <div className="cal-layout">
              <div className="stack">
                <MonthCalendar
                  month={month}
                  onMonth={(m) => discard(edited, () => (setMonth(m), setSelected([]), setEdited(false)))}
                  today={cal.today}
                  busy={state.kind === 'ready' && !!state.stale}
                  isSelected={(d) => selected.includes(d)}
                  isMuted={(d) => (byDate.get(d)?.windows.length ?? 0) === 0}
                  onPick={toggle}
                  describeDay={(d) => {
                    const x = byDate.get(d);
                    if (!x) return '';
                    const w = x.windows.length ? `受付 ${x.windows.map((v) => `${v.startTime}〜${v.endTime}`).join('、')}` : '休み';
                    return [w, x.closures.length ? '休講あり' : '', x.reservations ? `予約${x.reservations}件` : ''].filter(Boolean).join(' ');
                  }}
                  renderDay={(d) => {
                    const x = byDate.get(d);
                    if (!x) return null;
                    return (
                      <>
                        {x.windows.length === 0 ? (
                          <CalLine full="休み" short="休み" />
                        ) : (
                          <CalTimes spans={mergeRanges(x.windows)} mini="受付" />
                        )}
                        {x.closures.length > 0 && <CalLine full="休講" short="休講" />}
                        {x.reservations > 0 && <CalLine count full={`予約${x.reservations}件`} short={`${x.reservations}件`} />}
                      </>
                    );
                  }}
                />
                <p className="cal-legend">
                  <CalKey days={cal.days.map((x) => x.windows)}>受付時間</CalKey>
                  {cal.days.some((x) => x.reservations > 0) && <span className="cal-short">1件　予約の数</span>}
                </p>
                <div className="stack-sm">
                  <p className="field-label">曜日でまとめて選ぶ</p>
                  <div className="row" role="group" aria-label="曜日でまとめて選ぶ">
                    {WEEKDAY_LABELS.map((w, i) => (
                      <button key={w} type="button" className="btn btn-secondary btn-icon" onClick={() => selectWeekday(i)} aria-label={`${w}曜日をすべて選ぶ`}>
                        {w}
                      </button>
                    ))}
                  </div>
                  {selected.length > 0 && (
                    <div>
                      <button type="button" className="link-btn" onClick={() => discard(edited, () => choose([]))}>
                        選択を解除する
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {/* スマホでは、時間の欄がカレンダーの下に隠れる。選んだことと、次に進む場所を画面の下に出す */}
              {selected.length > 0 && (
                <div className="pick-bar" role="status">
                  <span>{selected.length}日を選択中</span>
                  <Button onClick={() => (editor.current?.scrollIntoView({ block: 'start' }), editor.current?.querySelector('input')?.focus({ preventScroll: true }))}>時間を決める</Button>
                </div>
              )}
              <div ref={editor} className="pick-target">
              <Panel title={selected.length ? `選んだ日（${selected.length}日）` : '日付を選んでください'}>
                {selected.length === 0 ? (
                  <p>カレンダーの日付を押して選びます。何日でもまとめて選べます。</p>
                ) : (
                  <div className="stack">
                    <p>{selected.length <= 4 ? selected.map(fmtDateKey).join('、') : `${fmtDateKey(selected[0]!)} ほか${selected.length - 1}日`}</p>
                    {affectedCount > 0 && (
                      <div className="stack-sm">
                        <BookedList list={selected.flatMap((d) => byDate.get(d)?.booked ?? [])} withDate={selected.length > 1} />
                        <p>受付時間から外れる対面の予約があるときは、取り消す前に確認の画面を出します。</p>
                      </div>
                    )}
                    <div className="stack-sm">
                      <p className="field-label">受け付ける時間</p>
                      {mixed && <p className="small muted">選んだ日の今の時間はそろっていません。「この時間で受け付ける」を押すと、すべて下の時間になります。</p>}
                      {windows.map((w, i) => (
                        <div key={i} className="window-row">
                          <span className="time-pair">
                          <input aria-label={`受付時間${i + 1}の開始`} type="time" step={900} className="input" value={w.startTime} onChange={(e) => updateWindow(i, { startTime: e.target.value })} />
                          <span className="time-to">
                            〜
                            <input aria-label={`受付時間${i + 1}の終了`} type="time" step={900} className="input" value={w.endTime} onChange={(e) => updateWindow(i, { endTime: e.target.value })} />
                          </span>
                          </span>
                          {windows.length > 1 && (
                            <button type="button" className="link-btn quiet" onClick={(e) => (focusNextRow(e.currentTarget, '.window-row'), setWindows(windows.filter((_, j) => j !== i)))} aria-label={`受付時間${i + 1}を削除する`}>
                              削除する
                            </button>
                          )}
                        </div>
                      ))}
                      <div>
                        <button type="button" className="link-btn add" onClick={() => setWindows([...windows, { startTime: '15:00', endTime: '18:00' }])}>
                          <IconPlus size={16} />
                          時間帯を足す
                        </button>
                      </div>
                    </div>
                    <div className="stack-sm">
                      <Button block onClick={() => void apply.run({ dates: selected, windows }, false)} pending={apply.pending} disabled={windows.length === 0}>
                        この時間で受け付ける
                      </Button>
                      <Button variant="secondary" block onClick={() => void apply.run({ dates: selected, windows: [] }, false)} pending={apply.pending}>
                        休みにする
                      </Button>
                      <p className="small muted">
                        「休みにする」で止まるのは、対面の予約だけです。オンラインも休むときは、<Link to="/closures">休講</Link>にしてください。
                      </p>
                    </div>
                  </div>
                )}
              </Panel>
              </div>
              <ConfirmDialog
                open={!!pending}
                title="予約が入っている時間があります"
                destructive
                confirmLabel="予約を取り消して変更する"
                cancelLabel="変更しない"
                pending={apply.pending}
                onCancel={() => setPending(null)}
                onConfirm={() => pending && void apply.run(pending.body, true)}
              >
                {pending && (
                  <Warning title={`${pending.affected.length}件の予約が取り消されます`}>
                    <ul className="todo-list">
                      {pending.affected.map((a) => (
                        <li key={a.reservationId}>
                          <strong>{a.studentName}</strong>　{fmtDateTime(a.startsAt)}
                        </li>
                      ))}
                    </ul>
                    <p>回数を戻します。{mail('reservation_cancelled', '生徒にメールでお知らせします。')}</p>
                    {pending.onlineLeft > 0 && <p>オンラインの予約{pending.onlineLeft}件は残ります。取り消すときは、その日を休講にしてください。</p>}
                  </Warning>
                )}
              </ConfirmDialog>
            </div>
            </div>
          );
        }}
      </Loadable>
    </div>
  );
}
