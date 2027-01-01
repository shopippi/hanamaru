import { useState } from 'react';
import { Button, ConfirmDialog, Empty, Loadable, Panel, Segmented, Skeleton, Warning, useToast } from './components.js';
import { IconPlus } from './icons.js';
import { fmtDateKey, fmtDateTime, monthKey, WEEKDAY_LABELS } from './format.js';
import { useAction, useLoad, useUnsaved } from './hooks.js';
import { CalLine, compactRange, hourRange, MonthCalendar } from './month-calendar.js';

// 講師の空き時間の設定（AV-01〜03、AV-07）。講師の画面と管理画面で同じ部品を使う（UI-06）。
// 「カレンダー」で日ごとに決め、「毎週の基本」で毎週同じ時間を決める。日ごとに決めた日は毎週の基本を使わない

export interface AvRule {
  weekday: number;
  startTime: string;
  endTime: string;
  lessonTypeId: string;
  roomId: string | null;
  forTrial: boolean;
}
export interface AvException {
  id?: string;
  date: string;
  kind: 'block' | 'extra';
  startTime: string | null;
  endTime: string | null;
  lessonTypeId: string | null;
  roomId: string | null;
  forTrial: boolean;
}
export interface AvLessonType {
  id: string;
  name: string;
  active: boolean;
  /** オンラインのレッスン。教室の受付日に関係なく予約できる（RS-09） */
  online?: boolean;
}
export interface AvChange {
  rules?: AvRule[];
  addExceptions?: AvException[];
  removeExceptionIds?: string[];
}
export interface AvResult {
  applied: boolean;
  affected: { reservationId: string; studentName: string; startsAt: string }[];
}
export interface AvDayWindow {
  startTime: string;
  endTime: string;
  lessonTypeId: string;
  roomId: string | null;
  forTrial: boolean;
}
export interface AvCalendarDay {
  date: string;
  /** その日を日ごとに決めたか（毎週の基本を使わない） */
  overridden: boolean;
  windows: AvDayWindow[];
  blocks: { startTime: string | null; endTime: string | null }[];
  /** 教室の受付時間（AV-06）。空なら教室は休み */
  school: { startTime: string; endTime: string }[];
  closures: { startTime: string | null; endTime: string | null; reason: string }[];
  reservations: number;
}
export interface AvCalendar {
  month: string;
  today: string;
  days: AvCalendarDay[];
}
/** windows=null で毎週の基本に戻す */
export interface AvDayInput {
  date: string;
  windows: AvDayWindow[] | null;
}

const strip = (r: AvRule): AvRule => ({
  weekday: r.weekday,
  startTime: r.startTime,
  endTime: r.endTime,
  lessonTypeId: r.lessonTypeId,
  roomId: r.roomId,
  forTrial: r.forTrial,
});

export function AvailabilityEditor({
  load,
  save,
  loadCalendar,
  saveDay,
  lessonTypes,
  allowTrial,
}: {
  load: () => Promise<{ rules: AvRule[]; exceptions: AvException[] }>;
  save: (change: AvChange, confirm: boolean) => Promise<AvResult>;
  loadCalendar: (month: string) => Promise<AvCalendar>;
  saveDay: (input: AvDayInput, confirm: boolean) => Promise<AvResult>;
  lessonTypes: AvLessonType[];
  /** 体験専用の枠（TR-02）を設定できるか（管理者だけ） */
  allowTrial?: boolean;
}) {
  const [tab, setTab] = useState<'calendar' | 'weekly'>('calendar');
  // 一度開いた「毎週の基本」は、切り替えても作り直さない（書きかけを消さない）
  const [opened, setOpened] = useState(false);
  return (
    <div className="stack-lg">
      <Segmented label="設定のしかた" value={tab} options={[['calendar', 'カレンダー'], ['weekly', '毎週の基本']] as const} onChange={(v) => (setTab(v), setOpened(opened || v === 'weekly'))} />
      {tab === 'calendar' && <CalendarEditor loadCalendar={loadCalendar} saveDay={saveDay} lessonTypes={lessonTypes} allowTrial={allowTrial} />}
      {opened && (
        <div hidden={tab !== 'weekly'}>
          <WeeklyEditor load={load} save={save} lessonTypes={lessonTypes} allowTrial={allowTrial} />
        </div>
      )}
    </div>
  );
}

function WeeklyEditor({
  load,
  save,
  lessonTypes,
  allowTrial,
}: {
  load: () => Promise<{ rules: AvRule[]; exceptions: AvException[] }>;
  save: (change: AvChange, confirm: boolean) => Promise<AvResult>;
  lessonTypes: AvLessonType[];
  allowTrial?: boolean;
}) {
  const toast = useToast();
  const { state, reload } = useLoad(load, []);
  const [rules, setRules] = useState<AvRule[] | null>(null);
  useUnsaved(rules !== null);
  const [pendingChange, setPendingChange] = useState<{ change: AvChange; affected: AvResult['affected'] } | null>(null);
  const types = lessonTypes.filter((t) => t.active);

  const submit = useAction(async (change: AvChange, confirm: boolean) => {
    try {
      const res = await save(change, confirm);
      if (!res.applied) {
        // 予約が入っている時間帯にかかる変更は、件数・生徒名・日時を並べて確認する（AV-02）
        setPendingChange({ change, affected: res.affected });
        return;
      }
      setPendingChange(null);
      toast(res.affected.length ? `変更しました。${res.affected.length}件の予約を、講師の都合で取り消しました` : '変更しました');
      setRules(null);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });

  return (
    <Loadable state={state} reload={reload} skeleton={<Skeleton lines={8} />}>
      {(data) => {
        const current = rules ?? data.rules.map(strip).sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
        const update = (i: number, patch: Partial<AvRule>) => setRules(current.map((r, j) => (j === i ? { ...r, ...patch } : r)));
        return (
          <div className="stack-lg">
            <Panel
              title="毎週の基本の空き時間"
              flush
              footer={
                <Button
                  variant="secondary"
                  disabled={types.length === 0}
                  onClick={() => setRules([...current, { weekday: 1, startTime: '15:00', endTime: '18:00', lessonTypeId: types[0]?.id ?? '', roomId: null, forTrial: false }])}
                >
                  <IconPlus size={18} />
                  時間帯を足す
                </Button>
              }
            >
              {current.length === 0 && <Empty message="空き時間はまだありません" />}
              {current.map((r, i) => (
                <div key={i} className="rule-row">
                    <label className="visually-hidden" htmlFor={`wd-${i}`}>
                      曜日
                    </label>
                    <select id={`wd-${i}`} className="select inline" value={r.weekday} onChange={(e) => update(i, { weekday: Number(e.target.value) })}>
                      {WEEKDAY_LABELS.map((w, n) => (
                        <option key={n} value={n}>
                          {w}曜日
                        </option>
                      ))}
                    </select>
                    <span className="time-pair">
                    <label className="visually-hidden" htmlFor={`st-${i}`}>
                      開始
                    </label>
                    <input id={`st-${i}`} type="time" step={900} className="input inline" value={r.startTime} onChange={(e) => update(i, { startTime: e.target.value })} />
                    <span>〜</span>
                    <label className="visually-hidden" htmlFor={`et-${i}`}>
                      終了
                    </label>
                    <input id={`et-${i}`} type="time" step={900} className="input inline" value={r.endTime} onChange={(e) => update(i, { endTime: e.target.value })} />
                    </span>
                    <label className="visually-hidden" htmlFor={`lt-${i}`}>
                      レッスンの種類
                    </label>
                    <select id={`lt-${i}`} className="select inline type" value={r.lessonTypeId} onChange={(e) => update(i, { lessonTypeId: e.target.value })}>
                      {types.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    {allowTrial && (
                      <label className="checkbox">
                        <input type="checkbox" checked={r.forTrial} onChange={(e) => update(i, { forTrial: e.target.checked })} />
                        体験専用
                      </label>
                    )}
                    {!allowTrial && r.forTrial && !types.find((t) => t.id === r.lessonTypeId)?.name.includes('体験') && <span className="badge">体験専用</span>}
                    <Button variant="quiet" aria-label={`${WEEKDAY_LABELS[r.weekday]}曜日 ${r.startTime}からの時間帯を削除`} onClick={() => setRules(current.filter((_, j) => j !== i))}>
                      削除
                    </Button>
                </div>
              ))}
            </Panel>
            <p className="small muted">カレンダーで日ごとに決めた日は、そちらの時間を使います。</p>
            <div className={rules ? 'save-bar changed' : 'save-bar'}>
              <span role="status">{rules ? '保存していない変更があります' : '変更はありません'}</span>
              <div className="row">
                <Button onClick={() => void submit.run({ rules: current }, false)} pending={submit.pending} disabled={rules === null}>
                  保存する
                </Button>
                {rules && (
                  <Button variant="quiet" onClick={() => setRules(null)}>
                    元に戻す
                  </Button>
                )}
              </div>
            </div>
            <ConfirmDialog
              open={!!pendingChange}
              title="予約が入っている時間帯があります"
              confirmLabel="予約を取り消して変更する"
              cancelLabel="変更しない"
              pending={submit.pending}
              onCancel={() => setPendingChange(null)}
              onConfirm={() => pendingChange && void submit.run(pendingChange.change, true)}
            >
              {pendingChange && (
                <Warning title={`${pendingChange.affected.length}件の予約が取り消されます`}>
                  <ul className="list">
                    {pendingChange.affected.map((a) => (
                      <li key={a.reservationId}>
                        <strong>{a.studentName}</strong>　<span className="nowrap">{fmtDateTime(a.startsAt)}</span>
                      </li>
                    ))}
                  </ul>
                  <p>回数を生徒に戻し、生徒と教室にメールでお知らせします。</p>
                </Warning>
              )}
            </ConfirmDialog>
          </div>
        );
      }}
    </Loadable>
  );
}

/** 1日の時間帯を、開始・終了・レッスンの種類で編集する */
function DayWindowRows({
  windows,
  onChange,
  types,
  allowTrial,
}: {
  windows: AvDayWindow[];
  onChange: (w: AvDayWindow[]) => void;
  types: AvLessonType[];
  allowTrial?: boolean;
}) {
  const update = (i: number, patch: Partial<AvDayWindow>) => onChange(windows.map((w, j) => (j === i ? { ...w, ...patch } : w)));
  return (
    <div className="stack-sm">
      {windows.map((w, i) => (
        <div key={i} className="window-row">
          <span className="time-pair">
            <input aria-label={`時間帯${i + 1}の開始`} type="time" step={900} className="input" value={w.startTime} onChange={(e) => update(i, { startTime: e.target.value })} />
            <span>〜</span>
            <input aria-label={`時間帯${i + 1}の終了`} type="time" step={900} className="input" value={w.endTime} onChange={(e) => update(i, { endTime: e.target.value })} />
          </span>
          <select aria-label={`時間帯${i + 1}のレッスンの種類`} className="select type" value={w.lessonTypeId} onChange={(e) => update(i, { lessonTypeId: e.target.value })}>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          {allowTrial && (
            <label className="checkbox">
              <input type="checkbox" checked={w.forTrial} onChange={(e) => update(i, { forTrial: e.target.checked })} />
              体験専用
            </label>
          )}
          <Button variant="quiet" onClick={() => onChange(windows.filter((_, j) => j !== i))} aria-label={`時間帯${i + 1}を削除`}>
            削除
          </Button>
        </div>
      ))}
      <div>
        <Button
          variant="secondary"
          disabled={types.length === 0}
          onClick={() => onChange([...windows, { startTime: '15:00', endTime: '18:00', lessonTypeId: types[0]?.id ?? '', roomId: null, forTrial: false }])}
        >
          <IconPlus size={18} />
          時間帯を足す
        </Button>
      </div>
    </div>
  );
}

/** カレンダーで、講師の空き時間を日ごとに決める（AV-07） */
function CalendarEditor({
  loadCalendar,
  saveDay,
  lessonTypes,
  allowTrial,
}: {
  loadCalendar: (month: string) => Promise<AvCalendar>;
  saveDay: (input: AvDayInput, confirm: boolean) => Promise<AvResult>;
  lessonTypes: AvLessonType[];
  allowTrial?: boolean;
}) {
  const toast = useToast();
  const types = lessonTypes.filter((t) => t.active);
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const { state, reload } = useLoad(() => loadCalendar(month), [month], { hold: true });
  const busy = state.kind === 'ready' && !!state.stale;
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState<AvDayWindow[]>([]);
  const [pending, setPending] = useState<{ input: AvDayInput; affected: AvResult['affected'] } | null>(null);

  const submit = useAction(async (input: AvDayInput, confirm: boolean) => {
    try {
      const res = await saveDay(input, confirm);
      if (!res.applied) {
        setPending({ input, affected: res.affected });
        return;
      }
      setPending(null);
      toast(
        res.affected.length
          ? `${fmtDateKey(input.date)}を変更しました。${res.affected.length}件の予約を、講師の都合で取り消しました`
          : `${fmtDateKey(input.date)}の空き時間を変更しました`,
      );
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });

  return (
    <Loadable state={state} reload={reload} skeleton={<Skeleton lines={10} />}>
      {(cal) => {
        const byDate = new Map(cal.days.map((d) => [d.date, d]));
        const day = picked ? byDate.get(picked) : undefined;
        const describe = (d: string) => {
          const x = byDate.get(d);
          if (!x) return '';
          const closed = x.school.length === 0;
          const t = x.windows.length ? `空き ${x.windows.map((w) => `${w.startTime}〜${w.endTime}`).join('、')}` : '空きなし';
          return [closed ? '教室は休み' : '', t, x.overridden ? 'この日だけの設定' : '', x.reservations ? `予約${x.reservations}件` : ''].filter(Boolean).join(' ');
        };
        return (
          <div className="cal-area">
          <div className="cal-layout">
            <div>
              <MonthCalendar
                month={month}
                onMonth={(m) => (setMonth(m), setPicked(null))}
                today={cal.today}
                busy={busy}
                isSelected={(d) => d === picked}
                isMuted={(d) => (byDate.get(d)?.school.length ?? 0) === 0}
                describeDay={describe}
                onPick={(d) => {
                  setPicked(d);
                  setDraft(byDate.get(d)?.windows ?? []);
                }}
                renderDay={(d) => {
                  const x = byDate.get(d);
                  if (!x) return null;
                  const closed = x.school.length === 0;
                  // 教室が休みの日に受けられるのは、オンラインだけ
                  const open = closed ? x.windows.filter((w) => types.find((t) => t.id === w.lessonTypeId)?.online) : x.windows;
                  return (
                    <>
                      {closed && <CalLine full="教室休み" short="休み" />}
                      {closed && open.length === 0 ? null : open.length === 0 ? (
                        <CalLine full="空きなし" short="なし" />
                      ) : (
                        <CalLine
                          strong
                          full={compactRange(open[0]!.startTime, open[0]!.endTime)}
                          short={hourRange(open[0]!.startTime, open[0]!.endTime)}
                        />
                      )}
                      {open.length > 1 && <CalLine full={`ほか${open.length - 1}つ`} short={`ほか${open.length - 1}`} />}
                      {x.overridden && <CalLine full="この日だけ" short="変更" />}
                      {x.reservations > 0 && <CalLine full={`予約${x.reservations}件`} short={`予約${x.reservations}`} />}
                    </>
                  );
                }}
              />
              {/* この月に出ている略し方だけを説明する */}
              <p className="cal-legend">
                {cal.days.some((x) => x.windows.length > 0) && <span>
                    <span className="cal-short">15〜20: 15時から20時まで空き</span>
                    <span className="cal-full">時刻: 空き時間</span>
                  </span>}
                {cal.days.some((x) => x.windows.length > 1) && <span>ほか1: ほかに1つの時間帯</span>}
                {cal.days.some((x) => x.overridden) && <span>変更: この日だけ時間を変えた日</span>}
                {cal.days.some((x) => x.reservations > 0) && <span>予約: 入っている件数</span>}
                {cal.days.some((x) => x.school.length === 0) && <span>休み: 教室が休み</span>}
              </p>
            </div>
            <Panel title={day ? fmtDateKey(day.date) : '日ごとの空き時間'}>
              {!day ? (
                <p>カレンダーの日付を押すと、その日だけの空き時間を決められます。</p>
              ) : (
                <div className="stack">
                  {day.school.length === 0 ? (
                    <Warning title="この日は教室が休みです">対面のレッスンは予約できません。オンラインは、空き時間を入れると予約できます。</Warning>
                  ) : (
                    <p className="small secondary">教室の受付: {day.school.map((w) => `${w.startTime}〜${w.endTime}`).join('、')}</p>
                  )}
                  {day.closures.length > 0 && <p className="small secondary">休講: {day.closures.map((c) => (c.startTime ? `${c.startTime}〜${c.endTime}` : '終日')).join('、')}</p>}
                  <p>
                    {day.overridden ? 'この日だけの時間を使っています' : '「毎週の基本」の時間を使っています'}
                    {day.reservations > 0 && `（予約${day.reservations}件）`}
                  </p>
                  <DayWindowRows windows={draft} onChange={setDraft} types={types} allowTrial={allowTrial} />
                  {draft.length === 0 && <p className="small secondary">時間帯がないまま保存すると、この日は空いていない日になります。</p>}
                  <div className="stack-sm">
                    <Button block onClick={() => void submit.run({ date: day.date, windows: draft }, false)} pending={submit.pending}>
                      この日の空き時間を保存
                    </Button>
                    {draft.length > 0 && (
                      <Button variant="secondary" className="wide" onClick={() => void submit.run({ date: day.date, windows: [] }, false)} disabled={submit.pending}>
                        この日は休みにする
                      </Button>
                    )}
                    {day.overridden && (
                      <Button variant="quiet" className="wide" onClick={() => void submit.run({ date: day.date, windows: null }, false)} disabled={submit.pending}>
                        毎週の基本に戻す
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </Panel>
            <ConfirmDialog
              open={!!pending}
              title="予約が入っている時間帯があります"
              confirmLabel="予約を取り消して変更する"
              cancelLabel="変更しない"
              pending={submit.pending}
              onCancel={() => setPending(null)}
              onConfirm={() => pending && void submit.run(pending.input, true)}
            >
              {pending && (
                <Warning title={`${pending.affected.length}件の予約が取り消されます`}>
                  <ul className="list">
                    {pending.affected.map((a) => (
                      <li key={a.reservationId}>
                        <strong>{a.studentName}</strong>　<span className="nowrap">{fmtDateTime(a.startsAt)}</span>
                      </li>
                    ))}
                  </ul>
                  <p>回数を生徒に戻し、生徒と教室にメールでお知らせします。</p>
                </Warning>
              )}
            </ConfirmDialog>
          </div>
          </div>
        );
      }}
    </Loadable>
  );
}
