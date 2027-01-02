import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ConfirmDialog,
  DayCell,
  Empty,
  LessonLine,
  LessonName,
  Loadable,
  Skeleton,
  Warning,
  fmtDate,
  fmtDateTime,
  fmtMonthShort,
  dateKey,
  fmtTime,
  fmtTimeRange,
  monthKey,
  useAction,
  useLoad,
  useOnline,
  useToast,
  OFFLINE_RETRY,
  PageHeader,
} from '@hanamaru/ui';
import { api, type Home, type Reservation } from '../api.js';
import { canBook, nextText, offLabel } from '../credit-text.js';
import { Contact } from '../contact.js';
import { useStudent } from '../student-context.js';

// 予約一覧・キャンセル（4.1）。キャンセルは確認画面を挟み、締切後は回数が戻らないことをはっきり書く（UI-15）

interface Preview {
  reservationId: string;
  startsAt: string;
  deadline: string;
  refund: boolean;
}

/** 過ぎた予約の結果と、回数がどうなったか。残り回数が合わないと感じたときに、ここで確かめられる */
function pastResult(r: Reservation): [string, string] {
  const cancelled = r.status === 'cancelled';
  if (r.cancelKind === 'rescheduled') return ['別の日時に変更', ''];
  const result = r.mark === 'attended' ? '出席' : !cancelled ? '欠席' : r.bySchool ? offLabel(r.cancelKind) : 'キャンセル';
  return [result, r.refunded ? '回数は戻りました' : !cancelled || r.cancelKind === 'student_late' ? '1回使用' : ''];
}

/** 変更とキャンセルの締切。過ぎる前に知らせる（RS-04） */
function Limits({ r, spare }: { r: Reservation; /** 同じ月に、別の予約を入れる回数が残っているか */ spare: boolean }) {
  const refundable = new Date(r.cancelDeadline) > new Date();
  return (
    <div className="reservation-limit">
      {(r.canChange || refundable) && (
        <dl className="num">
          {r.canChange && (
            <div>
              <dt>変更の締切</dt>
              <dd>
                <span className="nowrap">{fmtDateTime(r.changeDeadline)}</span>
              </dd>
            </div>
          )}
          {refundable && (
            <div>
              <dt>キャンセルの締切</dt>
              <dd>
                <span className="nowrap">{fmtDateTime(r.cancelDeadline)}</span>
              </dd>
            </div>
          )}
        </dl>
      )}
      {!r.canChange && <p>日時の変更は締め切りました。</p>}
      {/* 先にキャンセルを勧めない。空きがなければ、レッスンだけがなくなる */}
      {!r.canChange && refundable &&
        (spare ? (
          <div>
            <p>日時を変えたいときは、次の順でお願いします。</p>
            <ol className="steps">
              <li>
                <Link to={`/book?from=${dateKey(r.startsAt)}`}>新しい日時を予約する</Link>
              </li>
              <li>この予約をキャンセルする（{fmtDateTime(r.cancelDeadline)}まで）</li>
            </ol>
          </div>
        ) : (
          <p>日時を変えたいときは、キャンセルする前に、空いている日時を教室にご確認ください。</p>
        ))}
      {!refundable && (
        <>
          <p>キャンセルの締切を過ぎたため、お休みやキャンセルでも、回数は戻りません。お休みや遅れは、教室にご連絡ください。</p>
          <Contact />
        </>
      )}
    </div>
  );
}

/** これまでの予約を一度に出す数。多いときは「もっと見る」で足す */
const PAGE = 20;

function ListSkeleton() {
  return (
    <div className="days mine" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="day">
          <div className="day-cell" style={{ minHeight: 92 }} />
          <div className="day-body">
            <Skeleton lines={2} />
          </div>
        </div>
      ))}
    </div>
  );
}

function PastList({ past }: { past: Reservation[] }) {
  const [count, setCount] = useState(PAGE);
  return (
    <details className="history">
      <summary>これまでの予約（{past.length}件）</summary>
      <ul className="list">
        {past.slice(0, count).map((r) => (
          <li key={r.id} className="list-row">
            <span className="list-row-main">
              <span className="num">{fmtDateTime(r.startsAt)}</span>
              <span className="list-meta">
                <LessonLine teacher={r.teacherName} lesson={r.lessonTypeName} />
              </span>
            </span>
            <span className="past-result">
              {pastResult(r)[0]}
              {pastResult(r)[1] && <span className="list-meta">{pastResult(r)[1]}</span>}
            </span>
          </li>
        ))}
      </ul>
      {past.length > count && (
        <button type="button" className="link-btn" onClick={() => setCount((n) => n + PAGE)}>
          もっと見る
        </button>
      )}
    </details>
  );
}

export function Reservations() {
  const { current, students } = useStudent();
  const toast = useToast();
  const online = useOnline();
  const { state: list, reload } = useLoad(() => api.get<Reservation[]>(`/students/${current.id}/reservations`), [current.id], { fresh: true });
  const [preview, setPreview] = useState<Preview | null>(null);
  // 残り回数と、今予約できるか。読み込めなくても一覧は出す
  const home = useLoad(() => api.get<Home>(`/students/${current.id}/home`).catch(() => null), [current.id], { fresh: true });
  // 見出しの「予約する」があとから出て一覧がずれないよう、残り回数もそろってから出す
  const state = list.kind === 'ready' && (home.state.kind === 'idle' || home.state.kind === 'loading') ? home.state : list;
  // 予約の画面から来たときは、いま入れた（変えた）予約に印を付ける。読み込み直したら消す
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [{ booked: justBooked, changed }] = useState(() => (location.state ?? {}) as { booked?: string; changed?: boolean });
  useEffect(() => {
    if (justBooked) void navigate({ search: location.search }, { replace: true, state: null });
  }, []);

  const target = preview && state.kind === 'ready' ? state.data.find((r) => r.id === preview.reservationId) : undefined;

  const left = preview ? home.data?.months.find((m) => m.month === monthKey(preview.startsAt))?.remaining : undefined;

  const openCancel = useAction(async (id: string) => {
    try {
      setPreview(await api.get<Preview>(`/reservations/${id}/cancel-preview`));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'キャンセルの内容を確認できませんでした。もう一度お試しください', 'error');
    }
  });
  // ホームの「キャンセルする」から来たときは、その予約を確かめる窓をそのまま開く。開いたら宛先から消し、読み込み直しても開かないようにする
  const asked = params.get('cancel');
  useEffect(() => {
    if (!asked || state.kind !== 'ready') return;
    setParams((p) => (p.delete('cancel'), p), { replace: true });
    if (state.data.some((r) => r.id === asked && r.canCancel)) void openCancel.run(asked);
  }, [asked, state.kind]);
  const cancel = useAction(async (id: string) => {
    try {
      const r = await api.post<{ refunded: boolean }>(`/reservations/${id}/cancel`);
      // だれの・いつの予約かと、回数がどうなったかを書く
      const who = students.length > 1 ? `${current.name}さん ` : '';
      const when = preview ? `${who}${fmtDate(preview.startsAt)}${fmtTime(preview.startsAt)}のレッスン` : '予約';
      const count = preview && r.refunded ? (left === undefined ? '。回数を1回お戻ししました' : `。${fmtMonthShort(monthKey(preview.startsAt))}はあと${left + 1}回です`) : '';
      toast(`${when}をキャンセルしました${count}`);
      setPreview(null);
      reload();
      home.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'キャンセルできませんでした', 'error');
      reload();
    }
  });

  // 予約した直後は、その週から続けられるようにする。お子さまを切り替えても、同じ週の空きが開く
  const from = params.get('from');
  const some = state.kind === 'ready' && state.data.some((r) => r.mark === 'booked' || r.mark === 'pending');
  return (
    <div>
      <PageHeader
        title="予約一覧"
        actions={
          state.kind === 'ready' && current.status === 'active' && home.data && canBook(home.data) && some ? (
            <Link className="btn btn-secondary" to={from ? `/book?from=${from}` : '/book'}>
              {from ? '続けて予約する' : '予約する'}
            </Link>
          ) : undefined
        }
      />
      <Loadable state={state} reload={reload} skeleton={<ListSkeleton />}>
        {(list) => {
          // 教室の側の取り消しでなくなったレッスンも、その時間が過ぎるまでは予約と並べる。うっかり教室へ来ないように
          const upcoming = list.filter((r) => r.mark === 'booked' || r.mark === 'pending' || r.mark === 'now' || r.off);
          const past = list.filter((r) => !upcoming.includes(r)).reverse();
          const mineSoon = upcoming.filter((r) => r.canCancel);
          const late = mineSoon.some((r) => new Date(r.cancelDeadline) <= new Date());
          return (
            <div className={upcoming.length > 0 ? 'list-cols' : 'stack-lg'}>
              {upcoming.length === 0 ? (
                // 入会前・休会中に予約のボタンを出すかは、予約の画面に任せる（理由はそこで出る）
                <Empty
                  message="これからの予約はありません"
                  text={home.data && current.status === 'active' && !canBook(home.data) ? (home.data.blocker ?? `${home.data.creditBlocker}。${nextText(home.data)}`) : undefined}
                  action={
                    current.status === 'enrolling' ? (
                      <Link className="btn btn-secondary" to="/enroll">
                        入会手続きへ進む
                      </Link>
                    ) : (
                      current.status === 'active' && home.data && canBook(home.data) && (
                        <Link className="btn btn-primary" to={from ? `/book?from=${from}` : '/book'}>
                          予約する
                        </Link>
                      )
                    )
                  }
                />
              ) : (
                <div>
                {mineSoon.some((r) => new Date(r.cancelDeadline) > new Date()) && <p className="limit-note">締切までにキャンセルすると、回数が戻ります。締切を過ぎると、戻りません。</p>}
                <ul className="days mine">
                  {upcoming.map((r) => (
                    <li key={r.id} className="day">
                      <DayCell at={r.startsAt} />
                      <div className="day-body">
                        <p className="reservation-time num">
                          {fmtTimeRange(r.startsAt, r.endsAt)} {r.mark === 'pending' && <span className="badge-strong">仮予約</span>}
                          {r.off && <span className="badge-strong">{offLabel(r.cancelKind)}</span>}
                          {r.mark === 'now' && <span className="badge-strong">受講中</span>}
                          {r.id === justBooked && r.mark === 'booked' && <span className="badge-strong">{changed ? '変更しました' : '予約しました'}</span>}
                        </p>
                        <p className="list-meta">
                          <LessonLine teacher={r.teacherName} lesson={r.lessonTypeName} />
                        </p>
                        {r.off && r.refunded && <p>回数は戻りました。</p>}
                        {r.canCancel && (
                          <div className="reservation-actions">
                            {r.canChange && (
                              <Link className="link-btn" to={`/book?change=${r.id}`} aria-label={`${fmtDate(r.startsAt)}の予約の日時を変更する`} aria-disabled={!online || undefined} onClick={(e) => !online && (e.preventDefault(), toast(OFFLINE_RETRY, 'error'))}>
                                日時を変更する
                              </Link>
                            )}
                            <button
                              type="button"
                              className="link-btn quiet"
                              aria-disabled={!online || openCancel.pending || undefined}
                              onClick={() => (online ? void openCancel.run(r.id) : toast(OFFLINE_RETRY, 'error'))}
                              aria-label={`${fmtDate(r.startsAt)}の予約をキャンセルする`}
                            >
                              キャンセルする
                            </button>
                          </div>
                        )}
                        {r.canCancel && <Limits r={r} spare={!!home.data && canBook(home.data) && (home.data.months.find((m) => m.month === monthKey(r.startsAt))?.remaining ?? 0) > 0} />}
                      </div>
                    </li>
                  ))}
                </ul>
                </div>
              )}
              <div className="stack-lg">
                {upcoming.length > 0 && !late && (
                  <div>
                    <p>当日のお休みや遅れは、教室にご連絡ください。</p>
                    <Contact />
                  </div>
                )}
                {past.length > 0 && <PastList past={past} />}
              </div>
            </div>
          );
        }}
      </Loadable>
      <ConfirmDialog
        open={!!preview}
        title="この予約をキャンセルしますか"
        confirmLabel="予約をキャンセルする"
        cancelLabel="予約を残す"
        destructive
        pending={cancel.pending}
        onCancel={() => setPreview(null)}
        onConfirm={() => preview && void cancel.run(preview.reservationId)}
      >
        {preview && (
          <div className="stack">
            {/* 読まずに押さないよう、いちばん上に出す（UI-15）。文字を大きくしていても、ボタンを押す前に目に入る */}
            <p className="strong">キャンセルすると、元に戻せません。</p>
            {!preview.refund && <Warning title="締切を過ぎているため、回数は戻りません">この予約で使った1回は、キャンセルしても戻りません。</Warning>}
            {target?.canChange && (
              <p>
                日時を変えたいだけなら、<Link to={`/book?change=${target.id}`}>キャンセルせずに変更できます</Link>。
              </p>
            )}
            <dl className="summary">
              {students.length > 1 && (
                <div>
                  <dt>生徒</dt>
                  <dd>{current.name}</dd>
                </div>
              )}
              <div>
                <dt>日時</dt>
                <dd className="num">
                  <span className="nowrap">{fmtDate(preview.startsAt)}</span><wbr />
                  <span className="nowrap">{target ? fmtTimeRange(target.startsAt, target.endsAt) : fmtTime(preview.startsAt)}</span>
                </dd>
              </div>
              <div>
                <dt>{fmtMonthShort(monthKey(preview.startsAt))}の残り</dt>
                <dd className="num">{preview.refund ? (left === undefined ? '1回戻ります' : `${left}回 → ${left + 1}回`) : left === undefined ? '戻りません' : `${left}回のまま`}</dd>
              </div>
              {target && (
                <>
                  <div>
                    <dt>講師</dt>
                    <dd className="regular">{target.teacherName}</dd>
                  </div>
                  <div>
                    <dt>レッスン</dt>
                    <dd className="regular"><LessonName>{target.lessonTypeName}</LessonName></dd>
                  </div>
                </>
              )}
            </dl>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
