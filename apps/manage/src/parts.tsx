import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog, DayCell, Loadable, PageHeader, Select, Skeleton, Stepper, TextField, Warning, addDaysKey, dateKey, fmtDate, fmtDateKey, fmtDayRange, fmtMonth, fmtMonthShort, fmtTime, fmtTimeRange, monthKey, shiftMonthKey, useLoad } from '@hanamaru/ui';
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
    <span className="flag-note">
      {over ? <UrgentFlag>{text}</UrgentFlag> : <Flag>{text}</Flag>}
      {graceDaysLeft !== null && (over ? <span className="overdue nowrap">猶予を過ぎています</span> : <span className="nowrap">猶予あと{graceDaysLeft}日</span>)}
    </span>
  );
}

/** 対象の月を選ぶ欄。今月の前後を並べる。その外の月が選ばれていれば、それも出す */
export function MonthSelect({ label, value, onChange, from = -3, to = 3, hint }: { label: string; value: string; onChange: (m: string) => void; from?: number; to?: number; hint?: string }) {
  const now = monthKey(new Date());
  const months = [...new Set([value, ...Array.from({ length: to - from + 1 }, (_, i) => shiftMonthKey(now, from + i))].filter(Boolean))].sort();
  return (
    <Select label={label} hint={hint} value={value} onChange={(e) => onChange(e.target.value)}>
      {months.map((m) => (
        <option key={m} value={m}>
          {fmtMonth(m)}
          {m === now && '（今月）'}
        </option>
      ))}
    </Select>
  );
}

/** 月ごとの残り回数（API の studentDetailForAdmin）。advance は、まだ付いていないが先に使える回数 */
export type Credit = { month: string; remaining: number; advance: number };

/** 月謝が未払いのまま猶予を過ぎた月。予約を入れても取り消されるので、先に入金を記録してもらう */
export function UnpaidNotice({ studentId, months }: { /** 生徒の画面の外で出すとき。入金を記録する画面へのリンクを付ける */ studentId?: string; months: string[] }) {
  if (months.length === 0) return null;
  return (
    <Warning title={`${months.map(fmtMonthShort).join('・')}分の月謝が未払いです`}>
      <p>猶予を過ぎているため、{months.map(fmtMonthShort).join('・')}の予約は入れられません。先に入金を記録してください。</p>
      {studentId && (
        <p>
          <Link to={`/students/${studentId}`}>生徒の画面で入金を記録する</Link>
        </p>
      )}
    </Warning>
  );
}

/**
 * 講師の1週間の空きから時刻を選ぶ（代理予約・体験）。1日ずつ日付を変えなくても、近い空きが分かる。
 * 押しただけでは決まらず、内容を確かめてから予約する（UI-15）。講師を変えたら key で作り直す
 */
export function SlotPicker({
  teacherId,
  teacherName,
  types,
  only,
  trial,
  blockedMonths = [],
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
  /** 体験の日時を決めるとき。体験専用の時間を先に出し、ほかの時間は押してから出す */
  trial?: boolean;
  /** 予約を入れられない月（月謝の未払いが猶予を過ぎた月） */
  blockedMonths?: string[];
  personLabel: string;
  personName: string;
  title: string;
  note: string;
  /** 月ごとの残り回数。代理予約で、予約のあとに何回になるかを出す */
  credits?: Credit[];
  confirmLabel: string;
  pending: boolean;
  /** 予約できたら true を返す。できなかったときは、確かめる窓を開いたままにする */
  onBook: (s: Slot) => Promise<boolean | undefined>;
}) {
  const today = dateKey(new Date());
  const [from, setFrom] = useState(today);
  const to = addDaysKey(from, 6);
  const { state, reload } = useLoad(() => api.get<Slot[]>(`/slots?teacherId=${teacherId}&from=${from}&to=${to}`), [from]);
  const [pick, setPick] = useState<Slot | null>(null);
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? '';
  const [all, setAll] = useState(!trial);
  const pickMonth = pick ? monthKey(pick.startsAt) : '';
  const credit = pick && credits ? (credits.find((c) => c.month === pickMonth) ?? { month: pickMonth, remaining: 0, advance: 0 }) : null;
  const left = credit?.remaining ?? null;
  const unpaid = blockedMonths.includes(pickMonth) && !!pick && new Date(pick.startsAt) > new Date();
  return (
    <div className="stack-sm">
      <div className="field-date">
      <TextField label="日付" type="date" value={from} hint="この日から7日間の空きが出ます" onChange={(e) => e.target.value && setFrom(e.target.value)} />
      </div>
      <div>
        <Stepper
          as="h3"
          label={fmtDayRange(from, to)}
          prev="前の7日間"
          next="次の7日間"
          canPrev={from > today}
          onPrev={() => setFrom(addDaysKey(from, -7) < today ? today : addDaysKey(from, -7))}
          onNext={() => setFrom(addDaysKey(from, 7))}
        />
        <Loadable state={state} reload={reload} skeleton={<Skeleton lines={6} />}>
          {(slots) => {
            const every = slots.filter((s) => s.booked < s.capacity && (only?.(s) ?? true));
            const open = all ? every : every.filter((s) => s.forTrial);
            const days = [...new Set(open.map((s) => dateKey(s.startsAt)))].sort();
            const others = all ? 0 : every.length - open.length;
            const more = others > 0 && (
              <p className="week-note">
                <button type="button" className="link-btn" onClick={() => setAll(true)}>
                  体験専用でない時間も見る（{others}件）
                </button>
              </p>
            );
            if (days.length === 0)
              return (
                <>
                  <p className="none-yet">{all ? 'この7日間に空きはありません。次の7日間を見るか、講師の空き時間を足してください。' : 'この7日間に、体験専用の時間はありません。'}</p>
                  {more}
                </>
              );
            return (
              <>
              <ul className="days">
                {days.map((day) => {
                  const list = open.filter((s) => dateKey(s.startsAt) === day);
                  return (
                    <li key={day} className={day === today ? 'day today' : 'day'}>
                      <DayCell at={`${day}T12:00:00+09:00`} month={false} />
                      <div className="day-body stack-sm">
                        {[...new Set(list.map((s) => s.lessonTypeId))].map((id) => (
                          <div key={id}>
                            <p className="list-meta">
                              {typeName(id)}
                              {trial && all && list.some((s) => s.lessonTypeId === id && s.forTrial) && '（体験専用）'}
                            </p>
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
              {more}
              </>
            );
          }}
        </Loadable>
      </div>
      <ConfirmDialog
        open={!!pick}
        title={unpaid ? 'この月の予約は入れられません' : title}
        confirmLabel={confirmLabel}
        pending={pending}
        confirmDisabled={unpaid}
        onCancel={() => setPick(null)}
        onConfirm={() => pick && void onBook(pick).then((ok) => ok && (setPick(null), reload()))}
      >
        {pick && (
          <div className="stack">
            {unpaid && (
              <Warning title={`${fmtMonthShort(pickMonth)}分の月謝が未払いです`}>猶予を過ぎています。先に入金を記録してください。</Warning>
            )}
            {!unpaid && left !== null && left <= 0 && (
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
              {!unpaid && left !== null && (
                <div>
                  <dt>{fmtMonthShort(monthKey(pick.startsAt))}の残り</dt>
                  <dd className="num">
                    {left}回 → {left - 1}回
                    {left > 0 && credit!.advance > 0 && (
                      <span className="summary-note">
                        {fmtMonthShort(pickMonth)}分のコース{credit!.advance}回から先に使います（回数は{fmtMonthShort(pickMonth)}1日に付きます）
                      </span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
            {!unpaid && <p>{note}</p>}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** お知らせの届き先（NT-02）。保護者のつもりで本人のアドレスを入れると、保護者に届かなくなる */
export const STUDENT_EMAIL_HINT = '入れると、お知らせはこのアドレスだけに届きます。保護者に送るときは、空のままにしてください';
