import { useState } from 'react';
import { ConfirmDialog, Panel, Segmented, TextField, fmtDateTime, fmtMonth, fmtMonthShort, monthKey, useAction, useToast } from '@hanamaru/ui';
import { api } from '../../api.js';
import { MonthSelect, None } from '../../parts.js';
import { type Detail, expected, signedCount } from './detail.js';

// 回数と、その履歴（OP-04）

const REASON: Record<string, string> = {
  grant_enrollment: '入会セット',
  grant_monthly: '月謝',
  consume: '予約',
  refund: '予約の取り消し',
  expire: '失効',
  carryover: '繰り越し',
  adjust: '手動調整',
};
/** 履歴の1行の名前。予約で使った回は、そのあとどうなったか（欠席・回数を戻さない取り消し）まで書く */
const OUTCOME: Record<string, string> = { attended: '出席', absent: '欠席', late_cancel: '取り消し（回数は戻さない）' };
const reasonOf = (l: Detail['creditLedger'][number]) => (l.reason === 'consume' && l.outcome && OUTCOME[l.outcome]) || (REASON[l.reason] ?? l.reason);

export function CreditsSection({ d, onChanged }: { d: Detail; onChanged: () => void }) {
  const toast = useToast();
  const [month, setMonth] = useState(monthKey(new Date()));
  const [sign, setSign] = useState<'plus' | 'minus'>('plus');
  const [amount, setAmount] = useState('1');
  const delta = (sign === 'plus' ? 1 : -1) * Number(amount);
  const now = expected(d, month);
  const after = now + delta;
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  // この調整の番号。通信が切れて送り直しても、二重に足さない
  const [key, setKey] = useState('');
  const adjust = useAction(async () => {
    try {
      await api.post(`/students/${d.id}/credits`, {
        id: key,
        month,
        delta,
        note,
      });
      toast('回数を調整しました');
      setNote('');
      setAmount('1');
      setSign('plus');
      setOpen(false);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '調整できませんでした', 'error');
    }
  });
  return (
    <Panel
      title="回数"
      flush
      actions={
        <button type="button" className="link-btn" onClick={() => (setKey(crypto.randomUUID()), setOpen(true))}>
          回数を調整する
        </button>
      }
    >
      {d.creditLedger.length === 0 && d.credits.every((c) => c.remaining === 0) ? (
        <None>回数はまだ付いていません</None>
      ) : (
        <>
          <dl className="facts">
            {d.credits.map((c) => (
              <div key={c.month}>
                <dt>{fmtMonth(c.month)}</dt>
                <dd className="num">
                  残り{signedCount(expected(d, c.month))}回
                  {c.advance > 0 ? (
                    <span className="summary-note">
                      月謝で付く{c.advance}回を含みます。付く前でも、生徒が先に予約できます。
                    </span>
                  ) : (
                    expected(d, c.month) > c.remaining && <span className="summary-note">これから月謝で付く{expected(d, c.month) - c.remaining}回を含みます。</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <details>
            <summary>回数の履歴（{d.creditLedger.length}件）</summary>
            <div className="table-wrap">
            <table role="table" className="table rows-sm" aria-label="回数の履歴">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">対象月</th>
                  <th role="columnheader" scope="col">理由</th>
                  <th role="columnheader" scope="col" className="num">
                    増減
                  </th>
                  <th role="columnheader" scope="col">記録した日時</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {d.creditLedger.map((l) => (
                  <tr key={l.id} role="row" className="inline">
                    <td role="cell" className="short">{fmtMonth(l.month)}分</td>
                    <td role="cell" data-m="title">
                      {reasonOf(l)}
                      {l.lessonAt && <span className="list-meta num">{fmtDateTime(l.lessonAt)}のレッスン</span>}
                      {l.note && <span className="list-meta break">メモ: {l.note}</span>}
                    </td>
                    <td role="cell" data-m="end" className="num strong">
                      {l.delta > 0 ? `+${l.delta}` : `−${Math.abs(l.delta)}`}
                    </td>
                    <td role="cell" data-label="記録" className="nowrap muted">
                      {fmtDateTime(l.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </details>
        </>
      )}
      <ConfirmDialog open={open} title="回数を調整する" confirmLabel="調整する" pending={adjust.pending} confirmDisabled={!note.trim() || !delta || !month || (sign === 'minus' && after < 0)} onCancel={() => setOpen(false)} onConfirm={() => void adjust.run()}>
        <div className="stack">
          <MonthSelect label="対象月" from={-1} to={3} also={d.credits.map((c) => c.month)} value={month} onChange={setMonth} />
          <Segmented label="増やすか減らすか" full value={sign} options={[['plus', '増やす'], ['minus', '減らす']] as const} onChange={setSign} />
          <TextField label="回数" unit="回" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />
          {month && (
            <p className="before-after num" aria-live="polite">
              <span>{fmtMonth(month)}の残り</span>
              <span>
                {signedCount(now)}回 → <strong>{signedCount(after)}回</strong>
              </span>
            </p>
          )}
          {sign === 'minus' && after < 0 && <p className="strong">残りより多くは減らせません。</p>}
          <TextField label="理由" hint="履歴に残ります（例: 振替レッスン分）" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </ConfirmDialog>
    </Panel>
  );
}
