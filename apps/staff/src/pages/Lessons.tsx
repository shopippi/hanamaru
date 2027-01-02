import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DayCell, DayPanel, LessonName, Loadable, Skeleton, Stepper, addDaysKey, dateKey, focusSoon, fmtDate, fmtDayRange, fmtTimeRange, todayLine, useLoad, weekdayOfKey } from '@hanamaru/ui';
import { api, type Lesson } from '../api.js';

// 担当レッスン一覧（4.1）。1週間を7日とも並べ、終わったレッスンの記録をここから書く（SR-04）

const mondayOf = (key: string) => addDaysKey(key, -((weekdayOfKey(key) + 6) % 7));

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
const needsRecord = (l: Lesson, now: Date) => !!l.studentId && !l.cancelKind && l.status !== 'pending' && !l.hasRecord && l.attendance !== 'no_show' && new Date(l.endsAt) <= now;

/** 記録への入り口。「書く」はボタン、済んだものと欠席（書かなくてもよい）は文字にする */
function RecordLink({ lesson, week }: { lesson: Lesson; week: string }) {
  const now = new Date();
  // まだ始まっていないレッスンには出さない
  if (!lesson.hasRecord && new Date(lesson.startsAt) > now) return null;
  return (
    <Link className={lesson.hasRecord || lesson.attendance === 'no_show' ? 'link-btn' : 'btn btn-secondary'} to={`/lessons/${lesson.id}/record`} state={{ week }}>
      {lesson.hasRecord ? '記録を見る' : '記録を書く'}
      <span className="visually-hidden">
        （{lesson.studentName}さん {fmtDate(lesson.startsAt)}）
      </span>
    </Link>
  );
}

/** 体験の人は、名前だけでは生徒と見分けられないので、そう書く */
const whoOf = (l: Lesson) => (l.studentId ? (l.studentName ?? '') : `体験: ${l.trialName ?? ''}`);

export function Lessons() {
  const today = dateKey(new Date());
  const thisWeek = mondayOf(today);
  // 見ている週は URL に持つ。記録を書いて戻っても、同じ週が開く
  const [params, setParams] = useSearchParams();
  const asked = params.get('week') ?? '';
  const week = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? mondayOf(asked) : thisWeek;
  const setWeek = (w: string) => setParams(w === thisWeek ? {} : { week: w }, { replace: true });
  const to = addDaysKey(week, 6);
  const { state, reload, data } = useLoad(() => api.get<Lesson[]>(`/lessons?from=${week}&to=${to}`), [week], { fresh: true });
  const todays = useLoad(() => api.get<Lesson[]>(`/lessons?from=${today}&to=${today}`), [today], { fresh: true });
  const live = (todays.data ?? []).filter((l) => !l.cancelKind);
  // 先週までの4週間に、書き忘れた記録がないか
  const earlier = useLoad(() => api.get<Lesson[]>(`/lessons?from=${addDaysKey(thisWeek, -28)}&to=${addDaysKey(thisWeek, -1)}`), [thisWeek], { fresh: true });
  const missed = (earlier.data ?? []).filter((l) => needsRecord(l, new Date()));
  // 今週の、記録が済んだ過ぎた日は畳む（今日から見えるように）
  const [showPast, setShowPast] = useState(false);
  const days = useRef<HTMLUListElement>(null);
  const now = new Date();
  const folded =
    week === thisWeek && !showPast && data
      ? Array.from({ length: 7 }, (_, i) => addDaysKey(week, i)).filter((d) => d < today && !data.some((l) => dateKey(l.startsAt) === d && needsRecord(l, now)))
      : [];

  return (
    <div className="stack">
      <DayPanel label="担当レッスン" items={live.map((l) => ({ startsAt: l.startsAt, endsAt: l.endsAt, name: whoOf(l), pending: l.status === 'pending' }))}>{todays.data ? todayLine('レッスン', live.map((l) => ({ startsAt: l.startsAt, who: l.studentId ? `${l.studentName}さん` : `体験の${l.trialName ?? ''}さん` }))) : '\u00a0'}</DayPanel>
      <div>
        <Stepper label={fmtDayRange(week, to)} prev="前の週" next="次の週" onPrev={() => setWeek(addDaysKey(week, -7))} onNext={() => setWeek(addDaysKey(week, 7))} />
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
            {week === thisWeek && missed.length > 0 && (
              <p className="week-note">
                <button type="button" className="link-btn" onClick={() => setWeek(mondayOf(dateKey(missed[0]!.startsAt)))}>
                  先週までの記録がまだのレッスン {missed.length}件
                </button>
              </p>
            )}
            {folded.length > 0 && (
              <p className="week-note">
                <button type="button" className="link-btn quiet" onClick={() => (setShowPast(true), focusSoon(() => days.current?.querySelector<HTMLElement>('a, button')))}>
                  終わった日を見る（{folded.length}日）
                </button>
              </p>
            )}
            <ul className="days" ref={days}>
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
                          {ls.map((l) => l.cancelKind ? (
                            // 朝に見た予定と違うときに、見まちがいではないと分かるように残す
                            <li key={l.id} className="list-row res-row cancelled">
                              <span className="time-cell num">{fmtTimeRange(l.startsAt, l.endsAt)}</span>
                              <span className="list-row-main">
                                <span>{whoOf(l)}</span>
                                <span className="list-meta">{l.cancelKind === 'rescheduled' ? '別の日時に変更' : '取り消し'}</span>
                              </span>
                            </li>
                          ) : (
                            <li key={l.id} className="list-row res-row">
                              <span className="time-cell num">{fmtTimeRange(l.startsAt, l.endsAt)}</span>
                              <span className="list-row-main">
                                <span className="list-title">
                                  {l.studentId ? <Link to={`/students/${l.studentId}`}>{l.studentName}</Link> : `体験: ${l.trialName ?? ''}`}
                                  {l.status === 'pending' && ' '}
                                  {l.status === 'pending' && <span className="badge-strong">仮予約</span>}
                                  {l.attendance === 'no_show' && ' '}
                                  {l.attendance === 'no_show' && <span className="badge-strong">欠席</span>}
                                </span>
                                <span className="list-meta">
                                  <LessonName>{l.lessonTypeName}</LessonName>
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
