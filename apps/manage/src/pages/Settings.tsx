import { useState, type ReactNode } from 'react';
import { Checkbox, ConfirmDialog, Loadable, PageHeader, Panel, RowsSkeleton, SaveBar, Select, Skeleton, TextField, fmtDateTime, useAction, useLoad, useToast, useUnsaved } from '@hanamaru/ui';
import { api, type LessonType } from '../api.js';
import { None } from '../parts.js';

// 設定（3.8）、楽器・レッスンの種類・部屋、招待コード

type Settings = {
  contactPhone: string;
  contactEmail: string;
  publishWeeks: number;
  seriesMaxWeeks: number;
  reserveDeadlineHours: number;
  changeDeadlineHours: number;
  cancelDeadlineHours: number;
  cancelDeadlineMode: 'hoursBefore' | 'previousDayAt';
  cancelDeadlinePrevDayHour: number;
  approvalRequired: boolean;
  graceDays: number;
  carryoverEnabled: boolean;
  carryoverMax: number;
  selfRegistration: boolean;
  inviteCodeRegistration: boolean;
  trialPublicSlots: boolean;
  konbiniEnabled: boolean;
  paypayEnabled: boolean;
  notifications: Record<string, boolean>;
  sessionDays: number;
  maxFailedLogins: number;
  lockMinutes: number;
  resetTokenMinutes: number;
  inviteTokenDays: number;
  reminderHour: number;
  teacherPhotoRecommendedKB: number;
  teacherPhotoHardMaxMB: number;
  systemAlertIntervalHours: number;
  stripeEventRetentionDays: number;
  notificationBodyRetentionDays: number;
};

/** 送るかどうかを選べるメール。招待・パスワード再設定・システムの要確認は常に送る（API の ALWAYS_SENT、NT-02） */
const NOTIFY_GROUPS: [string, [string, string][]][] = [
  [
    '予約',
    [
      ['reservation_confirmed', '予約の確定'],
      ['reservation_changed', '予約の変更'],
      ['reservation_cancelled', '予約のキャンセル'],
      ['reservation_reminder', '前日のお知らせ'],
    ],
  ],
  [
    'お支払い',
    [
      ['payment_succeeded', 'お支払いの確認'],
      ['payment_failed', '決済失敗'],
      ['payment_link', 'コンビニ・PayPayの支払いリンク'],
      ['card_registration', 'カード登録のお願い'],
    ],
  ],
  ['その他', [['trial_request', '体験の申し込み']]],
];

/** 左に項目の名前、右にチェックの行。ほかの入力欄と左端をそろえる */
const Checks = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="field checks" role="group" aria-label={label}>
    <span className="field-label" aria-hidden="true">
      {label}
    </span>
    <div>{children}</div>
  </div>
);

export function SettingsPage() {
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<Settings>('/settings'), []);
  const [draft, setDraft] = useState<Settings | null>(null);
  useUnsaved(draft !== null);
  const [shortening, setShortening] = useState(false);
  const save = useAction(async (s: Settings) => {
    try {
      await api.patch('/settings', s);
      toast('設定を保存しました');
      setDraft(null);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存できませんでした', 'error');
    }
  });
  return (
    <div>
      <PageHeader title="設定" />
      <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={9} />}>
        {(loaded) => {
          const s = draft ?? loaded;
          const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft({ ...s, [k]: v });
          const numField = (k: keyof Settings, label: string, unit: string, hint?: string) => (
            <TextField label={label} unit={unit} hint={hint} inputMode="numeric" value={String(s[k])} error={(s[k] as unknown) === '' ? '数字を入力してください' : undefined} onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '');
              // 消した途中を 0 として保存しない
              set(k, (v === '' ? '' : Number(v)) as never);
            }} />
          );
          const check = (k: keyof Settings, label: string) => <Checkbox label={label} checked={s[k] as boolean} onChange={(e) => set(k, e.target.checked as never)} />;
          const blank = Object.entries(s).some(([k, v]) => (v as unknown) === '' && k !== 'contactPhone' && k !== 'contactEmail');
          return (
            <div className="stack-xl settings">
              <Panel title="教室の連絡先">
                <div className="stack">
                  <TextField label="電話番号" optional type="tel" inputMode="tel" value={s.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} />
                  <TextField label="メールアドレス" optional type="email" inputMode="email" value={s.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} />
                  <p className="small muted">入力したものだけを、生徒の画面とお知らせのメールに出します。</p>
                </div>
              </Panel>
              <Panel title="予約">
                <div className="stack">
                  {numField('publishWeeks', '生徒が予約できる期間', '週間先まで')}
                  {numField('reserveDeadlineHours', '予約の締切', '時間前まで')}
                  {numField('changeDeadlineHours', '変更の締切', '時間前まで')}
                  <Select
                    label="キャンセルの締切"
                    hint="これより後のキャンセルは、回数が戻りません"
                    value={s.cancelDeadlineMode}
                    onChange={(e) => set('cancelDeadlineMode', e.target.value as Settings['cancelDeadlineMode'])}
                  >
                    <option value="previousDayAt">前日の決まった時刻まで</option>
                    <option value="hoursBefore">レッスンの何時間前まで</option>
                  </Select>
                  {s.cancelDeadlineMode === 'previousDayAt' ? numField('cancelDeadlinePrevDayHour', '締切の時刻', '時まで') : numField('cancelDeadlineHours', '締切の時間', '時間前まで')}
                  <Checks label="予約の承認">{check('approvalRequired', '予約は、管理者が承認してから確定する')}</Checks>
                </div>
              </Panel>
              <Panel title="回数とお支払い">
                <div className="stack">
                  <Checks label="余った回数">{check('carryoverEnabled', '余った回数を翌月に繰り越す')}</Checks>
                  {s.carryoverEnabled && numField('carryoverMax', '繰り越せる回数', '回まで')}
                  {numField('graceDays', '未払いの猶予', '日間', '毎月1日から数えます。過ぎると、その月の予約を自動で取り消し、生徒にメールします。入金を確認するまで、新しい予約もできません。')}
                  <Checks label="支払い方法">
                    {check('konbiniEnabled', 'コンビニ払いを使う')}
                    {check('paypayEnabled', 'PayPayを使う')}
                    <p className="small muted">カードと現金は、いつでも使えます。コンビニ払いとPayPayは、Stripeの審査が通ってから選んでください。</p>
                  </Checks>
                </div>
              </Panel>
              <Panel title="生徒の登録">
                <div className="stack">
                  <Checks label="登録のしかた">
                    {check('selfRegistration', '生徒が自分で登録できるようにする（管理者の承認が必要）')}
                    {check('inviteCodeRegistration', '招待コードで登録できるようにする')}
                  </Checks>
                  <Checks label="体験の予約">{check('trialPublicSlots', '体験専用の時間を、だれでも予約できるようにする')}</Checks>
                </div>
              </Panel>
              <Panel title="メールのお知らせ">
                <div className="stack notify">
                  {NOTIFY_GROUPS.map(([group, items]) => (
                    <fieldset key={group}>
                      <legend className="field-label">{group}</legend>
                      {items.map(([k, label]) => (
                        <Checkbox key={k} label={label} checked={s.notifications[k] !== false} onChange={(e) => set('notifications', { ...s.notifications, [k]: e.target.checked })} />
                      ))}
                    </fieldset>
                  ))}
                  {numField('reminderHour', '前日のお知らせを送る時刻', '時')}
                  <p className="small muted">招待、パスワードの再設定、システムの不具合のお知らせは、設定にかかわらず送ります。</p>
                </div>
              </Panel>
              <details>
                <summary>ふだん変えない設定</summary>
                <div className="stack">
                  {numField('seriesMaxWeeks', '繰り返し予約で一度に作れる期間', '週間')}
                  {numField('sessionDays', 'ログインしたままにする期間', '日間')}
                  {numField('maxFailedLogins', 'ログインを止めるまでの失敗回数', '回')}
                  {numField('lockMinutes', 'ログインを止める時間', '分間')}
                  {numField('resetTokenMinutes', 'パスワード再設定のリンクが使える時間', '分間')}
                  {numField('inviteTokenDays', '招待のリンクが使える期間', '日間')}
                  {numField('teacherPhotoRecommendedKB', '講師の写真のおすすめの大きさ', 'KBまで', '超えると、編集画面に「画質を下げる」を出します。')}
                  {numField('teacherPhotoHardMaxMB', '講師の写真の上限', 'MBまで')}
                  {numField('systemAlertIntervalHours', 'システムの失敗が続くときに、もう一度知らせる間隔', '時間ごと')}
                  {numField('stripeEventRetentionDays', 'Stripeの通知の記録を残す期間', '日間')}
                  {numField('notificationBodyRetentionDays', '送ったメールの本文を残す期間', '日間', '過ぎたら本文だけを消し、送った記録は残します。')}
                </div>
              </details>
              <SaveBar changed={draft !== null} pending={save.pending} disabled={blank} onSave={() => (Number(s.graceDays) < loaded.graceDays ? setShortening(true) : void save.run(s))} onReset={() => setDraft(null)} />
              <ConfirmDialog
                open={shortening}
                title="予約が取り消される生徒がいないか、確かめてください"
                confirmLabel="短くして保存する"
                pending={save.pending}
                onCancel={() => setShortening(false)}
                onConfirm={() => void save.run(s).finally(() => setShortening(false))}
              >
                <p>
                  未払いの猶予を、{loaded.graceDays}日から{s.graceDays}日に短くします。すでに{s.graceDays}日を過ぎている未払いの生徒は、このあとすぐにその月の予約が取り消され、メールが届きます。
                </p>
              </ConfirmDialog>
              <Catalog />
              <InviteCodes />
            </div>
          );
        }}
      </Loadable>
    </div>
  );
}

function Catalog() {
  const toast = useToast();
  const { state, reload } = useLoad(() => Promise.all([api.get<LessonType[]>('/lesson-types'), api.get<{ id: string; name: string; active: boolean }[]>('/rooms')]), []);
  const [lt, setLt] = useState({ name: '', kind: 'private', durationMinutes: '60', capacity: '1', online: false });
  const [room, setRoom] = useState('');
  const run = useAction(async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存できませんでした', 'error');
    }
  });
  const [adding, setAdding] = useState<'type' | 'room' | null>(null);
  return (
    <Loadable state={state} reload={reload} skeleton={<Skeleton lines={6} />}>
      {([types, rooms]) => (
        <>
          <Panel
            title="レッスンの種類"
            flush
            actions={
              <button type="button" className="link-btn" aria-label="レッスンの種類を追加する" onClick={() => setAdding('type')}>
                追加する
              </button>
            }
          >
            {types.length === 0 ? (
              <None>レッスンの種類はまだありません</None>
            ) : (
              <ul className="list">
                {types.map((t) => (
                  <li key={t.id} className="list-row">
                    <span className="list-row-main">
                      <span className="list-title">
                        {t.name}
                        {!t.active && '（停止中）'}
                      </span>
                      <span className="list-meta">
                        {t.kind === 'group' ? `グループ（定員${t.capacity}人）` : '個人'}・{t.durationMinutes}分{t.online ? '・オンライン' : ''}
                      </span>
                    </span>
                    <button type="button" className={t.active ? 'link-btn quiet' : 'link-btn'} aria-label={`${t.name}を${t.active ? '停止する' : '再開する'}`} disabled={run.pending} onClick={() => void run.run(() => api.patch(`/lesson-types/${t.id}`, { ...t, active: !t.active }), t.active ? `${t.name}を停止しました` : `${t.name}を再開しました`)}>
                      {t.active ? '停止する' : '再開する'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel
            title="部屋"
            flush
            actions={
              <button type="button" className="link-btn" aria-label="部屋を追加する" onClick={() => setAdding('room')}>
                追加する
              </button>
            }
          >
            {rooms.length === 0 ? (
              <None>部屋はまだありません</None>
            ) : (
              <ul className="list">
                {rooms.map((r) => (
                  <li key={r.id} className="list-row">
                    <span className="list-row-main">
                      <span className="list-title">
                        {r.name}
                        {!r.active && '（停止中）'}
                      </span>
                    </span>
                    <button type="button" className={r.active ? 'link-btn quiet' : 'link-btn'} aria-label={`${r.name}を${r.active ? '停止する' : '再開する'}`} disabled={run.pending} onClick={() => void run.run(() => api.patch(`/rooms/${r.id}`, { name: r.name, active: !r.active }), r.active ? `${r.name}を停止しました` : `${r.name}を再開しました`)}>
                      {r.active ? '停止する' : '再開する'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <ConfirmDialog
            open={adding === 'type'}
            title="レッスンの種類を追加する"
            confirmLabel="追加する"
            pending={run.pending}
            confirmDisabled={!lt.name.trim() || !Number(lt.durationMinutes)}
            onCancel={() => setAdding(null)}
            onConfirm={() =>
              void run.run(async () => {
                await api.post('/lesson-types', { name: lt.name, kind: lt.kind, durationMinutes: Number(lt.durationMinutes), capacity: Number(lt.capacity), online: lt.online });
                setLt({ name: '', kind: 'private', durationMinutes: '60', capacity: '1', online: false });
                setAdding(null);
              }, 'レッスンの種類を追加しました')
            }
          >
            <div className="stack">
              <TextField label="名前" hint="例: ピアノ（対面）60分" value={lt.name} onChange={(e) => setLt({ ...lt, name: e.target.value })} />
              <Select label="人数" value={lt.kind} onChange={(e) => setLt({ ...lt, kind: e.target.value })}>
                <option value="private">個人</option>
                <option value="group">グループ</option>
              </Select>
              {lt.kind === 'group' && <TextField label="定員" unit="人" inputMode="numeric" value={lt.capacity} onChange={(e) => setLt({ ...lt, capacity: e.target.value.replace(/\D/g, '') })} />}
              <TextField label="時間" unit="分" inputMode="numeric" value={lt.durationMinutes} onChange={(e) => setLt({ ...lt, durationMinutes: e.target.value.replace(/\D/g, '') })} />
              <div>
                <Checkbox label="オンラインのレッスン" checked={lt.online} onChange={(e) => setLt({ ...lt, online: e.target.checked })} />
                <p className="small muted">教室の受付時間に関係なく、講師の空き時間で予約できます。</p>
              </div>
            </div>
          </ConfirmDialog>
          <ConfirmDialog
            open={adding === 'room'}
            title="部屋を追加する"
            confirmLabel="追加する"
            pending={run.pending}
            confirmDisabled={!room.trim()}
            onCancel={() => setAdding(null)}
            onConfirm={() =>
              void run.run(async () => {
                await api.post('/rooms', { name: room });
                setRoom('');
                setAdding(null);
              }, '部屋を追加しました')
            }
          >
            <TextField label="部屋の名前" value={room} onChange={(e) => setRoom(e.target.value)} />
          </ConfirmDialog>
        </>
      )}
    </Loadable>
  );
}

function InviteCodes() {
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<{ id: string; code: string; expiresAt: string | null; maxUses: number | null; usedCount: number; active: boolean }[]>('/invite-codes'), []);
  const create = useAction(async () => {
    try {
      await api.post('/invite-codes', { validDays: 30 });
      toast('招待コードを作りました（30日間有効）');
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '招待コードを作れませんでした', 'error');
    }
  });
  const [target, setTarget] = useState<{ id: string; code: string } | null>(null);
  const stop = useAction(async (id: string) => {
    try {
      await api.del(`/invite-codes/${id}`);
      toast('招待コードを停止しました');
      setTarget(null);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '停止できませんでした', 'error');
    }
  });
  return (
    <Panel
      title="招待コード"
      flush
      actions={
        <button type="button" className="link-btn" disabled={create.pending} onClick={() => void create.run()}>
          招待コードを作る
        </button>
      }
    >
      <Loadable state={state} reload={reload} skeleton={<Skeleton lines={3} />}>
        {(list) =>
          list.length === 0 ? (
            <None>招待コードはまだありません。「招待コードで登録できるようにする」を選ぶと使えます。</None>
          ) : (
            <ul className="list">
              {list.map((c) => (
                <li key={c.id} className="list-row">
                  <span className="list-row-main">
                    <code className="list-title">{c.code}</code>
                    <span className="list-meta">
                      {c.active ? (c.expiresAt ? `${fmtDateTime(c.expiresAt)}まで` : '期限なし') : '停止中'}・{c.usedCount}回使用
                    </span>
                  </span>
                  {c.active && (
                    <button type="button" className="link-btn quiet" aria-label={`招待コード ${c.code} を停止する`} onClick={() => setTarget(c)}>
                      停止する
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Loadable>
      <ConfirmDialog open={!!target} title="この招待コードを停止しますか" confirmLabel="停止する" pending={stop.pending} onCancel={() => setTarget(null)} onConfirm={() => target && void stop.run(target.id)}>
        <p>
          <code>{target?.code}</code>では登録できなくなります。元には戻せません。
        </p>
      </ConfirmDialog>
    </Panel>
  );
}
