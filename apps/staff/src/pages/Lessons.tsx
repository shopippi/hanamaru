import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DayCell, IconChevronLeft, IconChevronRight, Loadable, Skeleton, addDaysKey, dateKey, fmtDateKey, fmtTimeRange, useLoad, weekdayOfKey } from '@hanamaru/ui';
import { api, type Lesson } from '../api.js';

// 担当レッスン一覧（4.1）。1週間を7日とも並べ、終わったレッスンの記録をここから書く（SR-04）

const mondayOf = (key: string) => addDaysKey(key, -((weekdayOfKey(key) + 6) % 7));
/** 「1月18日」。曜日は日付のマスに出るので省く */
const fmtDay = (key: string) => fmtDateKey(key).replace(/（.*/, '');

function WeekSkeleton() {
  return (
    <div className="days" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <div key={i} className="day">
          <div className="day-cell" style={{ minHeight: 72 }} />
          <div className="day-body">
            <Skeleton lines={2} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** 終わったのに、まだ記録がないレッスン */
const needsRecord = (l: Lesson, now: Date) => !!l.studentId && l.status !== 'pending' && !l.hasRecord && l.attendance !== 'no_show' && new Date(l.endsAt) <= now;

/** 記録への入り口。終わってまだ書いていないレッスンだけを、目立つボタンにする */
function RecordLink({ lesson, week }: { lesson: Lesson; week: string }) {
  const now = new Date();
  // 欠席のレッスンは、書かなくてよい（書くことはできる）
  const waiting = needsRecord(lesson, now);
  // まだ始まっていないレッスンには出さない
  if (!lesson.hasRecord && new Date(lesson.startsAt) > now) return null;
  return (
    <Link className={waiting ? 'btn btn-secondary' : 'link-btn'} to={`/lessons/${lesson.id}/record`} state={{ week }}>
      {lesson.hasRecord ? '記録を見る・直す' : '記録を書く'}
      <span className="visually-hidden">（{lesson.studentName}）</span>
    </Link>
  );
}

export function Lessons() {
  const today = dateKey(new Date());
  const thisWeek = mondayOf(today);
  // 見ている週は URL に持つ。記録を書いて戻っても、同じ週が開く
  const [params, setParams] = useSearchParams();
  const asked = params.get('week') ?? '';
  const week = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? mondayOf(asked) : thisWeek;
  const setWeek = (w: string) => setParams(w === thisWeek ? {} : { week: w }, { replace: true });
  const to = addDaysKey(week, 6);
  const { state, reload, data } = useLoad(() => api.get<Lesson[]>(`/lessons?from=${week}&to=${to}`), [week]);
  // 今週の、記録が済んだ過ぎた日は畳む（今日から見えるように）
  const [showPast, setShowPast] = useState(false);
  const now = new Date();
  const folded =
    week === thisWeek && !showPast && data
      ? Array.from({ length: 7 }, (_, i) => addDaysKey(week, i)).filter((d) => d < today && !data.some((l) => dateKey(l.startsAt) === d && needsRecord(l, now)))
      : [];

  return (
    <div className="stack">
      <h1>担当レッスン</h1>
      <div>
        <div className="week-nav">
          <button type="button" className="btn btn-icon" onClick={() => setWeek(addDaysKey(week, -7))} aria-label="前の週">
            <IconChevronLeft />
          </button>
          <h2 className="week-nav-label" aria-live="polite">
            {fmtDay(week)}〜{to.slice(0, 7) === week.slice(0, 7) ? `${Number(to.slice(8))}日` : fmtDay(to)}
          </h2>
          <button type="button" className="btn btn-icon" onClick={() => setWeek(addDaysKey(week, 7))} aria-label="次の週">
            <IconChevronRight />
          </button>
        </div>
        {week !== thisWeek && (
          <p className="week-note center">
            <button type="button" className="link-btn" onClick={() => setWeek(thisWeek)}>
              今週へ戻る
            </button>
          </p>
        )}
        <Loadable state={state} reload={reload} skeleton={<WeekSkeleton />}>
          {(lessons) => (
            <>
            {folded.length > 0 && (
              <p className="week-note">
                <button type="button" className="link-btn quiet" onClick={() => setShowPast(true)}>
                  終わった日を見る（{folded.length}日）
                </button>
              </p>
            )}
            <ul className="days">
              {Array.from({ length: 7 }, (_, i) => addDaysKey(week, i)).filter((d) => !folded.includes(d)).map((day) => {
                const ls = lessons.filter((l) => dateKey(l.startsAt) === day);
                return (
                  <li key={day} className={['day', day === today ? 'today' : '', ls.length === 0 ? 'none' : ''].join(' ').trim()}>
                    <DayCell at={`${day}T12:00:00+09:00`} month={false} />
                    {ls.length === 0 ? (
                      <p className="day-body">レッスンなし</p>
                    ) : (
                      <div className="day-body">
                        <ul className="list">
                          {ls.map((l) => (
                            <li key={l.id} className="list-row res-row">
                              <span className="time-cell num">{fmtTimeRange(l.startsAt, l.endsAt)}</span>
                              <span className="list-row-main">
                                <span className="list-title">
                                  {l.studentId ? <Link to={`/students/${l.studentId}`}>{l.studentName}</Link> : `体験: ${l.trialName ?? ''}`}
                                  {l.status === 'pending' && ' '}
                                  {l.status === 'pending' && <span className="badge-strong">仮予約</span>}
                                </span>
                                <span className="list-meta">
                                  {l.lessonTypeName}
                                  {l.attendance === 'no_show' && '・欠席'}
                                </span>
                              </span>
                              {l.studentId && l.status !== 'pending' && (
                                <span className="res-actions">
                                  <RecordLink lesson={l} week={week} />
                                </span>
                              )}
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
  );
}
