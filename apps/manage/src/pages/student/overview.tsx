import { useState } from 'react';
import { Link } from 'react-router-dom';
import { dateKey, fmtDate, fmtMonthShort, fmtTime, monthKey } from '@hanamaru/ui';
import { type Course } from '../../api.js';
import { Flag } from '../../parts.js';
import { type Detail, balance, PAY_STATUS } from './detail.js';

// 生徒の詳細のいちばん上。残り・月謝・次の予約

/** 今月の回数券を、生徒の画面と同じ並びで小さく出す。塗り＝使った分、枠＝予約、空き＝残り */
const USED: [string, string][] = [
  ['attended', '出席'],
  ['absent', '欠席'],
  ['late_cancel', '取り消し（回数は戻さない）'],
];
function MiniTicket({ d, month }: { d: Detail; month: string }) {
  const taken = d.creditLedger.filter((l) => l.month === month && l.reason === 'consume' && l.outcome);
  const count = (o: string) => taken.filter((l) => l.outcome === o).length;
  const used = USED.map(([o, label]) => [label, count(o)] as const).filter(([, n]) => n > 0);
  const spent = used.reduce((n, [, x]) => n + x, 0);
  const left = Math.max(0, balance(d, month));
  const marks = [...Array<string>(spent).fill('used'), ...Array<string>(taken.length - spent).fill('booked'), ...Array<string>(left).fill('')];
  if (marks.length === 0) return null;
  const words = [...used, ['予約', taken.length - spent] as const].filter(([, n]) => n > 0).map(([label, n]) => `${label}${n}回`);
  return (
    <>
      <span className="mini-ticket" aria-hidden="true">
        {marks.map((m, i) => (
          <span key={i} className={m || undefined} />
        ))}
      </span>
      {words.length > 0 && <span className="list-meta">{words.join('、')}</span>}
    </>
  );
}

/** いちばん先に知りたいこと。残り・コース・今月の入金・連絡先 */
export function Overview({ d, courses }: { d: Detail; courses: Course[] }) {
  const month = monthKey(new Date());
  const paid = d.payments.find((p) => p.month === month && p.kind === 'monthly');
  const phone = d.phone;
  // 電話で「次はいつですか」と聞かれたときに、その場で答えられるように
  const coming = d.creditLedger
    .filter((l) => l.reason === 'consume' && l.lessonAt && (l.outcome === 'booked' || l.outcome === 'pending') && new Date(l.lessonAt) > new Date())
    .map((l) => ({ at: l.lessonAt!, id: l.reservationId }))
    .sort((a, b) => a.at.localeCompare(b.at));
  const [all, setAll] = useState(false);
  return (
    <dl className="overview">
      <div>
        <dt>{fmtMonthShort(month)}の残り</dt>
        <dd className="num">
          <strong>{balance(d, month)}</strong>回
          <MiniTicket d={d} month={month} />
        </dd>
      </div>
      <div>
        <dt>{fmtMonthShort(month)}の月謝</dt>
        <dd>{paid ? paid.status === 'failed' || paid.status === 'pending' ? <Flag>{PAY_STATUS[paid.status]}</Flag> : PAY_STATUS[paid.status] : d.enrollmentMonths.includes(month) ? '入会のお支払いに含む' : '請求なし'}</dd>
      </div>
      <div>
        <dt>次の予約</dt>
        <dd>
          {coming.length === 0
            ? 'なし'
            : (all ? coming : coming.slice(0, 3)).map(({ at, id }) => (
                <Link key={at} className="next-at num" to={`/calendar?date=${dateKey(at)}${id ? `&r=${id}` : ''}`}>
                  {fmtDate(at)}
                  {fmtTime(at)}
                </Link>
              ))}
          {!all && coming.length > 3 && (
            <button type="button" className="link-btn" onClick={() => setAll(true)}>
              ほか{coming.length - 3}件も見る
            </button>
          )}
        </dd>
      </div>
      <div>
        <dt>コース</dt>
        <dd>{courses.find((c) => c.id === d.courseId)?.name ?? '未設定'}</dd>
      </div>
      <div>
        <dt>電話</dt>
        <dd>{phone ? <a href={`tel:${phone}`}>{phone}</a> : '登録なし'}</dd>
      </div>
    </dl>
  );
}
