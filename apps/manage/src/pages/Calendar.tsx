import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  ConfirmDialog,
  DayCell,
  LessonLine,
  Loadable,
  Notice,
  PageHeader,
  RowsSkeleton,
  Segmented,
  Skeleton,
  Stepper,
  Warning,
  addDaysKey,
  focusSoon,
  dateKey,
  fmtDate,
  fmtDateKey,
  fmtDateTime,
  fmtDayRange,
  fmtTime,
  fmtTimeRange,
  type AvCalendar,
  useAction,
  useLoad,
  useRoomy,
  useToast,
  weekdayOfKey,
} from '@hanamaru/ui';
import { api, cancelReason, whoOf, type LessonType, type ReservationRow, type StudentRow, type Teacher } from '../api.js';
import { AttendanceToggle, Flag, UnsetMonths, loadSchoolDays, useMailNote, type SchoolDay } from '../parts.js';
import { WeekGrid, openHours } from '../week-grid.js';
import { BookPanel } from './calendar/book-panel.js';
import { MovePanel } from './calendar/move-panel.js';
import { SeriesPanel } from './calendar/series-panel.js';

// 予約カレンダー・代理予約・繰り返し予約（4.1、RS-06、RS-07）

const mondayOf = (key: string) => addDaysKey(key, -((weekdayOfKey(key) + 6) % 7));

export function Calendar() {
  const toast = useToast();
  const mail = useMailNote();
  // 見ている週は URL に持つ。生徒の詳細などから戻っても、同じ週が開く
  const [params, setParams] = useSearchParams();
  const asked = params.get('date') ?? '';
  const week = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : dateKey(new Date()));
  const setWeek = (day: string) => setParams({ date: day }, { replace: true });
  // 選んだ講師は、次に開いたときも同じにする。ホームなどから1つの予約を開いたときは、ほかの講師のものかもしれないので絞らない
  const [chosenTeacher, setTeacherId] = useRemembered('hanamaru.calendar.teacher', !!params.get('r'));
  // 生徒の詳細から来たときは、その生徒を選んだ状態で開く（?book= / ?series=）
  const [forStudent, setForStudent] = useState<{ id: string; teacherId: string; date?: string; time?: string; n: number }>({ id: params.get('book') ?? params.get('series') ?? '', teacherId: '', n: 0 });
  const [panel, setPanel] = useState<'none' | 'book' | 'series'>(params.get('book') ? 'book' : params.get('series') ? 'series' : 'none');
  const to = addDaysKey(week, 6);
  const refs = useLoad(() => Promise.all([api.get<Teacher[]>('/teachers'), api.get<LessonType[]>('/lesson-types'), api.get<StudentRow[]>('/students?status=active')]), []);
  // もういない講師を覚えているときは、絞り込まない
  const teacherId = !refs.data || refs.data[0].some((t) => t.id === chosenTeacher) ? chosenTeacher : '';
  // 週の表の白いところは、講師の空き時間。1人に決まっていなければ、だれか1人でも空いている時間
  const only = teacherId || (refs.data?.[0].length === 1 ? refs.data[0][0]!.id : '');
  const { state, reload, data } = useLoad(() => api.get<ReservationRow[]>(`/reservations?from=${week}&to=${to}&cancelled=1${teacherId ? `&teacherId=${teacherId}` : ''}`), [week, teacherId], { fresh: true });
  const [cancelTarget, setCancelTarget] = useState<ReservationRow | null>(null);
  const [refund, setRefund] = useState(true);
  const [rejectTarget, setRejectTarget] = useState<ReservationRow | null>(null);
  const today = dateKey(new Date());
  // ほかの週に残っている仮予約（RS-06）
  const pendings = useLoad(() => api.get<{ count: number; firstDate: string | null }>('/reservations/pending'), []);
  // 先週までの、出欠を付けていない予約
  const unmarked = useLoad(() => api.get<{ count: number; firstDate: string | null }>('/reservations/unmarked'), []);
  const months = [...new Set([week.slice(0, 7), to.slice(0, 7)])];
  const school = useLoad(() => loadSchoolDays(months), [months.join()]);
  const whose = only ? [only] : (refs.data?.[0] ?? []).filter((t) => t.active).map((t) => t.id);
  const hoursKey = [...whose, ...months].join();
  const hours = useLoad(
    async () => ({
      key: hoursKey,
      teachers: whose.length ? await Promise.all(whose.map(async (id) => (await Promise.all(months.map((m) => api.get<AvCalendar>(`/teachers/${id}/availability/calendar?month=${m}`)))).flatMap((c) => c.days))) : [],
    }),
    [hoursKey],
  );
  const free = hours.data?.key === hoursKey && refs.data && whose.length > 0 ? openHours(hours.data.teachers, refs.data[1]) : undefined;
  // 今週の過ぎた日は畳む（いつも今日から始まるように）。出欠がまだの分は、件数をその場に出す。仮予約が残る日は畳まない。
  // 出欠を付けている途中で消えないよう、開いたときに1度だけ決める
  const thisWeek = mondayOf(today);
  const [showPast, setShowPast] = useState(false);
  const foldedRef = useRef<{ key: string; days: string[] } | null>(null);
  const foldKey = week + teacherId;
  if (data && foldedRef.current?.key !== foldKey) {
    const past = week === thisWeek ? Array.from({ length: 7 }, (_, i) => addDaysKey(week, i)).filter((d) => d < today) : [];
    foldedRef.current = { key: foldKey, days: past.filter((d) => data.every((r) => dateKey(r.startsAt) !== d || (r.status !== 'pending' && r.id !== params.get('r')))) };
  }
  const unmarkedRows = (data ?? []).filter((r) => r.status === 'confirmed' && r.attendance === 'scheduled' && dateKey(r.startsAt) < today);
  const waiting = unmarkedRows.length;
  const [approveTarget, setApproveTarget] = useState<ReservationRow | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const openBook = (next: { id: string; teacherId: string; date?: string; time?: string }) => {
    setBooked(null);
    setForStudent((f) => ({ ...next, n: f.n + 1 }));
    setPanel('book');
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start' }));
    focusSoon(() => top.current?.querySelector<HTMLElement>('select'));
  };
  /** 取り消したあと、同じ生徒・同じ講師のまま、代理予約の欄を開く */
  const rebook = (r: ReservationRow) => (setMoving(null), openBook({ id: r.studentId!, teacherId: r.teacherId }));
  // 日時の変更。元の予約は、新しい日時に決まるまで残る
  const [moving, setMoving] = useState<ReservationRow | null>(null);
  const openMove = (r: ReservationRow) => {
    setPanel('none');
    setMoving(r);
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start' }));
    focusSoon(() => top.current?.querySelector<HTMLElement>('select, input'));
  };
  const moved = (id: string, startsAt: string) => {
    setMoving(null);
    setPicked(id);
    setWeek(dateKey(startsAt));
    reload();
  };
  // 代理予約が済んだら、日時の変更と同じように欄を閉じて、入れた予約を見せる。続けて入れる人のために、続きを開けるようにしておく
  const [booked, setBooked] = useState<{ id: string; startsAt: string; studentId: string; studentName: string; teacherId: string; warning: string | null } | null>(null);
  const made = (r: NonNullable<typeof booked>) => {
    setPanel('none');
    setBooked(r);
    setPicked(r.id);
    setWeek(dateKey(r.startsAt));
    reload();
    focusSoon(() => document.getElementById('booked'));
  };
  const askCancel = (r: ReservationRow, back: boolean) => (setRefund(back), setCancelTarget(r));
  // 出欠を順に付けているとき。付けたら、次の未入力の予約を選ぶ
  const inOrder = useRef(false);
  const pastRef = useRef<HTMLUListElement>(null);
  const openPast = () => (setShowPast(true), focusSoon(() => pastRef.current?.querySelector<HTMLElement>('a, button')));
  const folded = !showPast && foldedRef.current?.key === foldKey ? foldedRef.current.days : [];

  const [busyId, setBusyId] = useState<string | null>(null);
  const act = useAction(async (id: string, fn: () => Promise<unknown>, message: string) => {
    setBusyId(id);
    try {
      await fn();
      toast(message);
      setRejectTarget(null);
      setApproveTarget(null);
      if (moving?.id === id) setMoving(null);
      setCancelTarget(null);
      reload();
      pendings.reload();
      unmarked.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作できませんでした', 'error');
    } finally {
      setBusyId(null);
    }
  });

  /** 予約の1行。一覧と、表で選んだ予約で、同じ形・同じ操作にする */
  const row = (r: ReservationRow) => (
      <li key={r.id} id={`r-${r.id}`} className={r.id === picked && !grid ? 'list-row res-row asked' : 'list-row res-row'}>
        <span className="time-cell num">{fmtTimeRange(r.startsAt, r.endsAt)}</span>
        <span className="list-row-main">
          <span className="list-title">
            {r.studentId ? <Link to={`/students/${r.studentId}`}>{r.studentName}</Link> : r.trialRequestId ? <Link to={`/trials#t-${r.trialRequestId}`}>{whoOf(r)}</Link> : whoOf(r)} {r.status === 'pending' && <Flag>仮予約</Flag>}
          </span>
          <span className="list-meta">
            <LessonLine teacher={r.teacherName} lesson={r.lessonTypeName} />
          </span>
          {r.id === picked && r.phone && (
            <span className="list-meta">
              電話 <a href={`tel:${r.phone}`}>{r.phone}</a>
            </span>
          )}
        </span>
        <span className="res-actions">
          {r.status === 'pending' && (
            <>
              <Button aria-label={`${nameAt(r)}の仮予約を承認する`} onClick={() => setApproveTarget(r)}>
                承認する
              </Button>
              <Button variant="secondary" aria-label={`${nameAt(r)}の仮予約を却下する`} onClick={() => setRejectTarget(r)}>
                却下する
              </Button>
            </>
          )}
          {r.status === 'confirmed' && new Date(r.startsAt) < new Date() && <AttendanceToggle id={r.id} who={whoOf(r)} value={r.attendance} onDone={() => (reload(), unmarked.reload(), pickNext(r.id))} />}
          {/* 来ない・遅れると言われたときに、一覧からその場で電話できるようにする */}
          {!grid && r.phone && dateKey(r.startsAt) >= today && (
            <a className="link-btn" href={`tel:${r.phone}`} aria-label={`${whoOf(r)}に電話する ${r.phone}`}>
              電話する
            </a>
          )}
          {r.status === 'confirmed' && r.studentId && new Date(r.startsAt) > new Date() && (
            <button type="button" className="link-btn" aria-label={`${nameAt(r)}の予約の日時を変更する`} onClick={() => openMove(r)}>
              日時を変更する
            </button>
          )}
          {r.status !== 'pending' && (
            <button type="button" className="link-btn quiet" aria-label={`${nameAt(r)}の予約を取り消す`} onClick={() => askCancel(r, new Date() <= new Date(r.cancelDeadline))}>
              取り消す
            </button>
          )}
        </span>
      </li>
  );
  /** 取り消した予約の1行 */
  const goneRow = (r: ReservationRow, withDate = false) => (
      <li key={r.id} className="gone-row">
        <span>
          <span className="num">{withDate && fmtDate(r.startsAt)}{fmtTime(r.startsAt)}</span> {whoOf(r)} <span className="nowrap">取り消し</span>（{cancelReason(r)}）
        </span>
        {r.studentId && dateKey(r.startsAt) >= today && (
          <button type="button" className="link-btn quiet" aria-label={`${whoOf(r)}さんの別の日時を予約する`} onClick={() => rebook(r)}>
            別の日時を予約する
          </button>
        )}
      </li>
  );
  const noteOf = (day: string) => (school.data?.unset.includes(day.slice(0, 7)) && school.data.days.get(day)?.closures.length === 0 ? '受付日が未設定' : dayNote(school.data?.days.get(day)));
  const wide = useRoomy(60);
  const [saved, setView] = useRemembered('hanamaru.calendar');
  const view = saved === 'list' ? 'list' : 'grid';
  const grid = wide && view === 'grid';
  // ホームで押した予約（?r=）は、選んだ状態で開いて、その場所まで送る
  const wanted = useRef(params.get('r'));
  const [picked, setPicked] = useState<string | null>(wanted.current);
  const pickUnmarked = (r: ReservationRow | undefined) => {
    if (!r) return;
    setPicked(r.id);
    requestAnimationFrame(() => document.querySelector('.wg-item[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' }));
  };
  /** 表の予約を押したら、下に出る操作へキーボードの位置を移す（表の続きを何十回も送らなくてよいように） */
  const select = (id: string) => {
    setPicked(picked === id ? null : id);
    if (picked !== id) focusSoon(() => document.querySelector<HTMLElement>('.wg-picked :is(a, button)'));
  };
  function pickNext(done: string) {
    if (grid && inOrder.current) pickUnmarked(unmarkedRows.find((r) => r.id !== done));
  }
  useEffect(() => {
    if (!data || !wanted.current) return;
    document.querySelector(grid ? '.wg-item[aria-pressed="true"]' : `#r-${CSS.escape(wanted.current)}`)?.scrollIntoView({ block: 'center' });
    wanted.current = null;
  }, [data, grid]);

  return (
    <div>
      <PageHeader
        title="予約"
        actions={
          <>
            <Button variant="secondary" onClick={() => (setMoving(null), setPanel(panel === 'series' ? 'none' : 'series'))} aria-expanded={panel === 'series'}>
              繰り返し予約する
            </Button>
            <Button variant={panel === 'none' ? 'primary' : 'secondary'} onClick={() => (setMoving(null), setPanel(panel === 'book' ? 'none' : 'book'))} aria-expanded={panel === 'book'}>
              代理予約する
            </Button>
          </>
        }
      />
      <div className="stack-lg" ref={top}>
        <Loadable state={refs.state} reload={refs.reload} skeleton={<Skeleton lines={2} />}>
          {([, types, students]) => (
            <>
              {moving && <MovePanel key={moving.id} from={moving} types={types} onDone={moved} onCancel={() => setMoving(null)} />}
              {panel === 'book' && <BookPanel key={forStudent.n} initial={forStudent.id} initialTeacher={forStudent.teacherId || teacherId} initialDate={forStudent.date ?? week} initialTime={forStudent.time} types={types} students={students} staff={refs.data![0].filter((t) => t.active)} onDone={made} onCancel={() => setPanel('none')} />}
              {panel === 'series' && <SeriesPanel initial={forStudent.id} types={types} students={students} onDone={reload} onCancel={() => setPanel('none')} />}
            </>
          )}
        </Loadable>
        {booked && panel === 'none' && !moving && (
          <div id="booked" tabIndex={-1}>
            <Notice>
              <p>
                <strong>{booked.studentName}さん</strong>の{fmtDate(booked.startsAt)}
                {fmtTime(booked.startsAt)}を予約しました。{booked.warning && `${booked.warning}。`}
              </p>
              <button type="button" className="link-btn" onClick={() => openBook({ id: booked.studentId, teacherId: booked.teacherId, date: dateKey(booked.startsAt) })}>
                {booked.studentName}さんの予約を続けて入れる
              </button>
            </Notice>
          </div>
        )}
        <div>
          <div className="row filters">
            <Stepper label={fmtDayRange(week, to)} prev="前の週" next="次の週" onPrev={() => setWeek(addDaysKey(week, -7))} onNext={() => setWeek(addDaysKey(week, 7))} />
            {(refs.data?.[0].length ?? 0) > 1 && (
              <select aria-label="講師で絞り込む" className="select inline" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
                <option value="">すべての講師</option>
                {refs.data![0].map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            <input type="date" className="input inline" aria-label="この日の週を開く" value={asked && week !== thisWeek ? asked : today} onChange={(e) => e.target.value && setWeek(e.target.value)} />
            {week !== thisWeek && (
              <button type="button" className="link-btn" onClick={() => setWeek(today)}>
                今週へ戻る
              </button>
            )}
            {wide && <Segmented label="見せ方" value={view} options={[['grid', '表'], ['list', '一覧']] as const} onChange={setView} />}
          </div>
          {school.data && to >= today && <UnsetMonths months={school.data.unset.filter((m) => m >= today.slice(0, 7))} />}
          <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={7} />}>
            {(list) => (
              <>
              {!!pendings.data?.firstDate && pendings.data.count > list.filter((r) => r.status === 'pending').length && mondayOf(pendings.data.firstDate) !== week && (
                <p className="week-note">
                  ほかの週に仮予約があります。
                  <button type="button" className="link-btn" onClick={() => (setTeacherId(''), setWeek(pendings.data!.firstDate!))}>
                    {fmtDateKey(pendings.data.firstDate)}の週を見る
                  </button>
                </p>
              )}
              {week === thisWeek && !!unmarked.data?.firstDate && (
                <p className="week-note">
                  <button type="button" className="link-btn" onClick={() => (setTeacherId(''), setWeek(unmarked.data!.firstDate!))}>
                    出欠が未入力の予約（先週まで）{unmarked.data.count}件
                  </button>
                </p>
              )}
              {!grid && folded.length > 0 && (
                <p className="week-note">
                  <button type="button" className={waiting > 0 ? 'link-btn' : 'link-btn quiet'} onClick={openPast}>
                    {waiting > 0 ? `出欠が未入力の予約（今週）${waiting}件` : `終わった日を見る（${folded.length}日）`}
                  </button>
                </p>
              )}
              {grid ? (
                <>
                  {waiting > 0 && (
                    <p className="week-note">
                      <button type="button" className="link-btn" onClick={() => ((inOrder.current = true), pickUnmarked(unmarkedRows[0]))}>
                        {week === thisWeek ? '出欠が未入力の予約（今週）' : '出欠が未入力の予約'}
                        {waiting}件
                      </button>
                    </p>
                  )}
                  {!free && hours.state.kind !== 'error' ? (
                    <RowsSkeleton rows={7} />
                  ) : (
                  <WeekGrid days={Array.from({ length: 7 }, (_, i) => addDaysKey(week, i))} list={list} school={school.data?.days} noteOf={noteOf} open={free} today={today} manyTeachers={!teacherId && (refs.data?.[0].length ?? 0) > 1} selected={picked} onSelect={(id) => ((inOrder.current = false), select(id))} onOpen={(day, time) => (setMoving(null), openBook({ id: '', teacherId: only, date: day, time }))} />
                  )}
                  <p className="wg-legend">
                    {!free ? '灰色の時間は、教室の受付時間の外です。' : only ? `灰色の時間は、${refs.data![0].find((t) => t.id === only)?.name ?? '講師'}の空き時間の外です。` : '灰色の時間は、空いている講師がいません。'}
                  </p>
                  <p className="visually-hidden" role="status">
                    {list.filter((r) => r.id === picked).map((r) => `${whoOf(r)} ${fmtDate(r.startsAt)}${fmtTime(r.startsAt)}を選びました`)}
                  </p>
                  <div className="wg-picked">
                    {list.some((r) => r.id === picked) ? (
                      <ul className="list">
                        {list.filter((r) => r.id === picked).map((r) => (
                          <Fragment key={r.id}>{row(r)}</Fragment>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted">空いているところを押すと代理予約、予約を押すと出欠の記録・日時の変更・取り消しができます。</p>
                    )}
                  </div>
                  {list.some((r) => r.cancelKind) && (
                    <section className="gone" aria-labelledby="gone-title">
                      <div className="panel-header">
                        <h2 id="gone-title">この週の取り消し</h2>
                      </div>
                      <ul className="list">{list.filter((r) => r.cancelKind).map((r) => goneRow(r, true))}</ul>
                    </section>
                  )}
                </>
              ) : (
              <ul className="days" ref={pastRef}>
                {Array.from({ length: 7 }, (_, i) => addDaysKey(week, i)).filter((d) => !folded.includes(d)).map((day) => {
                  const ofDay = list.filter((r) => dateKey(r.startsAt) === day);
                  const rs = ofDay.filter((r) => !r.cancelKind);
                  const gone = ofDay.filter((r) => r.cancelKind);
                  const closed = noteOf(day);
                  return (
                    <li key={day} className={['day', day === today ? 'today' : '', ofDay.length === 0 ? 'none' : ''].join(' ').trim()}>
                      <DayCell at={`${day}T12:00:00+09:00`} month={false} />
                      {ofDay.length === 0 ? (
                        <p className="day-body">{closed || '予約なし'}</p>
                      ) : (
                        <div className="day-body">
                          {closed && <p className="day-note">{closed}</p>}
                          <ul className="list">
                            {rs.map(row)}
                            {gone.map((r) => goneRow(r))}
                          </ul>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              )}
              </>
            )}
          </Loadable>
        </div>
      </div>
      <ConfirmDialog
        open={!!approveTarget}
        title="この仮予約を承認しますか"
        confirmLabel="承認する"
        pending={act.pending}
        onCancel={() => setApproveTarget(null)}
        onConfirm={() => {
          const r = approveTarget!;
          void act.run(r.id, () => api.post(`/reservations/${r.id}/decide`, { approve: true }), '承認しました');
        }}
      >
        {approveTarget && (
          <p>
            {whoOf(approveTarget)}さん、{fmtDate(approveTarget.startsAt)}
            {fmtTime(approveTarget.startsAt)}の予約です。{mail('reservation_confirmed', '承認すると、生徒に確定のメールを送ります。')}
          </p>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!rejectTarget}
        title="この仮予約を却下しますか"
        destructive
        confirmLabel="却下する"
        pending={act.pending}
        onCancel={() => setRejectTarget(null)}
        onConfirm={() => {
          const r = rejectTarget!;
          void act.run(r.id, () => api.post(`/reservations/${r.id}/decide`, { approve: false }), '却下しました。回数を戻しました');
        }}
      >
        {rejectTarget && (
          <p>
            {whoOf(rejectTarget)}さん、{fmtDate(rejectTarget.startsAt)}
            {fmtTime(rejectTarget.startsAt)}の予約です。回数を戻します。{mail('reservation_cancelled', '生徒にメールでお知らせします。')}
          </p>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!cancelTarget}
        title="この予約を取り消しますか"
        destructive
        confirmLabel="取り消す"
        cancelLabel="戻る"
        pending={act.pending}
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => {
          const r = cancelTarget!;
          void act.run(r.id, () => api.post(`/reservations/${r.id}/cancel`, { refund }), !r.studentId ? '取り消しました。体験の申し込みは「日時未定」に戻りました' : refund ? '取り消しました。回数を戻しました' : '取り消しました（回数は戻していません）');
        }}
      >
        {cancelTarget && (
          <div className="stack">
            {cancelTarget.studentId && new Date(cancelTarget.startsAt) > new Date() && (
              <p>
                日時を移すだけなら、
                <button type="button" className="link-btn" onClick={() => (setCancelTarget(null), openMove(cancelTarget))}>
                  取り消さずに変更できます
                </button>
                。
              </p>
            )}
            <dl className="summary">
              <div>
                <dt>日時</dt>
                <dd>
                  {fmtDate(cancelTarget.startsAt)}
                  {fmtTime(cancelTarget.startsAt)}
                </dd>
              </div>
              <div>
                <dt>生徒</dt>
                <dd>{whoOf(cancelTarget)}</dd>
              </div>
              {cancelTarget.studentId && (
                <div>
                  <dt>キャンセルの締切</dt>
                  <dd>
                    {fmtDateTime(cancelTarget.cancelDeadline)}
                    {new Date() > new Date(cancelTarget.cancelDeadline) && '（過ぎています）'}
                  </dd>
                </div>
              )}
            </dl>
            {cancelTarget.studentId && <fieldset>
              <legend className="field-label">回数の扱い</legend>
              <div className="choices">
              <label className="choice">
                <input type="radio" name="refund" checked={refund} onChange={() => setRefund(true)} />
                <span>
                  <span className="list-title">回数を戻す</span>
                  <span className="list-meta">教室の都合や、締切前に連絡があったとき</span>
                </span>
              </label>
              <label className="choice">
                <input type="radio" name="refund" checked={!refund} onChange={() => setRefund(false)} />
                <span>
                  <span className="list-title">回数を戻さない</span>
                  <span className="list-meta">締切を過ぎてから連絡があったとき</span>
                </span>
              </label>
              </div>
            </fieldset>}
            {new Date(cancelTarget.startsAt) < new Date() && <p>このレッスンの時刻は過ぎています。休んだ記録だけを残すときは、取り消さずに「欠席」を選んでください。</p>}
            {cancelTarget.studentId ? (
              <p>{refund ? '回数を1回戻します。' : '回数は戻りません。'}{mail('reservation_cancelled', '生徒にメールでお知らせします。')}</p>
            ) : (
              <p>{mail('reservation_cancelled', '申し込んだ方に、取り消したことをメールでお知らせします。')}続けて、体験の画面で日時を決め直してください。</p>
            )}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** 休みの日・休講の時間。ふつうの日は空 */
function dayNote(d: SchoolDay | undefined): string {
  if (!d) return '';
  const notes = d.closures.map((c) => `${c.startTime ? `${c.startTime}〜${c.endTime} ` : ''}休講${c.reason ? `（${c.reason}）` : ''}`);
  if (notes.length > 0) return notes.join('、');
  return d.windows.length === 0 ? '教室は休み' : '';
}

/** 端末に覚えておく値。次に開いたときも同じにする */
function useRemembered(key: string, startEmpty = false) {
  const [value, setValue] = useState(() => {
    try {
      return startEmpty ? '' : (localStorage.getItem(key) ?? '');
    } catch {
      return '';
    }
  });
  const change = (v: string) => {
    setValue(v);
    try {
      localStorage.setItem(key, v);
    } catch {
      // 覚えられない端末では、いつもはじめの見せ方から始める
    }
  };
  return [value, change] as const;
}

/** だれの、いつの予約か（ボタンの読み上げに使う） */
const nameAt = (r: ReservationRow) => `${whoOf(r)}${r.studentId ? 'さん' : ''} ${fmtDate(r.startsAt)}${fmtTime(r.startsAt)}`;
