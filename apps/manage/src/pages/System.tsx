import { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  IconCheck,
  IconInfo,
  Loadable,
  PageHeader,
  Panel,
  RowsSkeleton,
  Warning,
  fmtDateTime,
  fmtTime,
  useAction,
  useLoad,
  useToast,
} from '@hanamaru/ui';
import { api } from '../api.js';
import { Flag, None } from '../parts.js';

// システムの状態（OP-05〜OP-08）。開発者に頼まなくても、止まっている処理や届かなかった通知に気づけるようにする

type State = 'ok' | 'attention' | 'unset';

interface SystemStatus {
  version: string | null;
  builtAt: string | null;
  checkedAt: string;
  database: { ok: boolean; migrationsApplied: number | null; migrationsTotal: number; state: State };
  jobs: {
    name: string;
    label: string;
    lastStartedAt: string | null;
    lastSucceededAt: string | null;
    lastFailedAt: string | null;
    lastError: string | null;
    consecutiveFailures: number;
    stale: boolean;
    state: State;
  }[];
  stripeWebhook: { lastReceivedAt: string | null; lastFailedAt: string | null; lastError: string | null; consecutiveFailures: number; state: State };
  notifications: {
    failedCount: number;
    gaveUpCount: number;
    deliveryConfigured: boolean;
    state: State;
    failed: {
      id: string;
      type: string;
      recipient: string;
      subject: string;
      attempts: number;
      nextRetryAt: string | null;
      error: string | null;
      createdAt: string;
      canResend: boolean;
    }[];
  };
  backup: { lastSucceededAt: string | null; state: State };
  attention: string[];
}

/** 動いているものは文字だけ、人が見るべきものだけ札にする */
function StateText({ state }: { state: State }) {
  if (state === 'attention') return <Flag>要確認</Flag>;
  return <>{state === 'unset' ? '未設定' : '正常'}</>;
}

const at = (d: string | null) => (d ? fmtDateTime(d) : '記録なし');

export function SystemPage() {
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<SystemStatus>('/system'), []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<SystemStatus['notifications']['failed'][number] | null>(null);
  const act = useAction(async (id: string, kind: 'resend' | 'dismiss') => {
    setBusyId(id);
    try {
      await api.post(`/system/notifications/${id}/${kind}`, {});
      toast(kind === 'resend' ? 'メールを送り直しました' : '確認済みにしました');
      setDismissing(null);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '処理できませんでした', 'error');
    } finally {
      setBusyId(null);
    }
  });

  return (
    <div>
      <PageHeader
        title="システムの状態"
        description="要確認が出たときは、管理者にメールでも知らせます。"
        actions={
          <Button variant="secondary" onClick={reload}>
            再読み込み
          </Button>
        }
      />
      <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={6} />}>
        {(s) => {
          // まだ設定していない機能があるうちは、「問題はありません」と言い切らない
          const unset = [!s.notifications.deliveryConfigured && 'メール', s.stripeWebhook.state === 'unset' && 'Stripe', s.backup.state === 'unset' && 'バックアップ'].filter(Boolean);
          return (
          <div className="stack-xl">
            {s.attention.length > 0 ? (
              <Warning title={`要確認（${s.attention.length}件）`}>
                <ul className="todo-list">
                  {s.attention.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </Warning>
            ) : (
              <p className="all-clear">
                {unset.length > 0 ? <IconInfo size={18} /> : <IconCheck size={18} />}
                <span>
                  {unset.length > 0 ? `未設定の機能があります（${unset.join('、')}）` : '問題はありません'}<wbr /><span className="muted">（{fmtDateTime(s.checkedAt)}時点）</span>
                </span>
              </p>
            )}

            <Panel title="届けられなかったメール" flush>
              {!s.notifications.deliveryConfigured && (
                <p className="none-yet">メールを送る設定がまだのため、送らずに記録だけしています。開発者に連絡してください。</p>
              )}
              {s.notifications.failed.length === 0 ? (
                s.notifications.deliveryConfigured && <None>届けられなかったメールはありません</None>
              ) : (
                <ul className="list">
                  {s.notifications.failed.map((n) => (
                    <li key={n.id} className="list-row">
                      <span className="list-row-main">
                        <span className="list-title">{n.subject}</span>
                        <span className="list-meta break">
                          {n.recipient}・{fmtDateTime(n.createdAt)}
                        </span>
                        <span className="small">
                          {n.nextRetryAt ? `${fmtTime(n.nextRetryAt)}ごろ自動で送り直します` : `${n.attempts}回送れませんでした`}
                          {n.error && `（${n.error}）`}
                        </span>
                        {!n.canResend && <span className="list-meta">リンクを含むため送り直せません。招待か再設定を、もう一度行ってください。</span>}
                      </span>
                      <span className="row">
                        {n.canResend && (
                          <Button variant="secondary" aria-label={`${n.recipient}への「${n.subject}」を送り直す`} onClick={() => void act.run(n.id, 'resend')} pending={busyId === n.id} pendingLabel="送っています…" disabled={act.pending && busyId !== n.id}>
                            送り直す
                          </Button>
                        )}
                        <Button variant="quiet" onClick={() => setDismissing(n)} disabled={act.pending}>
                          確認済みにする
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="各機能の状態" flush>
              <dl className="facts wide">
                <div>
                  <dt>Stripeの通知</dt>
                  <dd>
                    {s.stripeWebhook.state === 'unset' ? '未設定' : <StateText state={s.stripeWebhook.state} />}
                    <span className="list-meta">{s.stripeWebhook.lastReceivedAt ? `最後の受信 ${fmtDateTime(s.stripeWebhook.lastReceivedAt)}` : 'Stripeをつなぐと、受信した時刻が出ます'}</span>
                    {s.stripeWebhook.consecutiveFailures > 0 && (
                      <span className="small break">
                        {s.stripeWebhook.consecutiveFailures}回続けて失敗（{at(s.stripeWebhook.lastFailedAt)}）: {s.stripeWebhook.lastError}。Stripeが自動で送り直します。続くときは開発者に連絡してください。
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>バックアップ</dt>
                  <dd>
                    <StateText state={s.backup.state} />
                    <span className="list-meta">{s.backup.state === 'unset' ? 'バックアップの記録はまだありません' : `最後に成功 ${at(s.backup.lastSucceededAt)}`}</span>
                  </dd>
                </div>
                <div>
                  <dt>データベース</dt>
                  <dd>
                    <StateText state={s.database.state} />
                    {s.database.state === 'attention' && <span className="list-meta">更新が終わっていません。開発者に連絡してください。</span>}
                  </dd>
                </div>
                <div>
                  <dt>バージョン</dt>
                  <dd>
                    {s.version ?? '記録なし'}
                    {s.builtAt && <span className="list-meta">{fmtDateTime(s.builtAt)}に作成</span>}
                  </dd>
                </div>
              </dl>
              <details open={s.jobs.some((j) => j.state === 'attention')}>
                <summary>定期処理（{s.jobs.length}件）</summary>
                <dl className="facts wide">
                  {s.jobs.map((j) => (
                    <div key={j.name}>
                      <dt>{j.label}</dt>
                      <dd>
                        {j.state === 'attention' ? <Flag>要確認</Flag> : j.lastSucceededAt ? '正常' : '未実行'}
                        {(j.consecutiveFailures > 0 || j.stale || j.lastSucceededAt) && <span className="list-meta break">
                          {j.consecutiveFailures > 0
                            ? `${j.consecutiveFailures}回続けて失敗: ${j.lastError ?? ''}`
                            : j.stale
                              ? '1時間以上動いていません'
                              : `最後に成功 ${fmtDateTime(j.lastSucceededAt!)}`}
                        </span>}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            </Panel>
          </div>
          );
        }}
      </Loadable>
      <ConfirmDialog
        open={!!dismissing}
        title="このメールを確認済みにしますか"
        confirmLabel="確認済みにする"
        pending={act.pending}
        onCancel={() => setDismissing(null)}
        onConfirm={() => {
          void act.run(dismissing!.id, 'dismiss');
        }}
      >
        <p>「{dismissing?.subject}」を一覧から外し、もう送り直しません。{dismissing?.recipient}には届いていないので、必要なら直接お伝えください。</p>
      </ConfirmDialog>
    </div>
  );
}
