import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button, ConfirmDialog, DayCell, Loadable, PageHeader, Panel, RowsSkeleton, Segmented, Select, Skeleton, Stepper, sentence, TextField, Warning, addDaysKey, dateKey, fmtDate, fmtDateKey, fmtDayRange, fmtMonth, fmtMonthShort, fmtTime, fmtTimeRange, fmtYen, monthKey, shiftMonthKey, useAction, useLoad, useToast, weekdayOfKey } from '@hanamaru/ui';
import { api, whoOf, type LessonType, type ReservationRow, type Slot } from './api.js';

// 管理の画面だけで使う小さな部品

/**
 * 「メールでお知らせします」と書くとき。設定（NT-02）でその種類のお知らせを止めていたら、伝わったと思い込まないように、止めていることを書く
 */
export function useMailNote() {
  const { data } = useLoad(() => api.get<{ notifications: Record<string, boolean> }>('/settings'), []);
  type Kind = 'reservation_confirmed' | 'reservation_changed' | 'reservation_cancelled';
  const on = (type: Kind) => data?.notifications[type] !== false;
  return Object.assign((type: Kind, text: string) => (on(type) ? text : 'このお知らせのメールは、設定で止めています。直接お伝えください。'), { on });
}

/** 教室の1日（受付時間と休講）。予約のない日に、休みなのか空いているのかを書き分ける */
export interface SchoolDay {
  date: string;
  windows: { startTime: string; endTime: string }[];
  closures: { startTime: string | null; endTime: string | null; reason: string }[];
}

/** その月の受付日（AV-06）。unset は、受付時間を1日も決めていない月。全部が「休み」なのではなく、決め忘れのことが多い */
export async function loadSchoolDays(months: string[]): Promise<{ days: Map<string, SchoolDay>; unset: string[] }> {
  const ms = await Promise.all(months.map(async (m) => ({ m, days: (await api.get<{ days: SchoolDay[] }>(`/school-hours?month=${m}`)).days })));
  return { days: new Map(ms.flatMap((x) => x.days).map((d) => [d.date, d])), unset: ms.filter((x) => x.days.every((d) => d.windows.length === 0)).map((x) => x.m) };
}

/** 受付日をまだ決めていない月の知らせ。決める画面を、その月で開く */
export const UnsetMonths = ({ months }: { months: string[] }) =>
  months.length === 0 ? null : (
    <Warning title={`${months.map(fmtMonthShort).join('・')}の受付日がまだ決まっていません`}>
      <p>決めるまで、対面の予約は受け付けません。</p>
      <p>
        <Link to={`/school-hours?month=${months[0]}`}>{fmtMonthShort(months[0]!)}の受付日を決める</Link>
      </p>
    </Warning>
  );

/** 出欠を付ける（RS-05）。選んだ側が濃くなるので、記録したかがここだけで分かる。押し間違えたら、知らせの「元に戻す」か、同じ側をもう一度押して戻す */
export function AttendanceToggle({ id, who, value, onDone }: { id: string; who: string; value: string; onDone: () => void }) {
  const toast = useToast();
  const mark = useAction(async (v: string) => {
    try {
      await api.post(`/reservations/${id}/attendance`, { attendance: v });
      toast(v === 'attended' ? '出席にしました' : v === 'no_show' ? '欠席にしました（回数は戻りません）' : '未入力に戻しました', 'success', v === 'scheduled' ? undefined : { label: '元に戻す', run: () => void mark.run(value) });
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : '記録できませんでした', 'error');
    }
  });
  return <Segmented label={`${who}の出欠`} value={value} disabled={mark.pending} options={[['attended', '出席'], ['no_show', '欠席']]} onChange={(v) => void mark.run(v === value ? 'scheduled' : v)} />;
}

/** 教室や講師の都合で取り消した予約と、電話番号。メールのほかに電話でも伝えられるよう、閉じるまで残す（AV-02、AV-04、AV-06） */
export function CancelledPanel({ affected, lead, onClose }: { affected: { reservationId: string; startsAt: string }[]; /** 何をしたか（「2月3日（水）の休講を」など） */ lead: string; onClose: () => void }) {
  const ids = affected.map((a) => a.reservationId);
  const days = affected.map((a) => dateKey(a.startsAt)).sort();
  const { state, reload } = useLoad(() => api.get<ReservationRow[]>(`/reservations?from=${days[0]}&to=${days.at(-1)}&cancelled=1`).then((rs) => rs.filter((r) => ids.includes(r.id))), [ids.join()]);
  const mail = useMailNote();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'center' });
    box.current?.focus({ preventScroll: true });
  }, [ids.join()]);
  return (
    <div ref={box} tabIndex={-1}>
      <Panel title={`取り消した予約（${affected.length}件）`} flush onClose={onClose}>
        <p className="none-yet">{mail('reservation_cancelled', `${lead}メールでお知らせしました。急ぐときは電話でもお伝えください。`)}</p>
        <Loadable state={state} reload={reload} skeleton={<Skeleton lines={2} />}>
          {(rs) => (
            <ul className="list">
              {rs.map((r) => (
                <li key={r.id} className="list-row">
                  <span className="list-row-main">
                    <span className="list-title">{whoOf(r)}</span>
                    <span className="list-meta num">
                      {fmtDate(r.startsAt)}
                      {fmtTimeRange(r.startsAt, r.endsAt)}
                    </span>
                  </span>
                  {r.phone ? (
                    <a className="nowrap tel" href={`tel:${r.phone}`}>
                      {r.phone}
                    </a>
                  ) : (
                    <span className="muted">電話の登録なし</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Loadable>
      </Panel>
    </div>
  );
}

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
export const None = ({ children }: { children: ReactNode }) => <p className="none-yet">{sentence(children)}</p>;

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
export function MonthSelect({ label, value, onChange, from = -3, to = 3, also = [], hint }: { label: string; value: string; onChange: (m: string) => void; from?: number; to?: number; /** 範囲の外でも出す月（ずっと先の予約で、回数が足りない月など） */ also?: string[]; hint?: string }) {
  const now = monthKey(new Date());
  const months = [...new Set([value, ...also, ...Array.from({ length: to - from + 1 }, (_, i) => shiftMonthKey(now, from + i))].filter(Boolean))].sort();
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

/** 月ごとの見込みの残り（API の plannedCredits）。これから月謝で付く回数も数えに入れている */
export type Planned = Record<string, number>;

/** だれの予約を入れるかを選んだら、残り回数と、もう入っている予約がすぐ分かるように（「次はいつですか」にも答えられる） */
export function StudentNow({ credits, planned, upcoming }: { credits: Credit[]; planned: Planned; /** これからの予約の日時 */ upcoming: string[] }) {
  const now = monthKey(new Date());
  const list = credits.filter((c) => c.month >= now).sort((a, b) => a.month.localeCompare(b.month));
  return (
    <dl className="student-now num">
      <div>
        <dt>残り</dt>
        <dd>
          {list.map((c) => {
            const soon = (planned[c.month] ?? c.remaining) - c.remaining;
            return (
              <span key={c.month} className="nowrap">
                {fmtMonthShort(c.month)} {signed(planned[c.month] ?? c.remaining)}回{soon > 0 && `（月謝で付く${soon}回を含む）`}
              </span>
            );
          })}
        </dd>
      </div>
      <div>
        <dt>次の予約</dt>
        <dd>
          {upcoming.length === 0 ? (
            'なし'
          ) : (
            <span className="nowrap">
              {fmtDate(upcoming[0]!)}
              {fmtTime(upcoming[0]!)}
              {upcoming.length > 1 && `、ほか${upcoming.length - 1}件`}
            </span>
          )}
        </dd>
      </div>
    </dl>
  );
}

/** 月謝が未払いのまま猶予を過ぎた月。予約を入れても取り消されるので、先に入金を記録してもらう */
export function UnpaidNotice({ studentId, months, onRecord }: { /** 生徒の画面の外で出すとき。入金を記録する画面へのリンクを付ける */ studentId?: string; months: string[]; /** 生徒の画面で、その月の入金の記録を開く */ onRecord?: (month: string) => void }) {
  if (months.length === 0) return null;
  return (
    <Warning title={`${months.map(fmtMonthShort).join('・')}分の月謝が未払いです`}>
      <p>猶予を過ぎているため、{months.map(fmtMonthShort).join('・')}の予約は入れられません。カード払いは、引き落としが済むと自動で入金済みになります。現金を受け取ったときは、入金を記録してください。</p>
      {onRecord && (
        <div className="row">
          {months.map((m) => (
            <Button key={m} variant="secondary" onClick={() => onRecord(m)}>
              {fmtMonthShort(m)}分の現金の入金を記録する
            </Button>
          ))}
        </div>
      )}
      {studentId && (
        <p>
          <Link to={`/students/${studentId}`}>生徒の詳細で入金を記録する</Link>
        </p>
      )}
    </Warning>
  );
}

interface Person {
  id: string;
  name: string;
  guardianName?: string | null;
}
/** 生徒か保護者の名前で絞り込む。電話で名乗るのは保護者のことが多い */
export const personMatches = (s: Person, q: string) => nameMatches(s.name, q) || (!!s.guardianName && nameMatches(s.guardianName, q));

/** 生徒が多いときだけ、上に「名前で絞り込む」を出す選択欄（代理予約・繰り返し予約） */
export function StudentSelect({ students, value, onChange }: { students: Person[]; value: string; onChange: (id: string) => void }) {
  const [q, setQ] = useState('');
  const shown = q.trim() ? students.filter((s) => personMatches(s, q)) : students;
  // 1人に絞れたら、選ぶ手間をなくす。絞り込みで見えなくなった人を、選んだままにしない
  const filter = (text: string) => {
    setQ(text);
    const hit = text.trim() ? students.filter((s) => personMatches(s, text)) : students;
    if (text.trim() && hit.length === 1) onChange(hit[0]!.id);
    else if (value && !hit.some((s) => s.id === value)) onChange('');
  };
  return (
    <div className="stack-sm">
      {students.length > FILTER_FROM && <TextField label="生徒を名前で絞り込む" hint="保護者の名前でも探せます" value={q} onChange={(e) => filter(e.target.value)} />}
      <Select label="生徒" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{q && shown.length === 0 ? '当てはまる生徒がいません' : '選んでください'}</option>
        {shown.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
            {s.guardianName && `（保護者 ${s.guardianName}）`}
          </option>
        ))}
      </Select>
    </div>
  );
}
/** 絞り込みの欄を出す人数 */
export const FILTER_FROM = 10;
/** 名前に含まれるか。空白のあり・なしと、全角・半角は区別しない */
export const nameMatches = (name: string, q: string) => plain(name).includes(plain(q));
const plain = (s: string) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();

/** 現金を受け取ったことを記録する前の確かめ（PY-06）。どの画面から開いても、同じ窓・同じ並びにする */
export function CashDialog({
  open,
  title = '現金の入金を記録する',
  studentName,
  what,
  amount,
  effect,
  card,
  note,
  kept = '入金の一覧とCSV',
  blocked,
  pending,
  onCancel,
  onConfirm,
  children,
}: {
  open: boolean;
  title?: string;
  studentName: string;
  /** 何の分か（「2027年1月分の月謝」など） */
  what?: string;
  amount: number | null;
  /** 記録すると起きること。1つずつ、箇条書きで出す */
  effect: string[];
  /** カード払いの生徒。二重に受け取らないように知らせる */
  card?: boolean;
  /** 生徒の取り違えに気づくための補足（きょうだい、同じ金額の未払い） */
  note?: ReactNode;
  /** 記録が残る場所。入会と単発の入金は、月ごとの入金の一覧には出ない */
  kept?: string;
  /** 記録できない理由。あれば押せない */
  blocked?: ReactNode;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  /** 月やセットを選ぶ欄 */
  children?: ReactNode;
}) {
  const ok = amount !== null && !blocked;
  return (
    <ConfirmDialog open={open} title={title} confirmLabel={ok ? `${fmtYen(amount)}の入金を記録する` : '入金を記録する'} pending={pending} confirmDisabled={!ok} onCancel={onCancel} onConfirm={onConfirm}>
      <div className="stack">
        {children}
        {blocked ? (
          <Warning title="記録できません">{blocked}</Warning>
        ) : (
          amount !== null && (
            <>
              <dl className="summary cash">
                <div>
                  <dt>生徒</dt>
                  <dd>{studentName}</dd>
                </div>
                {what && (
                  <div>
                    <dt>内容</dt>
                    <dd className="regular">{what}</dd>
                  </div>
                )}
                <div className="key">
                  <dt>金額</dt>
                  <dd className="num">{fmtYen(amount)}</dd>
                </div>
                <div>
                  <dt>入金日</dt>
                  <dd className="regular num">今日 {fmtDateKey(dateKey(new Date()))}</dd>
                </div>
              </dl>
              {note && <p>{note}</p>}
              {card && <Warning title="カード払いの生徒です">カードで支払われると、自動で入金済みになります。現金を受け取ったときだけ記録してください。</Warning>}
              <ul className="effects">
                {effect.map((e) => (
                  <li key={e}>{e}</li>
                ))}
                <li>記録は取り消せません。{kept}に残ります。</li>
              </ul>
            </>
          )
        )}
      </div>
    </ConfirmDialog>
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
  initialDate,
  initialTime,
  before,
  personLabel,
  personName,
  title,
  note,
  credits,
  planned = {},
  upcoming = [],
  confirmLabel,
  pending,
  onBook,
  onPick,
}: {
  teacherId: string;
  teacherName: string;
  types: LessonType[];
  only?: (s: Slot) => boolean;
  /** 体験の日時を決めるとき。体験専用の時間を先に出し、ほかの時間は押してから出す */
  trial?: boolean;
  /** 予約を入れられない月（月謝の未払いが猶予を過ぎた月） */
  blockedMonths?: string[];
  /** はじめに出す日。見ていた週から続けて選べるようにする */
  initialDate?: string;
  /** 週の表で押した時刻。その時刻の枠に印を付け、空いていなければそう書く */
  initialTime?: string;
  /** 日時の変更のとき、今の日時。確かめる窓に「変更前」として並べる */
  before?: { startsAt: string; endsAt: string; lessonTypeName: string };
  personLabel: string;
  personName: string;
  title: string;
  note: string;
  /** 月ごとの残り回数。代理予約で、予約のあとに何回になるかを出す */
  credits?: Credit[];
  /** 月ごとの見込みの残り。まだ付いていない月謝の分も数える */
  planned?: Planned;
  /** その生徒のこれからの予約。同じ週にもう入っていれば、確かめる窓で知らせる */
  upcoming?: string[];
  /** 時刻を押したとき。false を返すと、確かめる窓を開かない（生徒をまだ選んでいないなど） */
  onPick?: (s: Slot) => boolean;
  confirmLabel: string;
  pending: boolean;
  /** 予約できたら true を返す。できなかったときは、確かめる窓を開いたままにする */
  onBook: (s: Slot) => Promise<boolean | undefined>;
}) {
  const today = dateKey(new Date());
  const [from, setFrom] = useState(initialDate && initialDate > today ? initialDate : today);
  const to = addDaysKey(from, 6);
  const { state, reload } = useLoad(() => api.get<Slot[]>(`/slots?teacherId=${teacherId}&from=${from}&to=${to}`), [from]);
  const months = [...new Set([from.slice(0, 7), to.slice(0, 7)])];
  const school = useLoad(() => loadSchoolDays(months), [months.join()]);
  const [pick, setPick] = useState<Slot | null>(null);
  const wanted = (s: Slot) => !!initialTime && dateKey(s.startsAt) === initialDate && fmtTime(s.startsAt) === initialTime;
  const typeName = (id: string) => types.find((t) => t.id === id)?.name ?? '';
  const [all, setAll] = useState(!trial);
  const pickMonth = pick ? monthKey(pick.startsAt) : '';
  const credit = pick && credits ? (credits.find((c) => c.month === pickMonth) ?? { month: pickMonth, remaining: 0, advance: 0 }) : null;
  // 日時の変更で、同じ月の中で移すだけなら、回数は変わらない
  const sameMonth = !!before && monthKey(before.startsAt) === pickMonth;
  const left = sameMonth || !credit ? null : (planned[pickMonth] ?? credit.remaining);
  /** まだ付いていない、月謝の分 */
  const coming = credit && left !== null ? left - (credit.remaining - credit.advance) : 0;
  const oldMonth = before && credits && !sameMonth ? monthKey(before.startsAt) : null;
  const oldLeft = oldMonth ? (planned[oldMonth] ?? credits!.find((c) => c.month === oldMonth)?.remaining ?? 0) : 0;
  const weekOf = (at: string) => addDaysKey(dateKey(at), -((weekdayOfKey(dateKey(at)) + 6) % 7));
  const near = pick ? upcoming.filter((at) => at !== before?.startsAt && weekOf(at) === weekOf(pick.startsAt)) : [];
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
        {school.data && <UnsetMonths months={school.data.unset} />}
        <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={4} />}>
          {(slots) => {
            const every = slots.filter((s) => s.booked < s.capacity && (only?.(s) ?? true));
            const open = all ? every : every.filter((s) => s.forTrial);
            const all7 = [...new Set(open.map((s) => dateKey(s.startsAt)))].sort();
            // 未払いで予約を入れられない月は、時刻を並べずに理由だけを書く
            const days = all7.filter((d) => !blockedMonths.includes(d.slice(0, 7)));
            const stopped = [...new Set(all7.filter((d) => !days.includes(d)).map((d) => d.slice(0, 7)))];
            const reason = stopped.length > 0 && <p className="week-note">{stopped.map(fmtMonthShort).join('・')}は、月謝が未払いのため予約できません。</p>;
            const others = all ? 0 : every.length - open.length;
            const more = others > 0 && (
              <p className="week-note">
                <button type="button" className="link-btn" onClick={() => setAll(true)}>
                  体験専用でない時間も見る（{others}件）
                </button>
              </p>
            );
            if (days.length === 0)
              return stopped.length > 0 ? (
                reason
              ) : (
                <>
                  <p className="none-yet">{all ? 'この7日間に空きはありません。次の7日間を見るか、講師の空き時間を足してください。' : 'この7日間に、体験専用の時間はありません。'}</p>
                  {more}
                </>
              );
            return (
              <>
              {reason}
              {initialTime && from === initialDate && !open.some(wanted) && (
                <p className="week-note">
                  {fmtDateKey(initialDate)}の{initialTime}は空いていません。
                </p>
              )}
              <ul className="days slot-week">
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
                                  <button key={s.startsAt} type="button" className={wanted(s) ? 'slot asked' : 'slot'} aria-label={`${fmtDate(s.startsAt)}${fmtTime(s.startsAt)} ${typeName(id)}${wanted(s) ? '（表で押した時刻）' : ''}`} onClick={() => (onPick?.(s) ?? true) && setPick(s)}>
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
        title={title}
        confirmLabel={confirmLabel}
        pending={pending}
        onCancel={() => setPick(null)}
        onConfirm={() => pick && void onBook(pick).then((ok) => ok && (setPick(null), reload()))}
      >
        {pick && (
          <div className="stack">
            {left !== null && left <= 0 && (
              <Warning title={`${fmtMonthShort(monthKey(pick.startsAt))}の回数が足りません`}>
                <p>予約はできます。足りない{1 - left}回は、あとで生徒の詳細から足してください。</p>
              </Warning>
            )}
            <dl className="summary">
              <div>
                <dt>{personLabel}</dt>
                <dd>{personName}</dd>
              </div>
              {before && (
                <div>
                  <dt>変更前</dt>
                  <dd className="num regular">
                    <span className="nowrap">{fmtDate(before.startsAt)}</span><wbr />
                    <span className="nowrap">{fmtTimeRange(before.startsAt, before.endsAt)}</span>
                  </dd>
                </div>
              )}
              <div>
                <dt>{before ? '変更後' : '日時'}</dt>
                <dd className="num">
                  <span className="nowrap">{fmtDate(pick.startsAt)}</span><wbr />
                  <span className="nowrap">{fmtTimeRange(pick.startsAt, pick.endsAt)}</span>
                </dd>
              </div>
              <div>
                <dt>講師</dt>
                <dd className="regular">{teacherName}</dd>
              </div>
              <div>
                <dt>レッスン</dt>
                <dd className="regular">
                  {before && typeName(pick.lessonTypeId) !== before.lessonTypeName && `${before.lessonTypeName} → `}
                  {typeName(pick.lessonTypeId)}
                  {before && typeName(pick.lessonTypeId) !== before.lessonTypeName && <strong className="summary-note">レッスンの種類も変わります</strong>}
                </dd>
              </div>
              {credits && sameMonth && (
                <div>
                  <dt>回数</dt>
                  <dd className="regular">変わりません</dd>
                </div>
              )}
              {oldMonth && (
                <div>
                  <dt>{fmtMonthShort(oldMonth)}の残り</dt>
                  <dd className="num">
                    {signed(oldLeft)}回 → {signed(oldLeft + 1)}回
                  </dd>
                </div>
              )}
              {left !== null && (
                <div>
                  <dt>{fmtMonthShort(monthKey(pick.startsAt))}の残り</dt>
                  <dd className="num">
                    {signed(left)}回 → {signed(left - 1)}回
                    {coming > 0 && <span className="summary-note">これから月謝で付く{coming}回を含みます。</span>}
                  </dd>
                </div>
              )}
            </dl>
            {near.length > 0 && (
              <p>
                同じ週の<strong>{near.map((at) => `${fmtDate(at)}${fmtTime(at)}`).join('、')}</strong>にも予約があります。
              </p>
            )}
            <p>{note}</p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** マイナスは、画面のほかの数字と同じ「−」で書く */
const signed = (n: number) => (n < 0 ? `−${-n}` : String(n));

/** お知らせの届き先（NT-02）。保護者のつもりで本人のアドレスを入れると、保護者に届かなくなる */
export const STUDENT_EMAIL_HINT = '入力すると、お知らせのメールはこのアドレスだけに届きます。保護者に送るときは、空欄のままにしてください。';
