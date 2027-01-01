import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  Loadable,
  METHOD_LABEL,
  PageHeader,
  Panel,
  STUDENT_STATUS_LABEL,
  Segmented,
  Skeleton,
  Warning,
  dateKey,
  fmtDate,
  fmtDateKey,
  fmtMonth,
  fmtMonthShort,
  fmtTimeRange,
  fmtYen,
  monthKey,
  shiftMonthKey,
  useLoad,
} from '@hanamaru/ui';
import { api } from '../api.js';
import { Flag, None, UnpaidFlag } from '../parts.js';

// ホーム（ダッシュボード。3.10）。今日やることが上に来る順に並べる: 対応が必要なこと、予約、未払い、人数、講師別

interface Dash {
  studentCounts: Record<string, number>;
  reservations: {
    today: Res[];
    week: Res[];
    weekStart: string;
  };
  unpaid: { paymentId: string; studentId: string; studentName: string; month: string; method: string; amount: number; status: string; graceDaysLeft: number }[];
  teacherStats: { month: string; teachers: { teacherId: string; name: string; lessons: number; teacherCancels: number }[] };
  todo: {
    pendingApproval: number;
    pendingReservations: number;
    firstPendingDate: string | null;
    newTrialRequests: number;
    creditShortages: { studentId: string; studentName: string; month: string; shortBy: number }[];
    /** システムの状態の要確認（OP-08） */
    systemAttention: number;
  };
}
interface Res {
  id: string;
  studentId: string | null;
  startsAt: string;
  endsAt: string;
  status: string;
  teacherName: string;
  roomName: string | null;
  studentName: string;
  lessonTypeName: string;
  /** オンラインのレッスン（RS-09） */
  online?: boolean;
}

export function Dashboard() {
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [groupBy, setGroupBy] = useState<'teacher' | 'room'>('teacher');
  const [range, setRange] = useState<'today' | 'week'>('today');
  const { state, reload } = useLoad(() => api.get<Dash>(`/dashboard?month=${month}`), [month]);

  return (
    <div>
      <PageHeader title="ホーム" description={fmtDateKey(dateKey(new Date()))} />
      <Loadable state={state} reload={reload} skeleton={<Skeleton lines={12} />}>
        {(d) => {
          // 猶予を過ぎた未払いは、予約が自動で取り消されて、生徒が予約できなくなっている。いちばん先に知らせる
          const overdue = d.unpaid.filter((u) => u.graceDaysLeft <= 0);
          const todos = [
            overdue.length > 0 && (
              <span key="o">
                <Link to="/payments">猶予を過ぎた未払い・決済失敗 {new Set(overdue.map((u) => u.studentId)).size}人</Link>
                <span className="list-meta">予約できない状態です。入金を確かめてください。</span>
              </span>
            ),
            d.todo.pendingApproval > 0 && <Link key="a" to="/students?pending=1">承認待ちの生徒 {d.todo.pendingApproval}人</Link>,
            d.todo.pendingReservations > 0 && <Link key="r" to={`/calendar?date=${d.todo.firstPendingDate}`}>仮予約 {d.todo.pendingReservations}件</Link>,
            d.todo.newTrialRequests > 0 && <Link key="t" to="/trials">新しい体験の申し込み {d.todo.newTrialRequests}件</Link>,
            ...d.todo.creditShortages.map((s) => (
              <Link key={s.studentId + s.month} to={`/students/${s.studentId}`}>
                {s.studentName}さんの{fmtMonthShort(s.month)}の回数が{s.shortBy}回足りません
              </Link>
            )),
            d.todo.systemAttention > 0 && <Link key="sys" to="/system">システムの要確認 {d.todo.systemAttention}件</Link>,
          ].filter(Boolean);
          const list = range === 'today' ? d.reservations.today : d.reservations.week;
          const groups = new Map<string, Res[]>();
          for (const r of list) {
            const k = groupBy === 'teacher' ? r.teacherName : r.online ? 'オンライン' : (r.roomName ?? '部屋の指定なし');
            groups.set(k, [...(groups.get(k) ?? []), r]);
          }
          return (
            <div className="stack-xl">
              {todos.length > 0 ? (
                <Warning title="対応が必要なこと">
                  <ul className="todo-list">
                    {todos.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                </Warning>
              ) : (
                <p className="all-clear">
                  <IconCheck size={18} />
                  対応が必要なことはありません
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
                          <span>{rs.length}件</span>
                        </h3>
                        <ul className="list">
                          {rs.map((r) => (
                            <li key={r.id} className="list-row">
                              <span className="time-cell num">
                                {range === 'week' && <span className="list-meta">{fmtDate(r.startsAt)}</span>}
                                {fmtTimeRange(r.startsAt, r.endsAt)}
                              </span>
                              <span className="list-row-main">
                                <span className="list-title">
                                  {r.studentId ? <Link to={`/students/${r.studentId}`}>{r.studentName}</Link> : r.studentName} {r.status === 'pending' && <Flag>仮予約</Flag>}
                                </span>
                                <span className="list-meta">
                                  {r.lessonTypeName}
                                  {groupBy === 'room' ? `・${r.teacherName}` : ''}
                                </span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ))
                  )}
                  <p>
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
                        <li key={u.paymentId} className="list-row">
                          <span className="list-row-main">
                            <Link className="list-title" to={`/students/${u.studentId}`}>
                              {u.studentName}
                            </Link>
                            <span className="list-meta">
                              {fmtMonthShort(u.month)}分・{METHOD_LABEL[u.method]}・<span className="num">{fmtYen(u.amount)}</span>
                            </span>
                          </span>
                          <span className="list-end">
                            <UnpaidFlag status={u.status} graceDaysLeft={u.graceDaysLeft} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>

              <div className="dash-cols">
              <Panel
                title={`${fmtMonth(d.teacherStats.month)}の講師別`}
                flush
                actions={
                  <>
                    <button type="button" className="btn btn-icon" onClick={() => setMonth(shiftMonthKey(month, -1))} aria-label="前の月">
                      <IconChevronLeft />
                    </button>
                    <button type="button" className="btn btn-icon" onClick={() => setMonth(shiftMonthKey(month, 1))} aria-label="次の月">
                      <IconChevronRight />
                    </button>
                  </>
                }
              >
                <table className="table rows-sm">
                  <thead>
                    <tr>
                      <th scope="col">講師</th>
                      <th scope="col" className="num">
                        レッスン
                      </th>
                      <th scope="col" className="num">
                        講師の都合で中止
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.teacherStats.teachers.map((t) => (
                      <tr key={t.teacherId} role="row">
                        <td role="cell" data-m="title">{t.name}</td>
                        <td role="cell" data-label="レッスン" className="num">{t.lessons}回</td>
                        <td role="cell" data-label="講師の都合で中止" className="num">{t.teacherCancels}回</td>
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
            </div>
          );
        }}
      </Loadable>
    </div>
  );
}
