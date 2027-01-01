import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  ConfirmDialog,
  DayCell,
  LessonName,
  Loadable,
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
import { api, whoOf, type LessonType, type ReservationRow, type StudentRow, type Teacher } from '../api.js';
import { AttendanceToggle, Flag, UnsetMonths, loadSchoolDays, type SchoolDay } from '../parts.js';
import { WeekGrid, teacherOpenHours } from '../week-grid.js';
import { BookPanel } from './calendar/book-panel.js';
import { SeriesPanel } from './calendar/series-panel.js';

// 予約カレンダー・代理予約・繰り返し予約（4.1、RS-06、RS-07）

/** 取り消した予約の理由。誰が・いつ（締切の前か後か）・回数が戻ったかまで、1行で分かるように書く */
const CANCELLED: Record<string, string> = {
  student: '本人・締切前',
  // 締切のあとに本人が取り消したときと、教室が回数を戻さずに取り消したときの両方
  student_late: '回数は戻さない',
  teacher: '講師の都合',
  school: '休講',
  admin: '教室で取り消し',
  rejected: '仮予約を却下',
  unpaid: '未払いのため',
};

const mondayOf = (key: string) => addDaysKey(key, -((weekdayOfKey(key) + 6) % 7));

export function Calendar() {
  const toast = useToast();
  // 見ている週は URL に持つ。生徒の詳細などから戻っても、同じ週が開く
  const [params, setParams] = useSearchParams();
  const asked = params.get('date') ?? '';
  const week = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : dateKey(new Date()));
  const setWeek = (day: string) => setParams({ date: day }, { replace: true });
  const [teacherId, setTeacherId] = useState('');
  // 生徒の詳細から来たときは、その生徒を選んだ状態で開く（?book= / ?series=）
  const [forStudent, setForStudent] = useState<{ id: string; teacherId: string; date?: string; time?: string; n: number }>({ id: params.get('book') ?? params.get('series') ?? '', teacherId: '', n: 0 });
  const [panel, setPanel] = useState<'none' | 'book' | 'series'>(params.get('book') ? 'book' : params.get('series') ? 'series' : 'none');
  const to = addDaysKey(week, 6);
  const refs = useLoad(() => Promise.all([api.get<Teacher[]>('/teachers'), api.get<LessonType[]>('/lesson-types'), api.get<StudentRow[]>('/students?status=active')]), []);
  // 講師が1人に決まっているときは、週の表の白いところを、その講師の空き時間にする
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
  const hours = useLoad(async () => (only ? { id: only, days: (await Promise.all(months.map((m) => api.get<AvCalendar>(`/teachers/${only}/availability/calendar?month=${m}`)))).flatMap((c) => c.days) } : null), [only, months.join()]);
  const theirs = only && hours.data?.id === only ? hours.data.days : null;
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
    setForStudent((f) => ({ ...next, n: f.n + 1 }));
    setPanel('book');
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start' }));
    focusSoon(() => top.current?.querySelector<HTMLElement>('select'));
  };
  /** 取り消したあと、同じ生徒・同じ講師のまま、代理予約の欄を開く */
  const rebook = (r: ReservationRow) => (setMoving(null), openBook({ id: r.studentId!, teacherId: r.teacherId }));
  // 日時を移す: 先に新しい予約を入れ、済んだら元の予約の取り消しにつなぐ（空きがなくて、レッスンだけが消えることがないように）
  const [moving, setMoving] = useState<{ from: ReservationRow; booked: boolean } | null>(null);
  const askCancel = (r: ReservationRow, back: boolean) => (setRefund(back), setCancelTarget(r));
  const booked = () => {
    reload();
    if (!moving) return;
    setMoving({ ...moving, booked: true });
    setPanel('none');
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start' }));
  };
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
      if (moving?.from.id === id) setMoving(null);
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
            {r.teacherName}・<LessonName>{r.lessonTypeName}</LessonName>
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
          <span className="num">{withDate && fmtDate(r.startsAt)}{fmtTime(r.startsAt)}</span> {whoOf(r)} <span className="nowrap">取り消し</span>（{CANCELLED[r.cancelKind!] ?? '教室で取り消し'}）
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
  const [view, setView] = useView();
  const grid = wide && view === 'grid';
  // ホームで押した予約（?r=）は、選んだ状態で開いて、その場所まで送る
  const wanted = useRef(params.get('r'));
  const [picked, setPicked] = useState<string | null>(wanted.current);
  const pickUnmarked = (r: ReservationRow | undefined) => {
    if (!r) return;
    setPicked(r.id);
    requestAnimationFrame(() => document.querySelector('.wg-item[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' }));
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
            <Button variant="secondary" onClick={() => setPanel(panel === 'series' ? 'none' : 'series')} aria-expanded={panel === 'series'}>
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
              {moving?.booked && (
                <Warning title={`${whoOf(moving.from)}さんの元の予約が残っています`}>
                  <p className="num">
                    {fmtDate(moving.from.startsAt)}
                    {fmtTimeRange(moving.from.startsAt, moving.from.endsAt)}
                  </p>
                  <div className="row">
                    <Button onClick={() => askCancel(moving.from, true)}>元の予約を取り消す</Button>
                    <button type="button" className="link-btn" onClick={() => setMoving(null)}>
                      残しておく
                    </button>
                  </div>
                </Warning>
              )}
              {panel === 'book' && moving && (
                <p>
                  {whoOf(moving.from)}さんの新しい日時を選んでください。元の予約（{fmtDate(moving.from.startsAt)}
                  {fmtTime(moving.from.startsAt)}）は、そのあとで取り消します。
                </p>
              )}
              {panel === 'book' && <BookPanel key={forStudent.n} initial={forStudent.id} initialTeacher={forStudent.teacherId || teacherId} initialDate={forStudent.date ?? week} initialTime={forStudent.time} types={types} students={students} onDone={booked} onCancel={() => (setMoving(null), setPanel('none'))} />}
              {panel === 'series' && <SeriesPanel initial={forStudent.id} types={types} students={students} onDone={reload} onCancel={() => setPanel('none')} />}
            </>
          )}
        </Loadable>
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
              {!teacherId && !!pendings.data?.firstDate && pendings.data.count > list.filter((r) => r.status === 'pending').length && mondayOf(pendings.data.firstDate) !== week && (
                <p className="week-note">
                  ほかの週に仮予約があります。
                  <button type="button" className="link-btn" onClick={() => setWeek(pendings.data!.firstDate!)}>
                    {fmtDateKey(pendings.data.firstDate)}の週を見る
                  </button>
                </p>
              )}
              {week === thisWeek && !teacherId && !!unmarked.data?.firstDate && (
                <p className="week-note">
                  <button type="button" className="link-btn" onClick={() => setWeek(unmarked.data!.firstDate!)}>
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
                  <WeekGrid days={Array.from({ length: 7 }, (_, i) => addDaysKey(week, i))} list={list} school={school.data?.days} noteOf={noteOf} open={theirs ? teacherOpenHours(theirs, refs.data![1]) : undefined} today={today} manyTeachers={!teacherId && (refs.data?.[0].length ?? 0) > 1} selected={picked} onSelect={(id) => ((inOrder.current = false), setPicked(picked === id ? null : id))} onOpen={(day, time) => (setMoving(null), openBook({ id: '', teacherId: only, date: day, time }))} />
                  <p className="wg-legend">
                    {theirs ? `灰色の時間は、${refs.data![0].find((t) => t.id === only)?.name ?? '講師'}の空き時間の外です。` : '灰色の時間は、教室の受付時間の外です。上で講師を選ぶと、その講師の空き時間に変わります。'}
                  </p>
                  <div className="wg-picked" aria-live="polite">
                    {list.some((r) => r.id === picked) ? (
                      <ul className="list">
                        {list.filter((r) => r.id === picked).map((r) => (
                          <Fragment key={r.id}>{row(r)}</Fragment>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted">空いているところを押すと代理予約、予約を押すと出欠の記録や取り消しができます。</p>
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
          void act.run(r.id, () => api.post(`/reservations/${r.id}/decide`, { approve: true }), '承認しました。生徒に確定のメールを送りました');
        }}
      >
        {approveTarget && (
          <p>
            {whoOf(approveTarget)}さん、{fmtDate(approveTarget.startsAt)}
            {fmtTime(approveTarget.startsAt)}の予約です。承認して、生徒に確定のメールを送ります。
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
            {fmtTime(rejectTarget.startsAt)}の予約です。回数を戻し、生徒にメールでお知らせします。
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
            {cancelTarget.studentId && new Date(cancelTarget.startsAt) > new Date() && moving?.from.id !== cancelTarget.id && (
              <p>
                日時を移すだけなら、取り消す前に新しい日時を予約してください。<br />
                <button type="button" className="link-btn" onClick={() => (setMoving({ from: cancelTarget, booked: false }), setCancelTarget(null), openBook({ id: cancelTarget.studentId!, teacherId: cancelTarget.teacherId }))}>
                  先に新しい日時を予約する
                </button>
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
                  <span className="list-meta">教室の都合や、締切前にご連絡があったとき</span>
                </span>
              </label>
              <label className="choice">
                <input type="radio" name="refund" checked={!refund} onChange={() => setRefund(false)} />
                <span>
                  <span className="list-title">回数を戻さない</span>
                  <span className="list-meta">締切を過ぎてからの連絡のとき</span>
                </span>
              </label>
              </div>
            </fieldset>}
            {new Date(cancelTarget.startsAt) < new Date() && <p>このレッスンの時刻は過ぎています。休んだ記録だけを残すときは、取り消さずに「欠席」を選んでください。</p>}
            {cancelTarget.studentId ? (
              <p>{refund ? '回数を1回戻します。' : '回数は戻りません。'}生徒にメールでお知らせします。</p>
            ) : (
              <p>申し込んだ方に、取り消したことをメールでお知らせします。続けて、体験の画面で日時を決め直してください。</p>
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

/** 表と一覧のどちらで見るか。次に開いたときも同じ見せ方にする */
function useView() {
  const key = 'hanamaru.calendar';
  const [view, setView] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem(key) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const change = (v: 'grid' | 'list') => {
    setView(v);
    try {
      localStorage.setItem(key, v);
    } catch {
      // 覚えられない端末では、いつも表から始める
    }
  };
  return [view, change] as const;
}

/** だれの、いつの予約か（ボタンの読み上げに使う） */
const nameAt = (r: ReservationRow) => `${whoOf(r)}${r.studentId ? 'さん' : ''} ${fmtDate(r.startsAt)}${fmtTime(r.startsAt)}`;
