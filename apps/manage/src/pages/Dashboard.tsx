import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  LessonLine,
  LessonName,
  ColumnsSkeleton,
  IconAlert,
  IconCheck,
  IconChevronRight,
  Loadable,
  METHOD_LABEL,
  Panel,
  STUDENT_STATUS_LABEL,
  Segmented,
  Skeleton,
  Stepper,
  DayPanel,
  dateKey,
  fmtDate,
  fmtMonth,
  fmtMonthShort,
  fmtTime,
  fmtTimeRange,
  fmtYen,
  monthKey,
  shiftMonthKey,
  todayLine,
  useLoad,
} from '@hanamaru/ui';
import { api, cancelReason } from '../api.js';
import { AttendanceToggle, Flag, None, UnpaidFlag } from '../parts.js';

// ホーム（ダッシュボード。3.10）。今日やることが上に来る順に並べる: 対応が必要なこと、予約、未払い、人数、講師別

interface Dash {
  studentCounts: Record<string, number>;
  reservations: {
    today: Res[];
    week: Res[];
    weekStart: string;
    /** 今日のレッスンのうち、取り消されたもの */
    cancelledToday: Res[];
  };
  unpaid: { paymentId: string; studentId: string; studentName: string; month: string; method: string; amount: number; status: string; graceDaysLeft: number }[];
  teacherStats: { month: string; teachers: { teacherId: string; name: string; lessons: number; done: number; teacherCancels: number }[] };
  todo: {
    pendingApproval: number;
    pendingReservations: number;
    firstPendingDate: string | null;
    firstPendingId: string | null;
    newTrialRequests: number;
    /** 日時が過ぎたのに「実施済み」にしていない体験 */
    finishedTrials: number;
    finishedTrialId: string | null;
    /** 昨日までの、出欠が未入力の予約 */
    unmarked: number;
    firstUnmarkedDate: string | null;
    firstUnmarkedId: string | null;
    /** 予約を公開しているのに、受付日を決めていない月（AV-06） */
    monthWithoutHours: string | null;
    /** 期限を過ぎた、単発の請求の未払い（PY-17） */
    overdueCharges: number;
    creditShortages: { studentId: string; studentName: string; month: string; shortBy: number }[];
    /** システムの状態の要確認（OP-08） */
    systemAttention: number;
  };
}
interface Res {
  id: string;
  studentId: string | null;
  trialRequestId: string | null;
  attendance: 'scheduled' | 'attended' | 'no_show';
  startsAt: string;
  endsAt: string;
  status: string;
  teacherName: string;
  roomName: string | null;
  studentName: string;
  phone: string | null;
  lessonTypeName: string;
  /** オンラインのレッスン（RS-09） */
  online?: boolean;
  cancelKind?: string | null;
  cancelledByAdmin?: boolean;
}

/** 対応が必要なことの1行。行のどこを押しても、その画面が開く */
interface Todo {
  key: string;
  to: string;
  label: string;
  count: string;
  note?: string;
  urgent?: boolean;
}

/** 始まる少し前から終わりまで、出欠が付いていない予約。来ていないときに、その場で電話できるようにする */
const CALL_BEFORE_MS = 30 * 60_000;
const aroundStart = (r: Res) => {
  const now = Date.now();
  return r.status === 'confirmed' && r.attendance === 'scheduled' && now > new Date(r.startsAt).getTime() - CALL_BEFORE_MS && now < new Date(r.endsAt).getTime();
};

export function Dashboard() {
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [groupBy, setGroupBy] = useState<'teacher' | 'room'>('teacher');
  const [range, setRange] = useState<'today' | 'week'>('today');
  const { state, reload, data } = useLoad(() => api.get<Dash>(`/dashboard?month=${month}`), [month], { fresh: true });

  return (
    <div>
      <DayPanel label="ホーム" items={data?.reservations.today.map((r) => ({ startsAt: r.startsAt, endsAt: r.endsAt, name: r.studentName, pending: r.status === 'pending' }))}>{data ? todayLine('予約', data.reservations.today.map((r) => ({ startsAt: r.startsAt, who: `${r.studentName}${r.studentId ? 'さん' : ''}` }))) : '\u00a0'}</DayPanel>
      <Loadable state={state} reload={reload} skeleton={<ColumnsSkeleton head={<Skeleton lines={2} />} />}>
        {(d) => {
          // 猶予を過ぎた未払いは、予約が自動で取り消されて、生徒が予約できなくなっている。いちばん先に知らせる
          const overdue = d.unpaid.filter((u) => u.graceDaysLeft <= 0);
          const rows: (Todo | false)[] = [
            overdue.length > 0 && {
              key: 'o',
              to: `/payments?month=${overdue.map((u) => u.month).sort()[0]}&unpaid=1`,
              label: '猶予を過ぎた未払い・決済失敗',
              count: `${new Set(overdue.map((u) => u.studentId)).size}人`,
              note: '予約が止まっています。',
              urgent: true,
            },
            !!d.todo.monthWithoutHours && {
              key: 'h',
              to: `/school-hours?month=${d.todo.monthWithoutHours}`,
              label: `${fmtMonthShort(d.todo.monthWithoutHours)}の受付日がまだ決まっていません`,
              count: '',
              note: '決めるまで、対面の予約は受け付けません。',
              urgent: true,
            },
            d.todo.pendingApproval > 0 && { key: 'a', to: '/students?pending=1', label: '承認待ちの生徒', count: `${d.todo.pendingApproval}人` },
            d.todo.pendingReservations > 0 && { key: 'r', to: `/calendar?date=${d.todo.firstPendingDate}&r=${d.todo.firstPendingId}`, label: '仮予約', count: `${d.todo.pendingReservations}件` },
            d.todo.newTrialRequests > 0 && { key: 't', to: '/trials', label: '新しい体験の申し込み', count: `${d.todo.newTrialRequests}件` },
            d.todo.finishedTrials > 0 && { key: 'f', to: d.todo.finishedTrials === 1 ? `/trials#t-${d.todo.finishedTrialId}` : '/trials', label: '終わった体験', count: `${d.todo.finishedTrials}件`, note: '「実施済み」にしてください。' },
            d.todo.unmarked > 0 && { key: 'm', to: `/calendar?date=${d.todo.firstUnmarkedDate}&r=${d.todo.firstUnmarkedId}`, label: '出欠が未入力の予約', count: `${d.todo.unmarked}件` },
            d.todo.overdueCharges > 0 && { key: 'c', to: '/charges', label: '期限を過ぎた単発の請求', count: `${d.todo.overdueCharges}人` },
            ...d.todo.creditShortages.map((s) => ({
              key: s.studentId + s.month,
              to: `/students/${s.studentId}`,
              label: `${s.studentName}さんの${fmtMonthShort(s.month)}の回数不足`,
              count: `${s.shortBy}回`,
            })),
            d.todo.systemAttention > 0 && { key: 'sys', to: '/system', label: 'システムの確認', count: `${d.todo.systemAttention}件` },
          ];
          const todos = rows.filter((t): t is Todo => !!t);
          // 今日は、取り消された枠も時刻の順に並べる。どこが空いたかを、朝いちばんに知るため
          const list = range === 'today' ? [...d.reservations.today, ...d.reservations.cancelledToday].sort((a, b) => a.startsAt.localeCompare(b.startsAt)) : d.reservations.week;
          const groups = new Map<string, Res[]>();
          for (const r of list) {
            const k = groupBy === 'teacher' ? r.teacherName : r.online ? 'オンライン' : (r.roomName ?? '部屋の指定なし');
            groups.set(k, [...(groups.get(k) ?? []), r]);
          }
          return (
            <div className="stack-xl">
              {todos.length > 0 ? (
                <Panel title="対応が必要なこと" flush>
                  <ul className="list todo-rows">
                    {todos.map((t) => (
                      <li key={t.key}>
                        <Link className="todo-row" to={t.to}>
                          <span className="todo-label">
                            {t.urgent && <IconAlert size={18} />}
                            <span>
                              {t.label}
                              {t.note && <span className="list-meta">{t.note}</span>}
                            </span>
                          </span>
                          {t.count && <strong className="num todo-count">{t.count}</strong>}
                          <IconChevronRight size={18} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Panel>
              ) : (
                <p className="all-clear">
                  <IconCheck size={18} />
                  対応が必要なことはありません。
                </p>
              )}

              <div className="dash-cols">
                <Panel
                  title="予約"
                  flush
                  actions={
                    <>
                      <Segmented label="期間" value={range} options={[['today', '今日'], ['week', '今週']] as const} onChange={setRange} />
                      <Segmented label="まとめ方" value={groupBy} options={[['teacher', '講師別'], ['room', '部屋別']] as const} onChange={setGroupBy} />
                    </>
                  }
                >
                  {list.length === 0 ? (
                    <None>{range === 'today' ? '今日の予約はありません' : '今週の予約はありません'}</None>
                  ) : (
                    [...groups].map(([name, rs]) => (
                      <section key={name} className="group">
                        <h3 className="group-title">
                          {name}
                          <span>{rs.filter((r) => !r.cancelKind).length}件</span>
                        </h3>
                        <ul className="list">
                          {rs.map((r) =>
                            r.cancelKind ? (
                              <li key={r.id} className="list-row res-row cancelled">
                                <span className="time-cell num">{fmtTimeRange(r.startsAt, r.endsAt)}</span>
                                <span className="list-row-main">
                                  <span>{r.studentName}</span>
                                  <span className="list-meta">取り消し（{cancelReason(r)}）</span>
                                </span>
                              </li>
                            ) : (
                            <li key={r.id} className="list-row res-row">
                              <span className="time-cell num">
                                {range === 'week' && <span className="list-meta">{fmtDate(r.startsAt)}</span>}
                                <Link to={`/calendar?date=${dateKey(r.startsAt)}&r=${r.id}`} aria-label={`${fmtTimeRange(r.startsAt, r.endsAt)} ${r.studentName}の予約を開く`}>
                                  {fmtTimeRange(r.startsAt, r.endsAt)}
                                </Link>
                              </span>
                              <span className="list-row-main">
                                <span className="list-title">
                                  {r.studentId ? <Link to={`/students/${r.studentId}`}>{r.studentName}</Link> : r.trialRequestId ? <Link to={`/trials#t-${r.trialRequestId}`}>{r.studentName}</Link> : r.studentName} {r.status === 'pending' && <Flag>仮予約</Flag>}
                                </span>
                                <span className="list-meta">
                                  {groupBy === 'room' ? <LessonLine teacher={r.teacherName} lesson={r.lessonTypeName} /> : <LessonName>{r.lessonTypeName}</LessonName>}
                                </span>
                                {r.phone && aroundStart(r) && (
                                  <span className="list-meta">
                                    電話 <a href={`tel:${r.phone}`}>{r.phone}</a>
                                  </span>
                                )}
                              </span>
                              {r.status === 'confirmed' && new Date(r.startsAt) < new Date() && (
                                <span className="res-actions">
                                  <AttendanceToggle id={r.id} who={r.studentName} value={r.attendance} onDone={reload} />
                                </span>
                              )}
                            </li>
                            ),
                          )}
                        </ul>
                      </section>
                    ))
                  )}
                  <p className="row">
                    <Link className="link-btn" to="/calendar">
                      予約の画面で開く
                    </Link>
                  </p>
                </Panel>

                <Panel title="未払い・決済失敗" flush>
                  {d.unpaid.length === 0 ? (
                    <None>未払いの生徒はいません</None>
                  ) : (
                    <ul className="list">
                      {d.unpaid.map((u) => (
                        <li key={u.paymentId} className="pay-row">
                          <Link className="list-title" to={`/students/${u.studentId}`}>
                            {u.studentName}
                          </Link>
                          <strong className="num">{fmtYen(u.amount)}</strong>
                          <span className="list-meta">
                            {fmtMonthShort(u.month)}分・{METHOD_LABEL[u.method]}
                          </span>
                          <UnpaidFlag status={u.status} graceDaysLeft={u.graceDaysLeft} />
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>

              <Panel title="講師別のレッスン数" flush>
                <Stepper as="h3" label={fmtMonth(d.teacherStats.month)} prev="前の月" next="次の月" onPrev={() => setMonth(shiftMonthKey(month, -1))} onNext={() => setMonth(shiftMonthKey(month, 1))} />
                <table role="table" className="table rows-sm few stats">
                  <thead role="rowgroup">
                    <tr role="row">
                      <th role="columnheader" scope="col">講師</th>
                      <th role="columnheader" scope="col" className="num">
                        レッスン
                      </th>
                      <th role="columnheader" scope="col" className="num">
                        講師の都合でお休み
                      </th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {d.teacherStats.teachers.map((t) => (
                      <tr key={t.teacherId} role="row">
                        <td role="cell" data-m="title">{t.name}</td>
                        <td role="cell" data-label="レッスン" className="num">
                          {t.lessons}回{t.done < t.lessons && <span className="list-meta">うち終了 {t.done}回</span>}
                        </td>
                        <td role="cell" data-label="講師の都合でお休み" className="num">{t.teacherCancels}回</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
              <Panel title="生徒の人数" flush>
                <div className="count-row">
                  {Object.entries(STUDENT_STATUS_LABEL).map(([k, label]) => (
                    <Link key={k} to={`/students?status=${k}`}>
                      <span>{label}</span>
                      <strong className="num">{d.studentCounts[k] ?? 0}人</strong>
                    </Link>
                  ))}
                </div>
              </Panel>
            </div>
          );
        }}
      </Loadable>
    </div>
  );
}
