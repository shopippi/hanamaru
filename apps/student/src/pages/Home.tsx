import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  LessonLine,
  LoadError,
  Loadable,
  Notice,
  Row,
  Skeleton,
  Warning,
  dateKey,
  fmtDate,
  fmtTime,
  fmtDateKey,
  fmtMonthShort,
  fmtTimeRange,
  fmtYen,
  monthKey,
  useAction,
  useLoad,
  useToast,
} from '@hanamaru/ui';
import { api, type Home as HomeData, type LessonMark, type TeacherProfile } from '../api.js';
import { AddToHomeGuide } from '../notices.js';
import { TeacherCard } from '../teacher-card.js';
import { Contact } from '../contact.js';
import { carryText, nextText, offLabel } from '../credit-text.js';
import { useStudent } from '../student-context.js';

// 生徒のトップ。今月の残り回数・次の予約・お支払い状況を、1画面で分かるように出す（MB-01）

const PAYMENT_LABEL: Record<HomeData['payment'], string> = {
  paid: '支払い済み',
  confirming: 'お支払いを確認中',
  unpaid: '未払い',
  failed: 'お支払いができませんでした',
  none: '請求はまだありません',
};

/** 画面を開いたまま待つのはここまで。これ以上は案内だけにする */
const MAX_POLLS = 40;

function HomeSkeleton() {
  return (
    <div className="home-cols" aria-hidden="true">
      <div className="stack-lg">
        <div className="skeleton" style={{ height: 250, borderRadius: 10 }} />
        <Skeleton lines={3} />
      </div>
      <div className="stack-lg">
        <Skeleton lines={4} />
        <Skeleton lines={3} />
      </div>
    </div>
  );
}

// --- 今月のレッスン ---------------------------------------------------------------

const MARK_TEXT: Record<LessonMark, string> = {
  booked: '予約',
  pending: '仮予約',
  now: '受講中',
  attended: '出席',
  absent: '欠席',
  late_cancel: 'キャンセル',
};

/** 回数券のマス。予約のマスは予約一覧へ移れる */
const Cell = ({ to, children }: { to: string | null; children: ReactNode }) => (to ? <Link to={to}>{children}</Link> : <span className="cell">{children}</span>);

/** 未予約のマスを1つずつ並べる数。これより多いときは、1つにまとめる */
const MANY = 8;

/** 今月の回数券。使った回には日付が入り、残りは空のマスで並ぶ */
function Ticket({ h }: { h: HomeData }) {
  const total = h.lessons.length + h.remaining;
  if (total === 0) return null;
  return (
    <ul className="ticket" aria-label={`${fmtMonthShort(h.month)}のレッスン`} style={{ '--n': Math.min(5, Math.max(4, total)) } as CSSProperties}>
      {h.lessons.map((l) => {
        const upcoming = l.mark === 'booked' || l.mark === 'pending' || l.mark === 'now';
        const [date, weekday] = fmtDate(l.startsAt).split('（');
        return (
          <li key={l.id} className={upcoming ? 'booked' : 'used'}>
            <Cell to={upcoming ? '/reservations' : null}>
              <span>
                <span className="visually-hidden">{date}</span>
                <strong aria-hidden="true">{Number(dateKey(l.startsAt).slice(8))}</strong>
                <span className="wd">{weekday?.replace('）', '')}</span>
              </span>
              <span className="mark">
                {l.mark === 'late_cancel' && l.bySchool ? '取り消し' : MARK_TEXT[l.mark]}
                {l.mark === 'late_cancel' && <small>1回使用</small>}
              </span>
            </Cell>
          </li>
        );
      })}
      {/* とても多いときは、マスを並べずに1つにまとめる（下のボタンが遠くならないように） */}
      {h.remaining > MANY ? (
        <li className="open many">
          <Cell to={null}>未予約 {h.remaining}回</Cell>
        </li>
      ) : (
        Array.from({ length: h.remaining }, (_, i) => (
          <li key={i} className="open">
            <Cell to={null}>未予約</Cell>
          </li>
        ))
      )}
    </ul>
  );
}

/** 今月あと何回予約できるか。この画面でいちばん大事なことなので、濃紺の面に置く */
function CreditPanel({ h }: { h: HomeData }) {
  const next = fmtMonthShort(h.nextMonth.month);
  const nextOpen = h.nextMonth.remaining > 0 && !h.nextMonth.opensOn;
  const usedUp = h.remaining === 0 && h.lessons.length > 0;
  // 回数がない理由は API が決める。お支払いの前なら「使い切った」とは言わない（PY-05）
  const owed = h.payment === 'failed' || h.payment === 'unpaid' || h.payment === 'confirming';
  const reason = h.months.find((m) => m.month === h.month)?.blocker;
  return (
    <section className="credit" aria-labelledby="credit-title">
      <div className="credit-head">
        <h2 id="credit-title">{fmtMonthShort(h.month)}のレッスン</h2>
        {h.course && (
          <span>
            {h.course.name}
            {h.carriedIn > 0 && <span className="nowrap">＋先月から{h.carriedIn}回</span>}
          </span>
        )}
      </div>
      <p className="big-number num">
        <small>あと</small>
        <span>
          {h.remaining}
          <small>回</small>
        </span>
        {h.remaining > 0 && !h.blocker && <small>予約できます</small>}
      </p>
      <Ticket h={h} />
      {h.lessons.some((l) => l.mark === 'late_cancel' && !l.bySchool) && <p className="credit-note">締切を過ぎてからのキャンセルでは、回数は戻りません。</p>}
      {/* 残りがないときや予約できないときは、いつまで使えるかを書かない */}
      {h.remaining > 0 && !h.blocker && carryText(h).length > 0 && (
        <p className="credit-note">
          {carryText(h).map((t) => (
            <span key={t}>{t}</span>
          ))}
        </p>
      )}
      {/* 今月分がなくても、来月分が予約できるなら、そこへ進める。まだなら、いつ・何をすれば予約できるかを書く */}
      {!h.blocker && usedUp && <p className="credit-text">{owed ? `${fmtMonthShort(h.month)}分の回数は、お支払いの確認後に付きます。` : `${reason ?? `${fmtMonthShort(h.month)}分は使い切りました`}。${nextOpen ? '' : nextText(h)}`}</p>}
      {!h.blocker && !usedUp && h.creditBlocker && <p className="credit-text">{h.creditBlocker}</p>}
      {h.blocker || h.creditBlocker ? (
        !usedUp && (
          <Button block disabled>
            予約する
          </Button>
        )
      ) : (
        <Link className={`btn ${h.payment === 'failed' && h.remaining === 0 ? 'btn-secondary' : 'btn-primary'} btn-block`} to="/book">
          {h.remaining === 0 && nextOpen ? `${next}分を予約する` : '予約する'}
        </Link>
      )}
      {h.nextMonth.remaining > 0 && !h.blocker && h.remaining > 0 && (
        <p className="credit-next">
          <span>{next}分</span>
          <span>{h.nextMonth.opensOn ? `${h.nextMonth.remaining}回（${fmtDateKey(h.nextMonth.opensOn)}から予約できます）` : `${h.nextMonth.remaining}回予約できます`}</span>
        </p>
      )}
    </section>
  );
}

// --- お支払いのお願い -------------------------------------------------------------

/** 「1月分　20,000円（税込）」。お支払いのお願いには、必ず金額を書く */
const Amount = ({ month, amount }: { month: string; amount: number }) => (
  <p className="strong num">
    {fmtMonthShort(month)}分　<span className="nowrap">{fmtYen(amount)}（税込）</span>
  </p>
);

/** 前の月から残っている未払い（PY-10）。どの月の、いくらかを書く。画面からは払えないので、教室につなぐ */
function Overdue({ h }: { h: HomeData }) {
  return (
    <Warning title={`${h.overdue.map((o) => fmtMonthShort(o.month)).join('・')}分のお支払いが確認できていません`}>
      <div className="stack-sm">
        {h.overdue.map((o) => (
          <Amount key={o.month} month={o.month} amount={o.amount} />
        ))}
        <p>確認できるまで、新しい予約はできません。お支払いの方法は、教室にお問い合わせください。</p>
        <Contact />
      </div>
    </Warning>
  );
}

/** お支払いの期限と、過ぎるとどうなるか */
const DueBy = ({ h }: { h: HomeData }) =>
  h.paymentDueBy && (
    <p>
      <span className="unit"><strong>{fmtDateKey(h.paymentDueBy)}まで</strong>に</span>確認できないと、{fmtMonthShort(h.month)}の予約を取り消します。
    </p>
  );

/** カードから引き落とせなかったとき。すぐに払う道を先に、カードを変えて待つ道をその次に置く（PY-11） */
function FailedRequest({ h, pay, change, changed }: { h: HomeData; /** すぐに払うボタン。Stripe の請求がなければ null */ pay: ReactNode; change: ReactNode; /** カードの画面から戻ってきた */ changed: boolean }) {
  const month = fmtMonthShort(h.month);
  return (
    <Warning title={`${month}分のお支払いができませんでした`}>
      <div className="stack-sm">
        {h.paymentAmount !== null && <Amount month={h.month} amount={h.paymentAmount} />}
        {changed ? (
          <p>カードを変更した方は、数日のうちにもう一度引き落とします。{pay && `お急ぎの方は「${month}分を今すぐ払う」からお支払いください。`}</p>
        ) : pay ? (
          <p>すぐにお支払いになる方は「今すぐ払う」、カードの期限切れや番号の変更のときは「カードを変更する」を押してください。</p>
        ) : null}
        <DueBy h={h} />
        <div className="pay-again">
          {!changed && pay}
          {change}
          {changed && pay}
        </div>
        <p className="small muted">お支払い専用の画面（決済会社 Stripe）が開きます。</p>
        {!changed && <p>カードを変更すると、数日のうちにもう一度引き落とします。</p>}
        <p>お支払いを確認できるまで、{month}分の回数は付きません。{h.blocker && '新しい予約もできません。'}</p>
        <Contact />
      </div>
    </Warning>
  );
}

/** 今月分のお支払いが要るとき、いちばん上に出す。何をすればよいかと、そのボタンを同じ枠に置く */
function PaymentRequest({ h, action }: { h: HomeData; action: ReactNode }) {
  const month = fmtMonthShort(h.month);
  const body = (
    <div className="stack-sm">
      {h.paymentAmount !== null && <Amount month={h.month} amount={h.paymentAmount} />}
      <p>
        {h.paymentMethod === 'cash'
            ? '教室で、現金でお支払いください。'
            : !action
              ? 'お支払いの方法は、教室にお問い合わせください。'
              : 'お支払い専用の画面（決済会社 Stripe）が開きます。'}
        {h.blocker && '確認できるまで、新しい予約はできません。'}
      </p>
      {/* 放っておくとどうなるかを、そうなる前に書く（PY-15） */}
      <DueBy h={h} />
      {action}
      {(h.blocker || !action) && <Contact />}
    </div>
  );
  return h.blocker ? (
    <Warning title={`${month}分のお支払いが確認できていません`}>{body}</Warning>
  ) : (
    <Notice>
      <p>
        <strong>{month}分のお支払いをお願いします</strong>
      </p>
      {body}
    </Notice>
  );
}

// --- 画面 ---------------------------------------------------------------------

export function Home() {
  const { current } = useStudent();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const checkout = params.get('checkout');
  const { state, reload, data } = useLoad(() => api.get<HomeData>(`/students/${current.id}/home`), [current.id], { fresh: true });

  // 決済画面から戻ったら、入金確定の通知が届くまで数秒おきに確かめる（PY-05、PW-06）
  const [polls, setPolls] = useState(0);
  const unconfirmed = checkout === 'done' && !!data && data.payment !== 'paid' && data.payment !== 'none';
  const waitingPayment = unconfirmed && polls < MAX_POLLS;
  useEffect(() => {
    if (!waitingPayment) return;
    const t = setTimeout(() => (setPolls((n) => n + 1), reload()), 3000);
    return () => clearTimeout(t);
    // polls を入れておく: 通信に失敗して中身が変わらなくても、次の確認へ進む
  }, [waitingPayment, polls, data, reload]);

  // 外の画面（お支払い・カードの登録・カードの変更）へ移る操作。失敗したら、何を開けなかったかを出す
  const useOpen = (path: string, name: string) =>
    useAction(async () => {
      try {
        const { url } = await api.post<{ url: string }>(`/students/${current.id}/${path}`);
        location.assign(url);
      } catch (e) {
        toast(e instanceof Error ? e.message : `${name}を開けませんでした。もう一度お試しください`, 'error');
      }
    });
  // コンビニ・PayPay の今月分の決済画面を開く（PY-16）。メールのリンク（?billing=pay）からも開く
  const monthlyPay = useOpen('monthly-payment', 'お支払い画面');
  const payFailed = useOpen('failed-invoice', 'お支払い画面');
  const portal = useOpen('billing-portal', 'カードの画面');
  // カードの登録（PY-03）。今月分が未払いなら、その支払いと一緒に登録する
  const register = useOpen('card-registration', 'カードの登録画面');

  // 入会のお支払いを確かめ直す。結果が同じでも、確かめたことが分かるようにする
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState('');
  const recheck = () => (setChecking(true), reload());
  useEffect(() => {
    if (!checking) return;
    setChecking(false);
    setCheckedAt(fmtTime(new Date()));
  }, [state]);

  const cardDone = params.get('card') === 'done';
  const cardChanged = params.get('card') === 'changed';
  // 登録の画面から戻ったら、登録の通知が届くまで数秒おきに確かめる
  const [cardPolls, setCardPolls] = useState(0);
  const waitingCard = cardDone && !!data?.needsCard && cardPolls < MAX_POLLS;
  useEffect(() => {
    if (!waitingCard) return;
    const t = setTimeout(() => (setCardPolls((n) => n + 1), reload()), 3000);
    return () => clearTimeout(t);
  }, [waitingCard, cardPolls, data, reload]);

  // 決済失敗のメールのリンク（?billing=update）から開いたら、カード管理画面へ（PY-11、MB-04）。
  // カード登録のお願いのメールのリンク（?billing=register）から開いたら、カードの登録へ
  useEffect(() => {
    const billing = params.get('billing');
    const open = billing === 'update' ? portal : billing === 'register' ? register : billing === 'pay' ? monthlyPay : null;
    if (!open) return;
    setParams({}, { replace: true });
    void open.run();
  }, []);

  return (
    <Loadable state={state} reload={reload} skeleton={<HomeSkeleton />}>
      {(h) => {
        const active = h.student.status !== 'enrolling';
        const month = fmtMonthShort(h.month);
        // 今月分のお支払いが要る。決済画面から戻って確認を待っているあいだと、カードの登録をお願いしているあいだは出さない
        const payRequest = (h.payment === 'failed' || h.payment === 'unpaid') && !unconfirmed && !h.needsCard;
        const cardPays = h.payment === 'unpaid' || h.payment === 'failed';
        const payAction = h.paymentLinkAvailable ? (
          <Button onClick={() => void monthlyPay.run()} pending={monthlyPay.pending} pendingLabel="開いています…">
            お支払い画面を開く
          </Button>
        ) : h.cardPaymentDue ? (
          <Button onClick={() => void register.run()} pending={register.pending} pendingLabel="開いています…">
            <span>カードを登録して<wbr />{month}分を払う</span>
          </Button>
        ) : null;
        // 自動の引き落としに失敗した月。自分で払い直す月（コンビニなど）は payAction のほう
        const debitFailed = h.payment === 'failed' && !payAction;
        const payNow = h.invoicePayable && (
          <Button variant={cardChanged ? 'secondary' : 'primary'} onClick={() => void payFailed.run()} pending={payFailed.pending} pendingLabel="開いています…">
            <span>{month}分を<wbr />今すぐ払う</span>
          </Button>
        );
        const changeCard = (
          <Button variant={h.invoicePayable || cardChanged ? 'secondary' : 'primary'} onClick={() => void portal.run()} pending={portal.pending} pendingLabel="開いています…">
            カードを変更する
          </Button>
        );
        return (
          <div className="stack">
            <h1 className="visually-hidden">ホーム</h1>
            {cardDone &&
              (h.needsCard ? (
                <Notice live>
                  {waitingCard ? 'カードの登録を確認しています。この画面のままお待ちください。' : <StillChecking onRetry={() => (setCardPolls(0), reload())}>確認に時間がかかっています。</StillChecking>}
                </Notice>
              ) : (
                <Notice live>カードを登録しました。月謝は翌月から、毎月1日に自動で引き落とします。</Notice>
              ))}
            {h.needsCard && !cardDone && (
              <Warning title="カードの登録をお願いします">
                <div className="stack-sm">
                  {cardPays && h.paymentAmount !== null && <Amount month={h.month} amount={h.paymentAmount} />}
                  <p>
                    {cardPays && `${month}分は、登録と一緒にお支払いいただきます。`}
                    {fmtMonthShort(h.nextMonth.month)}分からは、毎月1日にカードで引き落とします。
                  </p>
                  <DueBy h={h} />
                  <Button onClick={() => void register.run()} pending={register.pending} pendingLabel="登録の画面へ移動しています…">
                    {cardPays ? <span>カードを登録して<wbr />{month}分を払う</span> : 'カードを登録する'}
                  </Button>
                </div>
              </Warning>
            )}
            {checkout === 'done' && h.payment === 'paid' && active && <Notice live>お支払いを確認しました。レッスンを予約できます。</Notice>}
            {unconfirmed && (
              <Notice live>
                {waitingPayment ? (
                  'お支払いを確認しています。確認できると、予約できるようになります。この画面のままお待ちください。'
                ) : (
                  <StillChecking onRetry={() => (setPolls(0), reload())}>確認に時間がかかっています。お支払いがお済みなら、もう一度お支払いいただく必要はありません。</StillChecking>
                )}
                {h.paymentMethod === 'konbini' && <p>コンビニ払いのときは、店頭でお支払いいただいたあと、予約できるようになります。</p>}
              </Notice>
            )}
            {!active ? (
              // 支払いの確認を待つ間は、入会手続きへのリンクを出さない（二重のお支払いを防ぐ）
              !unconfirmed && (
                <div className="home-cols">
                  <div className="stack-lg">
                  <section className="credit" aria-labelledby="enroll-title">
                    <div className="credit-head">
                      <h2 id="enroll-title">入会手続き</h2>
                    </div>
                    {h.payment === 'confirming' ? (
                      // 前に決済画面を開いているが、払い終えたかは分からない。どちらの人も、次にすることが分かるようにする
                      <>
                        <p className="credit-lead">お支払いはお済みですか</p>
                        <p className="credit-text">お済みの方は、確認できると、レッスンを予約できるようになります。もう一度お支払いいただく必要はありません。</p>
                        <Button variant="secondary" block onClick={recheck} pending={checking} pendingLabel="確認しています…">
                          お支払いをもう一度確認する
                        </Button>
                        <p className="credit-text" role="status">
                          {checkedAt && !checking && `${checkedAt}に確認しました。まだお支払いを確認できていません。数分たっても変わらないときは、教室にご連絡ください。`}
                        </p>
                        <p className="credit-text">まだの方は、入会手続きから続けられます。</p>
                        <Link className="btn btn-secondary btn-block" to="/enroll">
                          入会手続きへ進む
                        </Link>
                      </>
                    ) : (
                      <>
                        <p className="credit-lead">あと少しで予約できます</p>
                        <p className="credit-text">{month}分のお支払いが済むと、レッスンを予約できます。</p>
                        <Link className="btn btn-primary btn-block" to="/enroll">
                          入会手続きへ進む
                        </Link>
                      </>
                    )}
                  </section>
                  <HomeTeachers studentId={current.id} />
                  </div>
                  <section aria-labelledby="contact-title">
                    <h2 className="section-title" id="contact-title">
                      教室への連絡
                    </h2>
                    <p>入会やお支払いで分からないことがあれば、教室にご連絡ください。</p>
                    <Contact />
                  </section>
                </div>
              )
            ) : (
              <div className="home-cols">
                <div className="stack-lg">
                  {h.overdue.length > 0 && <Overdue h={h} />}
                  {payRequest ? (
                    debitFailed ? <FailedRequest h={h} pay={payNow} change={changeCard} changed={cardChanged} /> : <PaymentRequest h={h} action={payAction} />
                  ) : (
                    h.blocker && h.overdue.length === 0 && (
                      <Warning title={h.blocker}>
                        <Contact />
                      </Warning>
                    )
                  )}
                  <CreditPanel key={h.student.id} h={h} />
                  {h.student.scheduledStatus && h.student.scheduledStatusAt && (
                    <Notice>
                      {fmtDate(h.student.scheduledStatusAt)}から{h.student.scheduledStatus === 'suspended' ? '休会' : '退会'}となります。
                      {/* 休会・退会のあとは予約できないので、残りが無駄になる前に知らせる（PY-07） */}
                      {h.remaining > 0 && `残りの${h.remaining}回は、${fmtMonthShort(monthKey(new Date(new Date(h.student.scheduledStatusAt).getTime() - 1)))}末を過ぎると使えなくなります。`}
                    </Notice>
                  )}
                  <div className="rows">
                    {h.off.length > 0 && (
                      <Row id="off-title" title="お休みになったレッスン">
                        {h.off.map((r) => (
                          <div key={r.id} className="pay-overdue">
                            <p className="rows-value num">
                              <span className="nowrap">{fmtDate(r.startsAt)}</span><wbr />
                              <span className="nowrap">{fmtTime(r.startsAt)}</span>
                            </p>
                            <p className="rows-sub">
                              {offLabel(r.cancelKind)}。{r.refunded && '回数は戻りました。'}
                            </p>
                          </div>
                        ))}
                      </Row>
                    )}
                    <Row id="next-title" title="次の予約">
                      {h.nextReservation ? (
                        <>
                          <p className="rows-value num">
                            <span className="nowrap">{fmtDate(h.nextReservation.startsAt)}</span><wbr />
                            <span className="nowrap">{fmtTimeRange(h.nextReservation.startsAt, h.nextReservation.endsAt)}</span>
                          </p>
                          <p className="rows-sub">
                            <LessonLine teacher={h.nextReservation.teacherName} lesson={h.nextReservation.lessonTypeName} />
                          </p>
                          <p className="reservation-actions">
                            {h.nextReservation.canChange && (
                              <Link className="link-btn" to={`/book?change=${h.nextReservation.id}`}>
                                日時を変更する
                              </Link>
                            )}
                            {h.nextReservation.canCancel && (
                              <Link className="link-btn quiet" to={`/reservations?cancel=${h.nextReservation.id}`}>
                                キャンセルする
                              </Link>
                            )}
                          </p>
                          {h.nextReservation.status === 'pending' && (
                            <p className="rows-sub">
                              <span className="badge-strong">仮予約</span> 教室の確認後に確定します。
                            </p>
                          )}
                        </>
                      ) : (
                        <p>これからの予約はありません。</p>
                      )}
                    </Row>
                    <Row id="pay-title" title="月謝">
                      {h.overdue.map((o) => (
                        <div key={o.month} className="pay-overdue">
                          <p className="rows-value">
                            <span className="nowrap">{fmtMonthShort(o.month)}分</span> <span className="badge-strong">未払い</span>
                          </p>
                          <p className="rows-sub num">{fmtYen(o.amount)}（税込）</p>
                        </div>
                      ))}
                      <p className="rows-value">
                        <span className="nowrap">{month}分</span>{' '}
                        <span className={h.payment === 'failed' || h.payment === 'unpaid' ? 'badge-strong' : undefined}>{PAYMENT_LABEL[h.payment]}</span>
                      </p>
                      {h.paymentAmount !== null && h.payment !== 'none' && <p className="rows-sub num">{fmtYen(h.paymentAmount)}（税込）</p>}
                      {h.autopay && !h.needsCard && h.payment !== 'failed' && h.payment !== 'unpaid' && (
                        <p className="rows-sub">{h.nextChargeOn ? `${fmtMonthShort(h.nextMonth.month)}分は、${fmtDateKey(h.nextChargeOn).replace(/（.*/, '')}に引き落とします。` : '来月からの引き落としはありません。'}</p>
                      )}
                      {h.autopay && !h.needsCard && !payRequest && (
                        <>
                          <Button variant="link" onClick={() => void portal.run()} pending={portal.pending} pendingLabel="開いています…">
                            <span>カードの変更・<wbr />お支払いの記録</span>
                          </Button>
                          <p className="small muted">Stripe社の画面が開きます。領収書はメールでもお送りします。</p>
                        </>
                      )}
                    </Row>
                  </div>
                </div>
                <div className="stack-lg">
                  <HomeTeachers studentId={current.id} reviews />
                  {/* ホーム画面への追加の案内は、入会して在籍中になってから（PW-03、MB-06） */}
                  {h.student.status === 'active' && <AddToHomeGuide />}
                  <section aria-labelledby="contact-title">
                    <h2 className="section-title" id="contact-title">
                      教室への連絡
                    </h2>
                    {h.student.status === 'active' && <p>当日のお休みや遅れ、休会・退会は、教室にご連絡ください。</p>}
                    <Contact />
                  </section>
                </div>
              </div>
            )}
          </div>
        );
      }}
    </Loadable>
  );
}

/** 待っても確認できなかったとき。自分で確かめ直せるようにし、それでもだめなら教室へ */
function StillChecking({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  return (
    <div className="stack-sm">
      <p>{children}</p>
      <Button variant="secondary" onClick={onRetry}>
        もう一度確認する
      </Button>
      <p>何度か試しても変わらないときは、教室にご連絡ください。</p>
      <Contact />
    </div>
  );
}

/** 担当の講師（TC-05）。押すとプロフィールが開き、講師のページからレビューを書ける */
function HomeTeachers({ studentId, reviews }: { studentId: string; reviews?: boolean }) {
  const { data, state, reload } = useLoad(() => api.get<TeacherProfile[]>(`/students/${studentId}/teachers`), [studentId]);
  // 読み込み中は同じ大きさの枠を出し、下の中身がずれないようにする（UI-07）。
  // 0.3秒未満は透明にして場所だけ確保する（UI-10）
  if (state.kind === 'error') return <LoadError message={state.message} onRetry={reload} />;
  if (!data) {
    return (
      <div aria-hidden="true" style={{ visibility: state.kind === 'idle' ? 'hidden' : 'visible' }}>
        <div className="skeleton" style={{ height: 124 }} />
      </div>
    );
  }
  if (data.length === 0) return null;
  return (
    <section aria-labelledby="home-teachers">
      <h2 className="section-title" id="home-teachers">
        担当の講師
      </h2>
      {data.map((t) => (
        <TeacherCard key={t.teacherId} teacher={t} heading="h3">
          {reviews && (
            <p>
              <Link to={`/teachers?open=${t.teacherId}`}>講師のページでレビューを書く</Link>
            </p>
          )}
        </TeacherCard>
      ))}
    </section>
  );
}
