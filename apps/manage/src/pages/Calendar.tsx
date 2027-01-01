import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  ConfirmDialog,
  DayCell,
  IconChevronLeft,
  IconChevronRight,
  Loadable,
  PageHeader,
  Panel,
  Segmented,
  Select,
  Skeleton,
  TextField,
  WEEKDAY_LABELS,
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
  weekdayOfKey,
} from '@hanamaru/ui';
import { api, whoOf, type LessonType, type ReservationRow, type Slot, type StudentRow, type Teacher } from '../api.js';
import { Flag, SlotPicker } from '../parts.js';

// 予約カレンダー・代理予約・繰り返し予約（4.1、RS-06、RS-07）

/** 「1月18日」。曜日は日付のマスに出るので省く */
const fmtDay = (key: string) => fmtDateKey(key).replace(/（.*/, '');
const mondayOf = (key: string) => addDaysKey(key, -((weekdayOfKey(key) + 6) % 7));

export function Calendar() {
  const toast = useToast();
  // 見ている週は URL に持つ。生徒の詳細などから戻っても、同じ週が開く
  const [params, setParams] = useSearchParams();
  const asked = params.get('date') ?? '';
  const week = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : dateKey(new Date()));
  const setWeek = (day: string) => setParams({ date: day }, { replace: true });
  const [teacherId, setTeacherId] = useState('');
  const [panel, setPanel] = useState<'none' | 'book' | 'series'>('none');
  const to = addDaysKey(week, 6);
  const refs = useLoad(() => Promise.all([api.get<Teacher[]>('/teachers'), api.get<LessonType[]>('/lesson-types'), api.get<StudentRow[]>('/students?status=active')]), []);
  const { state, reload, data } = useLoad(() => api.get<ReservationRow[]>(`/reservations?from=${week}&to=${to}${teacherId ? `&teacherId=${teacherId}` : ''}`), [week, teacherId]);
  const [cancelTarget, setCancelTarget] = useState<ReservationRow | null>(null);
  const [refund, setRefund] = useState(true);
  const [rejectTarget, setRejectTarget] = useState<ReservationRow | null>(null);
  const today = dateKey(new Date());
  // ほかの週に残っている仮予約（RS-06）
  const pendings = useLoad(() => api.get<{ count: number; firstDate: string | null }>('/reservations/pending'), [data]);

  const act = useAction(async (fn: () => Promise<unknown>, message: string) => {
    try {
      await fn();
      toast(message);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作できませんでした', 'error');
    }
  });

  return (
    <div>
      <PageHeader
        title="予約"
        actions={
          <>
            <Button variant="secondary" onClick={() => setPanel(panel === 'series' ? 'none' : 'series')} aria-expanded={panel === 'series'}>
              繰り返し予約
            </Button>
            <Button variant={panel === 'none' ? 'primary' : 'secondary'} onClick={() => setPanel(panel === 'book' ? 'none' : 'book')} aria-expanded={panel === 'book'}>
              代理予約
            </Button>
          </>
        }
      />
      <div className="stack-lg">
        <Loadable state={refs.state} reload={refs.reload} skeleton={<Skeleton lines={2} />}>
          {([teachers, types, students]) => (
            <>
              {panel === 'book' && <BookPanel types={types} students={students} onDone={() => (setPanel('none'), reload())} onCancel={() => setPanel('none')} />}
              {panel === 'series' && <SeriesPanel types={types} students={students} onDone={() => (setPanel('none'), reload())} onCancel={() => setPanel('none')} />}
              {teachers.length > 1 && (
                <select aria-label="講師で絞り込む" className="select inline" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
                  <option value="">すべての講師</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
        </Loadable>
        <div>
          <div className="week-nav">
            <button type="button" className="btn btn-icon" aria-label="前の週" onClick={() => setWeek(addDaysKey(week, -7))}>
              <IconChevronLeft />
            </button>
            <h2 className="week-nav-label" aria-live="polite">
              {fmtDay(week)}〜{to.slice(0, 7) === week.slice(0, 7) ? `${Number(to.slice(8))}日` : fmtDay(to)}
            </h2>
            <button type="button" className="btn btn-icon" aria-label="次の週" onClick={() => setWeek(addDaysKey(week, 7))}>
              <IconChevronRight />
            </button>
          </div>
          <Loadable state={state} reload={reload} skeleton={<Skeleton lines={10} />}>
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
              <ul className="days">
                {Array.from({ length: 7 }, (_, i) => addDaysKey(week, i)).map((day) => {
                  const rs = list.filter((r) => dateKey(r.startsAt) === day);
                  return (
                    <li key={day} className={['day', day === today ? 'today' : '', rs.length === 0 ? 'none' : ''].join(' ').trim()}>
                      <DayCell at={`${day}T12:00:00+09:00`} month={false} />
                      {rs.length === 0 ? (
                        <p className="day-body">予約なし</p>
                      ) : (
                        <div className="day-body">
                          <ul className="list">
                            {rs.map((r) => (
                              <li key={r.id} className="list-row res-row">
                                <span className="time-cell num">{fmtTimeRange(r.startsAt, r.endsAt)}</span>
                                <span className="list-row-main">
                                  <span className="list-title">
                                    {r.studentId ? <Link to={`/students/${r.studentId}`}>{r.studentName}</Link> : whoOf(r)} {r.status === 'pending' && <Flag>仮予約</Flag>}
                                  </span>
                                  <span className="list-meta">
                                    {r.teacherName}・{r.lessonTypeName}
                                  </span>
                                </span>
                                <span className="res-actions">
                                  {r.status === 'pending' && (
                                    <>
                                      <Button onClick={() => void act.run(() => api.post(`/reservations/${r.id}/decide`, { approve: true }), '承認しました')} disabled={act.pending}>
                                        承認
                                      </Button>
                                      <Button variant="secondary" onClick={() => setRejectTarget(r)}>
                                        却下
                                      </Button>
                                    </>
                                  )}
                                  {r.status === 'confirmed' && new Date(r.startsAt) < new Date() && (
                                    // 出欠はどちらかを選ぶ。選んだ側が濃くなるので、記録したかがここだけで分かる
                                    <Segmented
                                      label={`${whoOf(r)}の出欠`}
                                      value={r.attendance as string}
                                      disabled={act.pending}
                                      options={[['attended', '出席'], ['no_show', '無断欠席']]}
                                      onChange={(v) =>
                                        v !== r.attendance &&
                                        void act.run(() => api.post(`/reservations/${r.id}/attendance`, { attendance: v }), v === 'attended' ? '出席にしました' : '無断欠席にしました（回数は戻りません）')
                                      }
                                    />
                                  )}
                                  {r.status !== 'pending' && (
                                    <button type="button" className="link-btn quiet" onClick={() => (setRefund(new Date() <= new Date(r.cancelDeadline)), setCancelTarget(r))}>
                                      取り消す
                                    </button>
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              </>
            )}
          </Loadable>
        </div>
      </div>
      <ConfirmDialog
        open={!!rejectTarget}
        title="この仮予約を却下しますか"
        confirmLabel="却下する"
        pending={act.pending}
        onCancel={() => setRejectTarget(null)}
        onConfirm={() => {
          const r = rejectTarget!;
          setRejectTarget(null);
          void act.run(() => api.post(`/reservations/${r.id}/decide`, { approve: false }), '却下しました。回数を戻しました');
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
        confirmLabel="取り消す"
        cancelLabel="やめる"
        pending={act.pending}
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => {
          const r = cancelTarget!;
          setCancelTarget(null);
          void act.run(() => api.post(`/reservations/${r.id}/cancel`, { refund }), !r.studentId ? '取り消しました。体験の申し込みは「日時が未定」に戻りました' : refund ? '取り消しました。回数を戻しました' : '取り消しました（回数は戻していません）');
        }}
      >
        {cancelTarget && (
          <div className="stack">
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
                  <dt>締切</dt>
                  <dd>
                    {fmtDateTime(cancelTarget.cancelDeadline)}
                    {new Date() > new Date(cancelTarget.cancelDeadline) && '（過ぎています）'}
                  </dd>
                </div>
              )}
            </dl>
            {cancelTarget.studentId && <div className="choices">
              <label className="choice">
                <input type="radio" name="refund" checked={refund} onChange={() => setRefund(true)} />
                <span>
                  <span className="list-title">回数を戻す</span>
                  <span className="list-meta">教室の都合や、締切前の連絡のとき</span>
                </span>
              </label>
              <label className="choice">
                <input type="radio" name="refund" checked={!refund} onChange={() => setRefund(false)} />
                <span>
                  <span className="list-title">回数を戻さない</span>
                  <span className="list-meta">締切を過ぎてからの連絡のとき</span>
                </span>
              </label>
            </div>}
            {new Date(cancelTarget.startsAt) < new Date() && <p>このレッスンの時刻は過ぎています。休んだ記録だけを残すときは、取り消さずに「無断欠席」を選んでください。</p>}
            <p className="small muted">{cancelTarget.studentId ? '生徒' : '申し込んだ方'}にメールでお知らせします。{cancelTarget.studentId && !refund && 'メールには「ご本人のキャンセル（締切後）」と書かれます。'}{!cancelTarget.studentId && '体験の画面で、日時を決め直せます。'}</p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

function useStudentTeachers(studentId: string) {
  return useLoad(
    () =>
      studentId
        ? api
            .get<{
              teachers: { id: string; name: string }[];
            }>(`/students/${studentId}`)
            .then((d) => d.teachers)
        : Promise.resolve([]),
    [studentId],
  );
}

/** 管理者の代理予約。公開期間より先や締切後でも入れられる（RS-07） */
function BookPanel({ types, students, onDone, onCancel }: { types: LessonType[]; students: StudentRow[]; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [studentId, setStudentId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [date, setDate] = useState(dateKey(new Date()));
  const assigned = useStudentTeachers(studentId);
  const book = useAction(async (s: Slot) => {
    try {
      const r = await api.post<{ warning: string | null }>('/reservations', {
        studentId,
        teacherId,
        lessonTypeId: s.lessonTypeId,
        startsAt: s.startsAt,
      });
      toast(r.warning ? `予約しました（${r.warning}）` : '予約しました', r.warning ? 'error' : 'success');
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : '予約できませんでした', 'error');
    }
  });
  return (
    <Panel
      title="代理予約"
      actions={
        <button type="button" className="link-btn" onClick={onCancel}>
          閉じる
        </button>
      }
    >
      <div className="stack">
        <p className="muted">公開前の日や、締切を過ぎた日時でも予約できます。</p>
        <div className="grid-form">
          <Select label="生徒" value={studentId} onChange={(e) => (setStudentId(e.target.value), setTeacherId(''))}>
            <option value="">選んでください</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select label="担当講師" value={teacherId} onChange={(e) => setTeacherId(e.target.value)} disabled={!studentId}>
            <option value="">選んでください</option>
            {(assigned.data ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <TextField label="日付" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {teacherId && date && (
          <SlotPicker
            key={teacherId + date}
            teacherId={teacherId}
            teacherName={assigned.data?.find((t) => t.id === teacherId)?.name ?? ''}
            date={date}
            types={types}
            only={(x) => !x.forTrial}
            personLabel="生徒"
            personName={students.find((x) => x.id === studentId)?.name ?? ''}
            title="この内容で予約しますか"
            note="回数を1回使い、生徒に確定のメールを送ります。"
            confirmLabel="予約する"
            pending={book.pending}
            onBook={book.run}
          />
        )}
      </div>
    </Panel>
  );
}

/** 毎週の繰り返し予約（RS-07）。各月の回数から使い、足りない月は警告を出す */
function SeriesPanel({ types, students, onDone, onCancel }: { types: LessonType[]; students: StudentRow[]; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({
    studentId: '',
    teacherId: '',
    lessonTypeId: '',
    weekday: String(weekdayOfKey(dateKey(new Date()))),
    startTime: '16:00',
    startDate: dateKey(new Date()),
    endDate: addDaysKey(dateKey(new Date()), 84),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const [confirming, setConfirming] = useState(false);
  // 実際に最初のレッスンになる日（最初の日から数えて、選んだ曜日の最初の日）
  const first = form.startDate ? addDaysKey(form.startDate, (Number(form.weekday) - weekdayOfKey(form.startDate) + 7) % 7) : '';
  const assigned = useStudentTeachers(form.studentId);
  const [result, setResult] = useState<{
    created: unknown[];
    skipped: { date: string; reason: string }[];
    warnings: string[];
  } | null>(null);
  const create = useAction(async () => {
    try {
      const r = await api.post<{
        created: unknown[];
        skipped: { date: string; reason: string }[];
        warnings: string[];
      }>('/series', { ...form, weekday: Number(form.weekday) });
      setConfirming(false);
      setResult(r);
      toast(`${r.created.length}回分を予約しました`);
      if (!r.skipped.length && !r.warnings.length) onDone();
    } catch (e) {
      setConfirming(false);
      toast(e instanceof Error ? e.message : '作れませんでした', 'error');
    }
  });
  return (
    <Panel
      title="毎週の繰り返し予約"
      footer={
        <>
          <Button onClick={() => setConfirming(true)} pending={create.pending} disabled={!form.studentId || !form.teacherId || !form.lessonTypeId || !form.startTime || !first || !form.endDate || first > form.endDate}>
            繰り返し予約を作る
          </Button>
          <Button variant="quiet" onClick={onCancel}>
            やめる
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="muted">各月の回数から使います。回数が足りない月があるときは、お知らせします。</p>
        <div className="grid-form">
          <Select label="生徒" value={form.studentId} onChange={set('studentId')}>
            <option value="">選んでください</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select label="担当講師" value={form.teacherId} onChange={set('teacherId')} disabled={!form.studentId}>
            <option value="">選んでください</option>
            {(assigned.data ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <Select label="レッスンの種類" value={form.lessonTypeId} onChange={set('lessonTypeId')}>
            <option value="">選んでください</option>
            {types.filter((t) => t.active).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <Select label="曜日" value={form.weekday} onChange={set('weekday')}>
            {WEEKDAY_LABELS.map((w, i) => (
              <option key={i} value={i}>
                {w}曜日
              </option>
            ))}
          </Select>
          <TextField label="開始時刻" type="time" step={900} value={form.startTime} onChange={set('startTime')} />
          <TextField label="最初の日" type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value, weekday: e.target.value ? String(weekdayOfKey(e.target.value)) : f.weekday }))} />
          <TextField label="最後の日" type="date" value={form.endDate} onChange={set('endDate')} />
        </div>
        <ConfirmDialog open={confirming} title="この内容で繰り返し予約を作りますか" confirmLabel="繰り返し予約を作る" cancelLabel="戻る" pending={create.pending} onCancel={() => setConfirming(false)} onConfirm={() => void create.run()}>
          <div className="stack">
            <dl className="summary">
              <div>
                <dt>生徒</dt>
                <dd>{students.find((s) => s.id === form.studentId)?.name}</dd>
              </div>
              <div>
                <dt>講師</dt>
                <dd>{assigned.data?.find((t) => t.id === form.teacherId)?.name}</dd>
              </div>
              <div>
                <dt>レッスン</dt>
                <dd>{types.find((t) => t.id === form.lessonTypeId)?.name}</dd>
              </div>
              <div>
                <dt>日時</dt>
                <dd>
                  毎週{WEEKDAY_LABELS[Number(form.weekday)]}曜日 {form.startTime}から
                </dd>
              </div>
              <div>
                <dt>期間</dt>
                <dd>
                  {first && fmtDateKey(first)}から{form.endDate && fmtDateKey(form.endDate)}まで
                </dd>
              </div>
            </dl>
            <p>生徒にメールは送りません。あとで取り消すときは1件ずつで、そのたびに生徒へメールが届きます。</p>
          </div>
        </ConfirmDialog>
        {result && (result.warnings.length > 0 || result.skipped.length > 0) && (
          <Warning title="確認してください">
            <ul className="todo-list">
              {result.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
              {result.skipped.map((s) => (
                <li key={s.date}>
                  {fmtDateKey(s.date)}は予約できませんでした（{s.reason}）
                </li>
              ))}
            </ul>
          </Warning>
        )}
      </div>
    </Panel>
  );
}
