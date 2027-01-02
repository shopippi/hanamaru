import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm';
import { courses, lessonTypes, payments, reservations, students, teachers } from '../db/schema.js';
import { addMonths, dateOf, DAY_MS, monthOf, startOfMonth } from '../lib/time.js';
import { studentForActor } from './access.js';
import { changeDeadlineOf, bookableMonths, reservationsOfStudent, studentBlocker, unpaidMonths } from './booking.js';
import type { Actor, Ctx } from './context.js';
import { failedInvoice, needsCard, unpaidCardMonth, unpaidLinkMonth } from './billing.js';
import { availableCredits, carriedInto, carriedRemaining, hasAutopay } from './credits.js';
import { closedDays } from './schedule.js';
import { cancelDeadlineLabel, getSettings } from './settings.js';

// 生徒のトップ（MB-01）: 今月の残り回数、次の予約、お支払い状況を1画面で

/** 保護者アカウントの子ども一覧（ST-04 の切り替え用） */
export async function myStudents(ctx: Ctx, actor: Actor) {
  if (actor.kind !== 'account') return [];
  const list = await ctx.db.select().from(students).where(eq(students.accountId, actor.accountId)).orderBy(asc(students.createdAt));
  if (list.length === 0) return [];
  const due = await ctx.db
    .select({ studentId: payments.studentId, status: payments.status })
    .from(payments)
    .where(and(inArray(payments.studentId, list.map((s) => s.id)), eq(payments.kind, 'monthly'), inArray(payments.status, ['pending', 'failed'])));
  return list.map((s) => ({
    id: s.id,
    name: s.name,
    status: s.status,
    /** お支払いが要る（引き落としの失敗、自分で払う月謝の未払い）。きょうだいの切り替えに出す */
    paymentDue: due.some((p) => p.studentId === s.id && (p.status === 'failed' || !hasAutopay(s))),
  }));
}

export type PaymentState = 'paid' | 'confirming' | 'unpaid' | 'failed' | 'none';

export async function studentHome(ctx: Ctx, actor: Actor, studentId: string) {
  const s = await studentForActor(ctx.db, actor, studentId);
  const now = ctx.now();
  const month = monthOf(now);
  const settings = await getSettings(ctx.db);
  const [next] = await ctx.db
    .select({
      id: reservations.id,
      startsAt: reservations.startsAt,
      endsAt: reservations.endsAt,
      status: reservations.status,
      teacherName: teachers.name,
      lessonTypeName: lessonTypes.name,
      online: lessonTypes.online,
    })
    .from(reservations)
    .innerJoin(teachers, eq(teachers.id, reservations.teacherId))
    .innerJoin(lessonTypes, eq(lessonTypes.id, reservations.lessonTypeId))
    .where(
      and(
        eq(reservations.studentId, s.id),
        inArray(reservations.status, ['pending', 'confirmed']),
        gte(reservations.endsAt, now),
      ),
    )
    .orderBy(asc(reservations.startsAt))
    .limit(1);
  // 予約の画面で、はじめに選んでおくレッスン（直近に予約したもの）
  const [usual] = await ctx.db
    .select({ teacherId: reservations.teacherId, lessonTypeName: lessonTypes.name })
    .from(reservations)
    .innerJoin(lessonTypes, eq(lessonTypes.id, reservations.lessonTypeId))
    .where(and(eq(reservations.studentId, s.id), eq(reservations.status, 'confirmed')))
    .orderBy(desc(reservations.startsAt))
    .limit(1);

  const paymentRows = await ctx.db
    .select()
    .from(payments)
    .where(and(eq(payments.studentId, s.id), inArray(payments.status, ['pending', 'failed', 'succeeded'])))
    .orderBy(desc(payments.createdAt));
  const monthly = paymentRows.find((p) => p.kind === 'monthly' && p.month === month);
  const enrollment = paymentRows.find((p) => p.kind === 'enrollment');
  // 決済画面から戻っても、入金確定の通知が届くまでは「確認中」（PY-05）
  let payment: PaymentState = 'none';
  // 入会した月の月謝は、入会のお支払いに含まれている
  const paidByEnrollment = paymentRows.find((p) => p.kind === 'enrollment' && p.paidAt && monthOf(p.paidAt) === month);
  const target = monthly ?? (s.status === 'enrolling' ? enrollment : paidByEnrollment);
  const cardDue = await unpaidCardMonth(ctx, s);
  const linkDue = await unpaidLinkMonth(ctx, s);
  if (target) {
    payment =
      target.status === 'succeeded'
        ? 'paid'
        : target.status === 'failed'
          ? 'failed'
          : target.kind === 'enrollment'
            ? target.stripeCheckoutSessionId
              ? 'confirming'
              : 'unpaid'
            : // 月謝: 自動課金が払う月は通知を待つ。自分で払う月（コンビニ・PayPay、自動課金の対象外のカード払い）は未払い
              target.method === 'card' && !cardDue
              ? 'confirming'
              : 'unpaid';
  }
  const [course] = s.courseId ? await ctx.db.select().from(courses).where(eq(courses.id, s.courseId)) : [];

  // 今月の記録: 今月のレッスンのうち、回数を使ったもの（受講・予約・欠席など）
  const recent = await reservationsOfStudent(ctx, actor, s.id, { from: startOfMonth(month) });
  const lessons = recent
    .filter((r) => r.mark !== null && monthOf(r.startsAt) === month)
    .map((r) => ({ id: r.id, startsAt: r.startsAt, mark: r.mark!, bySchool: r.bySchool }));
  const remaining = Math.max(0, await availableCredits(ctx.db, s, month, now));
  const carried = await carriedRemaining(ctx.db, s.id, month);
  const own = Math.max(0, remaining - carried);
  const { months, creditBlocker } = await bookableMonths(ctx.db, s, now, settings);

  const next1 = startOfMonth(addMonths(month, 1));
  // 未払いの月謝の期限（猶予期間の最後の日。PY-10）。過ぎたあとは、予約できない理由のほうを出す
  const dueBy = new Date(startOfMonth(month).getTime() + settings.graceDays * DAY_MS - 1);

  // 前の月から残っている未払い。今月分は払っていても、こちらで予約が止まる（PY-10）
  const overdueMonths = new Set(await unpaidMonths(ctx.db, s.id, now, settings.graceDays));
  const overdue = paymentRows
    .filter((p) => p.kind === 'monthly' && p.month && p.month !== month && overdueMonths.has(p.month) && p.status !== 'succeeded')
    .map((p) => ({ month: p.month!, amount: p.amount }))
    .sort((a, b) => a.month.localeCompare(b.month));

  return {
    student: { id: s.id, name: s.name, status: s.status, scheduledStatus: s.scheduledStatus, scheduledStatusAt: s.scheduledStatusAt },
    month,
    remaining,
    /** 残り回数のうち、先月から繰り越した分（今月末まで。PY-07） */
    carried,
    /** 先月から繰り越して、この月に足した回数（使ったあとも変わらない） */
    carriedIn: await carriedInto(ctx.db, s.id, month),
    /** 使わなかった分が、すべて翌月末まで使えるか（PY-07）。休会・退会の予定があるときは案内しない */
    carriesOver: own > 0 && settings.carryoverEnabled && own <= settings.carryoverMax && s.status === 'active' && !s.scheduledStatus,
    /** 使わなかった分が、今月の末日でなくなる（繰り越しをしない設定のとき） */
    expires: remaining > 0 && !settings.carryoverEnabled && s.status === 'active',
    nextMonth: {
      month: addMonths(month, 1),
      remaining: Math.max(0, await availableCredits(ctx.db, s, addMonths(month, 1), now)),
      /** まだ1日も公開していないとき、予約の受付が始まる日（RS-03）。受け付けていれば null */
      opensOn: months.some((m) => m.month === addMonths(month, 1)) ? null : dateOf(new Date(next1.getTime() - settings.publishWeeks * 7 * DAY_MS)),
    },
    /** canChange: 生徒が自分で日時を変えられるか（締切は RS-04）。canCancel: まだ始まっていなければ、キャンセルはできる */
    nextReservation: next ? { ...next, canChange: next.startsAt > now && now <= changeDeadlineOf(settings, next.startsAt), canCancel: next.startsAt > now } : null,
    usual: usual ?? null,
    payment,
    /** 前の月から残っている未払いの月謝（金額は税込） */
    overdue,
    /** 今月分（入会した月は入会のお支払い）の金額（税込） */
    paymentAmount: target?.amount ?? null,
    /** 次にカードから引き落とす日。休会・退会の予定があれば引き落とさない */
    nextChargeOn: hasAutopay(s) && !s.scheduledStatus ? dateOf(startOfMonth(addMonths(month, 1))) : null,
    /** 今月分（入会前は入会のお支払い）の払い方 */
    paymentMethod: target?.method ?? null,
    /** 今月の月謝がまだのとき、お支払いの期限 */
    paymentDueBy: target?.kind === 'monthly' && (payment === 'unpaid' || payment === 'failed') && dueBy > now ? dateOf(dueBy) : null,
    autopay: hasAutopay(s),
    /** カード払いなのにカードが未登録。トップで登録をお願いする（PY-03） */
    needsCard: needsCard(s),
    /** 今月分のカード払いを、自動課金ではなく自分で払う（カードの登録と一緒、または月をまたいで登録した月） */
    cardPaymentDue: cardDue !== null,
    /** 引き落としに失敗した今月分を、Stripe のお支払い画面からすぐに払える（PY-11） */
    invoicePayable: payment === 'failed' && (await failedInvoice(ctx, s)) !== null,
    /** コンビニ・PayPay の今月分が未払いで、決済画面を開ける（PY-16） */
    paymentLinkAvailable: linkDue !== null,
    course: course ? { name: course.name, lessonsPerMonth: course.lessonsPerMonth } : null,
    /** 予約できない理由（RS-02）。予約ボタンを押せなくして表示する */
    blocker: await studentBlocker(ctx.db, s, now, settings),
    /** 回数を使い切っていて予約できない理由（RS-02）。日時の変更では回数を使わないので、変更は止めない */
    creditBlocker,
    /** 予約を公開している月ごとの残り回数 */
    months,
    /** 予約を公開している最後の日（RS-03） */
    publishUntil: dateOf(new Date(now.getTime() + settings.publishWeeks * 7 * DAY_MS)),
    lessons,
    /** 教室の側の取り消しでなくなった、これからのレッスン */
    off: recent.filter((r) => r.off).map((r) => ({ id: r.id, startsAt: r.startsAt, cancelKind: r.cancelKind, refunded: r.refunded })),
    /** 教室の休み。予約の画面で、空きのない日と分けて示す */
    closedDays: await closedDays(ctx.db, dateOf(now), dateOf(new Date(now.getTime() + settings.publishWeeks * 7 * DAY_MS))),
    /** 予約の締切（レッスンの何時間前か。RS-04） */
    reserveDeadlineHours: settings.reserveDeadlineHours,
    /** キャンセルの締切の言い方（予約の確認画面に出す） */
    cancelDeadline: cancelDeadlineLabel(settings),
    /** 教室が確認してから確定する（承認制。RS-06） */
    approvalRequired: settings.approvalRequired,
  };
}
