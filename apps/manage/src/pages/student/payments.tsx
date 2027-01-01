import { useState } from 'react';
import { Button, Panel, METHOD_LABEL, Select, fmtDate, fmtDateKey, fmtMonth, fmtMonthShort, fmtYen, monthKey, shiftMonthKey, useAction, useToast } from '@hanamaru/ui';
import { api, type Package } from '../../api.js';
import { CashDialog, Flag, MonthSelect, None } from '../../parts.js';
import { type Detail, PAY_STATUS } from './detail.js';

// 入金の記録と、現金の入金（PY-06）

const KIND: Record<string, string> = {
  enrollment: '入会',
  monthly: '月謝',
  one_off: '単発',
};


/** 現金の入金を記録する窓で、何を記録するか */
export type CashTarget = { kind: 'monthly'; month: string } | { kind: 'enrollment' };

export function PaymentsSection({ d, packages, open, setOpen, onChanged }: { d: Detail; packages: Package[]; open: CashTarget | null; setOpen: (t: CashTarget | null) => void; onChanged: () => void }) {
  const toast = useToast();
  const kind = open?.kind;
  // 未払いがあれば、いちばん古い月から記録する（今月分と取り違えないように）
  const monthly = d.payments.filter((p) => p.kind === 'monthly' && p.month);
  const oldest = monthly
    .filter((p) => p.status === 'pending' || p.status === 'failed')
    .map((p) => p.month!)
    .sort()[0];
  // 入会のお支払いには、その月の回数が含まれている。同じ月の月謝は受け取らない
  const covered = (m: string) => d.payments.some((p) => p.kind === 'enrollment' && p.status === 'succeeded' && p.month === m);
  const thisMonth = monthKey(new Date());
  const paid = (m: string) => monthly.some((p) => p.month === m && p.status === 'succeeded');
  const firstMonth = oldest ?? (covered(thisMonth) || paid(thisMonth) ? shiftMonthKey(thisMonth, 1) : thisMonth);
  const month = open?.kind === 'monthly' ? open.month : firstMonth;
  const [pkg, setPkg] = useState('');
  const record = monthly.find((p) => p.month === month);
  const alreadyPaid = record?.status === 'succeeded';
  const included = kind === 'monthly' && covered(month);
  // カードで引き落とす先の月。現金でも受け取ると二重になる（API も止める）
  const byCard = kind === 'monthly' && d.autopay && !d.scheduledStatus && !record && month > thisMonth;
  const chosen = packages.find((p) => p.id === pkg);
  const amount = kind === 'enrollment' ? (chosen ? chosen.admissionFee + chosen.lessonsPrice : null) : (record?.amount ?? d.monthlyAmount);
  const cash = useAction(async () => {
    try {
      if (kind === 'enrollment') {
        await api.post(`/students/${d.id}/enrollment/cash`, { packageId: pkg });
        toast('入会セットを入金済みにしました');
      } else {
        await api.post('/payments/cash', { studentId: d.id, month });
        toast('入金済みにしました。回数を付けました');
      }
      setOpen(null);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '記録できませんでした', 'error');
    }
  });
  // 単発の請求（教材費・発表会費など）の、まだ受け取っていない分
  const unpaid = d.charges.filter((c) => !c.paid);
  const [charge, setCharge] = useState<Detail['charges'][number] | null>(null);
  const payCharge = useAction(async (c: Detail['charges'][number]) => {
    try {
      await api.post(`/charge-items/${c.id}/paid`);
      toast(`「${c.title}」を入金済みにしました`);
      setCharge(null);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '記録できませんでした', 'error');
    }
  });
  const family = d.siblings.length > 0 ? `きょうだい（${d.siblings.join('さん、')}さん）の分と、取り違えていないか確かめてください。` : undefined;
  return (
    <Panel
      title="入金"
      flush
      actions={
        <button type="button" className="link-btn" onClick={() => (setPkg(''), setOpen(d.status === 'enrolling' ? { kind: 'enrollment' } : { kind: 'monthly', month: firstMonth }))}>
          現金の入金を記録する
        </button>
      }
    >
      {unpaid.length > 0 && (
        <ul className="list charge-due" aria-label="未払いの単発の請求">
          {unpaid.map((c) => (
            <li key={c.id} className="list-row">
              <span className="list-row-main">
                <span className="list-title">
                  {c.title}　<span className="num">{fmtYen(c.amount)}</span>
                </span>
                <span className="list-meta">
                  <Flag>未払い</Flag> {c.dueDate && `期限 ${fmtDateKey(c.dueDate)}`}
                </span>
              </span>
              <Button variant="secondary" aria-label={`${c.title}を入金済みにする`} onClick={() => setCharge(c)}>
                入金済みにする
              </Button>
            </li>
          ))}
        </ul>
      )}
      <CashDialog open={!!charge} studentName={d.name} what={charge?.title} amount={charge?.amount ?? null} effect={[]} kept="生徒の画面とCSV" note={family} pending={payCharge.pending} onCancel={() => setCharge(null)} onConfirm={() => charge && void payCharge.run(charge)} />
      {d.payments.length === 0 ? (
        unpaid.length === 0 && <None>入金の記録はありません</None>
      ) : (
        <table role="table" className="table rows-sm" aria-label="入金の記録">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">内容</th>
              <th role="columnheader" scope="col" className="num">
                金額（税込）
              </th>
              <th role="columnheader" scope="col">方法</th>
              <th role="columnheader" scope="col">状態</th>
              <th role="columnheader" scope="col">入金日</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {d.payments.map((p) => (
              <tr key={p.id} role="row" className="inline">
                <td role="cell" data-m="title" className="short">
                  {p.month && `${fmtMonth(p.month)}の`}
                  {KIND[p.kind]}
                </td>
                <td role="cell" data-m="end" className="num strong">
                  {fmtYen(p.amount)}
                </td>
                <td role="cell" className="short">{METHOD_LABEL[p.method]}</td>
                <td role="cell" className="short">{p.status === 'failed' || p.status === 'pending' ? <Flag>{PAY_STATUS[p.status]}</Flag> : PAY_STATUS[p.status]}</td>
                <td role="cell" className="nowrap muted">
                  {p.paidAt && fmtDate(p.paidAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <CashDialog
        open={open !== null}
        title={kind === 'enrollment' ? '入会のお支払いを現金で記録する' : undefined}
        studentName={d.name}
        what={kind === 'enrollment' ? chosen?.name : `${fmtMonth(month)}分の月謝`}
        amount={amount}
        effect={kind === 'enrollment' ? ['回数が付き、状態が「在籍中」になります。', '生徒に確認のメールが届きます。'] : ['回数が付き、生徒に確認のメールが届きます。', ...(d.billingMethod === 'card' ? ['カードの請求が残っていれば取り消します。'] : [])]}
        card={kind === 'monthly' && d.billingMethod === 'card'}
        note={family}
        kept={kind === 'enrollment' ? '生徒の画面とCSV' : undefined}
        blocked={
          included
            ? `${fmtMonth(month)}分は、入会のお支払いに含まれています。`
            : kind === 'monthly' && alreadyPaid
              ? `${fmtMonth(month)}分は入金済みです。`
              : byCard
                ? `${fmtMonthShort(month)}分は、${fmtMonthShort(month)}1日にカードから引き落とします。現金で受け取るときは、先に「基本情報」の支払い方法を現金に変えてください。`
                : kind === 'monthly' && amount === null
                  ? '月額コースが決まっていません。先に「基本情報」でコースを選んでください。'
                  : undefined
        }
        pending={cash.pending}
        onCancel={() => setOpen(null)}
        onConfirm={() => void cash.run()}
      >
        {kind === 'enrollment' ? (
          <Select label="入会セット" value={pkg} onChange={(e) => setPkg(e.target.value)}>
            <option value="">選んでください</option>
            {packages.filter((p) => p.active).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}（{fmtYen(p.admissionFee + p.lessonsPrice)}）
              </option>
            ))}
          </Select>
        ) : (
          <MonthSelect label="どの月の月謝ですか" value={month} onChange={(m) => setOpen({ kind: 'monthly', month: m })} />
        )}
      </CashDialog>
    </Panel>
  );
}
