import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  ConfirmDialog,
  sentence,
  Empty,
  LessonLine,
  LessonName,
  Loadable,
  Segmented,
  Stepper,
  Warning,
  addDaysKey,
  dateKey,
  focusSoon,
  fmtDate,
  fmtDateKey,
  fmtDateTime,
  fmtDayRange,
  fmtMonthShort,
  fmtTime,
  fmtTimeRange,
  monthKey,
  useAction,
  useLoad,
  useOnline,
  useSideScroll,
  useToast,
  OFFLINE_RETRY,
  PageHeader,
  weekdayOfKey,
  WEEKDAY_LABELS,
} from '@hanamaru/ui';
import { api, type Home, type LessonType, type Reservation, type Slot, type TeacherProfile } from '../api.js';
import { Contact } from '../contact.js';
import { carryText, nextText } from '../credit-text.js';
import { useStudent } from '../student-context.js';

// 予約（4.1）: 担当講師の切り替え（TC-02）、1週間の時間割、予約の確認。1画面に1つの操作（MB-02）。
// 予約できるかの判定は API が行い、ここでは受け取った理由を出すだけにする（2章の6）

/** その日を含む週の月曜日 */
const mondayOf = (key: string) => addDaysKey(key, -((weekdayOfKey(key) + 6) % 7));
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

function BookSkeleton() {
  return (
    <div className="stack" aria-hidden="true">
      <div className="skeleton" style={{ height: 48 }} />
      <div className="week-nav">
        <div className="skeleton" style={{ height: 24, width: '10rem', margin: '10px auto' }} />
      </div>
      <div className="skeleton" style={{ height: 50 + 48 * 6 }} />
    </div>
  );
}

/** 1週間の空き。横が曜日、縦は時刻の早い順。空いている時刻をそのまま押す */
function Timetable({
  days,
  byDay,
  mine,
  changing,
  today,
  typeName,
  monthBlocker,
  online,
  until,
  closedUntil,
  closed,
  onPick,
}: {
  today: string;
  /** 予約を受け付けている最後の日（RS-03）。その先は「空きなし」と書かない */
  until: string;
  /** この日より前は、予約の締切を過ぎている（RS-04） */
  closedUntil: string;
  /** 教室の休みの日 */
  closed: string[];
  days: string[];
  byDay: Map<string, Slot[]>;
  /** この子の、これからの予約。空きと一緒に出して、予約済みの日が分かるようにする */
  mine: Reservation[];
  /** 日時を変えようとしている予約 */
  changing: string | null;
  typeName: (id: string) => string;
  monthBlocker: (day: string) => string | null;
  online: boolean;
  onPick: (slot: Slot) => void;
}) {
  const own = mine.filter((r) => days.includes(dateKey(r.startsAt)));
  const ownAt = (d: string, t?: string) => own.find((r) => dateKey(r.startsAt) === d && (t === undefined || fmtTime(r.startsAt) === t));
  const times = [...new Set([...days.flatMap((d) => (byDay.get(d) ?? []).map((s) => fmtTime(s.startsAt))), ...own.map((r) => fmtTime(r.startsAt))])].sort();
  // 文字を大きくして1週間が入りきらないとき、横に続きがあることを示す
  const side = useSideScroll<HTMLDivElement>([days[0]]);
  // 週の前半が過ぎているときは、押せる日から見えるように横へ送っておく
  const first = days.find((d) => byDay.has(d)) ?? days.find((d) => d >= today);
  useLayoutEffect(() => {
    const box = side.ref.current;
    const head = first && box?.querySelector<HTMLElement>(`[data-day="${first}"]`);
    if (box && head && box.scrollWidth > box.clientWidth) box.scrollLeft += head.getBoundingClientRect().left - box.getBoundingClientRect().left - head.offsetWidth / 2;
  }, [days[0]]);
  const toast = useToast();
  return (
    <>
    {(side.left || side.right) && (
      <p className="muted" style={side.right ? undefined : { visibility: 'hidden' }}>
        横に動かすと、ほかの曜日が出ます。
      </p>
    )}
    <div ref={side.ref} className={['timetable-wrap', side.left ? 'more-left' : '', side.right ? 'more-right' : ''].join(' ').trim()}>
      <table className="timetable">
        <caption className="visually-hidden">空いている時間</caption>
        <thead>
          <tr>
            {days.map((d) => (
              <th key={d} data-day={d} scope="col" className={d === today ? 'today' : d < today ? 'past' : byDay.has(d) || ownAt(d) ? undefined : 'off'} aria-current={d === today ? 'date' : undefined}>
                <strong>{Number(d.slice(8))}</strong>
                {WEEKDAY_LABELS[weekdayOfKey(d)]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {times.map((t, i) => (
            // 1時間より長く間が空くところ（午前と夕方など）は、少し離す
            <tr key={t} className={i > 0 && minutes(t) - minutes(times[i - 1]!) > 60 ? 'gap' : undefined}>
              {days.map((d) => {
                const booked = ownAt(d, t);
                if (booked) {
                  return (
                    <td key={d}>
                      <span className="slot mine">
                        {booked.id === changing ? '変更前' : <>予約<wbr />済み</>}
                        <span className="visually-hidden">
                          （{fmtDate(booked.startsAt)}
                          {fmtTimeRange(booked.startsAt, booked.endsAt)}）
                        </span>
                      </span>
                    </td>
                  );
                }
                const slot = (byDay.get(d) ?? []).find((s) => fmtTime(s.startsAt) === t);
                if (!slot) {
                  return (
                    <td key={d}>
                      {/* 1つも空きのない日は、先頭にそう書く（自分の予約がある日には書かない） */}
                      {i === 0 && !byDay.has(d) && !ownAt(d) && d >= today && d <= until && (
                        <span className="no-slot" aria-hidden="true">
                          {closed.includes(d) ? '休み' : d < closedUntil ? <>受付<wbr />終了</> : <>空き<wbr />なし</>}
                        </span>
                      )}
                      <span className="visually-hidden">{closed.includes(d) ? '教室は休み' : d > until ? '受付前' : d < closedUntil ? '受付終了' : '空きなし'}</span>
                    </td>
                  );
                }
                const blocked = monthBlocker(d);
                return (
                  <td key={d}>
                    <button
                      type="button"
                      className="slot"
                      aria-label={`${fmtDate(slot.startsAt)}${fmtTimeRange(slot.startsAt, slot.endsAt)} ${typeName(slot.lessonTypeId)}${blocked ? `（${blocked}）` : ''}`}
                      disabled={!!blocked}
                      aria-disabled={!online || undefined}
                      onClick={() => (online ? onPick(slot) : toast(OFFLINE_RETRY, 'error'))}
                    >
                      {t}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

export function Book() {
  const { current, students } = useStudent();
  const [params, setParams] = useSearchParams();
  const changeId = params.get('change');
  const navigate = useNavigate();
  const toast = useToast();
  // 予約はオンラインのときだけ受け付ける（PW-04）
  const online = useOnline();

  const base = useLoad(
    () =>
      Promise.all([
        api.get<TeacherProfile[]>(`/students/${current.id}/teachers`),
        api.get<LessonType[]>('/lesson-types'),
        api.get<Home>(`/students/${current.id}/home`),
        api.get<Reservation[]>(`/students/${current.id}/reservations`),
      ]),
    [current.id, changeId],
    { fresh: true },
  );
  const home = base.data?.[2];
  const original = base.data?.[3].find((r) => r.id === changeId);
  const teachers = base.data?.[0] ?? [];
  const [teacherId, setTeacherId] = useState<string | null>(null);
  // 変更のときは、いまの予約の講師から始める
  const activeTeacher = teacherId ?? teachers.find((t) => t.teacherId === (original?.teacherId ?? home?.usual?.teacherId))?.teacherId ?? teachers[0]?.teacherId ?? null;

  const today = dateKey(new Date());
  const slotsLoad = useLoad(
    () => (activeTeacher && home ? api.get<Slot[]>(`/students/${current.id}/slots?teacherId=${activeTeacher}&from=${today}&to=${home.publishUntil}${changeId ? `&change=${changeId}` : ''}`) : Promise.resolve([])),
    [current.id, activeTeacher, home?.publishUntil],
    { fresh: true },
  );
  // 講師を切り替えたときに、選ぶ欄がいったん消えて画面が動かないよう、前の講師の枠の種類を覚えておく（時刻は出さない）
  const lastSlots = useRef<Slot[]>([]);
  if (slotsLoad.data) lastSlots.current = slotsLoad.data;

  // 押した時刻が先に埋まって消えたとき、キーボードの位置を時間割の先頭へ移す
  const slotsBox = useRef<HTMLElement>(null);
  const lost = useRef(false);
  useEffect(() => {
    if (!lost.current) return;
    lost.current = false;
    focusSoon(() => (document.activeElement === document.body ? slotsBox.current : null));
  }, [slotsLoad.data]);

  /** 見ている週の月曜日。決めていなければ、空きのある最初の週 */
  const [week, setWeekState] = useState<string | null>(null);
  const setWeek = (w: string | null) => {
    setWeekState(w);
    // お子さまを切り替えても、見ていた週から続けられるように覚えておく
    if (w) setParams((p) => (p.set('from', w), p), { replace: true });
  };
  const [pick, setPick] = useState<Slot | null>(null);
  // いつものレッスンが分かるときは、講師・受け方・種類を1行にまとめて、時間割をすぐ見せる
  const [choosing, setChoosing] = useState(false);
  const choices = useRef<HTMLDivElement>(null);

  // 対面とオンライン（RS-09）。両方の枠がある講師では、先に受け方を選ぶ
  const onlineTypes = useMemo(() => new Set((base.data?.[1] ?? []).filter((t) => t.online).map((t) => t.id)), [base.data]);
  const allSlots = slotsLoad.data ?? lastSlots.current;
  const hasOnline = allSlots.some((s) => onlineTypes.has(s.lessonTypeId));
  const hasInPerson = allSlots.some((s) => !onlineTypes.has(s.lessonTypeId));
  const [modeChoice, setMode] = useState<'inPerson' | 'online' | null>(null);
  const preferred = modeChoice ?? (original?.online ? 'online' : 'inPerson');
  const mode = hasOnline && !hasInPerson ? 'online' : !hasOnline ? 'inPerson' : preferred;

  // 講師が何種類か教えているときは、先にレッスンを選ぶ。表の時刻が何のレッスンか、押す前に分かるように
  const typeName = (id: string) => base.data?.[1].find((t) => t.id === id)?.name ?? '';
  const modeSlots = allSlots.filter((s) => (mode === 'online') === onlineTypes.has(s.lessonTypeId));
  const typeIds = [...new Set(modeSlots.map((s) => s.lessonTypeId))].sort((a, b) => typeName(a).localeCompare(typeName(b), 'ja'));
  const [typeChoice, setType] = useState<string | null>(null);
  const usualName = original?.lessonTypeName ?? home?.usual?.lessonTypeName;
  const typeId = typeIds.find((id) => id === typeChoice) ?? typeIds.find((id) => typeName(id) === usualName) ?? modeSlots[0]?.lessonTypeId ?? null;

  const byDay = useMemo(() => {
    const m = new Map<string, Slot[]>();
    for (const s of allSlots) {
      if (s.lessonTypeId !== typeId) continue;
      const k = dateKey(s.startsAt);
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return m;
  }, [slotsLoad.data, typeId]);

  const openWeeks = [...new Set([...byDay.keys()].map(mondayOf))].sort();
  const firstWeek = mondayOf(today);
  const lastWeek = mondayOf(home?.publishUntil ?? today);

  // 変更では、いまの予約の回数が戻ってから新しい日を予約する。だから、同じ月への変更は残り0回でもできる
  const originalMonth = original ? monthKey(original.startsAt) : null;
  const monthOfDay = (day: string) => home?.months.find((m) => m.month === day.slice(0, 7));
  const monthBlocker = (day: string) => (day.slice(0, 7) === originalMonth ? null : (monthOfDay(day)?.blocker ?? null));
  // はじめは、予約できる枠のある最初の週を開く（回数のない月の週からは始めない）
  const firstBookable = [...byDay.keys()].filter((d) => !monthBlocker(d)).map(mondayOf).sort()[0];
  // 予約一覧の「続けて予約する」から来たときは、最後の予約の週から見せる
  const from = params.get('from');
  const fromWeek = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? [...byDay.keys()].filter((d) => d >= from && !monthBlocker(d)).map(mondayOf).sort()[0] : undefined;
  // 日時の変更は、変える前の予約のある週から見せる
  const changeWeek = original ? [mondayOf(dateKey(original.startsAt)), firstWeek].sort().at(-1)! : undefined;
  const activeWeek = week ?? changeWeek ?? fromWeek ?? firstBookable ?? openWeeks[0] ?? firstWeek;
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(activeWeek, i));
  const nextOpen = openWeeks.find((w) => w > activeWeek);
  const blockedNotes = [...new Set(days.filter((d) => byDay.has(d)).map(monthBlocker))].filter((x): x is string => !!x);

  const book = useAction(async (slot: Slot) => {
    try {
      // サーバーで確定してから「予約しました」と出す（UI-14）
      const input = { teacherId: slot.teacherId, lessonTypeId: slot.lessonTypeId, startsAt: slot.startsAt };
      const res = changeId
        ? await api.post<{ id: string; status: string }>(`/reservations/${changeId}/change`, input)
        : await api.post<{ id: string; status: string }>(`/students/${current.id}/reservations`, input);
      // だれの・いつの予約かを書く。回数は、続けて予約するかどうかの手がかりになる
      const who = students.length > 1 ? `${current.name}さん ` : '';
      const when = `${who}${fmtDate(slot.startsAt)}${fmtTime(slot.startsAt)}`;
      const m = home?.months.find((x) => x.month === monthKey(slot.startsAt));
      const left = !changeId && m ? `。${fmtMonthShort(m.month)}はあと${m.remaining - 1}回です` : '';
      toast(res.status === 'pending' ? `${when}を仮予約しました。教室の確認後に確定します` : changeId ? `${when}に変更しました` : `${when}を予約しました${left}`);
      // 戻る操作をしても、確認の画面が残らないようにする
      setPick(null);
      navigate(`/reservations?from=${dateKey(slot.startsAt)}`, { state: { booked: res.id, changed: !!changeId } });
    } catch (e) {
      // 理由を見たまま、別の時刻を選び直せるように、窓を閉じてから出す
      setPick(null);
      toast(e instanceof Error ? e.message : '予約できませんでした', 'error');
      lost.current = true;
      slotsLoad.reload();
      base.reload();
    }
  });

  return (
    <div className="stack">
      {changeId ? (
        <PageHeader title="日時を変更する" back={{ to: '/reservations', label: '予約一覧へ戻る', as: (p) => <Link {...p} /> }} />
      ) : (
        <h1>予約する</h1>
      )}
      <Loadable state={base.state} reload={base.reload} skeleton={<BookSkeleton />}>
        {([profiles, , h]) => {
          if (h.blocker) {
            const enrolling = h.student.status === 'enrolling';
            return (
              <div className="stack">
                <Warning title={h.blocker} />
                {enrolling ? (
                  <Link className="btn btn-primary" to="/enroll">
                    入会手続きへ進む
                  </Link>
                ) : (
                  <>
                    {(h.payment === 'unpaid' || h.payment === 'failed') && (
                      <Link className="btn btn-secondary" to="/">
                        お支払いを確認する
                      </Link>
                    )}
                    <Contact />
                  </>
                )}
              </div>
            );
          }
          // 回数を使い切ったのは誤りではないので、警告にはしない
          if (h.creditBlocker && !changeId) {
            return (
              <Empty
                message={h.creditBlocker}
                text={
                  <>
                    {nextText(h)}
                    {base.data![3].some((r) => r.canChange) && (
                      <>
                        {nextText(h) && <br />}
                        日時を変えたいときは、予約一覧から変更できます。
                      </>
                    )}
                  </>
                }
                action={
                  <Link className="btn btn-secondary" to="/reservations">
                    予約一覧を見る
                  </Link>
                }
              />
            );
          }
          if (changeId && !original?.canChange) {
            return (
              <Empty
                message={original ? '日時の変更は締め切りました' : 'この予約は見つかりませんでした'}
                action={
                  <Link className="btn btn-secondary" to="/reservations">
                    予約一覧へ戻る
                  </Link>
                }
              />
            );
          }
          if (profiles.length === 0) return <Empty message="担当の講師がまだ決まっていません" text="決まりしだい、教室からご連絡します。" action={<Contact />} />;
          const oldMonth = originalMonth ? h.months.find((m) => m.month === originalMonth) : undefined;
          // いつものレッスンか、変更する予約のレッスンを選んでいるあいだは、1行で見せる
          const known = !!usualName && typeName(typeId ?? '') === usualName;
          const canChoose = profiles.length > 1 || (hasOnline && hasInPerson) || typeIds.length > 1;
          const compact = canChoose && known && !choosing;
          const chosenLabel = [
            profiles.find((p) => p.teacherId === activeTeacher)?.name,
            typeName(typeId ?? ''),
          ]
            .filter(Boolean)
            .join('・');
          const chooseLink = (
            <button type="button" className="link-btn" onClick={() => (setChoosing(true), focusSoon(() => choices.current?.querySelector<HTMLElement>('[aria-pressed="true"]')))}>
              ほかの講師・レッスンを選ぶ
            </button>
          );
          const mine = base.data![3].filter((r) => r.mark === 'booked' || r.mark === 'pending');
          const pickMonth = pick ? monthOfDay(dateKey(pick.startsAt)) : undefined;
          return (
            <div className="stack">
              {original && (
                <dl className="summary">
                  {students.length > 1 && (
                    <div>
                      <dt>生徒</dt>
                      <dd>{current.name}</dd>
                    </div>
                  )}
                  <div>
                    <dt>今の予約</dt>
                    <dd className="num">
                      <span className="nowrap">{fmtDate(original.startsAt)}</span><wbr />
                      <span className="nowrap">{fmtTimeRange(original.startsAt, original.endsAt)}</span>
                      <span className="summary-note">
                        <LessonLine teacher={original.teacherName} lesson={original.lessonTypeName} />
                      </span>
                    </dd>
                  </div>
                </dl>
              )}
              {/* 日時を変えに来た人が先に押さないよう、変更のときは講師・レッスンの変更を時間割の下に置く */}
              {original && <h2>新しい日時を選ぶ</h2>}
              {/* いつものレッスンと、あと何回予約できるか。時間割をすぐ見せるため、ここは2行までにする */}
              <div className="book-top">
              {compact ? (
                !original && (
                  <p className="book-line">
                    <span className="list-title">{chosenLabel}</span>
                    {chooseLink}
                  </p>
                )
              ) : (
              <div className="book-choices" ref={choices}>
                {profiles.length > 1 && activeTeacher && (
                  <Segmented
                    label="講師"
                    caption
                    full
                    many={profiles.length > 2}
                    value={activeTeacher}
                    options={profiles.map((p) => [p.teacherId, p.name, p.photo] as const)}
                    onChange={(v) => {
                      setTeacherId(v);
                      setType(null);
                      setWeek(null);
                    }}
                  />
                )}
                {hasOnline && hasInPerson && (
                  <Segmented
                    label="受け方"
                    caption
                    full
                    value={mode}
                    options={[['inPerson', '対面（教室）'], ['online', 'オンライン']] as const}
                    onChange={(v) => {
                      setMode(v);
                      setWeek(null);
                    }}
                  />
                )}
                {typeIds.length > 1 && typeId && (
                  <Segmented
                    label="レッスン"
                    caption
                    full
                    many={typeIds.length > 2}
                    value={typeId}
                    options={typeIds.map((id) => {
                      // 「ポピュラーピアノ（対面）60分」を、名前と時間の2段にする（受け方は上の欄で選んでいる）
                      const [, name, minutes] = /^(.+?)\s*(\d+分)?$/.exec(typeName(id).replace(/（(対面|オンライン)）/, ' ').trim())!;
                      return [id, name!, undefined, minutes] as const;
                    })}
                    onChange={(v) => {
                      setType(v);
                      setWeek(null);
                    }}
                  />
                )}
              </div>
              )}
              {!changeId && (
                <p className="month-left num">
                  {h.months
                    .filter((m) => !m.blocker)
                    .map((m) => (
                      <span key={m.month}>
                        {fmtMonthShort(m.month)} あと<strong>{m.remaining}</strong>回
                      </span>
                    ))}
                </p>
              )}
              </div>
              {mode === 'online' && <p className="small muted">参加用のURLは、講師からご連絡します。</p>}
              <Loadable state={slotsLoad.state} reload={slotsLoad.reload} skeleton={<BookSkeleton />}>
                {() =>
                  allSlots.length === 0 ? (
                    <Empty message="予約できる空きがありません" text="日を改めてご確認いただくか、教室にご連絡ください。" action={<Contact />} />
                  ) : (
                      <section aria-label="空いている時間" ref={slotsBox} tabIndex={-1}>
                        <Stepper
                          words
                          label={fmtDayRange(days[0]!, days[6]!)}
                          prev="前の週"
                          next="次の週"
                          canPrev={activeWeek > firstWeek}
                          canNext={activeWeek < lastWeek}
                          onPrev={() => setWeek(addDaysKey(activeWeek, -7))}
                          onNext={() => setWeek(addDaysKey(activeWeek, 7))}
                        />
                        {/* 押せない時刻の理由は、時間割より先に出す */}
                        {blockedNotes.map((b) => (
                          <p key={b} className="slot-note">
                            {sentence(b)}
                          </p>
                        ))}
                        {days.some((d) => byDay.has(d)) ? (
                          <>
                            <Timetable
                              days={days}
                              today={today}
                              byDay={byDay}
                              mine={mine}
                              changing={changeId}
                              typeName={typeName}
                              monthBlocker={monthBlocker}
                              online={online}
                              until={h.publishUntil}
                              closedUntil={dateKey(new Date(Date.now() + h.reserveDeadlineHours * 3600_000))}
                              closed={mode === 'online' ? h.closedDays.all : h.closedDays.inPerson}
                              onPick={setPick}
                            />
                            {/* 説明は時間割の下に置く。小さい画面でも、開いてすぐに時刻が見えるように */}
                            <div className="small muted slot-notes">
                            <p>
                              時刻を押すと、確認の画面が開きます。
                              {h.reserveDeadlineHours > 0 && (changeId ? `今から${h.reserveDeadlineHours}時間以内のレッスンには、変更できません。` : `予約は、レッスンの${h.reserveDeadlineHours}時間前まで受け付けます。`)}
                            </p>
                            {/* 余った回数がどうなるか。急いで使い切らなくてもよいように */}
                            {!changeId && carryText(h).map((t) => <p key={t}>{t}</p>)}
                            {days[6]! > h.publishUntil && (
                              <p>
                                <span className="nowrap">{fmtDateKey(addDaysKey(h.publishUntil, 1))}</span>から先は、まだ予約を受け付けていません。毎日1日ずつ、先の日を予約できるようになります。
                              </p>
                            )}
                            </div>
                          </>
                        ) : (
                          <Empty
                            message="この週に空きはありません"
                            action={
                              nextOpen && (
                                <Button variant="secondary" onClick={() => setWeek(nextOpen)}>
                                  次に空いている週を見る
                                </Button>
                              )
                            }
                          />
                        )}
                      </section>
                  )
                }
              </Loadable>
              {original && compact && <div className="link-stack">{chooseLink}</div>}
              <ConfirmDialog
                open={!!pick}
                title={changeId ? 'この日時に変更しますか' : 'この内容で予約しますか'}
                confirmLabel={changeId ? '変更する' : '予約する'}
                pending={book.pending}
                onCancel={() => setPick(null)}
                onConfirm={() => pick && void book.run(pick)}
              >
                {pick && (
                  <div className="stack">
                    {/* 読まずに押さないよう、いちばん上に出す（UI-15） */}
                    {!pick.cancelDeadline && <Warning title="予約したあとは、キャンセルしても回数が戻りません">キャンセルの締切（{h.cancelDeadline}）を過ぎています。</Warning>}
                    <dl className="summary">
                      {students.length > 1 && (
                        <div>
                          <dt>生徒</dt>
                          <dd>{current.name}</dd>
                        </div>
                      )}
                      {original && (
                        <div>
                          <dt>変更前</dt>
                          <dd className="num regular">
                            <span className="nowrap">{fmtDate(original.startsAt)}</span><wbr />
                            <span className="nowrap">{fmtTimeRange(original.startsAt, original.endsAt)}</span>
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>{original ? '変更後' : '日時'}</dt>
                        <dd className="num">
                          <span className="nowrap">{fmtDate(pick.startsAt)}</span><wbr />
                          <span className="nowrap">{fmtTimeRange(pick.startsAt, pick.endsAt)}</span>
                        </dd>
                      </div>
                      {original && pickMonth?.month === originalMonth && (
                        <div>
                          <dt>回数</dt>
                          <dd>変わりません</dd>
                        </div>
                      )}
                      {original && oldMonth && pickMonth?.month !== originalMonth && (
                        <div>
                          <dt>{fmtMonthShort(oldMonth.month)}の残り</dt>
                          <dd className="num">
                            {oldMonth.remaining}回 → {oldMonth.remaining + 1}回
                          </dd>
                        </div>
                      )}
                      {pickMonth && pickMonth.month !== originalMonth && (
                        <div>
                          <dt>{fmtMonthShort(pickMonth.month)}の残り</dt>
                          <dd className="num">
                            {pickMonth.remaining}回 → {pickMonth.remaining - 1}回
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>講師</dt>
                        <dd className="regular">{profiles.find((p) => p.teacherId === pick.teacherId)?.name}</dd>
                      </div>
                      <div>
                        <dt>レッスン</dt>
                        <dd className="regular"><LessonName>{typeName(pick.lessonTypeId)}</LessonName></dd>
                      </div>
                    </dl>
                    {original && typeName(pick.lessonTypeId) !== original.lessonTypeName && (
                      <Warning title="レッスンの種類が変わります">
                        今の予約は「{original.lessonTypeName}」です。
                      </Warning>
                    )}
                    {h.approvalRequired && (
                      <p>{original ? '今の予約はキャンセルになり、新しい日時は教室の確認後に確定します。' : '仮予約になります。教室の確認後に確定します。'}</p>
                    )}
                    {(pick.changeDeadline || pick.cancelDeadline) && (
                      <div>
                        {pick.changeDeadline && (
                          <p>
                            <strong className="nowrap num">{fmtDateTime(pick.changeDeadline)}</strong>まで、日時を変更できます。
                          </p>
                        )}
                        {pick.cancelDeadline && (
                          <p>
                            <strong className="nowrap num">{fmtDateTime(pick.cancelDeadline)}</strong>までにキャンセルすると、回数が戻ります。
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </ConfirmDialog>
            </div>
          );
        }}
      </Loadable>
    </div>
  );
}
