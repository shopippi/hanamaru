import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  ConfirmDialog,
  Empty,
  IconChevronLeft,
  IconChevronRight,
  Loadable,
  Segmented,
  Warning,
  addDaysKey,
  dateKey,
  fmtDate,
  fmtDateKey,
  fmtMonthShort,
  fmtTime,
  fmtTimeRange,
  monthKey,
  useAction,
  useLoad,
  useOnline,
  useToast,
  weekdayOfKey,
  WEEKDAY_LABELS,
} from '@hanamaru/ui';
import { api, type Home, type LessonType, type Reservation, type Slot, type TeacherProfile } from '../api.js';
import { Contact } from '../contact.js';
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
  today,
  typeName,
  monthBlocker,
  online,
  onPick,
}: {
  today: string;
  days: string[];
  byDay: Map<string, Slot[]>;
  typeName: (id: string) => string;
  monthBlocker: (day: string) => string | null;
  online: boolean;
  onPick: (slot: Slot) => void;
}) {
  const times = [...new Set(days.flatMap((d) => (byDay.get(d) ?? []).map((s) => fmtTime(s.startsAt))))].sort();
  return (
    <div className="timetable-wrap">
      <table className="timetable">
        <caption className="visually-hidden">空いている時間</caption>
        <thead>
          <tr>
            {days.map((d) => (
              <th key={d} scope="col" className={d === today ? 'today' : d < today ? 'past' : byDay.has(d) ? undefined : 'off'} aria-current={d === today ? 'date' : undefined}>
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
                const slot = (byDay.get(d) ?? []).find((s) => fmtTime(s.startsAt) === t);
                if (!slot) {
                  return (
                    <td key={d}>
                      {/* 1つも空きのない日は、先頭に短い線を置く */}
                      {i === 0 && !byDay.has(d) && d >= today && (
                        <span className="no-slot" aria-hidden="true">
                          −
                        </span>
                      )}
                      <span className="visually-hidden">空きなし</span>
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
                      disabled={!online || !!blocked}
                      onClick={() => onPick(slot)}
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
  );
}

export function Book() {
  const { current, students } = useStudent();
  const [params] = useSearchParams();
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
        changeId ? api.get<Reservation[]>(`/students/${current.id}/reservations`) : Promise.resolve([]),
      ]),
    [current.id, changeId],
  );
  const home = base.data?.[2];
  const original = base.data?.[3].find((r) => r.id === changeId);
  const teachers = base.data?.[0] ?? [];
  const [teacherId, setTeacherId] = useState<string | null>(null);
  // 変更のときは、いまの予約の講師から始める
  const activeTeacher = teacherId ?? teachers.find((t) => t.teacherId === (original?.teacherId ?? home?.usual?.teacherId))?.teacherId ?? teachers[0]?.teacherId ?? null;

  const today = dateKey(new Date());
  const slotsLoad = useLoad(
    () => (activeTeacher && home ? api.get<Slot[]>(`/students/${current.id}/slots?teacherId=${activeTeacher}&from=${today}&to=${home.publishUntil}`) : Promise.resolve([])),
    [current.id, activeTeacher, home?.publishUntil],
  );
  // 講師を切り替えたときに、選ぶ欄がいったん消えて画面が動かないよう、前の講師の枠の種類を覚えておく（時刻は出さない）
  const lastSlots = useRef<Slot[]>([]);
  if (slotsLoad.data) lastSlots.current = slotsLoad.data;

  /** 見ている週の月曜日。決めていなければ、空きのある最初の週 */
  const [week, setWeek] = useState<string | null>(null);
  const [pick, setPick] = useState<Slot | null>(null);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  const activeWeek = week ?? firstBookable ?? openWeeks[0] ?? firstWeek;
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(activeWeek, i));
  const nextOpen = openWeeks.find((w) => w > activeWeek);
  const blockedNotes = [...new Set(days.filter((d) => byDay.has(d)).map(monthBlocker))].filter((x): x is string => !!x);

  const book = useAction(async (slot: Slot) => {
    try {
      // サーバーで確定してから「予約しました」と出す（UI-14）
      const input = { teacherId: slot.teacherId, lessonTypeId: slot.lessonTypeId, startsAt: slot.startsAt };
      const res = changeId
        ? await api.post<{ status: string }>(`/reservations/${changeId}/change`, input)
        : await api.post<{ status: string }>(`/students/${current.id}/reservations`, input);
      // だれの・いつの予約かを書く。回数は、続けて予約するかどうかの手がかりになる
      const who = students.length > 1 ? `${current.name}さん ` : '';
      const when = `${who}${fmtDate(slot.startsAt)}${fmtTime(slot.startsAt)}`;
      const m = home?.months.find((x) => x.month === monthKey(slot.startsAt));
      const left = !changeId && m ? `。${fmtMonthShort(m.month)}はあと${m.remaining - 1}回です` : '';
      toast(res.status === 'pending' ? `${when}を仮予約しました。教室の確認後に確定します` : changeId ? `${when}に変更しました` : `${when}を予約しました${left}`);
      // 戻る操作をしても、確認の画面が残らないようにする
      setPick(null);
      navigate('/reservations');
    } catch (e) {
      setPick(null);
      toast(e instanceof Error ? e.message : '予約できませんでした', 'error');
      slotsLoad.reload();
      base.reload();
    }
  });

  return (
    <div className="stack">
      <h1>{changeId ? '日時を変更する' : '予約する'}</h1>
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
                        お支払いを確かめる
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
                text={h.nextMonth.opensOn && h.nextMonth.remaining > 0 ? `${fmtMonthShort(h.nextMonth.month)}分は${fmtDateKey(h.nextMonth.opensOn)}から予約できます。` : undefined}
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
          const pickMonth = pick ? monthOfDay(dateKey(pick.startsAt)) : undefined;
          return (
            <div className="stack">
              {original && (
                <dl className="summary">
                  <div>
                    <dt>今の予約</dt>
                    <dd className="num">
                      <span className="nowrap">{fmtDate(original.startsAt)}</span>
                      <span className="nowrap">{fmtTimeRange(original.startsAt, original.endsAt)}</span>
                      <span className="summary-note">
                        {original.teacherName}・{original.lessonTypeName}
                      </span>
                    </dd>
                  </div>
                </dl>
              )}
              {original && (
                <Link className="link-btn" to="/reservations">
                  変更しないで予約一覧へ戻る
                </Link>
              )}
              <div className="book-choices">
                {profiles.length > 1 && activeTeacher && (
                  <Segmented
                    label="講師"
                    caption
                    full
                    many={profiles.length > 2}
                    value={activeTeacher}
                    options={profiles.map((p) => [p.teacherId, p.name, p.photo ?? undefined] as const)}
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
                    options={typeIds.map((id) => [id, typeName(id).replace(/（(対面|オンライン)）/, ' ').trim()] as const)}
                    onChange={(v) => {
                      setType(v);
                      setWeek(null);
                    }}
                  />
                )}
                {mode === 'online' && <p className="small muted">参加用のURLは、講師からご連絡します。</p>}
              </div>
              <Loadable state={slotsLoad.state} reload={slotsLoad.reload} skeleton={<BookSkeleton />}>
                {() =>
                  allSlots.length === 0 ? (
                    <Empty message="予約できる空きがありません" text="日を改めてご確認いただくか、教室にご連絡ください。" action={<Contact />} />
                  ) : (
                    <div className="stack">
                      <section aria-labelledby="week-title">
                        <div className="week-nav">
                          <button type="button" className="btn btn-icon" aria-label="前の週" disabled={activeWeek <= firstWeek} onClick={() => setWeek(addDaysKey(activeWeek, -7))}>
                            <IconChevronLeft />
                          </button>
                          <h2 className="week-nav-label" id="week-title" aria-live="polite">
                            {fmtDateKey(days[0]!).replace(/（.*/, '')}〜{days[6]!.slice(0, 7) === days[0]!.slice(0, 7) ? `${Number(days[6]!.slice(8))}日` : fmtDateKey(days[6]!).replace(/（.*/, '')}
                          </h2>
                          <button type="button" className="btn btn-icon" aria-label="次の週" disabled={activeWeek >= lastWeek} onClick={() => setWeek(addDaysKey(activeWeek, 7))}>
                            <IconChevronRight />
                          </button>
                        </div>
                        {days.some((d) => byDay.has(d)) ? (
                          <>
                            <Timetable
                              days={days}
                              today={today}
                              byDay={byDay}
                              typeName={typeName}
                              monthBlocker={monthBlocker}
                              online={online}
                              onPick={setPick}
                            />
                            <p className="small muted slot-note">時刻を押すと、確認の画面が開きます。{h.reserveDeadlineHours > 0 && `予約はレッスンの${h.reserveDeadlineHours}時間前までです。`}</p>
                          </>
                        ) : (
                          <Empty
                            message="この週に空きはありません"
                            action={
                              nextOpen && (
                                <Button variant="secondary" onClick={() => setWeek(nextOpen)}>
                                  空いている週へ
                                </Button>
                              )
                            }
                          />
                        )}
                        {blockedNotes.map((b) => (
                          <p key={b}>{b}</p>
                        ))}
                      </section>
                    </div>
                  )
                }
              </Loadable>
              <ConfirmDialog
                open={!!pick}
                title={changeId ? 'この日時に変更しますか' : 'この内容で予約しますか'}
                confirmLabel={changeId ? '変更する' : '予約する'}
                pending={book.pending}
                confirmDisabled={!online}
                onCancel={() => setPick(null)}
                onConfirm={() => pick && void book.run(pick)}
              >
                {pick && (
                  <div className="stack">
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
                            <span className="nowrap">{fmtDate(original.startsAt)}</span>
                            <span className="nowrap">{fmtTimeRange(original.startsAt, original.endsAt)}</span>
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>{original ? '変更後' : '日時'}</dt>
                        <dd className="num">
                          <span className="nowrap">{fmtDate(pick.startsAt)}</span>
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
                        <dd>{profiles.find((p) => p.teacherId === pick.teacherId)?.name}</dd>
                      </div>
                      <div>
                        <dt>レッスン</dt>
                        <dd>{typeName(pick.lessonTypeId)}</dd>
                      </div>
                    </dl>
                    {original && typeName(pick.lessonTypeId) !== original.lessonTypeName && (
                      <Warning title="レッスンの種類が変わります">
                        今の予約は「{original.lessonTypeName}」です。
                      </Warning>
                    )}
                    {h.approvalRequired && (
                      <p>{original ? '今の予約は取り消され、新しい日時は教室の確認後に確定します。' : '仮予約になります。教室の確認後に確定します。'}</p>
                    )}
                    <p className="small muted">{h.cancelDeadline}のキャンセルなら、回数が戻ります。</p>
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
