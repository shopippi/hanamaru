import { and, asc, count, eq, gte, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { accounts, chargeItems, charges, lessonTypes, payments, reservations, rooms, schoolHours, students, teachers, trialRequests } from '../db/schema.js';
import { addDays, addMonths, dateOf, DAY_MS, jst, monthOf, startOfMonth, weekdayOf, type Month } from '../lib/time.js';
import { assertAdmin } from './access.js';
import { creditShortages } from './booking.js';
import type { Actor, Ctx } from './context.js';
import { teacherMonthStats } from './schedule.js';
import { getSettings } from './settings.js';
import { systemAttentionCount } from './system.js';

// 管理者のダッシュボード（3.10）。管理画面を開いたときに最初に出す

const STATUSES = ['trial', 'enrolling', 'active', 'suspended', 'withdrawn'] as const;

/** DB-01: 状態別の人数。生徒一覧（状態で絞った件数）と同じ数え方 */
async function statusCounts(ctx: Ctx) {
  const rows = await ctx.db.select({ status: students.status, n: count() }).from(students).groupBy(students.status);
  return Object.fromEntries(STATUSES.map((s) => [s, rows.find((r) => r.status === s)?.n ?? 0])) as Record<(typeof STATUSES)[number], number>;
}

/** DB-02: 今日と今週の予約。講師別・教室別に切り替えられるよう、両方の名前を付ける */
async function upcoming(ctx: Ctx) {
  const now = ctx.now();
  const today = dateOf(now);
  // 週は月曜はじまり
  const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
  const from = jst(monday);
  const to = jst(addDays(monday, 7));
  const rows = await ctx.db
    .select({
      id: reservations.id,
      startsAt: reservations.startsAt,
      endsAt: reservations.endsAt,
      status: reservations.status,
      teacherId: reservations.teacherId,
      teacherName: teachers.name,
      roomId: reservations.roomId,
      roomName: rooms.name,
      studentId: reservations.studentId,
      trialRequestId: reservations.trialRequestId,
      attendance: reservations.attendance,
      studentName: students.name,
      trialName: trialRequests.name,
      lessonTypeName: lessonTypes.name,
      online: lessonTypes.online,
      phone: students.phone,
      trialPhone: trialRequests.phone,
      cancelKind: reservations.cancelKind,
      /** 教室が取り消した（本人の締切後のキャンセルと見分ける） */
      cancelledByAdmin: sql<boolean>`coalesce(${accounts.role} = 'admin', false)`,
    })
    .from(reservations)
    .innerJoin(teachers, eq(teachers.id, reservations.teacherId))
    .innerJoin(lessonTypes, eq(lessonTypes.id, reservations.lessonTypeId))
    .leftJoin(rooms, eq(rooms.id, reservations.roomId))
    .leftJoin(students, eq(students.id, reservations.studentId))
    .leftJoin(trialRequests, eq(trialRequests.id, reservations.trialRequestId))
    .leftJoin(accounts, eq(accounts.id, reservations.cancelledBy))
    // 取り消したものも返す。朝に、どの枠が空いたかが分かるように。日時を変えたものは、新しい予約のほうに出る
    .where(and(or(inArray(reservations.status, ['pending', 'confirmed']), ne(reservations.cancelKind, 'rescheduled')), gte(reservations.startsAt, from), lt(reservations.startsAt, to)))
    .orderBy(asc(reservations.startsAt));
  const all = rows.map((r) => ({ ...r, studentName: r.studentName ?? `体験: ${r.trialName ?? ''}`, trialName: undefined, phone: r.phone ?? r.trialPhone, trialPhone: undefined }));
  const list = all.filter((r) => r.status !== 'cancelled');
  return {
    today: list.filter((r) => dateOf(r.startsAt) === today),
    /** 今日のレッスンのうち、取り消されたもの */
    cancelledToday: all.filter((r) => r.status === 'cancelled' && dateOf(r.startsAt) === today),
    week: list,
    weekStart: monday,
  };
}

/** 当てはまる予約の数と、いちばん早い1件。予約の画面で、その予約を選んだ状態で開くために使う */
async function countAndFirst(ctx: Ctx, where: SQL | undefined) {
  const rows = await ctx.db.select({ id: reservations.id, startsAt: reservations.startsAt }).from(reservations).where(where).orderBy(asc(reservations.startsAt));
  return { count: rows.length, firstDate: rows[0] ? dateOf(rows[0].startsAt) : null, firstId: rows[0]?.id ?? null };
}

/** 仮予約の数と、いちばん早い日（RS-06）。予約の画面を、その週で開くために使う */
export async function pendingReservations(ctx: Ctx, actor: Actor) {
  assertAdmin(actor);
  return countAndFirst(ctx, eq(reservations.status, 'pending'));
}

/**
 * 出欠がまだの予約（RS-05）。予約の画面では、今週の分はその場に出ているので、先週までを数える。
 * ホームでは、昨日までを数える（all）。古いものがいつまでも残らないよう、先月の1日から後だけを見る
 */
export async function unmarkedReservations(ctx: Ctx, actor: Actor, all = false) {
  assertAdmin(actor);
  const today = dateOf(ctx.now());
  const until = jst(all ? today : addDays(today, -((weekdayOf(today) + 6) % 7)));
  return countAndFirst(
    ctx,
    and(
      eq(reservations.status, 'confirmed'),
      eq(reservations.attendance, 'scheduled'),
      gte(reservations.startsAt, startOfMonth(addMonths(monthOf(ctx.now()), -1))),
      lt(reservations.startsAt, until),
    ),
  );
}

/** 予約を公開している月のうち、教室の受付時間を1日も決めていない最初の月（AV-06）。入れ忘れると、対面の予約が1件も入らない */
async function monthWithoutHours(ctx: Ctx) {
  const settings = await getSettings(ctx.db);
  const now = ctx.now();
  const last = monthOf(new Date(now.getTime() + settings.publishWeeks * 7 * DAY_MS));
  for (let m = monthOf(now); m <= last; m = addMonths(m, 1)) {
    // 今月は、今日からあとに1日もないときだけ
    const from = m === monthOf(now) ? dateOf(now) : `${m}-01`;
    if ((await ctx.db.select({ n: count() }).from(schoolHours).where(and(gte(schoolHours.date, from), lt(schoolHours.date, `${addMonths(m, 1)}-01`))))[0]!.n === 0) return m;
  }
  return null;
}

/** DB-03: 未払い・決済失敗の生徒と、猶予期間の残り日数。入金済みにすると消える */
async function unpaid(ctx: Ctx) {
  const settings = await getSettings(ctx.db);
  const rows = await ctx.db
    .select({
      paymentId: payments.id,
      studentId: students.id,
      studentName: students.name,
      month: payments.month,
      method: payments.method,
      amount: payments.amount,
      status: payments.status,
    })
    .from(payments)
    .innerJoin(students, eq(students.id, payments.studentId))
    .where(and(eq(payments.kind, 'monthly'), inArray(payments.status, ['pending', 'failed'])))
    .orderBy(asc(payments.month), asc(students.name));
  const now = ctx.now().getTime();
  rows.sort((a, b) => a.month!.localeCompare(b.month!) || a.studentName.localeCompare(b.studentName, 'ja'));
  return rows.map((r) => ({
    ...r,
    graceDaysLeft: Math.max(0, Math.ceil((startOfMonth(r.month!).getTime() + settings.graceDays * DAY_MS - now) / DAY_MS)),
  }));
}

/** 未払い・決済失敗の月謝の一覧（入金の画面で、ほかの月の未払いにも気づけるように） */
export async function unpaidPayments(ctx: Ctx, actor: Actor) {
  assertAdmin(actor);
  return unpaid(ctx);
}

export async function dashboard(ctx: Ctx, actor: Actor, opts: { month?: Month } = {}) {
  assertAdmin(actor);
  const month = opts.month ?? monthOf(ctx.now());
  const [counts, reservationsView, unpaidList, teacherStats, shortages, pendingApproval, pending, newTrials, finishedTrials, unmarked, noHours, overdueCharges] =
    await Promise.all([
      statusCounts(ctx),
      upcoming(ctx),
      unpaid(ctx),
      teacherMonthStats(ctx.db, month, ctx.now()),
      creditShortages(ctx.db, ctx.now()),
      ctx.db.select({ n: count() }).from(students).where(eq(students.approved, false)),
      pendingReservations(ctx, actor),
      ctx.db.select({ n: count() }).from(trialRequests).where(eq(trialRequests.status, 'new')),
      // 日時が過ぎたのに「実施済み」にしていない体験（TR-01）
      ctx.db
        .select({ id: trialRequests.id })
        .from(trialRequests)
        .innerJoin(reservations, and(eq(reservations.trialRequestId, trialRequests.id), eq(reservations.status, 'confirmed')))
        .where(and(eq(trialRequests.status, 'scheduled'), lt(reservations.endsAt, ctx.now()))),
      unmarkedReservations(ctx, actor, true),
      monthWithoutHours(ctx),
      // 期限を過ぎた、単発の請求の未払い（PY-17）
      ctx.db
        .select({ n: count() })
        .from(chargeItems)
        .innerJoin(charges, eq(charges.id, chargeItems.chargeId))
        .where(and(eq(chargeItems.paid, false), lt(charges.dueDate, dateOf(ctx.now())))),
    ]);
  return {
    studentCounts: counts,
    reservations: reservationsView,
    unpaid: unpaidList,
    teacherStats: { month, teachers: teacherStats },
    // 対応が必要なもの（ST-02 の承認、RS-06 の仮予約、TR-01 の申込、RS-07 の回数不足）
    todo: {
      pendingApproval: pendingApproval[0]?.n ?? 0,
      pendingReservations: pending.count,
      /** いちばん早い仮予約の日。予約の画面を、その週で開く */
      firstPendingDate: pending.firstDate,
      firstPendingId: pending.firstId,
      newTrialRequests: newTrials[0]?.n ?? 0,
      finishedTrials: finishedTrials.length,
      /** 1件だけなら、その申し込みを直接開く */
      finishedTrialId: finishedTrials[0]?.id ?? null,
      /** 昨日までの、出欠がまだの予約 */
      unmarked: unmarked.count,
      firstUnmarkedDate: unmarked.firstDate,
      firstUnmarkedId: unmarked.firstId,
      /** 教室の受付時間をまだ決めていない月（AV-06） */
      monthWithoutHours: noHours,
      overdueCharges: overdueCharges[0]?.n ?? 0,
      creditShortages: shortages,
      // システムに要確認があること（OP-08）。中身は「システムの状態」の画面で見る
      systemAttention: await systemAttentionCount(ctx, actor),
    },
  };
}
