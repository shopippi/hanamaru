import { createApi, useLoad } from '@hanamaru/ui';

export const api = createApi('/api', {
  onLoginRequired: (code) => {
    if (location.pathname.startsWith('/login')) return;
    location.assign(code === 'mfa_required' ? '/login?step=mfa' : `/login?next=${encodeURIComponent(location.pathname + location.search)}`);
  },
});

export type StudentStatus = 'trial' | 'enrolling' | 'active' | 'suspended' | 'withdrawn';

export interface StudentRow {
  id: string;
  name: string;
  courseId: string | null;
  courseName: string | null;
  /** 月謝の未払いが猶予を過ぎて、予約が止まっている */
  overdue: boolean;
  /** その未払いが、カードの決済の失敗か */
  overdueFailed: boolean;
  guardianName: string | null;
  status: StudentStatus;
  approved: boolean;
  scheduledStatus: StudentStatus | null;
  scheduledStatusAt: string | null;
  accountEmail: string;
  phone: string | null;
}

export interface Teacher {
  id: string;
  name: string;
  /** 担当の楽器（プロフィール: TC-06） */
  instruments: string[];
  active: boolean;
  email: string;
}

export interface LessonType {
  id: string;
  name: string;
  kind: 'private' | 'group';
  durationMinutes: number;
  capacity: number;
  /** オンラインのレッスン（RS-09） */
  online: boolean;
  active: boolean;
}

export interface Course {
  id: string;
  name: string;
  lessonsPerMonth: number;
  amount: number | null;
  /** 今の生徒にも適用する改定で、まだ切り替わっていないもの（PY-14） */
  plannedChange: { effectiveMonth: string; amount: number } | null;
  active: boolean;
  sortOrder: number;
}

export interface Package {
  id: string;
  name: string;
  admissionFee: number;
  lessonCount: number;
  lessonsPrice: number;
  active: boolean;
  sortOrder: number;
}

export interface ReservationRow {
  id: string;
  startsAt: string;
  endsAt: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  /** 取り消した予約（?cancelled=1 で返る）の、取り消しの種類 */
  cancelKind?: string | null;
  /** 教室が取り消した（本人の締切後のキャンセルと見分ける） */
  cancelledByAdmin?: boolean;
  phone?: string | null;
  attendance: 'scheduled' | 'attended' | 'no_show';
  teacherId: string;
  teacherName: string;
  studentId: string | null;
  studentName: string | null;
  lessonTypeName: string;
  /** オンラインのレッスン（RS-09） */
  online?: boolean;
  trialRequestId: string | null;
  /** 回数が戻るキャンセルの締切（RS-04） */
  cancelDeadline: string;
  /** 体験のときの、申し込んだ方の名前 */
  trialName: string | null;
}

export interface Slot {
  teacherId: string;
  lessonTypeId: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  booked: number;
  forTrial: boolean;
}

/** 予約の相手の名前。体験は申し込んだ方の名前を出す */
export const whoOf = (r: ReservationRow) => r.studentName ?? `体験: ${r.trialName ?? ''}`;

/** 取り消した予約の理由。誰が・いつ（締切の前か後か）・回数が戻ったかまで、1行で分かるように書く */
const CANCELLED: Record<string, string> = {
  student: '本人・締切前',
  student_late: '本人・締切後',
  teacher: '講師の都合',
  school: '休講',
  admin: '教室',
  rejected: '仮予約を却下',
  unpaid: '未払いのため',
};
export const cancelReason = (r: { cancelKind?: string | null; cancelledByAdmin?: boolean }) =>
  r.cancelKind === 'student_late' && r.cancelledByAdmin ? '教室・回数は戻さない' : (CANCELLED[r.cancelKind ?? ''] ?? '教室');

/** いま選べる支払い方法（設定で止めているものは出さない: PY-04）。選んでいる値が止めた方法でも、表示は残す */
const BILLING_LABELS = { card: 'カード（自動引き落とし）', konbini: 'コンビニ', paypay: 'PayPay', cash: '現金' } as const;
export function useBillingOptions(current?: string): { value: string; label: string }[] {
  const { data } = useLoad(() => api.get<{ konbiniEnabled: boolean; paypayEnabled: boolean }>('/settings'), []);
  const enabled = new Set(['card', 'cash', ...(data?.konbiniEnabled ? ['konbini'] : []), ...(data?.paypayEnabled ? ['paypay'] : [])]);
  if (current) enabled.add(current);
  return (Object.keys(BILLING_LABELS) as (keyof typeof BILLING_LABELS)[]).filter((k) => enabled.has(k)).map((k) => ({ value: k, label: BILLING_LABELS[k] }));
}

/** 操作記録の1行（OP-03）。操作の名前・内容は API が日本語にして返す */
export interface AuditEntry {
  id: string;
  createdAt: string;
  action: string;
  label: string;
  actorName: string;
  byAdmin: boolean;
  targetName: string | null;
  summary: string;
}
