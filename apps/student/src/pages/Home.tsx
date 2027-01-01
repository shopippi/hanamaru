import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Button,
  Loadable,
  Notice,
  Row,
  Skeleton,
  Warning,
  fmtDate,
  fmtDateKey,
  fmtMonthShort,
  fmtDateTime,
  fmtTimeRange,
  useAction,
  useLoad,
  useToast,
} from '@hanamaru/ui';
import { api, type Home as HomeData, type LessonMark, type TeacherProfile } from '../api.js';
import { AddToHomeGuide } from '../notices.js';
import { TeacherCard } from '../teacher-card.js';
import { useStudent } from '../student-context.js';

// 生徒のトップ。今月の残り回数・次の予約・お支払い状況を、1画面で分かるように出す（MB-01）

const PAYMENT_LABEL: Record<HomeData['payment'], string> = {
  paid: '支払い済み',
  confirming: '確認しています',
  unpaid: '未払い',
  failed: 'お支払いに失敗しました',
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
  booked: '予約済み',
  pending: '仮予約',
  now: 'レッスン中',
  attended: '受講',
  absent: '欠席',
  late_cancel: '取り消し（締切後）',
};

/** 今月あと何回予約できるか。この画面でいちばん大事なことなので、濃紺の面に置く */
function CreditPanel({ h }: { h: HomeData }) {
  const next = fmtMonthShort(h.nextMonth.month);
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
      {(h.carried > 0 || h.carriesOver) && (
        <p className="credit-note">
          {h.carried > 0 && (
            <span>
              {h.carried === h.remaining ? '' : `うち${h.carried}回は`}先月からの分で、{fmtMonthShort(h.month)}末まで
            </span>
          )}
          {h.carriesOver && (
            <span>
              {h.carried > 0 ? 'ほかの' : ''}使わなかった分は、{next}1日に{next}分へ足します
            </span>
          )}
        </p>
      )}
      {!h.blocker && h.creditBlocker && <p className="credit-text">{h.creditBlocker}</p>}
      {h.blocker || h.creditBlocker ? (
        <Button block disabled>
          予約する
        </Button>
      ) : (
        <Link className="btn btn-primary btn-block" to="/book">
          予約する
        </Link>
      )}
      {h.nextMonth.remaining > 0 && !h.blocker && (
        <p className="credit-next">
          <span>{next}分</span>
          <span>{h.nextMonth.opensOn ? `${h.nextMonth.remaining}回（予約の受付は${fmtDateKey(h.nextMonth.opensOn)}から）` : `あと${h.nextMonth.remaining}回予約できます`}</span>
        </p>
      )}
    </section>
  );
}

/** 今月の、回数を使ったレッスン */
function LessonRecord({ h }: { h: HomeData }) {
  if (h.lessons.length === 0) return null;
  return (
    <section aria-labelledby="record-title">
      <h2 className="section-title" id="record-title">
        {fmtMonthShort(h.month)}の記録
      </h2>
      <ul className="record">
        {h.lessons.map((l) => (
          <li key={l.id} className={l.mark === 'booked' || l.mark === 'pending' || l.mark === 'now' ? 'booked' : undefined}>
            <span className="num">{fmtDateTime(l.startsAt)}</span>
            <span>{MARK_TEXT[l.mark]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// --- 画面 ---------------------------------------------------------------------

export function Home() {
  const { current } = useStudent();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const checkout = params.get('checkout');
  const { state, reload, data } = useLoad(() => api.get<HomeData>(`/students/${current.id}/home`), [current.id]);

  // 決済画面から戻ったら、入金確定の通知が届くまで数秒おきに確かめる（PY-05、PW-06）
  const [polls, setPolls] = useState(0);
  const unconfirmed = checkout === 'done' && !!data && data.payment !== 'paid' && data.payment !== 'none';
  const waitingPayment = unconfirmed && polls < MAX_POLLS;
  useEffect(() => {
    if (!waitingPayment) return;
    const t = setTimeout(() => (setPolls((n) => n + 1), reload()), 3000);
    return () => clearTimeout(t);
  }, [waitingPayment, data, reload]);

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
  const portal = useOpen('billing-portal', 'カードの画面');
  // カードの登録（PY-03）。今月分が未払いなら、その支払いと一緒に登録する
  const register = useOpen('card-registration', 'カードの登録画面');

  const cardDone = params.get('card') === 'done';
  // 登録の画面から戻ったら、登録の通知が届くまで数秒おきに確かめる
  const [cardPolls, setCardPolls] = useState(0);
  const waitingCard = cardDone && !!data?.needsCard && cardPolls < MAX_POLLS;
  useEffect(() => {
    if (!waitingCard) return;
    const t = setTimeout(() => (setCardPolls((n) => n + 1), reload()), 3000);
    return () => clearTimeout(t);
  }, [waitingCard, data, reload]);

  // 決済失敗のメールのリンク（?billing=update）から開いたら、カード管理画面へ（PY-11、MB-04）。
  // カード登録のお願いのメールのリンク（?billing=register）から開いたら、カードの登録へ
  useEffect(() => {
    const billing = params.get('billing');
    const open = billing === 'update' ? portal : billing === 'register' ? register : billing === 'pay' ? monthlyPay : null;
    if (!open) return;
    setParams({}, { replace: true });
    void open.run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Loadable state={state} reload={reload} skeleton={<HomeSkeleton />}>
      {(h) => {
        const active = h.student.status !== 'enrolling';
        const month = fmtMonthShort(h.month);
        return (
          <div className="stack">
            <h1 className="visually-hidden">{h.student.name}さんのホーム</h1>
            {cardDone &&
              (h.needsCard ? (
                <Notice>{waitingCard ? 'カードの登録を確認しています。この画面のままお待ちください。' : '確認に時間がかかっています。しばらくたってから、もう一度開いてください。'}</Notice>
              ) : (
                <Notice>カードを登録しました。月謝は翌月から、毎月1日に自動で引き落とします。</Notice>
              ))}
            {h.needsCard && !cardDone && (
              <Warning title="カードの登録をお願いします">
                <div className="stack-sm">
                  <p>
                    月謝は翌月から、毎月1日にカードで引き落とします。
                    {(h.payment === 'unpaid' || h.payment === 'failed') && '今月分のお支払いも、登録と一緒に行います。'}
                  </p>
                  <Button variant="secondary" onClick={() => void register.run()} pending={register.pending} pendingLabel="登録の画面へ移動しています…">
                    カードを登録する
                  </Button>
                </div>
              </Warning>
            )}
            {checkout === 'done' && h.payment === 'paid' && active && <Notice>お支払いを確認しました。レッスンを予約できます。</Notice>}
            {unconfirmed && (
              <Notice>
                {waitingPayment
                  ? 'お支払いを確認しています。確認できると回数が付きます。この画面のままお待ちください。'
                  : '確認に時間がかかっています。しばらくたってから、もう一度開いてください。お支払いがお済みなら、もう一度お支払いいただく必要はありません。'}
                {h.paymentMethod === 'konbini' && 'コンビニ払いの場合は、店頭でお支払いいただいたあとに回数が付きます。'}
              </Notice>
            )}
            {!active ? (
              // 支払いの確認を待つ間は、入会手続きへのリンクを出さない（二重のお支払いを防ぐ）
              !unconfirmed && (
                <div className="home-cols">
                  <section className="credit" aria-labelledby="enroll-title">
                    <div className="credit-head">
                      <h2 id="enroll-title">入会手続き</h2>
                    </div>
                    <p className="credit-lead">あと少しで予約できます</p>
                    <p className="credit-text">{month}分のお支払いが済むと、レッスンを予約できます。</p>
                    <Link className="btn btn-primary btn-block" to="/enroll">
                      入会手続きへ進む
                    </Link>
                    {/* 前に決済画面を開いている。払い終えた人が、もう一度払わないように */}
                    {h.payment === 'confirming' && <p className="credit-next">お支払いがお済みの方は、確認できるまでそのままお待ちください。</p>}
                  </section>
                  <HomeTeachers studentId={current.id} />
                </div>
              )
            ) : (
              <div className="home-cols">
                <div className="stack-lg">
                  {h.blocker && <Warning title={h.blocker} />}
                  <CreditPanel key={h.student.id} h={h} />
                  {h.student.scheduledStatus && h.student.scheduledStatusAt && (
                    <Notice>
                      {fmtDate(h.student.scheduledStatusAt)}から{h.student.scheduledStatus === 'suspended' ? '休会' : '退会'}となります。
                    </Notice>
                  )}
                  <div className="rows">
                    <Row id="next-title" title="次の予約">
                      {h.nextReservation ? (
                        <>
                          <p className="rows-value num">
                            <Link to="/reservations">
                              <span className="nowrap">{fmtDate(h.nextReservation.startsAt)}</span>
                              <span className="nowrap">{fmtTimeRange(h.nextReservation.startsAt, h.nextReservation.endsAt)}</span>
                            </Link>
                          </p>
                          <p className="rows-sub">
                            {h.nextReservation.teacherName}・{h.nextReservation.lessonTypeName}
                          </p>
                          {h.nextReservation.status === 'pending' && (
                            <p className="rows-sub">
                              <span className="badge-strong">仮予約</span> 教室の確認後に確定します
                            </p>
                          )}
                        </>
                      ) : (
                        <p>予約はまだありません</p>
                      )}
                    </Row>
                    <Row id="pay-title" title="お支払い">
                      <p className="rows-value">
                        <span className="nowrap">{month}分</span>{' '}
                        <span className={h.payment === 'failed' || h.payment === 'unpaid' ? 'badge-strong' : undefined}>{PAYMENT_LABEL[h.payment]}</span>
                      </p>
                      {h.payment === 'unpaid' && h.paymentMethod === 'cash' && <p className="rows-sub">教室で現金でお支払いください</p>}
                      {h.paymentDueBy && <p className="rows-sub">{fmtDateKey(h.paymentDueBy)}までにお願いします</p>}
                      {h.autopay && h.payment !== 'failed' && <p className="rows-sub">毎月1日にカードから引き落とし</p>}
                      {h.paymentLinkAvailable ? (
                        <Button variant="secondary" onClick={() => void monthlyPay.run()} pending={monthlyPay.pending} pendingLabel="開いています…">
                          お支払い画面を開く
                        </Button>
                      ) : h.cardPaymentDue && !h.needsCard ? (
                        <Button variant="secondary" onClick={() => void register.run()} pending={register.pending} pendingLabel="開いています…">
                          今月分をカードで払う
                        </Button>
                      ) : h.payment === 'failed' && !h.needsCard ? (
                        <Button variant="secondary" onClick={() => void portal.run()} pending={portal.pending} pendingLabel="開いています…">
                          カードを変更する
                        </Button>
                      ) : (
                        h.autopay &&
                        !h.needsCard && (
                          <button type="button" className="link-btn" onClick={() => void portal.run()} disabled={portal.pending}>
                            {portal.pending ? '開いています…' : 'カードを変更する'}
                          </button>
                        )
                      )}
                    </Row>
                  </div>
                </div>
                <div className="stack-lg">
                  <LessonRecord h={h} />
                  <HomeTeachers studentId={current.id} reviews />
                  {/* ホーム画面への追加の案内は、入会して在籍中になってから（PW-03、MB-06） */}
                  {h.student.status === 'active' && <AddToHomeGuide />}
                  {h.student.status === 'active' && <p className="small muted">退会・休会をご希望の方は、教室にご連絡ください。</p>}
                </div>
              </div>
            )}
          </div>
        );
      }}
    </Loadable>
  );
}

/** 担当の講師（TC-05）。押すとプロフィールが開き、講師のページからレビューを書ける */
function HomeTeachers({ studentId, reviews }: { studentId: string; reviews?: boolean }) {
  const { data, state } = useLoad(() => api.get<TeacherProfile[]>(`/students/${studentId}/teachers`), [studentId]);
  // 読み込み中は同じ大きさの枠を出し、下の中身がずれないようにする（UI-07）。
  // 0.3秒未満は透明にして場所だけ確保する（UI-10）。失敗したら枠ごと出さない
  if (state.kind === 'error') return null;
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
              <Link to="/teachers">講師のページでレビューを書く</Link>
            </p>
          )}
        </TeacherCard>
      ))}
    </section>
  );
}
