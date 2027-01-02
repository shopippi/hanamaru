import { fmtDateKey, fmtMonthShort } from '@hanamaru/ui';
import type { Home } from './api.js';

/** 使い切ったあと、来月分をいつ・どうすれば予約できるか（ホームと予約の画面で同じ文にする）。決まっていなければ空 */
export function nextText(h: Home): string {
  const next = fmtMonthShort(h.nextMonth.month);
  if (h.nextMonth.remaining > 0 && h.nextMonth.opensOn) return `${next}分は${fmtDateKey(h.nextMonth.opensOn)}から予約できます。`;
  if (h.student.scheduledStatus) return '';
  if (h.autopay && h.nextChargeOn) return `${next}分は、${fmtDateKey(h.nextChargeOn).replace(/（.*/, '')}にカードで引き落としたあと、予約できます。お手続きはいりません。`;
  return `${next}分は、${next}のお支払いの確認後に予約できます。`;
}

/** 余った回数を、いつまで使えるか。先月からの分と今月の分で期限が違うので、分けて書く（ホームと予約の画面で同じ文にする） */
export function carryText(h: Home): string[] {
  const month = fmtMonthShort(h.month);
  const next = fmtMonthShort(h.nextMonth.month);
  return [
    h.carried > 0 ? `${h.carried === h.remaining ? '' : `うち${h.carried}回は`}先月からの分で、${month}末まで使えます。` : '',
    h.carriesOver ? `${h.carried > 0 ? 'ほかの使わなかった回数は' : `${month}に使わなかった回数は`}、${next}1日に${next}分へ足します。${next}末まで使えます。` : '',
    h.expires ? `使わなかった回数は、${month}の末日でなくなります。` : '',
  ].filter(Boolean);
}

/** 教室の側の取り消しでなくなったレッスンの呼び方（ホームと予約一覧で同じにする） */
export const OFF_LABEL: Record<string, string> = {
  teacher: '講師の都合でお休み',
  school: '休講',
  rejected: 'お取りできませんでした',
  unpaid: '未払いのため取り消し',
};
export const offLabel = (kind: string | null): string => OFF_LABEL[kind ?? ''] ?? '教室で取り消し';

/** 今、新しく予約できるか（判定は API が行い、ここでは受け取った理由の有無だけを見る） */
export const canBook = (h: Home): boolean => !h.blocker && !h.creditBlocker;
