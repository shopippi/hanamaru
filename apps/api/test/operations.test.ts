import { describe, expect, test } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { availabilityRules, chargeItems, charges, coursePrices, lessonTypes, payments, reservations, students } from '../src/db/schema.js';
import { createCharge, createCourse, expireUnpaid, handlePaymentEvent, prepareMonth, recordCashEnrollment, recordCashPayment, revisePrice, savePackage, startEnrollment } from '../src/domain/billing.js';
import { bookAsStudent } from '../src/domain/booking.js';
import { balance } from '../src/domain/credits.js';
import { studentHome } from '../src/domain/home.js';
import { changeStudentStatus, listStudents, updateStudent } from '../src/domain/people.js';
import { setSchoolHours } from '../src/domain/schedule.js';
import { jst } from '../src/lib/time.js';
import { DomainError } from '../src/domain/errors.js';
import { updateSettings } from '../src/domain/settings.js';
import { setupHttp } from './http.js';
import { setup } from './fixtures.js';

// 教室の運用と保護者の使い方を通しで追って見つけた、お金と予約の食い違い

const WED = '2026-10-28';

async function expectError(p: Promise<unknown>, code: string, message?: RegExp) {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(DomainError);
  expect((e as DomainError).code).toBe(code);
  if (message) expect((e as DomainError).message).toMatch(message);
}

async function world() {
  const f = await setup();
  const course = await createCourse(f.ctx, f.admin, { name: '月4回コース', lessonsPerMonth: 4, amount: 14300 });
  const mk = async (name: string, patch: Partial<typeof students.$inferInsert> = {}) => {
    const s = await f.mkStudent(name, { autopay: false });
    await f.db.update(students).set({ courseId: course.id, billingMethod: 'cash', ...patch }).where(eq(students.id, s.student.id));
    const reload = async () => (await f.db.select().from(students).where(eq(students.id, s.student.id)))[0]!;
    const monthly = (month: string) => f.db.select().from(payments).where(and(eq(payments.studentId, s.student.id), eq(payments.kind, 'monthly'), eq(payments.month, month)));
    return { ...s, id: s.student.id, reload, monthly };
  };
  return { f, course, mk };
}

describe('ST-05 休会・退会', () => {
  test('ST-05 休会から戻った月は月謝を作らず、翌月の月謝から再開する', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎', { status: 'suspended' });
    await changeStudentStatus(f.ctx, f.admin, s.id, 'active');
    await prepareMonth(f.ctx, '2026-10');
    expect(await s.monthly('2026-10')).toHaveLength(0);
    const home = await studentHome(f.ctx, s.actor, s.id);
    expect(home.creditBlocker).toMatch(/11月分の月謝から再開します/);
    await prepareMonth(f.ctx, '2026-11');
    expect(await s.monthly('2026-11')).toHaveLength(1);
  });

  test('ST-05 休会から戻った月も、教室が足した回数で予約できる', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎', { status: 'suspended' });
    await changeStudentStatus(f.ctx, f.admin, s.id, 'active');
    await f.grant(s.id, '2026-10', 1);
    await bookAsStudent(f.ctx, s.actor, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(WED, '15:00') });
    expect(await balance(f.db, s.id, '2026-10')).toBe(0);
  });

  test('ST-05 休会中の生徒の退会の予定を取りやめても、休会のまま', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎', { status: 'suspended' });
    await changeStudentStatus(f.ctx, f.admin, s.id, 'withdrawn');
    expect((await s.reload()).scheduledStatus).toBe('withdrawn');
    await changeStudentStatus(f.ctx, f.admin, s.id, 'suspended');
    expect(await s.reload()).toMatchObject({ status: 'suspended', scheduledStatus: null, scheduledStatusAt: null });
  });

  test('ST-05 カードの引き落としが続いている生徒を、入会手続き中や体験には戻せない', async () => {
    const { f, course } = await world();
    const s = await f.mkStudent('太郎', { autopay: true });
    await f.db.update(students).set({ courseId: course.id }).where(eq(students.id, s.student.id));
    for (const to of ['enrolling', 'trial'] as const) await expectError(changeStudentStatus(f.ctx, f.admin, s.student.id, to), 'rule', /自動引き落とし/);
  });

  test('PY-12 在籍中の生徒のコースは、未設定に戻せない', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await expectError(updateStudent(f.ctx, f.admin, s.id, { courseId: null }), 'rule', /未設定にできません/);
  });
});

describe('お支払い', () => {
  const pack = (f: Awaited<ReturnType<typeof setup>>) => savePackage(f.ctx, f.admin, null, { name: '月4回（最初の月）', admissionFee: 0, lessonCount: 4, lessonsPrice: 14300 });

  test('PY-06 入会のお支払いに含まれる月は、月謝を現金で重ねて記録できない', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎', { status: 'enrolling' });
    const pkg = await pack(f);
    await recordCashEnrollment(f.ctx, f.admin, s.id, pkg.id);
    await expectError(recordCashPayment(f.ctx, f.admin, { studentId: s.id, month: '2026-10' }), 'conflict', /入会のお支払いに含まれています/);
    expect(await balance(f.db, s.id, '2026-10')).toBe(4);
    await recordCashPayment(f.ctx, f.admin, { studentId: s.id, month: '2026-11' });
    expect(await balance(f.db, s.id, '2026-11')).toBe(4);
  });

  test('PY-03 入会の支払いの画面を開き直しても同じ画面を使い、払い終えていれば二重に払わせない', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎', { status: 'enrolling', billingMethod: 'card' });
    const pkg = await pack(f);
    const input = { packageId: pkg.id, method: 'card' as const, agreed: true };
    const first = await startEnrollment(f.ctx, s.actor, s.id, input);
    expect((await startEnrollment(f.ctx, s.actor, s.id, input)).url).toBe(first.url);
    expect(f.gateway.checkouts).toHaveLength(1);
    f.gateway.checkoutStatuses.set(f.gateway.checkouts[0]!.id, { status: 'paid', paymentMethodId: 'pm_1' });
    await expectError(startEnrollment(f.ctx, s.actor, s.id, input), 'conflict');
  });

  test('PY-14 請求を作ったあとにコースを変えても、その月に付く回数は請求したコースの回数', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await prepareMonth(f.ctx, '2026-10');
    const two = await createCourse(f.ctx, f.admin, { name: '月2回コース', lessonsPerMonth: 2, amount: 8000 });
    await updateStudent(f.ctx, f.admin, s.id, { courseId: two.id });
    await recordCashPayment(f.ctx, f.admin, { studentId: s.id, month: '2026-10' });
    expect(await balance(f.db, s.id, '2026-10')).toBe(4);
  });

  test('PY-14 「これから入会する生徒だけ」の改定では、料金がまだ割り当てられていない今の生徒も今の料金のまま', async () => {
    const { f, course, mk } = await world();
    const s = await mk('太郎', { coursePriceId: null });
    await revisePrice(f.ctx, f.admin, course.id, { amount: 16000, applyToExisting: false });
    const [price] = await f.db.select().from(coursePrices).where(eq(coursePrices.id, (await s.reload()).coursePriceId!));
    expect(price!.amount).toBe(14300);
    await prepareMonth(f.ctx, '2026-11');
    expect((await s.monthly('2026-11'))[0]!.amount).toBe(14300);
  });

  test('ST-04 支払いの画面から戻る URL に、手続きした生徒が入る（きょうだいの取り違えを防ぐ）', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎', { status: 'enrolling', billingMethod: 'card' });
    const pkg = await pack(f);
    await startEnrollment(f.ctx, s.actor, s.id, { packageId: pkg.id, method: 'card', agreed: true });
    const c = f.gateway.checkouts[0]!;
    expect(c.successUrl).toContain(`student=${s.id}`);
    expect(c.cancelUrl).toContain(`student=${s.id}`);
    await handlePaymentEvent(f.ctx, { id: 'evt_1', type: 'checkout_paid', paymentId: c.paymentId, sessionId: c.id, paymentMethodId: 'pm_1' });
    expect((await s.reload()).status).toBe('active');
  });
});

describe('RS-09 オンライン', () => {
  test('RS-09 / AV-06 教室を休みにしても、オンラインの予約は取り消さない', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-10', 2);
    const [online] = await f.db.insert(lessonTypes).values({ name: 'オンライン60分', kind: 'private', durationMinutes: 60, capacity: 1, online: true }).returning();
    await f.db.insert(availabilityRules).values({ teacherId: f.teacherA.teacher.id, weekday: 3, startTime: '19:00', endTime: '20:00', lessonTypeId: online!.id });
    const base = { studentId: s.id, teacherId: f.teacherA.teacher.id };
    const a = await bookAsStudent(f.ctx, s.actor, { ...base, lessonTypeId: online!.id, startsAt: jst(WED, '19:00') });
    const b = await bookAsStudent(f.ctx, s.actor, { ...base, lessonTypeId: f.privateType.id, startsAt: jst(WED, '15:00') });
    const res = await setSchoolHours(f.ctx, f.admin, { dates: [WED], windows: [] }, true);
    expect(res.affected.map((x) => x.reservationId)).toEqual([b.id]);
    const [kept] = await f.db.select().from(reservations).where(eq(reservations.id, a.id));
    expect(kept!.status).toBe('confirmed');
  });
});

describe('PY-17 単発の請求', () => {
  test('PY-17 / OP-02 同じ番号の請求を送り直しても、請求は1つだけ', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    const input = { id: crypto.randomUUID(), title: '教材費', amount: 1500, studentIds: [s.id] };
    const first = await createCharge(f.ctx, f.admin, input);
    const again = await createCharge(f.ctx, f.admin, input);
    expect(again.id).toBe(first.id);
    expect(await f.db.select().from(charges)).toHaveLength(1);
    expect(await f.db.select().from(chargeItems)).toHaveLength(1);
  });
});

describe('NT-01 予約が取り消されたときのメール', () => {
  test('NT-01 / PY-10 未払いで取り消した予約では「回数を戻した」と書かず、予約し直せる条件を書く', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-11', 1);
    await bookAsStudent(f.ctx, s.actor, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-11-11', '15:00') });
    f.clock.now = jst('2026-11-01', '00:10');
    await prepareMonth(f.ctx, '2026-11');
    f.clock.now = jst('2026-11-08', '10:00');
    f.mail.sent.length = 0;
    await expireUnpaid(f.ctx);
    const mail = f.mail.sent.find((m) => m.subject.includes('キャンセル'))!;
    expect(mail.text).toContain('お支払いを確認できると、あらためて予約できます。');
    expect(mail.text).not.toContain('お戻ししました');
  });

  test('NT-01 / ST-05 退会で取り消した翌月の予約は、理由を「退会のため」と書く', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-11', 1);
    await bookAsStudent(f.ctx, s.actor, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-11-04', '15:00') });
    f.mail.sent.length = 0;
    await changeStudentStatus(f.ctx, f.admin, s.id, 'withdrawn');
    const mail = f.mail.sent.find((m) => m.subject.includes('キャンセル'))!;
    expect(mail.text).toContain('退会のため');
    expect(mail.text).not.toContain('回数:');
  });
});

describe('NT-02 教室の連絡先', () => {
  test('NT-02 設定に入れた電話・メールが、お知らせの署名に続けて載る。空なら載らない', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-10', 2);
    const book = (time: string) => bookAsStudent(f.ctx, s.actor, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(WED, time) });
    await book('15:00');
    expect(f.mail.sent.at(-1)!.text).toMatch(/はなまる音楽教室\s*$/);
    await updateSettings(f.db, { contactPhone: '000-0000-0000' }, null);
    await book('17:00');
    expect(f.mail.sent.at(-1)!.text).toMatch(/はなまる音楽教室\n電話: 000-0000-0000\s*$/);
  });
});

describe('NT-02 教室の連絡先を画面に出す', () => {
  test('NT-02 ログインしていなくても、設定に入れた連絡先だけを読める', async () => {
    const f = await setupHttp();
    const student = f.browser('student');
    expect((await student.get('/contact')).data).toEqual({ phone: '', email: '' });
    await updateSettings(f.db, { contactEmail: 'school@example.test' }, null);
    expect((await student.get('/contact')).data).toEqual({ phone: '', email: 'school@example.test' });
  });
});

describe('ST-01 生徒の一覧', () => {
  test('ST-01 在籍中の生徒を先に、その中は名前の順に並べる', async () => {
    const { f, mk } = await world();
    await mk('さくら');
    await mk('あおい');
    await mk('いつき', { status: 'withdrawn' });
    expect((await listStudents(f.ctx, f.admin)).map((s) => s.name)).toEqual(['あおい', 'さくら', 'いつき']);
  });
});
