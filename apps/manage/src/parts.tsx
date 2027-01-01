import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog, DayCell, IconChevronLeft, IconChevronRight, Loadable, PageHeader, Skeleton, TextField, Warning, addDaysKey, dateKey, fmtDate, fmtDateKey, fmtMonthShort, fmtTime, fmtTimeRange, monthKey, useLoad } from '@hanamaru/ui';
import { api, type LessonType, type Slot } from './api.js';

// 管理の画面だけで使う小さな部品

/** 1つ上の一覧へ戻るリンク（PageHeader の back に渡す） */
export const backTo = (to: string, label: string): NonNullable<Parameters<typeof PageHeader>[0]['back']> => ({
  to,
  label,
  as: ({ to: href, className, children }) => (
    <Link to={href} className={className}>
      {children}
    </Link>
  ),
});

/** 表や一覧の代わりに出す、1行だけの「ありません」。パネルの中で使う */
export const None = ({ children }: { children: ReactNode }) => <p className="none-yet">{children}</p>;

/** 人が気づくべき状態の札。ふつうの状態（在籍中・入金済みなど）は文字だけにする */
export const Flag = ({ children }: { children: ReactNode }) => <span className="badge-strong">{children}</span>;

/** 人が気づくべき状態のうち、いちばん急ぐもの（猶予を過ぎた未払いなど） */
export const UrgentFlag = ({ children }: { children: ReactNode }) => <span className="badge-strong urgent">{children}</span>;

/** 未払い・決済失敗の札と、残りの猶予。猶予を過ぎたものは濃い札にする。予約が自動で取り消されるため */
export function UnpaidFlag({ status, graceDaysLeft }: { status: string; graceDaysLeft: number | null }) {
  const text = status === 'failed' ? '決済失敗' : '未払い';
  const over = graceDaysLeft !== null && graceDaysLeft <= 0;
  return (
    <>
      {over ? <UrgentFlag>{text}</UrgentFlag> : <Flag>{text}</Flag>}{' '}
      {graceDaysLeft !== null && (over ? <span className="overdue nowrap">猶予を過ぎています</span> : <span className="nowrap">猶予あと{graceDaysLeft}日</span>)}
    </>
  );
}

const shortDay = (key: string) => fmtDateKey(key).replace(/（.*/, '');

/**
 * 講師の1週間の空きから時刻を選ぶ（代理予約・体験）。1日ずつ日付を変えなくても、近い空きが分かる。
 * 押しただけでは決まらず、内容を確かめてから予約する（UI-15）。講師を変えたら key で作り直す
 */
export function SlotPicker({
  teacherId,
  teacherName,
  types,
  only,
  personLabel,
  personName,
  title,
  note,
  credits,
  confirmLabel,
  pending,
  onBook,
}: {
  teacherId: string;
  teacherName: string;
  types: LessonType[];
  only?: (s: Slot) => boolean;
  personLabel: string;
  personName: string;
  title: string;
  note: string;
  /** その月の残り回数。代理予約で、予約のあとに何回になるかを出す */
  credits?: (month: string) => number;
  confirmLabel: string;
  pending: boolean;
  onBook: (s: Slot) => Promise<unknown>;
}) {
  const today = dateKey(new Date());
  const [from, setFrom] = useState(today);
  const to = addDaysKey(from, 6);
  const { state, reload } = useLoad(() => api.get<Slot[]>(`/slots?teacherId=${teacherId}&from=${from}&to=${to}`), [from]);
  const [pick, setPick] = useState<Slot | null>(null);
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? '';
  const left = pick && credits ? credits(monthKey(pick.startsAt)) : null;
  return (
    <div className="stack-sm">
      <div className="field-date">
      <TextField label="日付" type="date" value={from} hint="この日から7日間の空きが出ます" onChange={(e) => e.target.value && setFrom(e.target.value)} />
      </div>
      <div>
        <div className="week-nav">
          <button type="button" className="btn btn-icon" aria-label="前の7日間" disabled={from <= today} onClick={() => setFrom(addDaysKey(from, -7) < today ? today : addDaysKey(from, -7))}>
            <IconChevronLeft />
          </button>
          <h3 className="week-nav-label" aria-live="polite">
            {shortDay(from)}〜{to.slice(0, 7) === from.slice(0, 7) ? `${Number(to.slice(8))}日` : shortDay(to)}
          </h3>
          <button type="button" className="btn btn-icon" aria-label="次の7日間" onClick={() => setFrom(addDaysKey(from, 7))}>
            <IconChevronRight />
          </button>
        </div>
        <Loadable state={state} reload={reload} skeleton={<Skeleton lines={6} />}>
          {(slots) => {
            const open = slots.filter((s) => s.booked < s.capacity && (only?.(s) ?? true));
            const days = [...new Set(open.map((s) => dateKey(s.startsAt)))].sort();
            if (days.length === 0) return <p className="none-yet">この7日間に空きはありません。次の7日間を見るか、講師の空き時間を足してください。</p>;
            return (
              <ul className="days">
                {days.map((day) => {
                  const list = open.filter((s) => dateKey(s.startsAt) === day);
                  return (
                    <li key={day} className={day === today ? 'day today' : 'day'}>
                      <DayCell at={`${day}T12:00:00+09:00`} month={false} />
                      <div className="day-body stack-sm">
                        {[...new Set(list.map((s) => s.lessonTypeId))].map((id) => (
                          <div key={id}>
                            <p className="list-meta">{typeName(id)}</p>
                            <div className="slot-buttons">
                              {list
                                .filter((s) => s.lessonTypeId === id)
                                .map((s) => (
                                  <button key={s.startsAt} type="button" className="slot" aria-label={`${fmtDate(s.startsAt)}${fmtTime(s.startsAt)} ${typeName(id)}`} onClick={() => setPick(s)}>
                                    {fmtTime(s.startsAt)}
                                  </button>
                                ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            );
          }}
        </Loadable>
      </div>
      <ConfirmDialog
        open={!!pick}
        title={title}
        confirmLabel={confirmLabel}
        pending={pending}
        onCancel={() => setPick(null)}
        onConfirm={() => pick && void onBook(pick).then(() => (setPick(null), reload()))}
      >
        {pick && (
          <div className="stack">
            {left !== null && left <= 0 && (
              <Warning title={`${fmtMonthShort(monthKey(pick.startsAt))}の回数が足りません`}>予約はできますが、残りが{left - 1}回になります。あとで生徒の画面から回数を足してください。</Warning>
            )}
            <dl className="summary">
              <div>
                <dt>{personLabel}</dt>
                <dd>{personName}</dd>
              </div>
              <div>
                <dt>日時</dt>
                <dd className="num">
                  <span className="nowrap">{fmtDate(pick.startsAt)}</span>
                  <span className="nowrap">{fmtTimeRange(pick.startsAt, pick.endsAt)}</span>
                </dd>
              </div>
              <div>
                <dt>講師</dt>
                <dd>{teacherName}</dd>
              </div>
              <div>
                <dt>レッスン</dt>
                <dd>{typeName(pick.lessonTypeId)}</dd>
              </div>
              {left !== null && (
                <div>
                  <dt>{fmtMonthShort(monthKey(pick.startsAt))}の残り</dt>
                  <dd className="num">
                    {left}回 → {left - 1}回
                  </dd>
                </div>
              )}
            </dl>
            <p>{note}</p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** お知らせの届き先（NT-02）。保護者のつもりで本人のアドレスを入れると、保護者に届かなくなる */
export const STUDENT_EMAIL_HINT = '入れると、お知らせはこのアドレスだけに届きます。保護者に送るときは、空のままにしてください';
