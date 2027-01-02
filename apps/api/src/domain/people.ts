import { and, asc, desc, eq, getTableColumns, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import {
  accounts,
  authTokens,
  chargeItems,
  charges,
  courses,
  creditLedger,
  lessonRecords,
  lessonTypes,
  payments,
  reservations,
  students,
  studentTeachers,
  teachers,
  trialRequests,
} from '../db/schema.js';
import { addMonths, dateOf, DAY_MS, jst, monthOf, startOfMonth } from '../lib/time.js';
import { assertAdmin, loadStudent, studentForActor, teacherOfActor } from './access.js';
import { audit } from './audit.js';
import { issueInvite, normalizeEmail, type Account } from './auth.js';
import type { Actor, Ctx } from './context.js';
import { conflict, forbidden, invalid, notFound, ruleViolation } from './errors.js';
import { parseCsv } from '../lib/csv.js';
import { applyBillingChange, monthlyAmountOf, needsCard, resumeBilling, stopBilling, undoStopBilling } from './billing.js';
import { availableCredits, hasAutopay, plannedCredits } from './credits.js';
import { cancelForCause, lessonMark, sendNotices, unpaidMonths } from './booking.js';
import { DomainError } from './errors.js';
import { enabledBillingMethods, getSettings } from './settings.js';

/** 設定で止めている支払い方法にはできない（PY-04: 今はカードと現金だけ） */
async function assertBillingMethodEnabled(db: Db, method: string): Promise<void> {
  if (!enabledBillingMethods(await getSettings(db)).includes(method as never)) {
    throw invalid('この支払い方法は、今は使えません。設定で有効にしてから選んでください', [{ path: ['billingMethod'], message: 'この支払い方法は、今は使えません' }]);
  }
}

// 生徒・講師の登録と管理（3.2、3.3、3.9）

type StudentStatus = (typeof students.$inferSelect)['status'];

const email = z.string().trim().email('メールアドレスの形式が正しくありません').transform(normalizeEmail);
const optionalText = z
  .string()
  .trim()
  .max(500)
  .nullish()
  .transform((v) => (v ? v : null));

export const studentInput = z.object({
  /** ログインに使うメール（保護者または本人）。既にあるアカウントなら、その家庭に子どもを足す（ST-04） */
  accountEmail: email,
  guardianName: optionalText,
  name: z.string().trim().min(1, '生徒の名前を入力してください').max(100),
  phone: optionalText,
  email: z
    .string()
    .trim()
    .email('メールアドレスの形式が正しくありません')
    .nullish()
    .or(z.literal('').transform(() => null)),
  address: optionalText,
  status: z.enum(['trial', 'enrolling', 'active']).default('enrolling'),
  courseId: z.string().uuid().nullish(),
  billingMethod: z.enum(['card', 'konbini', 'paypay', 'cash']).default('card'),
  teacherIds: z.array(z.string().uuid()).default([]),
});
export type StudentInput = z.input<typeof studentInput>;

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(r.error.issues[0]?.message ?? '入力に誤りがあります', r.error.issues);
  return r.data;
}

async function findOrCreateStudentAccount(
  db: Db,
  emailAddr: string,
  displayName: string,
): Promise<{ account: Account; created: boolean }> {
  const [existing] = await db.select().from(accounts).where(eq(accounts.email, emailAddr));
  if (existing) {
    if (existing.role !== 'student') throw conflict('このメールアドレスは講師・管理者のアカウントで使われています');
    return { account: existing, created: false };
  }
  const [account] = await db.insert(accounts).values({ email: emailAddr, role: 'student', displayName }).returning();
  return { account: account!, created: true };
}

type ParsedStudent = z.output<typeof studentInput>;

/** 生徒の行を作る（トランザクションの中で呼ぶ） */
async function insertStudent(tx: Db, actor: Actor, input: ParsedStudent) {
    const { account, created } = await findOrCreateStudentAccount(tx, input.accountEmail, input.guardianName ?? input.name);
    const [student] = await tx
      .insert(students)
      .values({
        accountId: account.id,
        name: input.name,
        guardianName: input.guardianName,
        phone: input.phone,
        email: input.email ?? null,
        address: input.address,
        status: input.status,
        courseId: input.courseId ?? null,
        billingMethod: input.billingMethod,
        approved: true,
      })
      .returning();
    if (input.teacherIds.length) {
      await tx.insert(studentTeachers).values(input.teacherIds.map((teacherId) => ({ studentId: student!.id, teacherId })));
    }
    await audit(tx, actor, 'student.create', 'student', student!.id, { name: input.name, accountEmail: input.accountEmail });
    return { student: student!, account, created };
}

/** 管理者が生徒を1件登録する（ST-01）。新しいアカウントには招待メールを送る */
export async function createStudent(ctx: Ctx, actor: Actor, raw: unknown) {
  assertAdmin(actor);
  const input = parse(studentInput, raw);
  await assertBillingMethodEnabled(ctx.db, input.billingMethod);
  const result = await ctx.db.transaction((tx) => insertStudent(tx, actor, input));
  if (result.created || !result.account.passwordHash) await issueInvite(ctx, result.account);
  return result.student;
}

/** CSV の取り込みを、誤りのある行を返して取りやめる目印 */
class CsvRejected extends Error {
  constructor(readonly errors: { line: number; message: string }[]) {
    super('csv rejected');
  }
}

const CSV_COLUMNS = ['ログイン用のメールアドレス', '保護者名', '生徒名', '電話番号', '生徒のメール', '住所'] as const;
/** 前の見本での、1列目の名前。前の見本で作った表も、そのまま読み込めるようにする */
const OLD_EMAIL_COLUMN = 'ログインメール';
/** 続けて置いてもよい列（ST-01）。コースと担当講師は名前で書く。担当講師が複数なら「、」で区切る */
const CSV_OPTIONAL = ['月額コース', '担当講師'] as const;

/**
 * CSVで一括登録する（ST-01）。1行でも誤りがあれば何も登録せず、行番号と理由を返す。
 * 1行目は見出し: ログイン用のメールアドレス,保護者名,生徒名,電話番号,生徒のメール,住所
 */
export async function importStudentsCsv(ctx: Ctx, actor: Actor, csv: string) {
  assertAdmin(actor);
  const rows = parseCsv(csv);
  const header = rows.shift() ?? [];
  if (CSV_COLUMNS.some((c, i) => header[i]?.trim() !== c && !(i === 0 && header[0]?.trim() === OLD_EMAIL_COLUMN))) {
    throw invalid(`1行目の見出しは「${CSV_COLUMNS.join(',')}」にしてください`);
  }
  const errors: { line: number; message: string }[] = [];
  const inputs: { line: number; input: ParsedStudent }[] = [];
  // 7列目からの任意の列（見出しで判断する）
  const extra = header.slice(CSV_COLUMNS.length).map((h) => h.trim());
  for (const h of extra) {
    if (h && !(CSV_OPTIONAL as readonly string[]).includes(h)) {
      throw invalid(`7列目からの見出しは「${CSV_OPTIONAL.join('」「')}」だけにしてください（「${h}」は使えません）`);
    }
  }
  const col = (name: (typeof CSV_OPTIONAL)[number]) => {
    const i = extra.indexOf(name);
    return i < 0 ? -1 : CSV_COLUMNS.length + i;
  };
  const [courseRows, teacherRows] = await Promise.all([
    col('月額コース') >= 0 ? ctx.db.select({ id: courses.id, name: courses.name }).from(courses).where(eq(courses.active, true)) : [],
    col('担当講師') >= 0 ? ctx.db.select({ id: teachers.id, name: teachers.name }).from(teachers).where(eq(teachers.active, true)) : [],
  ]);
  const norm = (s: string) => s.replace(/[\s　]+/g, '');
  rows.forEach((cols, i) => {
    if (cols.every((c) => !c.trim())) return;
    const line = i + 2;
    const [accountEmail, guardianName, name, phone, studentEmail, address] = cols;
    let courseId: string | undefined;
    const courseName = col('月額コース') >= 0 ? (cols[col('月額コース')] ?? '').trim() : '';
    if (courseName) {
      const c = courseRows.find((x) => norm(x.name) === norm(courseName));
      if (!c) return void errors.push({ line, message: `月額コース「${courseName}」が見つかりません` });
      courseId = c.id;
    }
    const teacherIds: string[] = [];
    const teacherNames = col('担当講師') >= 0 ? (cols[col('担当講師')] ?? '').split(/[、,，・]/).map((x) => x.trim()).filter(Boolean) : [];
    for (const tn of teacherNames) {
      const t = teacherRows.find((x) => norm(x.name) === norm(tn));
      if (!t) return void errors.push({ line, message: `担当講師「${tn}」が見つかりません` });
      teacherIds.push(t.id);
    }
    const r = studentInput.safeParse({ accountEmail, guardianName, name, phone, email: studentEmail ?? '', address, courseId, teacherIds });
    if (!r.success) errors.push({ line, message: r.error.issues[0]?.message ?? '入力に誤りがあります' });
    else inputs.push({ line, input: r.data });
  });
  if (errors.length) return { created: 0, errors };
  // 全行を1つのトランザクションで登録し、1行でも登録できなければ何も残さない。招待メールは確定してから送る
  let results: Awaited<ReturnType<typeof insertStudent>>[];
  try {
    results = await ctx.db.transaction(async (tx) => {
      const done: Awaited<ReturnType<typeof insertStudent>>[] = [];
      const rejected: { line: number; message: string }[] = [];
      for (const { line, input } of inputs) {
        try {
          done.push(await insertStudent(tx, actor, input));
        } catch (e) {
          if (!(e instanceof DomainError)) throw e;
          rejected.push({ line, message: e.message });
        }
      }
      if (rejected.length) throw new CsvRejected(rejected);
      return done;
    });
  } catch (e) {
    if (e instanceof CsvRejected) return { created: 0, errors: e.errors };
    throw e;
  }
  const invited = new Set<string>();
  for (const r of results) {
    if ((r.created || !r.account.passwordHash) && !invited.has(r.account.id)) {
      invited.add(r.account.id);
      await issueInvite(ctx, r.account);
    }
  }
  return { created: results.length, errors };
}

/** 編集では、送られてきた項目だけを変える（既定値で上書きしない） */
export const studentPatch = studentInput
  .omit({ accountEmail: true, status: true, teacherIds: true, billingMethod: true })
  .extend({ billingMethod: z.enum(['card', 'konbini', 'paypay', 'cash']), lineUserId: optionalText })
  .partial();

/** 生徒の基本情報の編集（SR-01）。コース・支払い方法の変更は課金にも反映する */
export async function updateStudent(ctx: Ctx, actor: Actor, studentId: string, raw: unknown) {
  assertAdmin(actor);
  const patch = parse(studentPatch, raw);
  const before = await loadStudent(ctx.db, studentId);
  if (patch.billingMethod && patch.billingMethod !== before.billingMethod) await assertBillingMethodEnabled(ctx.db, patch.billingMethod);
  if (patch.courseId === null && before.courseId && before.status === 'active') {
    throw ruleViolation('在籍中の生徒のコースは、未設定にできません。月謝を止めるときは、休会か退会にしてください');
  }
  const updated = await ctx.db.transaction(async (tx) => {
    const [s] = await tx.update(students).set(patch).where(eq(students.id, studentId)).returning();
    await audit(tx, actor, 'student.update', 'student', studentId, patch);
    return s!;
  });
  await applyBillingChange(ctx, before, updated);
  return loadStudent(ctx.db, studentId);
}

/**
 * ログインメールの訂正と、招待の送り直し（ST-01、OP-06）。
 * まだパスワードを決めていなければ、前のリンクを使えなくして、新しい招待を送る
 */
export async function updateLoginEmail(ctx: Ctx, actor: Actor, studentId: string, raw: unknown): Promise<{ invited: boolean }> {
  assertAdmin(actor);
  const { email } = parse(z.object({ email: studentInput.shape.accountEmail }), raw);
  const s = await loadStudent(ctx.db, studentId);
  const { account, changed } = await ctx.db.transaction(async (tx) => {
    const [before] = await tx.select().from(accounts).where(eq(accounts.id, s.accountId)).for('update');
    if (!before) throw notFound('生徒が見つかりません');
    const changed = before.email !== email;
    if (changed) {
      const [used] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, email));
      if (used) throw conflict('このメールアドレスは、ほかのログインで使われています');
    }
    // 打ち間違えた宛先に届いたリンクで、ほかの人がパスワードを決められないようにする
    if (changed || !before.passwordHash) await tx.delete(authTokens).where(and(eq(authTokens.accountId, before.id), isNull(authTokens.usedAt)));
    const [account] = await tx.update(accounts).set({ email }).where(eq(accounts.id, before.id)).returning();
    if (changed) await audit(tx, actor, 'student.login_email', 'student', studentId);
    return { account: account!, changed };
  });
  if (account.passwordHash) return { invited: false };
  await issueInvite(ctx, account);
  if (!changed) await audit(ctx.db, actor, 'student.invite', 'student', studentId);
  return { invited: true };
}

/**
 * 状態の切り替え（SR-02）。退会・休会は管理者だけが操作し、翌月1日から効く（ST-05）。
 * それまでは支払い済みの月の予約を続けられる。
 */
export async function changeStudentStatus(
  ctx: Ctx,
  actor: Actor,
  studentId: string,
  status: StudentStatus,
  opts: { immediately?: boolean } = {},
) {
  assertAdmin(actor);
  const s = await loadStudent(ctx.db, studentId);
  // 今と同じ状態を選ぶのは、予定していた休会・退会の取りやめ。今の状態のまま、予定だけを消す
  const undo = !!s.scheduledStatus && status === s.status;
  const leaving = !undo && (status === 'withdrawn' || status === 'suspended');
  if (!leaving && status !== 'active' && !undo && s.stripeSubscriptionId) {
    throw ruleViolation('カードの自動引き落としが続いています。先に支払い方法を変えるか、休会・退会にしてください');
  }
  const deferred = leaving && !opts.immediately;
  const at = startOfMonth(addMonths(monthOf(ctx.now()), 1));
  // 課金は翌月1日から止める（今月分は返金しない）。休会から戻ると翌月1日から再開する。
  // 予定していた退会・休会を取りやめたときは、止める設定にした課金を元に戻す
  const resuming = status === 'active' && s.status === 'suspended';
  if (leaving) await stopBilling(ctx, s);
  else if (resuming) await resumeBilling(ctx, s);
  else if (undo && status === 'active') await undoStopBilling(ctx, s);
  const effectiveAt = deferred ? at : ctx.now();
  const result = await ctx.db.transaction(async (tx) => {
    const [updated] = await tx
      .update(students)
      .set(
        deferred
          ? { scheduledStatus: status, scheduledStatusAt: at }
          : { status, scheduledStatus: null, scheduledStatusAt: null, ...(resuming ? { billingFrom: monthOf(at) } : {}) },
      )
      .where(eq(students.id, studentId))
      .returning();
    // 退会・休会の日より後の予約は、支払いのない月の分なので取り消して回数を戻す（ST-05）
    const later = leaving
      ? await tx
          .select()
          .from(reservations)
          .where(
            and(
              eq(reservations.studentId, studentId),
              inArray(reservations.status, ['pending', 'confirmed']),
              gte(reservations.startsAt, effectiveAt),
            ),
          )
      : [];
    const notices = await cancelForCause(tx, later, 'admin', actor, ctx.now(), status === 'withdrawn' ? '退会' : '休会');
    await audit(tx, actor, 'student.status', 'student', studentId, {
      from: s.status,
      to: status,
      effectiveAt: deferred ? at.toISOString() : 'now',
      cancelled: later.map((r) => r.id),
    });
    return { updated: updated!, notices };
  });
  await sendNotices(ctx, result.notices);
  return result.updated;
}

/** 予定していた退会・休会を、その日が来たら反映する（定期処理） */
export async function applyScheduledStatuses(ctx: Ctx): Promise<number> {
  const due = await ctx.db
    .select()
    .from(students)
    .where(and(isNotNull(students.scheduledStatus), lte(students.scheduledStatusAt, ctx.now())));
  for (const s of due) {
    await ctx.db.transaction(async (tx) => {
      await tx
        .update(students)
        .set({ status: s.scheduledStatus!, scheduledStatus: null, scheduledStatusAt: null })
        .where(eq(students.id, s.id));
      await audit(tx, { kind: 'system' }, 'student.status', 'student', s.id, { from: s.status, to: s.scheduledStatus });
    });
  }
  return due.length;
}

/** 自己登録・招待コードで登録した生徒を承認する（ST-02、ST-03） */
export async function approveStudent(ctx: Ctx, actor: Actor, studentId: string) {
  assertAdmin(actor);
  await loadStudent(ctx.db, studentId);
  await ctx.db.transaction(async (tx) => {
    await tx.update(students).set({ approved: true }).where(eq(students.id, studentId));
    await audit(tx, actor, 'student.approve', 'student', studentId);
  });
}

/** 担当講師を設定する（TC-01）。外しても既存の予約は残す（TC-04） */
export async function setStudentTeachers(ctx: Ctx, actor: Actor, studentId: string, teacherIds: string[]) {
  assertAdmin(actor);
  await loadStudent(ctx.db, studentId);
  const unique = [...new Set(teacherIds)];
  if (unique.length) {
    const found = await ctx.db.select({ id: teachers.id }).from(teachers).where(inArray(teachers.id, unique));
    if (found.length !== unique.length) throw invalid('講師が見つかりません');
  }
  await ctx.db.transaction(async (tx) => {
    const before = await tx.select().from(studentTeachers).where(eq(studentTeachers.studentId, studentId));
    await tx.delete(studentTeachers).where(eq(studentTeachers.studentId, studentId));
    if (unique.length) await tx.insert(studentTeachers).values(unique.map((teacherId) => ({ studentId, teacherId })));
    await audit(tx, actor, 'student.teachers', 'student', studentId, {
      from: before.map((b) => b.teacherId),
      to: unique,
    });
  });
}

/**
 * 備考（SR-03）。管理用備考は管理者だけ、講師用備考は管理者と担当講師全員が読み書きする。
 */
export async function setNote(ctx: Ctx, actor: Actor, studentId: string, kind: 'admin' | 'teacher', text: string) {
  if (text.length > 5000) throw invalid('備考が長すぎます');
  if (kind === 'admin') assertAdmin(actor);
  else {
    if (actor.kind === 'account' && actor.role === 'student') throw forbidden();
    await studentForActor(ctx.db, actor, studentId); // 講師は担当している生徒だけ
  }
  await ctx.db
    .update(students)
    .set(kind === 'admin' ? { adminNote: text } : { teacherNote: text })
    .where(eq(students.id, studentId));
  if (actor.kind === 'system' || actor.role === 'admin') {
    await audit(ctx.db, actor, `student.note.${kind}`, 'student', studentId);
  }
}

// --- 一覧・詳細 ---------------------------------------------------------------------

const STATUS_ORDER: StudentStatus[] = ['active', 'enrolling', 'trial', 'suspended', 'withdrawn'];

export async function listStudents(ctx: Ctx, actor: Actor, filter: { status?: StudentStatus; pendingApproval?: boolean } = {}) {
  assertAdmin(actor);
  const conds = [];
  if (filter.status) conds.push(eq(students.status, filter.status));
  if (filter.pendingApproval) conds.push(eq(students.approved, false));
  const { graceDays } = await getSettings(ctx.db);
  const unpaid = await ctx.db
    .select({ studentId: payments.studentId, month: payments.month, status: payments.status })
    .from(payments)
    .where(and(eq(payments.kind, 'monthly'), inArray(payments.status, ['pending', 'failed'])));
  const late = unpaid.filter((p) => p.month && startOfMonth(p.month).getTime() + graceDays * DAY_MS < ctx.now().getTime());
  const overdue = new Set(late.map((p) => p.studentId));
  const failed = new Set(late.filter((p) => p.status === 'failed').map((p) => p.studentId));
  const rows = await ctx.db
    .select({
      id: students.id,
      name: students.name,
      courseId: students.courseId,
      guardianName: students.guardianName,
      status: students.status,
      approved: students.approved,
      scheduledStatus: students.scheduledStatus,
      scheduledStatusAt: students.scheduledStatusAt,
      accountEmail: accounts.email,
      phone: students.phone,
      courseName: courses.name,
    })
    .from(students)
    .innerJoin(accounts, eq(accounts.id, students.accountId))
    .leftJoin(courses, eq(courses.id, students.courseId))
    .where(conds.length ? and(...conds) : undefined);
  // 通っている人を先に、その中は五十音に近い順に並べる（DB の文字コード順では、名前を探しにくい）
  return rows
    .map((r) => ({ ...r, /** 月謝の未払いが猶予を過ぎて、予約が止まっている（PY-10） */ overdue: overdue.has(r.id), /** カードの決済に失敗している（カードを直してもらう） */ overdueFailed: failed.has(r.id) }))
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name, 'ja'));
}

/** 管理者の生徒詳細（4.1）: 基本情報、状態、備考、担当、レッスン記録、回数の履歴、入金記録 */
export async function studentDetailForAdmin(ctx: Ctx, actor: Actor, studentId: string) {
  assertAdmin(actor);
  const s = await loadStudent(ctx.db, studentId);
  const [account] = await ctx.db.select({ email: accounts.email, passwordHash: accounts.passwordHash }).from(accounts).where(eq(accounts.id, s.accountId));
  const siblings = await ctx.db.select({ name: students.name }).from(students).where(and(eq(students.accountId, s.accountId), ne(students.id, s.id))).orderBy(asc(students.createdAt));
  const chargeRows = await ctx.db
    .select({ id: chargeItems.id, title: charges.title, amount: chargeItems.amount, dueDate: charges.dueDate, paid: chargeItems.paid })
    .from(chargeItems)
    .innerJoin(charges, eq(charges.id, chargeItems.chargeId))
    .where(eq(chargeItems.studentId, s.id))
    .orderBy(desc(charges.createdAt));
  const [teacherRows, records, ledger, paymentRows, course] = await Promise.all([
    ctx.db
      .select({ id: teachers.id, name: teachers.name })
      .from(studentTeachers)
      .innerJoin(teachers, eq(teachers.id, studentTeachers.teacherId))
      .where(eq(studentTeachers.studentId, studentId))
      .orderBy(asc(teachers.name)),
    recordsOf(ctx.db, studentId),
    ctx.db
      .select({ ...getTableColumns(creditLedger), /** どのレッスンの分か（予約と、その取り消し） */ lessonAt: reservations.startsAt, reservation: reservations })
      .from(creditLedger)
      .leftJoin(reservations, eq(reservations.id, creditLedger.reservationId))
      .where(eq(creditLedger.studentId, studentId))
      .orderBy(desc(creditLedger.createdAt)),
    ctx.db.select().from(payments).where(eq(payments.studentId, studentId)).orderBy(desc(payments.createdAt)),
    s.courseId ? ctx.db.select().from(courses).where(eq(courses.id, s.courseId)) : Promise.resolve([]),
  ]);
  const thisMonth = monthOf(ctx.now());
  const nextMonth = startOfMonth(addMonths(thisMonth, 1));
  const { graceDays } = await getSettings(ctx.db);
  const upcoming = await ctx.db
    .select({ startsAt: reservations.startsAt })
    .from(reservations)
    .where(and(eq(reservations.studentId, studentId), inArray(reservations.status, ['pending', 'confirmed']), gte(reservations.startsAt, ctx.now())))
    .orderBy(asc(reservations.startsAt));
  return {
    ...s,
    /** 休会・退会にすると取り消される、翌月以降の予約の数（ST-05） */
    laterReservations: upcoming.filter((r) => r.startsAt >= nextMonth).length,
    /**
     * 今月から先の、月ごとの残り回数。先に使える翌月分も含む（3.4）。
     * 画面では履歴を足し合わせず、この値を使う
     */
    credits: await Promise.all(
      [...new Set([thisMonth, addMonths(thisMonth, 1), ...ledger.map((l) => l.month).filter((m) => m > thisMonth)])].sort().map(async (month) => {
        const remaining = await availableCredits(ctx.db, s, month, ctx.now());
        const granted = ledger.filter((l) => l.month === month).reduce((n, l) => n + l.delta, 0);
        return { month, remaining, /** まだ付いていないが、先に使える回数 */ advance: remaining - granted };
      }),
    ),
    /** 予約を入れるときに見る、月ごとの見込みの残り（これから月謝で付く回数も数える）。1年先まで */
    planned: Object.fromEntries(await plannedCredits(ctx.db, s, Array.from({ length: 13 }, (_, i) => addMonths(thisMonth, i)), ctx.now())),
    /** これからの予約の日時。代理予約のときに、入っている予約が分かるように */
    upcoming: upcoming.map((r) => r.startsAt),
    /** 月謝が未払いのまま猶予を過ぎている月。この月には予約を入れられない（PY-10） */
    unpaidMonths: await unpaidMonths(ctx.db, s.id, ctx.now(), graceDays),
    /** 今月分の月謝の猶予の最後の日。過ぎてから在籍中にすると、入金の記録まで今月の予約を入れられない（PY-10） */
    graceUntil: dateOf(new Date(startOfMonth(thisMonth).getTime() + graceDays * DAY_MS - 1)),
    /** この生徒の月謝（PY-14）。コースが未設定なら null */
    monthlyAmount: await monthlyAmountOf(ctx.db, s),
    accountEmail: account?.email ?? null,
    /** まだパスワードを決めていない（招待を送り直せる） */
    invitePending: !account?.passwordHash,
    /** 同じログインのきょうだい（ST-04）。ログインメールを変えると、みんな変わる */
    siblings: siblings.map((x) => x.name),
    /** 単発の請求（PY-17） */
    charges: chargeRows,
    course: course[0] ?? null,
    teachers: teacherRows,
    lessonRecords: records,
    /** outcome: 予約した回数が、そのあとどうなったか（欠席・締切後のキャンセルでも、回数は戻らない。RS-05） */
    creditLedger: ledger.map(({ reservation: r, ...l }) => ({ ...l, outcome: r ? lessonMark(r, ctx.now()) : null })),
    payments: paymentRows,
    /** 月謝が、入会のお支払いに含まれている月（入会した月） */
    enrollmentMonths: paymentRows.filter((p) => p.kind === 'enrollment' && p.status === 'succeeded' && p.paidAt).map((p) => monthOf(p.paidAt!)),
    /** カード払いなのにカードが未登録（PY-03） */
    needsCard: needsCard(s),
    autopay: hasAutopay(s),
  };
}

/** 講師に見せる生徒の情報は、名前・電話・メール・講師用備考・レッスン記録だけ（SR-06） */
export async function studentDetailForTeacher(ctx: Ctx, actor: Actor, studentId: string) {
  const teacher = await teacherOfActor(ctx.db, actor);
  if (!teacher) throw forbidden();
  const s = await studentForActor(ctx.db, actor, studentId); // 担当外は not_found（SR-07）
  const [account] = await ctx.db.select({ email: accounts.email }).from(accounts).where(eq(accounts.id, s.accountId));
  return {
    id: s.id,
    name: s.name,
    phone: s.phone,
    email: s.email ?? account?.email ?? null,
    teacherNote: s.teacherNote,
    lessonRecords: await recordsOf(ctx.db, s.id),
  };
}

/** 講師の担当生徒の一覧（SR-07: 担当を外れたら出ない） */
export async function studentsOfTeacher(ctx: Ctx, actor: Actor) {
  const teacher = await teacherOfActor(ctx.db, actor);
  if (!teacher) throw forbidden();
  const rows = await ctx.db
    .select({ id: students.id, name: students.name, status: students.status })
    .from(studentTeachers)
    .innerJoin(students, eq(students.id, studentTeachers.studentId))
    .where(and(eq(studentTeachers.teacherId, teacher.id), inArray(students.status, ['trial', 'enrolling', 'active', 'suspended'])));
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
}

// --- レッスン記録（SR-04、SR-05） ------------------------------------------------

function recordsOf(db: Db, studentId: string) {
  return db
    .select({
      id: lessonRecords.id,
      reservationId: lessonRecords.reservationId,
      startsAt: reservations.startsAt,
      teacherName: teachers.name,
      content: lessonRecords.content,
      progress: lessonRecords.progress,
      updatedAt: lessonRecords.updatedAt,
    })
    .from(lessonRecords)
    .innerJoin(reservations, eq(reservations.id, lessonRecords.reservationId))
    .innerJoin(teachers, eq(teachers.id, lessonRecords.teacherId))
    .where(eq(lessonRecords.studentId, studentId))
    .orderBy(asc(reservations.startsAt));
}

export const recordInput = z.object({
  content: z.string().trim().min(1, 'レッスンの内容を入力してください').max(5000),
  progress: z.string().trim().max(2000).default(''),
});

/** 講師がレッスンごとに記録を書く（SR-04）。自分の担当レッスンだけ */
export async function saveLessonRecord(ctx: Ctx, actor: Actor, reservationId: string, raw: unknown) {
  const input = parse(recordInput, raw);
  const [r] = await ctx.db.select().from(reservations).where(eq(reservations.id, reservationId));
  if (!r || !r.studentId || r.status === 'cancelled') throw notFound('レッスンが見つかりません');
  let teacherId = r.teacherId;
  if (!(actor.kind === 'system' || actor.role === 'admin')) {
    const teacher = await teacherOfActor(ctx.db, actor);
    if (!teacher || teacher.id !== r.teacherId) throw notFound('レッスンが見つかりません');
    teacherId = teacher.id;
  }
  await ctx.db
    .insert(lessonRecords)
    .values({ reservationId, studentId: r.studentId, teacherId, ...input })
    .onConflictDoUpdate({ target: lessonRecords.reservationId, set: { ...input, updatedAt: ctx.now() } });
}

/** 講師の担当レッスン一覧（4.1） */
export async function lessonsOfTeacher(ctx: Ctx, actor: Actor, from: Date, to: Date) {
  const teacher = await teacherOfActor(ctx.db, actor);
  if (!teacher) throw forbidden();
  return ctx.db
    .select({
      id: reservations.id,
      studentId: reservations.studentId,
      studentName: students.name,
      /** 体験のときの、申し込んだ方の名前 */
      trialName: trialRequests.name,
      lessonTypeName: lessonTypes.name,
      online: lessonTypes.online,
      startsAt: reservations.startsAt,
      endsAt: reservations.endsAt,
      status: reservations.status,
      attendance: reservations.attendance,
      cancelKind: reservations.cancelKind,
      hasRecord: sql<boolean>`exists (select 1 from ${lessonRecords} where ${lessonRecords.reservationId} = ${reservations.id})`,
    })
    .from(reservations)
    .leftJoin(students, eq(students.id, reservations.studentId))
    .leftJoin(trialRequests, eq(trialRequests.id, reservations.trialRequestId))
    .innerJoin(lessonTypes, eq(lessonTypes.id, reservations.lessonTypeId))
    .where(
      and(
        eq(reservations.teacherId, teacher.id),
        // 今日から先は、取り消された予約も返す。朝に見た予定と違うときに、見まちがいではないと分かるように
        or(inArray(reservations.status, ['pending', 'confirmed']), gte(reservations.startsAt, jst(dateOf(ctx.now())))),
        sql`${reservations.startsAt} >= ${from} and ${reservations.startsAt} < ${to}`,
      ),
    )
    .orderBy(asc(reservations.startsAt));
}

/** 担当レッスン1件（記録の入力画面用）。自分の担当でなければ見つからない */
export async function lessonOfTeacher(ctx: Ctx, actor: Actor, reservationId: string) {
  const teacher = await teacherOfActor(ctx.db, actor);
  if (!teacher) throw forbidden();
  const [row] = await ctx.db
    .select({
      id: reservations.id,
      studentId: reservations.studentId,
      studentName: students.name,
      lessonTypeName: lessonTypes.name,
      online: lessonTypes.online,
      startsAt: reservations.startsAt,
      endsAt: reservations.endsAt,
      status: reservations.status,
    })
    .from(reservations)
    .leftJoin(students, eq(students.id, reservations.studentId))
    .innerJoin(lessonTypes, eq(lessonTypes.id, reservations.lessonTypeId))
    .where(and(eq(reservations.id, reservationId), eq(reservations.teacherId, teacher.id)));
  if (!row) throw notFound('レッスンが見つかりません');
  return row;
}

// --- 講師の登録 ----------------------------------------------------------------------

export const teacherInput = z.object({
  email,
  name: z.string().trim().min(1, '名前を入力してください').max(100),
});

export async function createTeacher(ctx: Ctx, actor: Actor, raw: unknown) {
  assertAdmin(actor);
  const input = parse(teacherInput, raw);
  const result = await ctx.db.transaction(async (tx) => {
    const [exists] = await tx.select().from(accounts).where(eq(accounts.email, input.email));
    if (exists) throw conflict('このメールアドレスは登録済みです');
    const [account] = await tx.insert(accounts).values({ email: input.email, role: 'teacher', displayName: input.name }).returning();
    const [teacher] = await tx
      .insert(teachers)
      .values({ accountId: account!.id, name: input.name })
      .returning();
    await audit(tx, actor, 'teacher.create', 'teacher', teacher!.id, input);
    return { account: account!, teacher: teacher! };
  });
  await issueInvite(ctx, result.account);
  return result.teacher;
}

export async function setTeacherActive(ctx: Ctx, actor: Actor, teacherId: string, active: boolean) {
  assertAdmin(actor);
  await ctx.db.transaction(async (tx) => {
    const [t] = await tx.update(teachers).set({ active }).where(eq(teachers.id, teacherId)).returning();
    if (!t) throw notFound('講師が見つかりません');
    await tx.update(accounts).set({ disabled: !active }).where(eq(accounts.id, t.accountId));
    await audit(tx, actor, active ? 'teacher.activate' : 'teacher.deactivate', 'teacher', teacherId);
  });
}

export async function listTeachers(ctx: Ctx, actor: Actor) {
  assertAdmin(actor);
  return ctx.db
    .select({ id: teachers.id, name: teachers.name, instruments: teachers.instruments, active: teachers.active, email: accounts.email })
    .from(teachers)
    .innerJoin(accounts, eq(accounts.id, teachers.accountId))
    .orderBy(asc(teachers.name));
}
