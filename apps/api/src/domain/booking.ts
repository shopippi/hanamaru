import { and, asc, eq, gt, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  accounts,
  creditLedger,
  lessonTypes,
  payments,
  reservations,
  reservationSeries,
  rooms,
  students,
  teachers,
  trialRequests,
} from '../db/schema.js';
import { addDays, addMonths, dateOf, DAY_MS, formatJa, HOUR_MS, jst, monthOf, startOfMonth, weekdayOf, type DateStr, type Month } from '../lib/time.js';
import {
  adminRecipients,
  assertAdmin,
  isAssigned,
  loadStudent,
  recipientOfStudent,
  studentForActor,
  type Student,
} from './access.js';
import { audit } from './audit.js';
import { actorId, type Actor, type Ctx } from './context.js';
import { addLedger, availableCredits, hasAutopay, plannedCredits } from './credits.js';
import { conflict, DomainError, forbidden, invalid, notFound, ruleViolation } from './errors.js';
import { listSlots, type Slot } from './availability.js';
import { CANCEL_REASON_LABEL, messages, type CancelStory } from './messages.js';
import { cancelDeadlineLabel, cancelDeadlineOf, getSettings, type Settings } from './settings.js';
import type { Recipient, Message } from './notify.js';
import type { NotificationType } from './settings.js';

// 予約・変更・キャンセルのルール（3.4）。予約できるかどうかの判定はこのファイルにだけ置く（2章の6）。

export type Reservation = typeof reservations.$inferSelect;
type CancelKind = NonNullable<Reservation['cancelKind']>;

/** 処理が確定してから送る通知 */
type Notice = { type: NotificationType; to: Recipient; message: Message };

async function flush(ctx: Ctx, notices: Notice[]): Promise<void> {
  for (const n of notices) await ctx.notifier.send(n.type, n.to, n.message);
}

const monthLabel = (m: Month) => `${Number(m.slice(5))}月`;

// ---------------------------------------------------------------------------
// 判定
// ---------------------------------------------------------------------------

/** 未払いのまま猶予期間（PY-10）を過ぎた月額の請求があるか */
export async function hasUnpaidPastGrace(db: Db, studentId: string, now: Date, graceDays: number): Promise<boolean> {
  return (await unpaidMonths(db, studentId, now, graceDays)).length > 0;
}

/**
 * その月の月謝が未払いのまま猶予を過ぎているか。この月に予約を入れても、定期処理が取り消してしまう（PY-10）。
 * 生徒だけでなく、管理者の予約でも先に止める
 */
export async function unpaidMonths(db: Db, studentId: string, now: Date, graceDays: number): Promise<Month[]> {
  const rows = await db
    .select({ month: payments.month })
    .from(payments)
    .where(and(eq(payments.studentId, studentId), eq(payments.kind, 'monthly'), inArray(payments.status, ['pending', 'failed'])))
    .orderBy(asc(payments.month));
  return rows.flatMap((r) => (r.month && startOfMonth(r.month).getTime() + graceDays * DAY_MS < now.getTime() ? [r.month] : []));
}

async function assertMonthPaid(db: Db, studentId: string, startsAt: Date, now: Date): Promise<void> {
  if (startsAt < now) return; // 過ぎた日時の記録は、取り消しの対象にならない
  const month = monthOf(startsAt);
  const { graceDays } = await getSettings(db);
  if ((await unpaidMonths(db, studentId, now, graceDays)).includes(month)) {
    throw ruleViolation(`${monthLabel(month)}分の月謝が未払いで、猶予を過ぎています。先に入金を記録してください`);
  }
}

/**
 * 日時によらない、生徒が今予約できない理由（RS-02）。予約できるなら null。
 * 画面では予約ボタンを押せなくし、この理由を表示する。
 */
export async function studentBlocker(db: Db, student: Student, now: Date, settings: Settings): Promise<string | null> {
  if (!student.approved) return '教室の承認待ちのため、まだ予約できません';
  switch (student.status) {
    case 'suspended':
      return '休会中のため予約できません';
    case 'withdrawn':
      return '退会済みのため予約できません';
    case 'trial':
    case 'enrolling':
      return '入会手続きが終わると予約できます';
    case 'active':
      break;
  }
  if (await hasUnpaidPastGrace(db, student.id, now, settings.graceDays)) {
    // カードの引き落としが失敗した人は、自分でカードを変えられる
    const label = (await unpaidMonths(db, student.id, now, settings.graceDays)).map(monthLabel).join('・');
    return `${label}分のお支払いが確認できていないため予約できません${hasAutopay(student) ? '。カードをご確認ください' : ''}`;
  }
  return null;
}

/** 休会・退会が決まっている生徒の、その日以降。この日からは予約できない */
const stopsAt = (s: Student): Date | null =>
  s.scheduledStatusAt && (s.scheduledStatus === 'suspended' || s.scheduledStatus === 'withdrawn') ? s.scheduledStatusAt : null;

/** その月に入会のお支払いが済んでいるか（その月の月謝を含む） */
async function paidEnrollmentIn(db: Db, studentId: string, month: Month): Promise<boolean> {
  const rows = await db
    .select({ paidAt: payments.paidAt })
    .from(payments)
    .where(and(eq(payments.studentId, studentId), eq(payments.kind, 'enrollment'), eq(payments.status, 'succeeded')));
  return rows.some((r) => r.paidAt && monthOf(r.paidAt) === month);
}

/**
 * その月に残り回数がない理由。お支払いの前で回数がまだ付いていないだけのときは、「使い切った」とは言わない（PY-05）。
 */
async function noCreditReason(db: Db, student: Student, month: Month, now: Date): Promise<string> {
  const current = month === monthOf(now);
  const [p] = await db
    .select({ status: payments.status, method: payments.method })
    .from(payments)
    .where(and(eq(payments.studentId, student.id), eq(payments.kind, 'monthly'), eq(payments.month, month)));
  // 休会から戻った月は、月謝も回数もない（ST-05）
  if (current && student.billingFrom && student.billingFrom > month) return `今月の回数はありません。${monthLabel(student.billingFrom)}分の月謝から再開します`;
  // 月の初めは、引き落としの記録がまだ届いていないことがある。入会した月の分は、入会のお支払いに含まれている
  const beforeCharge = !p && current && hasAutopay(student) && !(await paidEnrollmentIn(db, student.id, month));
  const waiting = p ? p.status === 'pending' || p.status === 'failed' : beforeCharge || (!current && !hasAutopay(student));
  if (waiting) {
    // カードの引き落としは自動で確認が届く。それ以外は、お支払いをしてもらう
    return (beforeCharge || p?.status === 'pending') && hasAutopay(student)
      ? `${monthLabel(month)}分のお支払いを確認しています。確認できると予約できます`
      : `${monthLabel(month)}分のお支払いが確認できると予約できます`;
  }
  return current ? '今月の回数を使い切りました' : `${monthLabel(month)}の回数を使い切りました`;
}

/**
 * 予約を公開している月ごとの残り回数と、回数がなくて予約できない理由（RS-02）。
 * 画面はこれを見て、使い切った月の枠を押せなくする。すべての月が 0 回なら、予約ボタンごと押せなくする（creditBlocker）
 */
export async function bookableMonths(db: Db, student: Student, now: Date, settings: Settings) {
  const last = monthOf(new Date(now.getTime() + settings.publishWeeks * 7 * DAY_MS));
  const months: { month: Month; remaining: number; blocker: string | null }[] = [];
  for (let m = monthOf(now); m <= last; m = addMonths(m, 1)) {
    const remaining = Math.max(0, await availableCredits(db, student, m, now));
    months.push({ month: m, remaining, blocker: remaining > 0 ? null : await noCreditReason(db, student, m, now) });
  }
  const open = months.some((m) => m.remaining > 0);
  return { months, creditBlocker: open ? null : months[0]!.blocker };
}

/** 生徒が startsAt の枠を予約できない理由。予約できるなら null */
export async function studentBookingBlocker(
  db: Db,
  student: Student,
  startsAt: Date,
  now: Date,
  settings: Settings,
): Promise<string | null> {
  const blocker = await studentBlocker(db, student, now, settings);
  if (blocker) return blocker;
  const stop = stopsAt(student);
  if (stop && startsAt >= stop) {
    const label = student.scheduledStatus === 'suspended' ? '休会' : '退会';
    return `${monthLabel(monthOf(stop))}から${label}のため、この日は予約できません`;
  }
  if (startsAt.getTime() - now.getTime() < settings.reserveDeadlineHours * HOUR_MS) {
    return `予約の締切（レッスンの${settings.reserveDeadlineHours}時間前）を過ぎています`;
  }
  if (startsAt.getTime() > now.getTime() + settings.publishWeeks * 7 * DAY_MS) {
    return 'まだ予約を受け付けていない日です';
  }
  const month = monthOf(startsAt);
  if ((await availableCredits(db, student, month, now)) <= 0) {
    return noCreditReason(db, student, month, now);
  }
  return null;
}

// ---------------------------------------------------------------------------
// 内部の処理（トランザクションの中で呼ぶ）
// ---------------------------------------------------------------------------

/**
 * 同じ生徒の予約・変更を順番に処理する。回数の確認はこのロックを取ってから行い、
 * 同時に別の講師を予約しても、回数より多く予約できないようにする（RS-01）
 */
async function lockStudent(db: Db, studentId: string): Promise<Student> {
  const [s] = await db.select().from(students).where(eq(students.id, studentId)).for('update');
  if (!s) throw notFound('生徒が見つかりません');
  return s;
}

/** 同じ生徒が同じ時間に別の予約を持っていないか（同じ枠に2席・時間の重なる予約を防ぐ） */
async function assertNoOverlap(db: Db, studentId: string, startsAt: Date, endsAt: Date): Promise<void> {
  const rows = await db
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.studentId, studentId),
        inArray(reservations.status, ['pending', 'confirmed']),
        lt(reservations.startsAt, endsAt),
        gt(reservations.endsAt, startsAt),
      ),
    )
    .limit(1);
  if (rows.length) throw ruleViolation('この時間には、すでに別の予約があります');
}

/** 同じ講師（と部屋）への同時の予約を順番に処理する */
async function lockTeacher(db: Db, teacherId: string, roomId: string | null): Promise<void> {
  await db.select({ id: teachers.id }).from(teachers).where(eq(teachers.id, teacherId)).for('update');
  if (roomId) await db.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, roomId)).for('update');
}

async function findOpenSlot(
  db: Db,
  input: { teacherId: string; lessonTypeId: string; startsAt: Date },
): Promise<Slot | null> {
  const date = dateOf(input.startsAt);
  const slots = await listSlots(db, { teacherIds: [input.teacherId], from: date, to: date, forTrial: false });
  return (
    slots.find(
      (s) =>
        s.lessonTypeId === input.lessonTypeId &&
        s.startsAt.getTime() === input.startsAt.getTime() &&
        s.booked < s.capacity,
    ) ?? null
  );
}

async function insertReservation(
  db: Db,
  student: Student,
  slot: Slot,
  status: 'pending' | 'confirmed',
  actor: Actor,
  seriesId: string | null = null,
): Promise<Reservation> {
  const [r] = await db
    .insert(reservations)
    .values({
      studentId: student.id,
      teacherId: slot.teacherId,
      lessonTypeId: slot.lessonTypeId,
      roomId: slot.roomId,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      lessonMonth: monthOf(slot.startsAt),
      status,
      seriesId,
      createdBy: actorId(actor),
    })
    .returning();
  // 予約すると、レッスン日の月の回数を1つ使う（RS-01）
  await addLedger(db, {
    studentId: student.id,
    month: r!.lessonMonth,
    delta: -1,
    reason: 'consume',
    reservationId: r!.id,
    actor,
  });
  return r!;
}

async function describe(db: Db, r: Reservation) {
  const [t] = await db.select({ name: teachers.name }).from(teachers).where(eq(teachers.id, r.teacherId));
  const [type] = await db.select({ name: lessonTypes.name, online: lessonTypes.online }).from(lessonTypes).where(eq(lessonTypes.id, r.lessonTypeId));
  const s = r.studentId ? await loadStudent(db, r.studentId) : null;
  return {
    studentName: s?.name ?? '体験',
    teacherName: t?.name ?? '',
    startsAt: r.startsAt,
    lessonTypeName: type?.name,
    online: type?.online ?? false,
    student: s,
  };
}

/** 予約を取り消す。refund なら使った回数を戻す（RS-04、PY-08） */
async function cancelInTx(
  db: Db,
  r: Reservation,
  kind: CancelKind,
  refund: boolean,
  actor: Actor,
  now: Date,
): Promise<{ refunded: boolean }> {
  const updated = await db
    .update(reservations)
    .set({ status: 'cancelled', cancelKind: kind, cancelledAt: now, cancelledBy: actorId(actor) })
    .where(and(eq(reservations.id, r.id), inArray(reservations.status, ['pending', 'confirmed'])))
    .returning({ id: reservations.id });
  if (updated.length === 0) throw conflict('この予約は、すでにキャンセルされています');
  // 体験の予約がなくなったら、申し込みを「日時が未定」に戻して、決め直せるようにする（TR-01）
  if (r.trialRequestId) {
    await db.update(trialRequests).set({ status: 'new' }).where(and(eq(trialRequests.id, r.trialRequestId), eq(trialRequests.status, 'scheduled')));
  }
  if (!refund || !r.studentId) return { refunded: false };
  const consumed = await db
    .select({ id: creditLedger.id })
    .from(creditLedger)
    .where(and(eq(creditLedger.reservationId, r.id), eq(creditLedger.reason, 'consume')));
  if (consumed.length === 0) return { refunded: false };
  await addLedger(db, {
    studentId: r.studentId,
    month: r.lessonMonth,
    delta: 1,
    reason: 'refund',
    reservationId: r.id,
    actor,
    note: CANCEL_REASON_LABEL[kind] ?? kind,
  });
  return { refunded: true };
}

async function cancelNotices(
  db: Db,
  r: Reservation,
  kind: CancelKind,
  refunded: boolean,
  toAdmins: boolean,
  /** bySchool: 教室の操作で取り消した（回数を戻さないときも、本人のキャンセルの控えと取り違えない文にする） */
  opts: { leaving?: '休会' | '退会'; bySchool?: boolean; now: Date },
): Promise<Notice[]> {
  const d = await describe(db, r);
  const notices: Notice[] = [];
  const story: CancelStory =
    opts.leaving ?? (kind === 'admin' || opts.bySchool ? 'by_school' : kind === 'student_late' || kind === 'rescheduled' ? 'student' : kind);
  const deadline = cancelDeadlineOf(await getSettings(db), r.startsAt);
  // 未払いの月・休会や退会のあとの月は、まだ付いていない回数の予約なので「1回お戻ししました」とは書かない
  const credits = opts.leaving
    ? null
    : kind === 'unpaid'
      ? 'お支払いを確認できると、あらためて予約できます。'
      : refunded
        ? '回数は1回お戻ししました。'
        : opts.now > deadline
          ? `締切（${formatJa(deadline)}）を過ぎていたため、回数は戻りません。`
          : '回数は戻りません。';
  const message = messages.reservationCancelled(d, story, credits);
  if (d.student) notices.push({ type: 'reservation_cancelled', to: await recipientOfStudent(db, d.student), message });
  // 体験レッスンの申込者にも知らせる（NT-01）
  if (r.trialRequestId) {
    const [req] = await db.select().from(trialRequests).where(eq(trialRequests.id, r.trialRequestId));
    if (req) {
      notices.push({ type: 'reservation_cancelled', to: { email: req.email }, message: messages.trialCancelled({ ...d, studentName: req.name }, story) });
    }
  }
  if (toAdmins) {
    for (const to of await adminRecipients(db)) notices.push({ type: 'reservation_cancelled', to, message });
  }
  return notices;
}

/** 講師都合・教室都合などで、まとめて取り消す（AV-03、AV-04）。回数は戻す */
export async function cancelForCause(
  db: Db,
  list: Reservation[],
  kind: 'teacher' | 'school' | 'unpaid' | 'admin',
  actor: Actor,
  now: Date,
  leaving?: '休会' | '退会',
): Promise<Notice[]> {
  const notices: Notice[] = [];
  for (const r of list) {
    const { refunded } = await cancelInTx(db, r, kind, true, actor, now);
    notices.push(...(await cancelNotices(db, r, kind, refunded, kind !== 'unpaid', { leaving, now })));
  }
  return notices;
}

/** 体験の申し込みを取り消すとき、これからの予約も取り消して枠を空け、申し込んだ方に知らせる（TR-01） */
export async function cancelTrialReservations(db: Db, requestId: string, actor: Actor, now: Date): Promise<Notice[]> {
  const [req] = await db.select().from(trialRequests).where(eq(trialRequests.id, requestId));
  const list = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.trialRequestId, requestId), inArray(reservations.status, ['pending', 'confirmed']), gt(reservations.startsAt, now)));
  const notices: Notice[] = [];
  for (const r of list) {
    await cancelInTx(db, r, 'admin', false, actor, now);
    notices.push({ type: 'reservation_cancelled', to: { email: req!.email }, message: messages.trialWithdrawn({ ...(await describe(db, r)), studentName: req!.name }) });
  }
  return notices;
}

export { flush as sendNotices };

// ---------------------------------------------------------------------------
// 生徒の操作
// ---------------------------------------------------------------------------

export interface BookInput {
  studentId: string;
  teacherId: string;
  lessonTypeId: string;
  startsAt: Date;
}

async function bookStudentInTx(db: Db, ctx: Ctx, studentId: string, input: BookInput, actor: Actor): Promise<Reservation> {
  const settings = await getSettings(db);
  const now = ctx.now();
  // 生徒のロックを取ってから、回数などの条件を確かめる（同時の予約で回数を超えない）
  const student = await lockStudent(db, studentId);
  const reason = await studentBookingBlocker(db, student, input.startsAt, now, settings);
  if (reason) throw ruleViolation(reason);
  const slot = await findOpenSlot(db, input);
  if (!slot) throw ruleViolation('この時間は予約できません。ほかの時間を選んでください');
  await assertNoOverlap(db, student.id, slot.startsAt, slot.endsAt);
  await lockTeacher(db, slot.teacherId, slot.roomId);
  // ロックを取ってから、もう一度空きを確かめる
  const again = await findOpenSlot(db, input);
  if (!again) throw ruleViolation('この時間は、先にほかの予約が入りました。ほかの時間を選んでください');
  // 承認制のときは仮予約（RS-06）
  return insertReservation(db, student, again, settings.approvalRequired ? 'pending' : 'confirmed', actor);
}

/** 生徒（保護者）が担当講師の枠を予約する（RS-01） */
export async function bookAsStudent(ctx: Ctx, actor: Actor, input: BookInput): Promise<Reservation> {
  const student = await studentForActor(ctx.db, actor, input.studentId);
  // 担当外の講師はサーバー側で拒否する（TC-03）。担当を外した講師も同じ（TC-04）
  if (!(await isAssigned(ctx.db, student.id, input.teacherId))) throw forbidden('この講師のレッスンは予約できません');
  const r = await ctx.db.transaction((tx) => bookStudentInTx(tx, ctx, student.id, input, actor));
  const d = await describe(ctx.db, r);
  await flush(ctx, [
    {
      type: 'reservation_confirmed',
      to: await recipientOfStudent(ctx.db, student),
      message: messages.reservationConfirmed(d, r.status === 'pending'),
    },
  ]);
  return r;
}

export async function loadReservation(db: Db, id: string): Promise<Reservation> {
  const [r] = await db.select().from(reservations).where(eq(reservations.id, id));
  if (!r) throw notFound('予約が見つかりません');
  return r;
}

/** 生徒の予約を、本人（保護者）・管理者だけが読み込める。他人の予約は存在しない扱い */
async function reservationForStudentActor(db: Db, actor: Actor, id: string): Promise<Reservation> {
  const r = await loadReservation(db, id);
  if (!r.studentId) throw notFound('予約が見つかりません');
  await studentForActor(db, actor, r.studentId).catch(() => {
    throw notFound('予約が見つかりません');
  });
  if (actor.kind === 'account' && actor.role === 'teacher') throw notFound('予約が見つかりません');
  return r;
}

/** キャンセルの確認画面（UI-15）に出す内容。締切後なら回数が戻らないことを伝える */
export async function cancelPreview(ctx: Ctx, actor: Actor, reservationId: string) {
  const r = await reservationForStudentActor(ctx.db, actor, reservationId);
  const settings = await getSettings(ctx.db);
  const deadline = cancelDeadlineOf(settings, r.startsAt);
  const late = ctx.now() > deadline;
  return { reservationId: r.id, startsAt: r.startsAt, deadline, refund: !late, deadlineLabel: cancelDeadlineLabel(settings) };
}

/** 生徒のキャンセル。締切前なら回数を戻し（RS-04）、締切後は戻さない（RS-05） */
export async function cancelAsStudent(ctx: Ctx, actor: Actor, reservationId: string): Promise<{ refunded: boolean }> {
  const r = await reservationForStudentActor(ctx.db, actor, reservationId);
  const now = ctx.now();
  if (r.status === 'cancelled') throw conflict('この予約は、すでにキャンセルされています');
  if (r.startsAt <= now) throw ruleViolation('開始時刻を過ぎた予約はキャンセルできません。教室にご連絡ください');
  const settings = await getSettings(ctx.db);
  const late = now.getTime() > cancelDeadlineOf(settings, r.startsAt).getTime();
  const kind: CancelKind = late ? 'student_late' : 'student';
  const result = await ctx.db.transaction((tx) => cancelInTx(tx, r, kind, !late, actor, now));
  await flush(ctx, await cancelNotices(ctx.db, r, kind, result.refunded, false, { now }));
  return result;
}

/** 変更の締切（RS-04） */
export const changeDeadlineOf = (settings: Settings, startsAt: Date) => new Date(startsAt.getTime() - settings.changeDeadlineHours * HOUR_MS);

/** 生徒の日時変更。変更の締切より前だけ受け付け、回数は新しい予約へ移す（RS-04） */
export async function changeAsStudent(
  ctx: Ctx,
  actor: Actor,
  reservationId: string,
  next: { teacherId: string; lessonTypeId: string; startsAt: Date },
): Promise<Reservation> {
  const r = await reservationForStudentActor(ctx.db, actor, reservationId);
  const now = ctx.now();
  if (r.status === 'cancelled') throw conflict('この予約は、すでにキャンセルされています');
  const settings = await getSettings(ctx.db);
  if (now > changeDeadlineOf(settings, r.startsAt)) {
    throw ruleViolation(`変更の締切（レッスンの${settings.changeDeadlineHours}時間前）を過ぎています`);
  }
  const student = await loadStudent(ctx.db, r.studentId!);
  if (!(await isAssigned(ctx.db, student.id, next.teacherId))) throw forbidden('この講師のレッスンは予約できません');
  const created = await ctx.db.transaction(async (tx) => {
    await lockStudent(tx, student.id);
    await cancelInTx(tx, r, 'rescheduled', true, actor, now);
    return bookStudentInTx(tx, ctx, student.id, { studentId: student.id, ...next }, actor);
  });
  const d = await describe(ctx.db, created);
  await flush(ctx, [
    { type: 'reservation_changed', to: await recipientOfStudent(ctx.db, student), message: messages.reservationChanged(d, r.startsAt, created.status === 'pending') },
  ]);
  return created;
}

/** 生徒の画面に出す、担当講師の予約できる枠（TC-02、RS-03） */
export async function slotsForStudent(
  ctx: Ctx,
  actor: Actor,
  studentId: string,
  teacherId: string,
  from: DateStr,
  to: DateStr,
  /** 日時を変えるときの、元の予約。自分と重なっていてもよい（RS-04） */
  changingId?: string,
): Promise<(Slot & { cancelDeadline: Date | null; changeDeadline: Date | null })[]> {
  const student = await studentForActor(ctx.db, actor, studentId);
  if (!(await isAssigned(ctx.db, student.id, teacherId))) throw forbidden('この講師の空き時間は表示できません');
  const settings = await getSettings(ctx.db);
  const now = ctx.now();
  const earliest = new Date(now.getTime() + settings.reserveDeadlineHours * HOUR_MS);
  const latest = new Date(now.getTime() + settings.publishWeeks * 7 * DAY_MS);
  const start = from < dateOf(now) ? dateOf(now) : from;
  const end = to > dateOf(latest) ? dateOf(latest) : to;
  if (start > end) return [];
  const slots = await listSlots(ctx.db, { teacherIds: [teacherId], from: start, to: end, forTrial: false });
  const stop = stopsAt(student);
  // 自分のほかの予約と重なる時刻は、押してから断るのではなく、はじめから出さない
  const mine = (await ctx.db
    .select({ id: reservations.id, startsAt: reservations.startsAt, endsAt: reservations.endsAt })
    .from(reservations)
    .where(and(eq(reservations.studentId, student.id), inArray(reservations.status, ['pending', 'confirmed']), gte(reservations.endsAt, now))))
    .filter((r) => r.id !== changingId);
  const free = (s: Slot) => !mine.some((r) => r.startsAt < s.endsAt && s.startsAt < r.endsAt);
  return slots
    .filter((s) => free(s) && s.booked < s.capacity && s.startsAt >= earliest && s.startsAt <= latest && !(stop && s.startsAt >= stop))
    .map((s) => {
      const deadline = cancelDeadlineOf(settings, s.startsAt);
      // 回数が戻るキャンセルの締切。もう過ぎていれば null（予約した時点で、キャンセルしても戻らない）
      const change = changeDeadlineOf(settings, s.startsAt);
      return { ...s, cancelDeadline: deadline > now ? deadline : null, changeDeadline: change > now ? change : null };
    });
}

/**
 * 今月の記録に出す状態。受講は「終わった、取り消していない、欠席でない」予約。
 * 締切後のキャンセルと欠席は回数を使ったまま（RS-05）なので、印を残す。回数を戻した取り消しは印なし
 */
export type LessonMark = 'booked' | 'pending' | 'now' | 'attended' | 'absent' | 'late_cancel';
export function lessonMark(r: Pick<Reservation, 'status' | 'cancelKind' | 'attendance' | 'startsAt' | 'endsAt'>, now: Date): LessonMark | null {
  if (r.status === 'cancelled') return r.cancelKind === 'student_late' ? 'late_cancel' : null;
  if (r.startsAt > now) return r.status === 'pending' ? 'pending' : 'booked';
  if (r.attendance === 'no_show') return 'absent';
  return r.endsAt > now ? 'now' : 'attended';
}

/** 生徒の予約一覧（レッスン記録は含めない: SR-05） */
export async function reservationsOfStudent(ctx: Ctx, actor: Actor, studentId: string, opts: { from?: Date } = {}) {
  const student = await studentForActor(ctx.db, actor, studentId);
  const conds = [eq(reservations.studentId, student.id)];
  if (opts.from) conds.push(gte(reservations.endsAt, opts.from));
  const rows = await ctx.db
    .select({
      id: reservations.id,
      teacherId: reservations.teacherId,
      teacherName: teachers.name,
      lessonTypeName: lessonTypes.name,
      online: lessonTypes.online,
      startsAt: reservations.startsAt,
      endsAt: reservations.endsAt,
      status: reservations.status,
      cancelKind: reservations.cancelKind,
      attendance: reservations.attendance,
      cancellerRole: accounts.role,
    })
    .from(reservations)
    .leftJoin(accounts, eq(accounts.id, reservations.cancelledBy))
    .innerJoin(teachers, eq(teachers.id, reservations.teacherId))
    .innerJoin(lessonTypes, eq(lessonTypes.id, reservations.lessonTypeId))
    .where(and(...conds))
    .orderBy(asc(reservations.startsAt));
  const now = ctx.now();
  const settings = await getSettings(ctx.db);
  // 取り消した予約の回数が戻ったか。残り回数が合わないと感じたときに、予約一覧で確かめられるように
  const back = await ctx.db
    .select({ id: creditLedger.reservationId })
    .from(creditLedger)
    .where(and(eq(creditLedger.studentId, student.id), eq(creditLedger.reason, 'refund')));
  const refunded = new Set(back.map((b) => b.id));
  return rows.map(({ cancellerRole, ...r }) => {
    const upcoming = r.status !== 'cancelled' && r.startsAt > now;
    // 教室の側で取り消した予約。本人がキャンセルしたものと、日時を変えたものは含まない
    const bySchool = r.status === 'cancelled' && r.cancelKind !== 'student' && r.cancelKind !== 'rescheduled' && (r.cancelKind !== 'student_late' || cancellerRole === 'admin');
    const changeDeadline = changeDeadlineOf(settings, r.startsAt);
    return {
      ...r,
      mark: lessonMark(r, now),
      refunded: refunded.has(r.id),
      /** 教室の側で取り消した */
      bySchool,
      /** これからのレッスンが、教室の側の取り消しでなくなった。その時間が過ぎるまで、予約と並べて知らせる */
      off: bySchool && r.startsAt > now,
      /** 生徒が自分で日時を変えられる・取り消せるか。画面はこれを見てボタンを出す */
      canChange: upcoming && now <= changeDeadline,
      canCancel: upcoming,
      changeDeadline,
      cancelDeadline: cancelDeadlineOf(settings, r.startsAt),
    };
  });
}

// ---------------------------------------------------------------------------
// 管理者の操作
// ---------------------------------------------------------------------------

async function shortageWarning(db: Db, student: Student, month: Month, now: Date): Promise<string | null> {
  const available = (await plannedCredits(db, student, [month], now)).get(month)!;
  return available < 0 ? `${monthLabel(month)}の回数が${-available}回足りません` : null;
}

/** 代理予約と、管理者の日時の変更に共通の部分。空きと、月謝・ほかの予約との重なりを確かめて入れる */
async function bookAdminInTx(tx: Db, ctx: Ctx, student: Student, input: BookInput, actor: Actor): Promise<Reservation> {
  await lockStudent(tx, student.id);
  const slot = await findOpenSlot(tx, input);
  if (!slot) throw ruleViolation('この時間は予約できません（講師の空き時間外か、埋まっています）');
  await assertMonthPaid(tx, student.id, slot.startsAt, ctx.now());
  await assertNoOverlap(tx, student.id, slot.startsAt, slot.endsAt);
  await lockTeacher(tx, slot.teacherId, slot.roomId);
  const again = await findOpenSlot(tx, input);
  if (!again) throw ruleViolation('この時間は、先にほかの予約が入りました');
  return insertReservation(tx, student, again, 'confirmed', actor);
}

/**
 * 管理者の代理予約。公開期間より先や締切後でも入れられる（RS-07）。
 * 回数が足りなくても予約し、警告を返す。
 */
export async function bookAsAdmin(
  ctx: Ctx,
  actor: Actor,
  input: BookInput,
): Promise<{ reservation: Reservation; warning: string | null }> {
  assertAdmin(actor);
  const student = await loadStudent(ctx.db, input.studentId);
  if (student.status === 'withdrawn') throw ruleViolation('退会した生徒は予約できません');
  if (!(await isAssigned(ctx.db, student.id, input.teacherId))) {
    throw ruleViolation('担当講師ではありません。先に担当講師に設定してください');
  }
  const reservation = await ctx.db.transaction(async (tx) => {
    const r = await bookAdminInTx(tx, ctx, student, input, actor);
    await audit(tx, actor, 'reservation.create', 'reservation', r.id, { studentId: student.id, startsAt: r.startsAt });
    return r;
  });
  const d = await describe(ctx.db, reservation);
  await flush(ctx, [
    { type: 'reservation_confirmed', to: await recipientOfStudent(ctx.db, student), message: messages.reservationConfirmed(d, false) },
  ]);
  return { reservation, warning: await shortageWarning(ctx.db, student, reservation.lessonMonth, ctx.now()) };
}

/**
 * 管理者が、これからの予約の日時（講師・レッスン）を変える（RS-04、RS-07）。
 * 元の取り消しと新しい予約を1つにまとめるので、新しい枠が取れなければ元の予約はそのまま残る。回数は新しい予約へ移し、メールは1通だけ送る
 */
export async function moveAsAdmin(
  ctx: Ctx,
  actor: Actor,
  reservationId: string,
  next: { teacherId: string; lessonTypeId: string; startsAt: Date },
): Promise<{ reservation: Reservation; warning: string | null }> {
  assertAdmin(actor);
  const r = await loadReservation(ctx.db, reservationId);
  if (!r.studentId) throw invalid('体験の日時は、体験の画面で変更してください');
  if (r.status === 'cancelled') throw conflict('この予約は、すでに取り消されています');
  const now = ctx.now();
  if (r.startsAt <= now) throw ruleViolation('開始時刻を過ぎた予約の日時は変更できません');
  const student = await loadStudent(ctx.db, r.studentId);
  if (!(await isAssigned(ctx.db, student.id, next.teacherId))) throw ruleViolation('担当講師ではありません。先に担当講師に設定してください');
  const reservation = await ctx.db.transaction(async (tx) => {
    await lockStudent(tx, student.id);
    await cancelInTx(tx, r, 'rescheduled', true, actor, now);
    const created = await bookAdminInTx(tx, ctx, student, { studentId: student.id, ...next }, actor);
    await audit(tx, actor, 'reservation.move', 'reservation', created.id, { studentId: student.id, from: r.startsAt, to: created.startsAt });
    return created;
  });
  const d = await describe(ctx.db, reservation);
  await flush(ctx, [{ type: 'reservation_changed', to: await recipientOfStudent(ctx.db, student), message: messages.reservationChanged(d, r.startsAt, false) }]);
  return { reservation, warning: await shortageWarning(ctx.db, student, reservation.lessonMonth, now) };
}

/** 管理者の取消。refund=false は「締切後の連絡」として回数を戻さない */
export async function cancelAsAdmin(
  ctx: Ctx,
  actor: Actor,
  reservationId: string,
  opts: { refund: boolean },
): Promise<{ refunded: boolean }> {
  assertAdmin(actor);
  const r = await loadReservation(ctx.db, reservationId);
  const kind: CancelKind = opts.refund ? 'admin' : 'student_late';
  const result = await ctx.db.transaction(async (tx) => {
    const res = await cancelInTx(tx, r, kind, opts.refund, actor, ctx.now());
    await audit(tx, actor, 'reservation.cancel', 'reservation', r.id, { refund: opts.refund });
    return res;
  });
  await flush(ctx, await cancelNotices(ctx.db, r, kind, result.refunded, false, { bySchool: true, now: ctx.now() }));
  return result;
}

/** 承認制の仮予約を承認・却下する（RS-06）。却下すると回数を戻す */
export async function decidePending(ctx: Ctx, actor: Actor, reservationId: string, approve: boolean): Promise<void> {
  assertAdmin(actor);
  const r = await loadReservation(ctx.db, reservationId);
  if (r.status !== 'pending') throw conflict('この予約は、すでに承認されたか、取り消されています。画面を読み込み直してください');
  if (approve) {
    await ctx.db.transaction(async (tx) => {
      // 確認のあとに生徒が取り消していたら、取り消した予約を戻さない
      const updated = await tx
        .update(reservations)
        .set({ status: 'confirmed' })
        .where(and(eq(reservations.id, r.id), eq(reservations.status, 'pending')))
        .returning({ id: reservations.id });
      if (updated.length === 0) throw conflict('この仮予約はすでに取り消されています');
      await audit(tx, actor, 'reservation.approve', 'reservation', r.id);
    });
    const d = await describe(ctx.db, r);
    if (d.student) {
      await flush(ctx, [
        { type: 'reservation_confirmed', to: await recipientOfStudent(ctx.db, d.student), message: messages.reservationApproved(d) },
      ]);
    }
    return;
  }
  const result = await ctx.db.transaction(async (tx) => {
    const res = await cancelInTx(tx, r, 'rejected', true, actor, ctx.now());
    await audit(tx, actor, 'reservation.reject', 'reservation', r.id);
    return res;
  });
  await flush(ctx, await cancelNotices(ctx.db, r, 'rejected', result.refunded, false, { now: ctx.now() }));
}

/** 出欠を付ける。無断欠席でも予約時に使った回数は戻らない（RS-05） */
export async function markAttendance(
  ctx: Ctx,
  actor: Actor,
  reservationId: string,
  attendance: 'attended' | 'no_show' | 'scheduled',
): Promise<void> {
  assertAdmin(actor);
  const r = await loadReservation(ctx.db, reservationId);
  if (r.status === 'cancelled') throw conflict('この予約は、すでに取り消されています。画面を読み込み直してください');
  await ctx.db.transaction(async (tx) => {
    await tx.update(reservations).set({ attendance }).where(eq(reservations.id, r.id));
    await audit(tx, actor, 'reservation.attendance', 'reservation', r.id, { attendance });
  });
}

export interface SeriesInput {
  studentId: string;
  teacherId: string;
  lessonTypeId: string;
  weekday: number;
  startTime: string;
  startDate: DateStr;
  endDate: DateStr;
}

/** 繰り返し予約の条件を確かめ、対象の日を並べる */
async function seriesDates(ctx: Ctx, input: SeriesInput): Promise<{ student: Student; dates: DateStr[] }> {
  // 期間を確かめてから作る。終わりの日の打ち間違い（100年先など）で何千件も作らない
  const { seriesMaxWeeks } = await getSettings(ctx.db);
  if (input.endDate < input.startDate) throw invalid('最後の日は、最初の日以降にしてください');
  if (input.startDate < dateOf(ctx.now())) throw invalid('最初の日は、今日以降にしてください');
  if (input.endDate > addDays(input.startDate, seriesMaxWeeks * 7)) {
    throw invalid(`繰り返し予約は、一度に${seriesMaxWeeks}週までにしてください`);
  }
  const student = await loadStudent(ctx.db, input.studentId);
  if (!(await isAssigned(ctx.db, student.id, input.teacherId))) {
    throw ruleViolation('担当講師ではありません。先に担当講師に設定してください');
  }
  const dates: DateStr[] = [];
  for (let d = input.startDate; d <= input.endDate; d = addDays(d, 1)) if (weekdayOf(d) === input.weekday) dates.push(d);
  return { student, dates };
}

/** 繰り返し予約の1回分が入れられるか。入れられなければ理由を投げる */
async function seriesSlot(db: Db, student: Student, input: SeriesInput, d: DateStr, now: Date) {
  const startsAt = jst(d, input.startTime);
  const slot = await findOpenSlot(db, { ...input, startsAt });
  if (!slot) throw ruleViolation('空き時間外か、埋まっています');
  await assertMonthPaid(db, student.id, slot.startsAt, now);
  await assertNoOverlap(db, student.id, slot.startsAt, slot.endsAt);
  return slot;
}

/**
 * 繰り返し予約を作る前に、入れられる日・除く日・回数が足りない月を調べる（UI-15）。何も変えない。
 * 取り消しは1件ずつで、そのたびに生徒へメールが届くので、作る前に分かるようにする
 */
export async function previewSeries(ctx: Ctx, actor: Actor, input: SeriesInput) {
  assertAdmin(actor);
  const { student, dates } = await seriesDates(ctx, input);
  const now = ctx.now();
  const open: DateStr[] = [];
  const skipped: { date: DateStr; reason: string }[] = [];
  for (const d of dates) {
    try {
      await seriesSlot(ctx.db, student, input, d, now);
      open.push(d);
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      skipped.push({ date: d, reason: e.message });
    }
  }
  /** 回数が足りなくなる月。left は、予約したあとの残り（マイナス）。これから月謝で付く回数も数えに入れる */
  const shortages: { month: Month; left: number }[] = [];
  const planned = await plannedCredits(ctx.db, student, [...new Set(open.map((d) => d.slice(0, 7)))], now);
  for (const [m, before] of planned) {
    const left = before - open.filter((d) => d.startsWith(m)).length;
    if (left < 0) shortages.push({ month: m, left });
  }
  return { dates: open, skipped, shortages };
}

/**
 * 毎週の繰り返し予約（RS-07）。各回は通常の予約として作り、各月の回数から使う。
 * 予約できなかった日と、回数が足りない月を返す（管理画面で警告する）。
 */
export async function createSeries(ctx: Ctx, actor: Actor, input: SeriesInput) {
  assertAdmin(actor);
  const { student, dates } = await seriesDates(ctx, input);
  const [series] = await ctx.db
    .insert(reservationSeries)
    .values({ ...input, roomId: null, createdBy: actorId(actor) })
    .returning();
  const created: Reservation[] = [];
  const skipped: { date: DateStr; reason: string }[] = [];
  for (const d of dates) {
    try {
      const r = await ctx.db.transaction(async (tx) => {
        await lockStudent(tx, student.id);
        const slot = await seriesSlot(tx, student, input, d, ctx.now());
        await lockTeacher(tx, slot.teacherId, slot.roomId);
        // ロックを取ってから、もう一度空きを確かめる（その間に生徒が予約していることがある）
        const again = await findOpenSlot(tx, { ...input, startsAt: slot.startsAt });
        if (!again) throw ruleViolation('先に予約が入りました');
        return insertReservation(tx, student, again, 'confirmed', actor, series!.id);
      });
      created.push(r);
    } catch (e) {
      // 想定した理由（空きがない・重なる）はそのまま出し、想定外のエラーの中身は画面に出さない
      if (!(e instanceof DomainError)) console.error('series reservation failed', d, e);
      skipped.push({ date: d, reason: e instanceof DomainError ? e.message : '予約できませんでした' });
    }
  }
  await audit(ctx.db, actor, 'reservation.series.create', 'reservation_series', series!.id, {
    ...input,
    created: created.length,
    skipped,
  });
  const months = [...new Set(created.map((r) => r.lessonMonth))];
  const warnings: string[] = [];
  for (const m of months) {
    const w = await shortageWarning(ctx.db, student, m, ctx.now());
    if (w) warnings.push(w);
  }
  return { seriesId: series!.id, created, skipped, warnings };
}

/** 回数が足りない月の一覧（管理画面の警告。RS-07） */
export async function creditShortages(db: Db, now: Date) {
  const cur = monthOf(now);
  // これから付く回数は足すだけなので、合計がマイナスの月だけを調べればよい
  const total = sql<number>`sum(${creditLedger.delta})::int`;
  const rows = await db
    .select({ studentId: creditLedger.studentId, month: creditLedger.month, total })
    .from(creditLedger)
    .where(gte(creditLedger.month, cur))
    .groupBy(creditLedger.studentId, creditLedger.month)
    .having(sql`sum(${creditLedger.delta}) < 0`);
  if (rows.length === 0) return [];
  const list = await db.select().from(students).where(inArray(students.id, [...new Set(rows.map((r) => r.studentId))]));
  const byId = new Map(list.map((s) => [s.id, s]));
  const out: { studentId: string; studentName: string; month: Month; shortBy: number }[] = [];
  for (const r of rows) {
    const s = byId.get(r.studentId);
    if (!s) continue;
    const available = (await plannedCredits(db, s, [r.month], now)).get(r.month)!;
    if (available < 0) out.push({ studentId: s.id, studentName: s.name, month: r.month, shortBy: -available });
  }
  return out;
}

/** 今後の有効な予約（講師・期間で絞る） */
export async function activeReservationsBetween(db: Db, opts: { teacherId?: string; from: Date; to?: Date }) {
  const conds = [inArray(reservations.status, ['pending', 'confirmed'] as const), gte(reservations.startsAt, opts.from)];
  if (opts.teacherId) conds.push(eq(reservations.teacherId, opts.teacherId));
  if (opts.to) conds.push(lt(reservations.startsAt, opts.to));
  return db.select().from(reservations).where(and(...conds)).orderBy(asc(reservations.startsAt));
}
