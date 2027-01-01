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

/** 今、新しく予約できるか（判定は API が行い、ここでは受け取った理由の有無だけを見る） */
export const canBook = (h: Home): boolean => !h.blocker && !h.creditBlocker;
