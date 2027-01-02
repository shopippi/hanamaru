import { createApi } from '@hanamaru/ui';

export const api = createApi('/api', {
  // ログインが切れていたらログイン画面へ（ST-06）
  onLoginRequired: () => {
    if (!location.pathname.startsWith('/login')) location.assign(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
  },
});

/** 公開トップに置く利用規約のページ。入会時の同意（3.11）でリンクする */
export const TERMS_URL = import.meta.env.VITE_TERMS_URL as string | undefined;
/** 公開ホームページ。体験の申し込みから、料金と場所の案内へつなぐ（3.11: 金額は画面に持たない） */
export const SITE_URL = import.meta.env.VITE_SITE_URL as string | undefined;
export const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

export interface StudentSummary {
  id: string;
  name: string;
  status: string;
  /** お支払いが要る（引き落としの失敗、自分で払う月謝の未払い） */
  paymentDue: boolean;
}

export interface Home {
  student: { id: string; name: string; status: string; scheduledStatus: string | null; scheduledStatusAt: string | null };
  month: string;
  remaining: number;
  /** opensOn: まだ公開していないとき、予約の受付が始まる日 */
  nextMonth: { month: string; remaining: number; opensOn: string | null };
  nextReservation: { id: string; startsAt: string; endsAt: string; status: string; teacherName: string; lessonTypeName: string; online: boolean; canChange: boolean; canCancel: boolean } | null;
  /** 直近に予約したレッスン。予約の画面で、はじめに選んでおく */
  usual: { teacherId: string; lessonTypeName: string } | null;
  /** 残り回数のうち、先月から繰り越した分（今月末まで。PY-07） */
  carried: number;
  /** 先月から繰り越して、今月に足した回数 */
  carriedIn: number;
  /** 使わなかった分が翌月末まで使える（PY-07） */
  carriesOver: boolean;
  /** 使わなかった分が、今月の末日でなくなる */
  expires: boolean;
  /** 前の月から残っている未払いの月謝（金額は税込） */
  overdue: { month: string; amount: number }[];
  payment: 'paid' | 'confirming' | 'unpaid' | 'failed' | 'none';
  /** 引き落とせなかった月謝を、今すぐ払う画面を開ける（PY-11） */
  invoicePayable: boolean;
  /** 今月分の金額（税込） */
  paymentAmount: number | null;
  /** 次にカードから引き落とす日（'YYYY-MM-DD'） */
  nextChargeOn: string | null;
  autopay: boolean;
  /** カード払いなのにカードが未登録。登録をお願いする（PY-03） */
  needsCard: boolean;
  /** 今月分のカード払いを、自動課金ではなく自分で払う月 */
  cardPaymentDue: boolean;
  /** コンビニ・PayPay の今月分の決済画面を開ける（PY-16） */
  paymentLinkAvailable: boolean;
  course: { name: string; lessonsPerMonth: number } | null;
  blocker: string | null;
  /** 回数を使い切っていて予約できない理由（RS-02）。日時の変更は止めない */
  creditBlocker: string | null;
  /** 予約を公開している月ごとの残り回数 */
  months: { month: string; remaining: number; blocker: string | null }[];
  /** 予約を公開している最後の日（'YYYY-MM-DD'） */
  publishUntil: string;
  /** 今月の、回数を使ったレッスン */
  lessons: { id: string; startsAt: string; mark: LessonMark; /** 教室の側で取り消した */ bySchool: boolean }[];
  /** 教室の側の取り消しでなくなった、これからのレッスン */
  off: { id: string; startsAt: string; cancelKind: string | null; refunded: boolean }[];
  /** 教室の休みの日。inPerson は対面だけの休みも含む */
  closedDays: { inPerson: string[]; all: string[] };
  /** 今月分の払い方と、まだのときの期限 */
  paymentMethod: string | null;
  paymentDueBy: string | null;
  /** 教室が確認してから確定する（承認制） */
  approvalRequired: boolean;
  /** 予約の締切（レッスンの何時間前か） */
  reserveDeadlineHours: number;
  /** キャンセルの締切の言い方（「レッスンの前日20時まで」など） */
  cancelDeadline: string;
}

/** 今月の記録に出す、レッスンの状態 */
export type LessonMark = 'booked' | 'pending' | 'now' | 'attended' | 'absent' | 'late_cancel';

export interface TeacherProfile {
  teacherId: string;
  name: string;
  photo: string | null;
  instruments: string[];
  career: string;
  message: string;
}

export interface Slot {
  teacherId: string;
  lessonTypeId: string;
  startsAt: string;
  endsAt: string;
  /** 回数が戻るキャンセルの締切。もう過ぎていれば null */
  cancelDeadline: string | null;
  /** 日時を変えられる締切。もう過ぎていれば null */
  changeDeadline: string | null;
}

export interface Reservation {
  id: string;
  teacherId: string;
  teacherName: string;
  lessonTypeName: string;
  online: boolean;
  startsAt: string;
  endsAt: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  cancelKind: string | null;
  attendance: string;
  mark: LessonMark | null;
  /** 取り消して、回数が戻ったか */
  refunded: boolean;
  /** 教室の側で取り消した。off は、そのうちこれからのレッスン */
  bySchool: boolean;
  off: boolean;
  canChange: boolean;
  canCancel: boolean;
  changeDeadline: string;
  cancelDeadline: string;
}

export interface LessonType {
  id: string;
  name: string;
  kind: string;
  durationMinutes: number;
  /** オンラインのレッスン（RS-09） */
  online: boolean;
}
