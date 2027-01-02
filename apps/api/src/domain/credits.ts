import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { courses, creditLedger, payments, students } from '../db/schema.js';
import { actorId, type Actor, type Ctx } from './context.js';
import { audit } from './audit.js';
import { addMonths, monthOf, startOfMonth, type Month } from '../lib/time.js';
import { getSettings } from './settings.js';
import { invalid } from './errors.js';

// 回数の数え方（3.4）
// - 回数は「レッスン日が属する月」の回数から使う
// - 残り回数は credit_ledger のその月の合計（OP-04: 増減はすべて履歴に残る）
// - 翌月分は、自動課金が有効な生徒に限り、月額コースの回数を上限に先に予約できる

type Student = typeof students.$inferSelect;
type LedgerReason = (typeof creditLedger.$inferInsert)['reason'];

export async function balance(db: Db, studentId: string, month: Month): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
    .from(creditLedger)
    .where(and(eq(creditLedger.studentId, studentId), eq(creditLedger.month, month)));
  return row?.total ?? 0;
}

/** 自動課金（カード等で毎月1日に課金）が有効か */
export function hasAutopay(student: Student): boolean {
  return student.billingMethod === 'card' && student.stripeSubscriptionId != null;
}

async function hasMonthlyGrant(db: Db, studentId: string, month: Month): Promise<boolean> {
  const rows = await db
    .select({ id: creditLedger.id })
    .from(creditLedger)
    .where(
      and(
        eq(creditLedger.studentId, studentId),
        eq(creditLedger.month, month),
        inArray(creditLedger.reason, ['grant_monthly']),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * その月にあと何回予約できるか。
 * 翌月分で、まだ月額の付与がなく自動課金が有効なら、コースの回数を先に使える（3.4）。
 */
export async function availableCredits(db: Db, student: Student, month: Month, now: Date): Promise<number> {
  const bal = await balance(db, student.id, month);
  if (month !== addMonths(monthOf(now), 1)) return bal;
  if (!hasAutopay(student) || !student.courseId) return bal;
  if (await hasMonthlyGrant(db, student.id, month)) return bal;
  const [course] = await db.select().from(courses).where(eq(courses.id, student.courseId));
  return bal + (course?.lessonsPerMonth ?? 0);
}

/**
 * 管理者の画面で「回数が足りない」と知らせるときの、月ごとの見込みの残り（RS-07）。
 * まだ付いていない月謝の分も、付くものとして数える（数えないと、毎週固定の生徒がずっと先の月まで「不足」に見える）。
 * - 今月: 月謝の請求があって、入金待ちのとき
 * - 来月から: 在籍中でコースがあるとき。休会・退会の予定の月からは数えない
 * 生徒が自分で予約できるか（availableCredits）には使わない。
 */
export async function plannedCredits(db: Db, student: Student, months: Month[], now: Date): Promise<Map<Month, number>> {
  const cur = monthOf(now);
  const rows = await db
    .select({
      month: creditLedger.month,
      total: sql<number>`sum(${creditLedger.delta})::int`,
      granted: sql<boolean>`bool_or(${creditLedger.reason} = 'grant_monthly')`,
    })
    .from(creditLedger)
    .where(eq(creditLedger.studentId, student.id))
    .groupBy(creditLedger.month);
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  const lessonsOf = async (courseId: string | null) => (courseId ? ((await db.select().from(courses).where(eq(courses.id, courseId)))[0]?.lessonsPerMonth ?? 0) : 0);
  const active = student.status === 'active';
  const perMonth = active ? await lessonsOf(student.courseId) : 0;
  const [waiting] = active
    ? await db
        .select({ courseId: payments.courseId })
        .from(payments)
        .where(and(eq(payments.studentId, student.id), eq(payments.kind, 'monthly'), eq(payments.month, cur), inArray(payments.status, ['pending', 'failed'])))
    : [];
  const thisMonth = waiting ? await lessonsOf(waiting.courseId ?? student.courseId) : 0;
  const until = student.scheduledStatusAt;
  return new Map(
    months.map((m) => {
      const r = byMonth.get(m);
      const grant = r?.granted || m < cur || (until && startOfMonth(m) >= until) ? 0 : m === cur ? thisMonth : perMonth;
      return [m, (r?.total ?? 0) + grant];
    }),
  );
}

export async function addLedger(
  db: Db,
  entry: {
    studentId: string;
    month: Month;
    delta: number;
    reason: LedgerReason;
    reservationId?: string | null;
    paymentId?: string | null;
    actor: Actor;
    note?: string;
  },
): Promise<void> {
  await db.insert(creditLedger).values({
    studentId: entry.studentId,
    month: entry.month,
    delta: entry.delta,
    reason: entry.reason,
    reservationId: entry.reservationId ?? null,
    paymentId: entry.paymentId ?? null,
    actorAccountId: actorId(entry.actor),
    note: entry.note ?? '',
  });
}

/** 管理者の手動調整（OP-03、OP-04）。理由を必ず残す */
export async function adjustCredits(
  ctx: Ctx,
  actor: Actor,
  input: { studentId: string; month: Month; delta: number; note: string; /** 画面で作った番号。通信が切れて押し直しても、二重に付けない（OP-02） */ id?: string | undefined },
): Promise<number> {
  if (!Number.isInteger(input.delta) || input.delta === 0) throw invalid('増減する回数を入力してください');
  if (!input.note.trim()) throw invalid('調整の理由を入力してください');
  return ctx.db.transaction(async (tx) => {
    const { id, studentId, month, delta, note } = input;
    const [added] = await tx
      .insert(creditLedger)
      .values({ ...(id ? { id } : {}), studentId, month, delta, note, reason: 'adjust', actorAccountId: actorId(actor) })
      .onConflictDoNothing({ target: creditLedger.id })
      .returning({ id: creditLedger.id });
    if (added) await audit(tx, actor, 'credits.adjust', 'student', studentId, { studentId, month, delta, note });
    return balance(tx, input.studentId, input.month);
  });
}

/** 生徒ごとの回数の履歴（OP-04「なぜ今この回数なのか」） */
export async function ledgerOf(db: Db, studentId: string) {
  return db
    .select()
    .from(creditLedger)
    .where(eq(creditLedger.studentId, studentId))
    .orderBy(creditLedger.createdAt);
}

/**
 * 月が変わったときの失効と繰越（PY-07）。month は終わった月。
 * 余った回数は月末で失効し、繰越が有効なら上限までを翌月に移す（翌月末まで使える）。
 * 予約は繰り越した回数から先に使ったものとみなし、繰り越した回数をさらに次の月へは移さない。何度呼んでも結果は同じ。
 */
export async function closeMonth(ctx: Ctx, month: Month): Promise<void> {
  const settings = await getSettings(ctx.db);
  const next = addMonths(month, 1);
  const rows = await ctx.db
    .select({ studentId: creditLedger.studentId, total: sql<number>`sum(${creditLedger.delta})::int` })
    .from(creditLedger)
    .where(eq(creditLedger.month, month))
    .groupBy(creditLedger.studentId);
  // すでにこの月から繰り越した回数。締めたあとの返金などで再び締めても、上限を超えて繰り越さない
  const carried = await ctx.db
    .select({ studentId: creditLedger.studentId, total: sql<number>`sum(${creditLedger.delta})::int` })
    .from(creditLedger)
    .where(and(eq(creditLedger.month, next), eq(creditLedger.reason, 'carryover')))
    .groupBy(creditLedger.studentId);
  const carriedOf = new Map(carried.map((c) => [c.studentId, c.total]));
  // この月に、自分の月として付いた回数（付与・調整）の合計。前の月から繰り越した分は含めない
  const own = await ctx.db
    .select({ studentId: creditLedger.studentId, total: sql<number>`sum(${creditLedger.delta})::int` })
    .from(creditLedger)
    .where(and(eq(creditLedger.month, month), inArray(creditLedger.reason, ['grant_monthly', 'grant_enrollment', 'adjust'])))
    .groupBy(creditLedger.studentId);
  const ownOf = new Map(own.map((o) => [o.studentId, o.total]));
  for (const r of rows) {
    if (r.total <= 0) continue;
    const room = Math.max(0, settings.carryoverMax - (carriedOf.get(r.studentId) ?? 0));
    // 予約は繰り越した回数から先に使う。残りのうち繰り越せるのは、この月の自分の分だけ（繰り越しは1か月まで）
    const ownRemaining = Math.max(0, Math.min(r.total, ownOf.get(r.studentId) ?? 0));
    const carry = settings.carryoverEnabled ? Math.min(ownRemaining, room) : 0;
    await ctx.db.transaction(async (tx) => {
      await addLedger(tx, {
        studentId: r.studentId,
        month,
        delta: -r.total,
        reason: 'expire',
        actor: { kind: 'system' },
        note: `${Number(month.slice(5))}月末で失効`,
      });
      if (carry > 0) {
        await addLedger(tx, {
          studentId: r.studentId,
          month: next,
          delta: carry,
          reason: 'carryover',
          actor: { kind: 'system' },
          note: `${Number(month.slice(5))}月分から繰り越し`,
        });
      }
    });
  }
}

/**
 * その月の残り回数のうち、前の月から繰り越した分（その月の末で消える）。
 * 予約は繰り越した回数から先に使ったものとみなす（PY-07）
 */
export async function carriedRemaining(db: Db, studentId: string, month: Month): Promise<number> {
  const rows = await db
    .select({ reason: creditLedger.reason, total: sql<number>`sum(${creditLedger.delta})::int` })
    .from(creditLedger)
    .where(and(eq(creditLedger.studentId, studentId), eq(creditLedger.month, month)))
    .groupBy(creditLedger.reason);
  const total = rows.reduce((a, r) => a + r.total, 0);
  const own = rows.filter((r) => ['grant_monthly', 'grant_enrollment', 'adjust'].includes(r.reason)).reduce((a, r) => a + r.total, 0);
  return Math.max(0, Math.min(total, total - Math.max(0, own)));
}

/** 前の月からこの月へ繰り越した回数（PY-07）。使ったあとも変わらない */
export async function carriedInto(db: Db, studentId: string, month: Month): Promise<number> {
  const [r] = await db
    .select({ total: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
    .from(creditLedger)
    .where(and(eq(creditLedger.studentId, studentId), eq(creditLedger.month, month), eq(creditLedger.reason, 'carryover')));
  return r!.total;
}
