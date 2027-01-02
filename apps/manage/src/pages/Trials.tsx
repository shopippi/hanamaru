import { useRef, useState } from 'react';
import { Button, ConfirmDialog, Empty, LessonLine, Loadable, MailText, PageHeader, RowsSkeleton, Select, fmtDate, fmtDateTime, fmtTime, fmtTimeRange, useAction, useLoad, useToast } from '@hanamaru/ui';
import { api, type LessonType, type Teacher } from '../api.js';
import { Flag, None, SlotPicker, useMailNote } from '../parts.js';

// 体験の申し込み（TR-01）

export interface TrialRequest {
  id: string;
  name: string;
  guardianName: string | null;
  email: string;
  phone: string | null;
  instrument: string | null;
  preferredTimes: string;
  message: string;
  status: 'new' | 'scheduled' | 'done' | 'cancelled';
  createdAt: string;
  /** 決まっている日時 */
  reservation: { id: string; startsAt: string; endsAt: string; teacherName: string; lessonTypeName: string } | null;
}
const TRIAL_STATUS = { new: '日時未定', scheduled: '日時確定', done: '実施済み', cancelled: '取り消し' };

/** 日時がもう決まっていて、これから行う体験か。選び直すと、変更になる */
const moves = (t: TrialRequest) => !!t.reservation && new Date(t.reservation.startsAt) > new Date();

export function Trials() {
  const toast = useToast();
  const mail = useMailNote();
  const { state, reload } = useLoad(() => Promise.all([api.get<TrialRequest[]>('/trial-requests'), api.get<Teacher[]>('/teachers'), api.get<LessonType[]>('/lesson-types')]), []);
  const [booking, setBooking] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TrialRequest | null>(null);
  const [chosen, setChosen] = useState('');
  // 予約の画面から来たときは、その申し込みまで送る（/trials#t-…）。1度だけ
  const jumped = useRef(false);
  const jump = (el: HTMLElement | null) => {
    if (!el || jumped.current || location.hash !== `#${el.id}`) return;
    jumped.current = true;
    el.scrollIntoView({ block: 'start' });
  };
  const act = useAction(async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      setBooking(null);
      setCancelTarget(null);
      reload();
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作できませんでした', 'error');
      return false;
    }
  });
  return (
    <div>
      <PageHeader title="体験" description={mail('reservation_confirmed', '日時を決めると、申し込んだ方に確定のメールを送ります。')} />
      <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={4} />}>
        {([list, teachers, types]) => {
          const active = teachers.filter((x) => x.active);
          // 講師が1人だけなら、選ぶ手間をなくす。日時の変更は、今の講師のまま始める
          const item = (t: TrialRequest) => {
            const teacherId = chosen || (active.length === 1 ? active[0]!.id : moves(t) ? (active.find((x) => x.name === t.reservation!.teacherName)?.id ?? '') : '');
            return (
            <li key={t.id} id={`t-${t.id}`} ref={jump} className="trial">
              <div className="spread">
                <h2>{t.name}</h2>
                <span>{t.status === 'new' ? <Flag>日時未定</Flag> : TRIAL_STATUS[t.status]}</span>
              </div>
              <dl className="facts">
                {(
                  [
                    [
                      '決まった日時',
                      t.reservation && (
                        <strong className="num">
                          <span className="nowrap">{fmtDate(t.reservation.startsAt)}</span><wbr />
                          <span className="nowrap">{fmtTimeRange(t.reservation.startsAt, t.reservation.endsAt)}</span>
                          <span className="summary-note">
                            <LessonLine teacher={t.reservation.teacherName} lesson={t.reservation.lessonTypeName} />
                          </span>
                        </strong>
                      ),
                    ],
                    ['希望の日時', t.preferredTimes],
                    ['楽器', t.instrument],
                    ['保護者', t.guardianName],
                    ['電話', t.phone && <a href={`tel:${t.phone}`}>{t.phone}</a>],
                    ['メール', <a href={`mailto:${t.email}`}><MailText>{t.email}</MailText></a>],
                    ['メッセージ', t.message && <span className="pre">{t.message}</span>],
                    ['申し込み', fmtDateTime(t.createdAt)],
                  ] as const
                ).map(
                  ([k, v]) =>
                    v && (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ),
                )}
              </dl>
              {(t.status === 'new' || t.status === 'scheduled') && (
                <div className="row">
                  {t.status === 'new' ? (
                    <Button variant={booking === t.id ? 'secondary' : 'primary'} aria-label={booking === t.id ? undefined : `${t.name}さんの日時を決める`} aria-expanded={booking === t.id} onClick={() => (setChosen(''), setBooking(booking === t.id ? null : t.id))}>
                      {booking === t.id ? '閉じる' : '日時を決める'}
                    </Button>
                  ) : (
                    // 体験の時間が来るまでは出さない
                    (!t.reservation || new Date(t.reservation.startsAt) < new Date()) && (
                      <Button variant="secondary" aria-label={`${t.name}さんの体験を実施済みにする`} pending={act.pending} onClick={() => void act.run(() => api.post(`/trial-requests/${t.id}/status`, { status: 'done' }), '実施済みにしました')}>
                        実施済みにする
                      </Button>
                    )
                  )}
                  {t.status === 'scheduled' && t.reservation && new Date(t.reservation.startsAt) > new Date() && (
                    <Button variant="secondary" aria-label={booking === t.id ? undefined : `${t.name}さんの体験の日時を変更する`} aria-expanded={booking === t.id} onClick={() => (setChosen(''), setBooking(booking === t.id ? null : t.id))}>
                      {booking === t.id ? '閉じる' : '日時を変更する'}
                    </Button>
                  )}
                  <button type="button" className="link-btn quiet" aria-label={`${t.name}さんの申し込みを取り消す`} onClick={() => setCancelTarget(t)}>
                    申し込みを取り消す
                  </button>
                </div>
              )}
              {/* 押し間違えたときに、元に戻せるようにする */}
              {t.status === 'done' && t.reservation && (
                <div className="row">
                  <button type="button" className="link-btn quiet" aria-label={`${t.name}さんの体験を日時確定に戻す`} disabled={act.pending} onClick={() => void act.run(() => api.post(`/trial-requests/${t.id}/status`, { status: 'scheduled' }), '日時確定に戻しました')}>
                    日時確定に戻す
                  </button>
                </div>
              )}
              {booking === t.id && (
                <div className="stack">
                  {moves(t) && <p>新しい日時を選ぶまで、今の予約は残ります。</p>}
                  <div className="grid-form">
                    <Select label="講師" value={teacherId} onChange={(e) => setChosen(e.target.value)}>
                      <option value="">選んでください</option>
                      {active.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                          {x.instruments.length > 0 && `（${x.instruments.join('、')}）`}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {teacherId && (
                    <SlotPicker
                      key={teacherId}
                      trial
                      teacherId={teacherId}
                      teacherName={teachers.find((x) => x.id === teacherId)?.name ?? ''}
                      types={types}
                      personLabel="お名前"
                      personName={t.name}
                      before={moves(t) ? t.reservation! : undefined}
                      title={moves(t) ? 'この日時に変更しますか' : 'この日時で決めますか'}
                      note={mail('reservation_confirmed', moves(t) ? `${t.name}さんに、日時の変更をメールでお知らせします。` : `${t.name}さんに、確定のメールを送ります。`)}
                      confirmLabel={moves(t) ? '変更する' : 'この日時に決める'}
                      pending={act.pending}
                      onBook={(x) =>
                        act.run(
                          () => api.post(`/trial-requests/${t.id}/reservations`, { teacherId, lessonTypeId: x.lessonTypeId, startsAt: x.startsAt }),
                          moves(t) ? '日時を変更しました' : '日時を決めました',
                        )
                      }
                    />
                  )}
                </div>
              )}
            </li>
            );
          };
          // 済んだものは畳む。対応が要るものだけを並べる
          const over = list.filter((t) => t.status === 'done' || t.status === 'cancelled');
          const live = list.filter((t) => !over.includes(t));
          return list.length === 0 ? (
            <Empty message="体験の申し込みはまだありません" />
          ) : (
            <div className="stack-lg">
              {live.length > 0 ? <ul className="list ruled">{live.map(item)}</ul> : <None>対応が必要な申し込みはありません</None>}
              {over.length > 0 && (
                <details>
                  <summary>終わった申し込み（{over.length}件）</summary>
                  <ul className="list ruled">{over.map(item)}</ul>
                </details>
              )}
            </div>
          );
        }}
      </Loadable>
      <ConfirmDialog
        open={!!cancelTarget}
        title={`${cancelTarget?.name ?? ''}さんの体験を取り消しますか`}
        destructive
        confirmLabel="取り消す"
        pending={act.pending}
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => {
          const t = cancelTarget!;
          void act.run(() => api.post(`/trial-requests/${t.id}/status`, { status: 'cancelled' }), '取り消しました');
        }}
      >
        {cancelTarget?.reservation && new Date(cancelTarget.reservation.startsAt) > new Date() ? (
          <div className="stack-sm">
            <p>
              {fmtDate(cancelTarget.reservation.startsAt)}
              {fmtTime(cancelTarget.reservation.startsAt)}の予約も取り消します。{mail('reservation_cancelled', '申し込んだ方には、次のメールを送ります。')}
            </p>
            {mail.on('reservation_cancelled') && <p className="last-record small">「次の体験レッスンの予約をキャンセルしました。またのお申し込みをお待ちしています。」</p>}
            <p>日時だけを変えるときは、取り消さずに「日時を変更する」を押してください。</p>
          </div>
        ) : (
          <p>取り消しのメールは送りません。必要なら、電話かメールで直接お伝えください。</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
