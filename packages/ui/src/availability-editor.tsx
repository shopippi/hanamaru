import { useEffect, useRef, useState } from 'react';
import { Button, CalendarSkeleton, ConfirmDialog, Loadable, Panel, PickedText, RowsSkeleton, SaveBar, Segmented, Warning, useToast } from './components.js';
import { IconPlus } from './icons.js';
import { fmtDate, fmtDateKey, fmtDateTime, fmtTime, monthKey, WEEKDAY_LABELS } from './format.js';
import { focusNextRow, focusSoon, discard, useAction, useLoad, useUnsaved } from './hooks.js';
import { CalLine, CalKey, CalTimes, mergeRanges, MonthCalendar } from './month-calendar.js';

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
  /** その日に入っている予約（早い順） */
  booked: { startsAt: string; name: string }[];
}
export interface AvCalendar {
  month: string;
  today: string;
  days: AvCalendarDay[];
}
/** windows=null で毎週の基本に戻す */
export interface AvDayInput {
  date: string;
  /** 同じ内容にする、ほかの日 */
  alsoDates?: string[];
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
  // カレンダーの、保存していない日があるか
  const [dayDirty, setDayDirty] = useState(false);
  return (
    <div className="stack-lg">
      <Segmented label="設定のしかた" value={tab} options={[['calendar', 'カレンダー'], ['weekly', '毎週の基本']] as const} onChange={(v) => v !== tab && discard(dayDirty, () => (setTab(v), setOpened(opened || v === 'weekly')))} />
      {tab === 'calendar' && <CalendarEditor loadCalendar={loadCalendar} saveDay={saveDay} lessonTypes={lessonTypes} allowTrial={allowTrial} onDirty={setDayDirty} />}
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
  /** 入力の欄を開いている曜日。ふだんは読むだけにして、直す曜日だけを開く */
  const [editing, setEditing] = useState<number[]>([]);
  const types = lessonTypes.filter((t) => t.active);
  const reset = () => (setRules(null), setEditing([]));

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
      reset();
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });

  return (
    <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={7} />}>
      {(data) => {
        const current = rules ?? data.rules.map(strip).sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
        const update = (i: number, patch: Partial<AvRule>) => setRules(current.map((r, j) => (j === i ? { ...r, ...patch } : r)));
        return (
          <div className="stack-lg">
            <Panel title="毎週の基本の空き時間" flush>
              <dl className="week-rules">
                {/* 月曜日から並べる */}
                {[1, 2, 3, 4, 5, 6, 0].map((wd) => editing.includes(wd) || !current.some((r) => r.weekday === wd) ? (
                  <div key={wd} data-wd={wd}>
                    <dt>{WEEKDAY_LABELS[wd]}曜日</dt>
                    <dd>
                      {current.map((r, i) => {
                        if (r.weekday !== wd) return null;
                        const at = `${WEEKDAY_LABELS[wd]}曜日の時間帯${current.slice(0, i + 1).filter((x) => x.weekday === wd).length}`;
                        return (
                          <div key={i} className="rule-row">
                            <span className="time-pair">
                              <input aria-label={`${at}の開始`} type="time" step={900} className="input" value={r.startTime} onChange={(e) => update(i, { startTime: e.target.value })} />
                              <span className="time-to">
                                〜
                                <input aria-label={`${at}の終了`} type="time" step={900} className="input" value={r.endTime} onChange={(e) => update(i, { endTime: e.target.value })} />
                              </span>
                            </span>
                            <select aria-label={`${at}のレッスンの種類`} className="select type" value={r.lessonTypeId} onChange={(e) => update(i, { lessonTypeId: e.target.value })}>
                              {types.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                            <PickedText />
                            {allowTrial && (
                              <label className="checkbox">
                                <input type="checkbox" checked={r.forTrial} onChange={(e) => update(i, { forTrial: e.target.checked })} />
                                体験専用
                              </label>
                            )}
                            {!allowTrial && r.forTrial && !types.find((t) => t.id === r.lessonTypeId)?.name.includes('体験') && <span className="badge">体験専用</span>}
                            <button type="button" className="link-btn quiet" aria-label={`${at}を削除する`} onClick={(e) => (focusNextRow(e.currentTarget, '.rule-row'), setRules(current.filter((_, j) => j !== i)))}>
                              削除する
                            </button>
                          </div>
                        );
                      })}
                      <div className="rule-tools">
                        {!current.some((r) => r.weekday === wd) && <span className="muted">空きなし</span>}
                        <button
                          type="button"
                          className="link-btn add"
                          disabled={types.length === 0}
                          aria-label={`${WEEKDAY_LABELS[wd]}曜日に時間帯を足す`}
                          onClick={() => {
                            // 同じ曜日の続きの時間か、ほかの曜日と同じ時間を、はじめの値にする
                            const last = current.filter((r) => r.weekday === wd).at(-1) ?? current.at(-1);
                            setEditing([...editing, wd]);
                            setRules([...current, { weekday: wd, startTime: last?.startTime ?? '15:00', endTime: last?.endTime ?? '18:00', lessonTypeId: last?.lessonTypeId ?? types[0]?.id ?? '', roomId: null, forTrial: false }]);
                          }}
                        >
                          <IconPlus size={16} />
                          時間帯を足す
                        </button>
                      </div>
                    </dd>
                  </div>
                ) : (
                  <div key={wd} data-wd={wd}>
                    <dt>{WEEKDAY_LABELS[wd]}曜日</dt>
                    <dd className="rule-read">
                      <ul>
                        {current
                          .filter((r) => r.weekday === wd)
                          .map((r, i) => (
                            <li key={i}>
                              <strong className="num">
                                {r.startTime}〜{r.endTime}
                              </strong>
                              <span>
                                {lessonTypes.find((t) => t.id === r.lessonTypeId)?.name}
                                {r.forTrial && '（体験専用）'}
                              </span>
                            </li>
                          ))}
                      </ul>
                      <button
                        type="button"
                        className="link-btn"
                        aria-label={`${WEEKDAY_LABELS[wd]}曜日の時間を編集する`}
                        onClick={() => (setEditing([...editing, wd]), focusSoon(() => document.querySelector<HTMLElement>(`[data-wd="${wd}"] input`)))}
                      >
                        編集する
                      </button>
                    </dd>
                  </div>
                ))}
              </dl>
            </Panel>
            <p className="small muted">カレンダーで日ごとに決めた日は、そちらの時間を使います。</p>
            <SaveBar changed={rules !== null} pending={submit.pending} onSave={() => void submit.run({ rules: current }, false)} onReset={reset} />
            <ConfirmDialog
              open={!!pendingChange}
              title="予約が入っている時間帯があります"
              destructive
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

/** その日に入っている予約。時間を変える前に、だれに関わるかを見せる。多いときは3件まで */
export function BookedList({ list, withDate }: { list: { startsAt: string; name: string }[]; withDate?: boolean }) {
  if (list.length === 0) return null;
  return (
    <p className="num">
      予約{list.length}件{'　'}
      {list.slice(0, 3).map((b, i) => (
        <span key={i} className="unit">
          {withDate && fmtDate(b.startsAt)}
          {fmtTime(b.startsAt)} {b.name}
          {i < Math.min(list.length, 3) - 1 && '、'}
        </span>
      ))}
      {list.length > 3 && ` ほか${list.length - 3}件`}
    </p>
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
            <span className="time-to">
              〜
              <input aria-label={`時間帯${i + 1}の終了`} type="time" step={900} className="input" value={w.endTime} onChange={(e) => update(i, { endTime: e.target.value })} />
            </span>
          </span>
          <select aria-label={`時間帯${i + 1}のレッスンの種類`} className="select type" value={w.lessonTypeId} onChange={(e) => update(i, { lessonTypeId: e.target.value })}>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <PickedText />
          {allowTrial && (
            <label className="checkbox">
              <input type="checkbox" checked={w.forTrial} onChange={(e) => update(i, { forTrial: e.target.checked })} />
              体験専用
            </label>
          )}
          <button type="button" className="link-btn quiet" onClick={(e) => (focusNextRow(e.currentTarget, '.window-row'), onChange(windows.filter((_, j) => j !== i)))} aria-label={`時間帯${i + 1}を削除する`}>
            削除する
          </button>
        </div>
      ))}
      <div>
        <button
          type="button"
          className="link-btn add"
          disabled={types.length === 0}
          onClick={() => onChange([...windows, { startTime: '15:00', endTime: '18:00', lessonTypeId: types[0]?.id ?? '', roomId: null, forTrial: false }])}
        >
          <IconPlus size={16} />
          時間帯を足す
        </button>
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
  onDirty,
}: {
  loadCalendar: (month: string) => Promise<AvCalendar>;
  saveDay: (input: AvDayInput, confirm: boolean) => Promise<AvResult>;
  lessonTypes: AvLessonType[];
  allowTrial?: boolean;
  /** 保存していない日があるかを、切り替えのある親に知らせる */
  onDirty: (dirty: boolean) => void;
}) {
  const toast = useToast();
  const types = lessonTypes.filter((t) => t.active);
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const { state, reload } = useLoad(() => loadCalendar(month), [month], { hold: true });
  const busy = state.kind === 'ready' && !!state.stale;
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState<AvDayWindow[]>([]);
  /** 保存してある内容。draft と違えば、書きかけがある */
  const [saved, setSaved] = useState<AvDayWindow[]>([]);
  const dirty = picked !== null && JSON.stringify(draft) !== JSON.stringify(saved);
  useUnsaved(dirty);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  const open = (date: string | null, windows: AvDayWindow[] = []) => (setPicked(date), setDraft(windows), setSaved(windows));
  /** 何日かをまとめて休みにするとき、選んだ日。ふだんは null */
  const [many, setMany] = useState<string[] | null>(null);
  // スマホでは、時間の欄がカレンダーの下に隠れる。選んだ日の見出しが見えるところまで送る
  const panel = useRef<HTMLDivElement>(null);
  const showPanel = () =>
    requestAnimationFrame(() => {
      const top = panel.current?.getBoundingClientRect().top ?? 0;
      if (top > window.innerHeight * 0.6) panel.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
  const [pending, setPending] = useState<{ input: AvDayInput; affected: AvResult['affected'] } | null>(null);

  const submit = useAction(async (input: AvDayInput, confirm: boolean) => {
    try {
      const res = await saveDay(input, confirm);
      if (!res.applied) {
        setPending({ input, affected: res.affected });
        return;
      }
      setPending(null);
      // 右の欄も、保存した内容にそろえる。毎週の基本に戻したときは、時間が変わるので閉じる
      const days = input.alsoDates ? input.alsoDates.length + 1 : 0;
      if (input.windows && !days) open(input.date, input.windows);
      else open(null);
      setMany(null);
      toast(
        days
          ? `${days}日を休みにしました${res.affected.length ? `。${res.affected.length}件の予約を、講師の都合で取り消しました` : ''}`
          : res.affected.length
          ? `${fmtDateKey(input.date)}を変更しました。${res.affected.length}件の予約を、講師の都合で取り消しました`
          : `${fmtDateKey(input.date)}の空き時間を変更しました`,
      );
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });

  return (
    <Loadable state={state} reload={reload} skeleton={<CalendarSkeleton />}>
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
                onMonth={(m) => discard(dirty, () => (setMonth(m), open(null), many && setMany([])))}
                today={cal.today}
                busy={busy}
                isSelected={(d) => (many ? many.includes(d) : d === picked)}
                isMuted={(d) => (byDate.get(d)?.school.length ?? 0) === 0}
                describeDay={describe}
                onPick={(d) => many ? setMany(many.includes(d) ? many.filter((x) => x !== d) : [...many, d].sort()) : d !== picked && discard(dirty, () => (open(d, byDate.get(d)?.windows ?? []), showPanel()))}
                renderDay={(d) => {
                  const x = byDate.get(d);
                  if (!x) return null;
                  const closed = x.school.length === 0;
                  // 教室が休みの日に受けられるのは、オンラインだけ
                  const free = closed ? x.windows.filter((w) => types.find((t) => t.id === w.lessonTypeId)?.online) : x.windows;
                  // 続いている時間（対面のあとのオンラインなど）は1つにまとめる。離れているときは2つまで書く
                  const spans = mergeRanges(free);
                  return (
                    <>
                      {closed && <CalLine full="教室休み" short="休み" />}
                      {closed && free.length === 0 ? null : free.length === 0 ? (
                        <CalLine full="空きなし" short="なし" />
                      ) : (
                        <CalTimes spans={spans} mini="空き" />
                      )}
                      {x.overridden && <CalLine full="この日だけ" />}
                      {x.reservations > 0 && <CalLine count full={`予約${x.reservations}件`} short={`${x.reservations}件`} />}
                    </>
                  );
                }}
              />
              {/* 略して書いているスマホでだけ、読み方を説明する */}
              <p className="cal-legend">
                <CalKey days={cal.days.map((x) => x.windows)}>空き時間</CalKey>
                {cal.days.some((x) => x.reservations > 0) && <span className="cal-short">1件　予約の数</span>}
              </p>
            </div>
            <div ref={panel} className="pick-target">
            <Panel title={<span aria-live="polite">{many ? `まとめて休みにする日（${many.length}日）` : day ? fmtDateKey(day.date) : '日ごとの空き時間'}</span>}>
              {many ? (
                <div className="stack">
                  <p>{many.length === 0 ? 'カレンダーで、休みにする日をすべて押してください。' : many.length <= 4 ? many.map((d, i) => <span key={d} className="unit">{fmtDateKey(d)}{i < many.length - 1 && '、'}</span>) : `${fmtDateKey(many[0]!)} ほか${many.length - 1}日`}</p>
                  <div className="stack-sm">
                    <Button block disabled={many.length === 0} pending={submit.pending} onClick={() => void submit.run({ date: many[0]!, alsoDates: many.slice(1), windows: [] }, false)}>
                      {many.length === 0 ? '休みにする' : `${many.length}日を休みにする`}
                    </Button>
                    <Button variant="quiet" block disabled={submit.pending} onClick={() => setMany(null)}>
                      やめる
                    </Button>
                  </div>
                </div>
              ) : !day ? (
                <div className="stack-sm">
                  <p>カレンダーの日付を押すと、その日だけの空き時間を決められます。</p>
                  <button type="button" className="link-btn" onClick={() => setMany([])}>
                    何日かをまとめて休みにする
                  </button>
                </div>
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
                    。
                  </p>
                  <BookedList list={day.booked} />
                  <DayWindowRows windows={draft} onChange={setDraft} types={types} allowTrial={allowTrial} />
                  {draft.length === 0 && <p className="small secondary">時間帯がないまま保存すると、この日は空いていない日になります。</p>}
                  <div className="stack-sm">
                    <Button block onClick={() => void submit.run({ date: day.date, windows: draft }, false)} pending={submit.pending}>
                      <span>この日の空き時間を<wbr />保存する</span>
                    </Button>
                    {draft.length > 0 && (
                      <Button variant="secondary" block onClick={() => void submit.run({ date: day.date, windows: [] }, false)} disabled={submit.pending}>
                        この日は休みにする
                      </Button>
                    )}
                    {day.overridden && (
                      <Button variant="quiet" block onClick={() => void submit.run({ date: day.date, windows: null }, false)} disabled={submit.pending}>
                        毎週の基本に戻す
                      </Button>
                    )}
                    <button type="button" className="link-btn" onClick={() => discard(dirty, () => (open(null), setMany([day.date])))}>
                      ほかの日もまとめて休みにする
                    </button>
                  </div>
                </div>
              )}
            </Panel>
            </div>
            <ConfirmDialog
              open={!!pending}
              title="予約が入っている時間帯があります"
              destructive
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
