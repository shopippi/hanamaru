import { monthKey } from '@hanamaru/ui';
import { type StudentStatus } from '../../api.js';
import { type Credit, type Planned } from '../../parts.js';

// 生徒の詳細の、どの欄でも使う形と言葉

export interface Detail {
  id: string;
  name: string;
  guardianName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  status: StudentStatus;
  approved: boolean;
  scheduledStatus: StudentStatus | null;
  scheduledStatusAt: string | null;
  courseId: string | null;
  billingMethod: string;
  /** この生徒の月謝。コースが未設定なら null */
  monthlyAmount: number | null;
  /** 翌月以降に入っている予約の数（休会・退会にすると取り消される） */
  laterReservations: number;
  /** これからの予約の日時 */
  upcoming: string[];
  /** カード払いなのにカードが未登録（PY-03） */
  needsCard: boolean;
  /** カードの自動引き落としが動いている */
  autopay: boolean;
  adminNote: string;
  teacherNote: string;
  accountEmail: string | null;
  /** まだパスワードを決めていない（招待を送り直せる） */
  invitePending: boolean;
  /** 同じログインを使う、きょうだいの名前 */
  siblings: string[];
  /** 単発の請求（PY-17） */
  charges: { id: string; title: string; amount: number; dueDate: string | null; paid: boolean }[];
  teachers: { id: string; name: string }[];
  lessonRecords: {
    id: string;
    startsAt: string;
    teacherName: string;
    content: string;
    progress: string;
  }[];
  /** 今月から先の、月ごとの残り回数（先に使える翌月分も含む） */
  credits: Credit[];
  /** 月ごとの見込みの残り。これから月謝で付く回数も数える */
  planned: Planned;
  /** 月謝が、入会のお支払いに含まれている月 */
  enrollmentMonths: string[];
  /** 月謝が未払いのまま猶予を過ぎた月 */
  unpaidMonths: string[];
  /** 今月分の月謝の猶予の最後の日（'YYYY-MM-DD'） */
  graceUntil: string;
  creditLedger: {
    id: string;
    month: string;
    delta: number;
    reason: string;
    note: string;
    createdAt: string;
    /** どのレッスンの分か（予約と、その取り消し） */
    lessonAt: string | null;
    reservationId: string | null;
    /** 予約した回数が、そのあとどうなったか。取り消して回数が戻ったものは null */
    outcome: string | null;
  }[];
  payments: {
    id: string;
    kind: string;
    method: string;
    month: string | null;
    amount: number;
    status: string;
    paidAt: string | null;
  }[];
}

export const PAY_STATUS: Record<string, string> = {
  pending: '未払い',
  succeeded: '入金済み',
  failed: '決済失敗',
  cancelled: '取り消し',
};

/** これからの月の残り。まだ付いていない月謝の分も数える（数えないと、ずっと先まで「不足」に見える） */
export const expected = (d: Detail, month: string) => (month > monthKey(new Date()) ? (d.planned[month] ?? balance(d, month)) : balance(d, month));
export const signedCount = (n: number) => (n < 0 ? `−${-n}` : String(n));
/** その月の残り回数。今月から先は API の値（先に使える翌月分も含む）、過ぎた月は履歴の合計 */
export const balance = (d: Detail, month: string) => d.credits.find((c) => c.month === month)?.remaining ?? d.creditLedger.filter((l) => l.month === month).reduce((n, l) => n + l.delta, 0);
