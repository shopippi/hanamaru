import { and, asc, desc, eq, gt, inArray, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { lessonTypes, reservations, rooms, teachers, trialRequests } from '../db/schema.js';
import { DAY_MS, dateOf, formatJa, HOUR_MS, monthOf } from '../lib/time.js';
import { adminRecipients, assertAdmin } from './access.js';
import { audit } from './audit.js';
import { listSlots, type Slot } from './availability.js';
import { cancelTrialReservations, sendNotices } from './booking.js';
import { actorId, SYSTEM, type Actor, type Ctx } from './context.js';
import { conflict, invalid, notFound, ruleViolation } from './errors.js';
import { SIGNATURE, type Message } from './notify.js';
import { getSettings } from './settings.js';

// 体験レッスン（3.7）
// TR-01: フォームで申込を受け、管理者が枠を押さえて連絡する
// TR-02: 体験専用の枠を一般に公開する（設定でON/OFF）。通常の枠は生徒にしか見せない


export const trialInput = z.object({
  name: z.string().trim().min(1, 'お名前を入力してください').max(100),
  guardianName: z.string().trim().max(100).nullish(),
  email: z.string().trim().email('メールアドレスの形式が正しくありません').max(200),
  phone: z.string().trim().max(30).nullish(),
  instrument: z.string().trim().max(50).nullish(),
  preferredTimes: z.string().trim().max(1000).default(''),
  message: z.string().trim().max(2000).default(''),
});

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw invalid(r.error.issues[0]?.message ?? '入力に誤りがあります', r.error.issues);
  return r.data;
}

async function notifyAdmins(ctx: Ctx, message: Message) {
  for (const to of await adminRecipients(ctx.db)) await ctx.notifier.send('trial_request', to, message);
}

/** 体験の申込を受け付け、管理者に知らせる（TR-01） */
export async function submitTrialRequest(ctx: Ctx, raw: unknown) {
  const input = parse(trialInput, raw);
  const [row] = await ctx.db
    .insert(trialRequests)
    .values({ ...input, guardianName: input.guardianName ?? null, phone: input.phone ?? null, instrument: input.instrument ?? null, createdAt: ctx.now() })
    .returning();
  await notifyAdmins(ctx, {
    subject: '【体験レッスン】新しいお申し込みがありました',
    body:
      `お名前: ${input.name}\n保護者: ${input.guardianName ?? '-'}\nメール: ${input.email}\n電話: ${input.phone ?? '-'}\n` +
      `楽器: ${input.instrument || '未定'}\n希望日時: ${input.preferredTimes || '未定'}\n\n${input.message}\n\n管理画面の「体験」で日時を決めると、ご本人に確定のメールを送ります。`,
  });
  await ctx.notifier.send(
    'trial_request',
    { email: input.email },
    {
      subject: '【はなまる音楽教室】体験レッスンのお申し込みを受け付けました',
      body: `${input.name} 様\n\n体験レッスンのお申し込みありがとうございます。日時を調整のうえ、教室からご連絡します。\n体験レッスンの料金は当日、教室で現金でお支払いください。` + SIGNATURE,
    },
  );
  return { id: row!.id };
}

export async function listTrialRequests(ctx: Ctx, actor: Actor) {
  assertAdmin(actor);
  const rows = await ctx.db.select().from(trialRequests).orderBy(desc(trialRequests.createdAt));
  const booked = await ctx.db
    .select({
      id: reservations.id,
      trialRequestId: reservations.trialRequestId,
      startsAt: reservations.startsAt,
      endsAt: reservations.endsAt,
      teacherName: teachers.name,
      lessonTypeName: lessonTypes.name,
    })
    .from(reservations)
    .innerJoin(teachers, eq(teachers.id, reservations.teacherId))
    .innerJoin(lessonTypes, eq(lessonTypes.id, reservations.lessonTypeId))
    .where(and(isNotNull(reservations.trialRequestId), inArray(reservations.status, ['pending', 'confirmed'])));
  /** reservation は決まっている日時。取り消した予約は含めない */
  const now = ctx.now();
  const list = rows.map((r) => ({ ...r, reservation: booked.find((b) => b.trialRequestId === r.id) ?? null }));
  // 対応が要る順: 日時が未定、終わったのに「実施済み」にしていない、日時が決まっている（近い順）、済んだもの
  const order = (r: (typeof list)[number]) => (r.status === 'new' ? 0 : r.status !== 'scheduled' ? 3 : r.reservation && r.reservation.endsAt > now ? 2 : 1);
  return list.sort((a, b) => order(a) - order(b) || (order(a) === 2 ? a.reservation!.startsAt.getTime() - b.reservation!.startsAt.getTime() : 0));
}

export async function setTrialStatus(ctx: Ctx, actor: Actor, id: string, status: 'new' | 'scheduled' | 'done' | 'cancelled') {
  assertAdmin(actor);
  const notices = await ctx.db.transaction(async (tx) => {
    const cancelled = status === 'cancelled' ? await cancelTrialReservations(tx, id, actor, ctx.now()) : [];
    const [row] = await tx.update(trialRequests).set({ status }).where(eq(trialRequests.id, id)).returning();
    if (!row) throw notFound();
    await audit(tx, actor, 'trial.status', 'trial_request', id, { status });
    return cancelled;
  });
  await sendNotices(ctx, notices);
}

async function insertTrialReservation(db: Db, requestId: string, slot: Slot, actor: Actor) {
  const [r] = await db
    .insert(reservations)
    .values({
      trialRequestId: requestId,
      teacherId: slot.teacherId,
      lessonTypeId: slot.lessonTypeId,
      roomId: slot.roomId,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      lessonMonth: monthOf(slot.startsAt),
      status: 'confirmed',
      createdBy: actorId(actor),
    })
    .returning();
  await db.update(trialRequests).set({ status: 'scheduled' }).where(eq(trialRequests.id, requestId));
  return r!;
}

/** 日時を変えるとき、元の予約を「日時の変更」として空ける。元の日時を返す。まだ日時がなければ null */
async function releaseTrial(db: Db, requestId: string, actor: Actor, now: Date): Promise<Date | null> {
  const [old] = await db
    .update(reservations)
    .set({ status: 'cancelled', cancelKind: 'rescheduled', cancelledAt: now, cancelledBy: actorId(actor) })
    .where(and(eq(reservations.trialRequestId, requestId), inArray(reservations.status, ['pending', 'confirmed']), gt(reservations.startsAt, now)))
    .returning({ startsAt: reservations.startsAt });
  return old?.startsAt ?? null;
}

async function findSlot(db: Db, input: { teacherId: string; lessonTypeId: string; startsAt: Date }, forTrial?: boolean) {
  const date = dateOf(input.startsAt);
  const slots = await listSlots(db, { teacherIds: [input.teacherId], from: date, to: date, ...(forTrial === undefined ? {} : { forTrial }) });
  return (
    slots.find(
      (s) => s.lessonTypeId === input.lessonTypeId && s.startsAt.getTime() === input.startsAt.getTime() && s.booked < s.capacity,
    ) ?? null
  );
}

async function confirmationMail(db: Db, slot: { teacherId: string; startsAt: Date }, name: string): Promise<Message> {
  const [t] = await db.select({ name: teachers.name }).from(teachers).where(eq(teachers.id, slot.teacherId));
  return {
    subject: '【はなまる音楽教室】体験レッスンの予約が確定しました',
    body: `${name} 様\n\n体験レッスンの予約が確定しました。\n\n日時: ${formatJa(slot.startsAt)}\n講師: ${t?.name ?? ''}\n\n体験レッスンの料金は当日、教室で現金でお支払いください。\n当日お待ちしています。` + SIGNATURE,
  };
}

/** 日時を変えたときのお知らせ。取り消しと確定の2通に分けず、1通で伝える */
const movedMail = (confirmed: Message, from: Date): Message => ({
  subject: '【はなまる音楽教室】体験レッスンの日時を変更しました',
  body: confirmed.body.replace('体験レッスンの予約が確定しました。\n\n日時:', `体験レッスンの日時を変更しました。\n\n変更前: ${formatJa(from)}\n変更後:`),
});

/**
 * 管理者が申込に対して枠を押さえる（TR-01 の代理予約）。体験では回数を使わない。
 * もう日時が決まっているときは、新しい日時を押さえられたときだけ、元の予約を取り消す
 */
export async function bookTrialAsAdmin(
  ctx: Ctx,
  actor: Actor,
  requestId: string,
  input: { teacherId: string; lessonTypeId: string; startsAt: Date },
) {
  assertAdmin(actor);
  const [req] = await ctx.db.select().from(trialRequests).where(eq(trialRequests.id, requestId));
  if (!req) throw notFound('申し込みが見つかりません');
  if (req.status === 'cancelled') throw conflict('取り消された申し込みです');
  const { created: r, from } = await ctx.db.transaction(async (tx) => {
    const from = await releaseTrial(tx, req.id, actor, ctx.now());
    const slot = await findSlot(tx, input);
    if (!slot) throw ruleViolation('この時間は予約できません（講師の空き時間外か、埋まっています）');
    await tx.select({ id: teachers.id }).from(teachers).where(eq(teachers.id, slot.teacherId)).for('update');
    if (slot.roomId) await tx.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, slot.roomId)).for('update');
    const again = await findSlot(tx, input);
    if (!again) throw ruleViolation('この時間は、先にほかの予約が入りました');
    const created = await insertTrialReservation(tx, req.id, again, actor);
    await audit(tx, actor, 'trial.book', 'trial_request', req.id, { reservationId: created.id });
    return { created, from };
  });
  const mail = await confirmationMail(ctx.db, r, req.name);
  await ctx.notifier.send('reservation_confirmed', { email: req.email }, from ? movedMail(mail, from) : mail);
  return r;
}

// --- 体験専用の枠の一般公開（TR-02） ---------------------------------------------------

async function assertPublicTrialOn(ctx: Ctx) {
  const s = await getSettings(ctx.db);
  if (!s.trialPublicSlots) throw notFound('体験レッスンの予約は受け付けていません');
  return s;
}

/** 誰でも見られる体験専用の枠。通常の枠は出さない */
export async function publicTrialSlots(ctx: Ctx) {
  const settings = await assertPublicTrialOn(ctx);
  const now = ctx.now();
  const earliest = new Date(now.getTime() + settings.reserveDeadlineHours * HOUR_MS);
  const latest = new Date(now.getTime() + settings.publishWeeks * 7 * DAY_MS);
  const active = await ctx.db.select().from(teachers).where(eq(teachers.active, true)).orderBy(asc(teachers.name));
  const types = new Map((await ctx.db.select().from(lessonTypes)).map((t) => [t.id, t.name]));
  const slots = await listSlots(ctx.db, { teacherIds: active.map((t) => t.id), from: dateOf(now), to: dateOf(latest), forTrial: true });
  const names = new Map(active.map((t) => [t.id, t.name]));
  return slots
    .filter((s) => s.booked < s.capacity && s.startsAt >= earliest && s.startsAt <= latest)
    .map((s) => ({
      teacherId: s.teacherId,
      teacherName: names.get(s.teacherId) ?? '',
      lessonTypeId: s.lessonTypeId,
      lessonTypeName: types.get(s.lessonTypeId) ?? '',
      startsAt: s.startsAt,
      endsAt: s.endsAt,
    }));
}

/** 体験専用の枠を一般の人が予約する（TR-02）。申込と予約を同時に作る */
export async function bookPublicTrial(
  ctx: Ctx,
  raw: unknown,
  slotInput: { teacherId: string; lessonTypeId: string; startsAt: Date },
) {
  const settings = await assertPublicTrialOn(ctx);
  const input = parse(trialInput, raw);
  const now = ctx.now();
  if (slotInput.startsAt.getTime() - now.getTime() < settings.reserveDeadlineHours * HOUR_MS) {
    throw ruleViolation('予約の締切を過ぎています');
  }
  if (slotInput.startsAt.getTime() > now.getTime() + settings.publishWeeks * 7 * DAY_MS) {
    throw ruleViolation('まだ予約を受け付けていない日です');
  }
  const r = await ctx.db.transaction(async (tx) => {
    const slot = await findSlot(tx, slotInput, true);
    if (!slot) throw ruleViolation('この時間は予約できません。ほかの時間を選んでください');
    await tx.select({ id: teachers.id }).from(teachers).where(eq(teachers.id, slot.teacherId)).for('update');
    // 同じ部屋を使う別の講師の予約とも順番に処理する
    if (slot.roomId) await tx.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, slot.roomId)).for('update');
    const again = await findSlot(tx, slotInput, true);
    if (!again) throw ruleViolation('この時間は、先にほかの予約が入りました。ほかの時間を選んでください');
    const [req] = await tx
      .insert(trialRequests)
      .values({ ...input, guardianName: input.guardianName ?? null, phone: input.phone ?? null, instrument: input.instrument ?? null, createdAt: now })
      .returning();
    const created = await insertTrialReservation(tx, req!.id, again, SYSTEM);
    return { reservation: created, request: req! };
  });
  await ctx.notifier.send('reservation_confirmed', { email: input.email }, await confirmationMail(ctx.db, r.reservation, input.name));
  await notifyAdmins(ctx, {
    subject: '【体験レッスン】体験専用の時間に予約が入りました',
    body: `お名前: ${input.name}\nメール: ${input.email}\n電話: ${input.phone ?? '-'}\n日時: ${formatJa(r.reservation.startsAt)}\n\n${input.message}`,
  });
  return { reservationId: r.reservation.id };
}
