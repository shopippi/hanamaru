import { describe, expect, test } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { availabilityRules, chargeItems, charges, coursePrices, creditLedger, lessonTypes, payments, reservations, students } from '../src/db/schema.js';
import { createCharge, createCourse, expireUnpaid, handlePaymentEvent, prepareMonth, recordCashEnrollment, recordCashPayment, revisePrice, savePackage, startEnrollment } from '../src/domain/billing.js';
import { bookAsAdmin, bookAsStudent, cancelAsAdmin, cancelAsStudent, createSeries, decidePending, previewSeries, slotsForStudent } from '../src/domain/booking.js';
import { issueInvite, passwordTokenAccount } from '../src/domain/auth.js';
import { auditLogsForAdmin } from '../src/domain/audit.js';
import { balance, plannedCredits } from '../src/domain/credits.js';
import { studentHome } from '../src/domain/home.js';
import { changeStudentStatus, lessonsOfTeacher, listStudents, studentDetailForAdmin, updateLoginEmail, updateStudent } from '../src/domain/people.js';
import { createClosure, setSchoolHours } from '../src/domain/schedule.js';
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
    // 残るオンラインの予約の数を返し、画面で知らせる
    expect(res.onlineLeft).toBe(1);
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
    const mail = f.mail.sent.find((m) => m.subject.includes('取り消し'))!;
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
    const mail = f.mail.sent.find((m) => m.subject.includes('取り消し'))!;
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
    // 未払いが猶予を過ぎて予約が止まっている生徒は、一覧でも分かる（PY-10）
    const aoi = (await listStudents(f.ctx, f.admin))[0]!;
    await f.db.insert(payments).values({ studentId: aoi.id, kind: 'monthly', method: 'cash', month: '2026-10', amount: 14300, status: 'pending' });
    expect((await listStudents(f.ctx, f.admin)).map((s) => s.overdue)).toEqual([true, false, false]);
    // カードの決済に失敗しているのか、まだ入金がないのかも分ける
    expect((await listStudents(f.ctx, f.admin))[0]!.overdueFailed).toBe(false);
    await f.db.update(payments).set({ status: 'failed' });
    expect((await listStudents(f.ctx, f.admin))[0]!.overdueFailed).toBe(true);
  });
});

describe('RS-07 代理予約と、月謝の未払い・回数', () => {
  test('RS-07 / PY-10 猶予を過ぎて未払いの月には、管理者でも予約を入れられない。ほかの月と、入金のあとは入れられる', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    f.clock.now = jst('2026-11-01', '00:10');
    await prepareMonth(f.ctx, '2026-11');
    f.clock.now = jst('2026-11-10', '10:00');
    const book = (day: string) => bookAsAdmin(f.ctx, f.admin, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(day, '15:00') });
    expect((await studentDetailForAdmin(f.ctx, f.admin, s.id)).unpaidMonths).toEqual(['2026-11']);
    await expect(book('2026-11-18')).rejects.toThrow('11月分の月謝が未払いで、猶予を過ぎています。先に入金を記録してください');
    await book('2026-12-02');
    await recordCashPayment(f.ctx, f.admin, { studentId: s.id, month: '2026-11' });
    await book('2026-11-18');
  });

  test('RS-07 / 3.4 生徒の詳細の残り回数は、先に使える翌月分を含む', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎', { billingMethod: 'card', stripeSubscriptionId: 'sub_x' });
    await f.grant(s.id, '2026-10', 2);
    const book = bookAsAdmin(f.ctx, f.admin, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-11-04', '15:00') });
    expect((await book).warning).toBeNull();
    expect((await studentDetailForAdmin(f.ctx, f.admin, s.id)).credits).toEqual([
      { month: '2026-10', remaining: 2, advance: 0 },
      { month: '2026-11', remaining: 3, advance: 4 },
    ]);
  });

  test('RS-07 / UI-15 繰り返し予約は、作る前に、入れられる日・除く日・足りない回数が分かり、作った結果と同じになる', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    const other = await mk('花子');
    await f.grant(s.id, '2026-10', 1);
    await f.grant(other.id, '2026-10', 1);
    const at = (day: string) => ({ teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(day, '15:00') });
    await bookAsAdmin(f.ctx, f.admin, { studentId: other.id, ...at('2026-10-28') });
    // コースのない生徒には、あとから月謝で付く回数がない
    await f.db.update(students).set({ courseId: null }).where(eq(students.id, s.id));
    const input = { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, weekday: 3, startTime: '15:00', startDate: '2026-10-21', endDate: '2026-11-11' };
    const before = await f.db.select().from(reservations);
    const preview = await previewSeries(f.ctx, f.admin, input);
    expect(await f.db.select().from(reservations)).toHaveLength(before.length);
    expect(preview.skipped).toEqual([{ date: '2026-10-28', reason: '空き時間外か、埋まっています' }]);
    expect(preview.shortages).toEqual([{ month: '2026-11', left: -2 }]);
    const made = await createSeries(f.ctx, f.admin, input);
    expect(made.created).toHaveLength(preview.dates.length);
    expect(made.skipped).toEqual(preview.skipped);
    expect(made.warnings).toEqual(['11月の回数が2回足りません']);
  });

  test('RS-07 先の月は、これから月謝で付く回数も数えて、足りるかを知らせる。休会・退会の予定の月からは数えない', async () => {
    const { f, mk, course } = await world();
    const s = await mk('太郎');
    await f.db.insert(creditLedger).values({ studentId: s.id, month: '2026-10', delta: 1, reason: 'adjust' });
    const input = { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, weekday: 3, startTime: '15:00', startDate: '2026-10-21', endDate: '2026-12-30' };
    // 11月は4回、12月は5回ある水曜。コースは月4回なので、足りないのは10月の1回と12月の1回だけ
    const shortages = async () => (await previewSeries(f.ctx, f.admin, input)).shortages;
    expect(await shortages()).toEqual([{ month: '2026-10', left: -1 }, { month: '2026-12', left: -1 }]);
    const plan = async (months = ['2026-10', '2026-11', '2026-12']) => [...(await plannedCredits(f.db, await s.reload(), months, f.clock.now)).values()];
    expect(await plan()).toEqual([1, 4, 4]);
    // もう付いた月は、二重に数えない
    await f.db.insert(creditLedger).values({ studentId: s.id, month: '2026-11', delta: 4, reason: 'grant_monthly' });
    expect(await plan()).toEqual([1, 4, 4]);
    // 今月の月謝が入金待ちなら、その分も数える
    await f.db.insert(payments).values({ studentId: s.id, kind: 'monthly', month: '2026-10', method: 'cash', amount: 14300, courseId: course.id, status: 'pending' });
    expect(await plan()).toEqual([5, 4, 4]);
    await f.db.update(students).set({ scheduledStatus: 'suspended', scheduledStatusAt: jst('2026-12-01') }).where(eq(students.id, s.id));
    expect(await plan()).toEqual([5, 4, 0]);
    // 管理の画面には、これからの予約も一緒に返す
    await f.db.delete(payments).where(eq(payments.studentId, s.id));
    await bookAsAdmin(f.ctx, f.admin, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-10-28', '15:00') });
    const d = await studentDetailForAdmin(f.ctx, f.admin, s.id);
    expect(d.upcoming).toEqual([jst('2026-10-28', '15:00')]);
    expect(d.planned).toMatchObject({ '2026-10': 0, '2026-11': 4, '2026-12': 0 });
  });

  test('RS-03 講師の担当レッスンには、今日から先の取り消された予約も、取り消しと分かる形で残る', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-10', 2);
    const { reservation: r } = await bookAsAdmin(f.ctx, f.admin, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-10-28', '15:00') });
    await cancelAsStudent(f.ctx, s.actor, r.id);
    const list = () => lessonsOfTeacher(f.ctx, f.teacherA.actor, jst('2026-10-26'), jst('2026-11-02'));
    expect(await list()).toMatchObject([{ id: r.id, status: 'cancelled', studentName: '太郎' }]);
    expect((await list())[0]!.cancelKind).not.toBeNull();
    // 過ぎた日の取り消しは出さない
    f.clock.now = jst('2026-10-29', '10:00');
    expect(await list()).toEqual([]);
  });
});

describe('RS-02 時間割に出す枠', () => {
  test('RS-02 / RS-04 自分のほかの予約と重なる時刻は出さない。日時の変更では、元の予約の時刻は出す', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-10', 2);
    const r = await bookAsStudent(f.ctx, s.actor, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(WED, '15:00') });
    // 教室に別の空きがあっても、本人が同じ時刻に2つは受けられない
    await f.db.update(reservations).set({ teacherId: f.teacherB.teacher.id }).where(eq(reservations.id, r.id));
    const starts = async (change?: string) =>
      (await slotsForStudent(f.ctx, s.actor, s.id, f.teacherA.teacher.id, WED, WED, change)).map((x) => x.startsAt.toISOString());
    expect(await starts()).not.toContain(jst(WED, '15:00').toISOString());
    expect(await starts(r.id)).toContain(jst(WED, '15:00').toISOString());
  });
  test('RS-04 枠には、回数が戻るキャンセルの締切を付ける。もう過ぎている枠には付けない', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-10', 2);
    f.clock.now = jst('2026-10-27', '21:00');
    const slots = await slotsForStudent(f.ctx, s.actor, s.id, f.teacherA.teacher.id, WED, '2026-10-30');
    const day = (d: string) => slots.find((x) => x.startsAt.getTime() === jst(d, '15:00').getTime())!;
    // 締切は前日の20時。28日の分は、27日の21時にはもう過ぎている
    for (const x of slots) {
      if (x.cancelDeadline) expect(x.cancelDeadline.getTime()).toBeGreaterThan(f.clock.now.getTime());
    }
    expect(slots.filter((x) => x.startsAt < jst('2026-10-29', '00:00')).every((x) => x.cancelDeadline === null)).toBe(true);
    expect(day('2026-10-30').cancelDeadline).toEqual(jst('2026-10-29', '20:00'));
  });
});

describe('生徒に見せる文', () => {
  test('RS-04 画面に返す枠にも、回数が戻るキャンセルの締切が入っている', async () => {
    const f = await setupHttp();
    const { student, account } = await f.mkStudent('太郎', { credits: 2 });
    await f.setPassword(account.id);
    const b = f.browser('student');
    await b.login(account.email);
    const res = await b.get(`/students/${student.id}/slots?teacherId=${f.teacherA.teacher.id}&from=2026-10-30&to=2026-10-30`);
    expect(res.status).toBe(200);
    expect(res.data.length).toBeGreaterThan(0);
    expect(res.data[0].cancelDeadline).toBe(jst('2026-10-29', '20:00').toISOString());
  });

  test('PY-07 使わないと失効する回数があるときだけ、ホームに月末までと出す', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await updateSettings(f.db, { carryoverEnabled: false }, null);
    expect((await studentHome(f.ctx, s.actor, s.id)).expires).toBe(false); // 残りがない
    await f.grant(s.id, '2026-10', 2);
    expect((await studentHome(f.ctx, s.actor, s.id)).expires).toBe(true);
    await updateSettings(f.db, { carryoverEnabled: true, carryoverMax: 4 }, null);
    expect((await studentHome(f.ctx, s.actor, s.id)).expires).toBe(false); // 翌月に繰り越せる
  });

  test('NT-01 / RS-06 仮予約を断ったときと、教室の都合で取り消したときは、おわびと次にすることを書く', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-10', 3);
    const at = (day: string) => ({ studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(day, '15:00') });
    await bookAsStudent(f.ctx, s.actor, at(WED));
    await updateSettings(f.db, { approvalRequired: true }, null);
    const r = await bookAsStudent(f.ctx, s.actor, at('2026-10-30'));
    await decidePending(f.ctx, f.admin, r.id, false);
    const rejected = f.mail.sent.at(-1)!;
    expect(rejected.subject).toContain('ご希望の日時で予約をお取りできませんでした');
    expect(rejected.text).toContain('別の日時をお選びください');
    await createClosure(f.ctx, f.admin, { date: WED });
    const closed = f.mail.sent.filter((m) => m.to === rejected.to).at(-1)!;
    expect(closed.subject).toMatch(/月\d+日.*のレッスンがお休みになりました/);
    expect(closed.text).toContain('ご迷惑をおかけし申し訳ありません');
  });
});

describe('締切のあとの取り消し', () => {
  test('NT-01 / RS-05 締切のあとのキャンセルは、過ぎた締切と、回数が戻らないことをメールに書く。回数の履歴でも見分けられる', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-10', 2);
    const r = await bookAsStudent(f.ctx, s.actor, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(WED, '15:00') });
    f.clock.now = jst(WED, '12:00');
    await cancelAsStudent(f.ctx, s.actor, r.id);
    const mail = f.mail.sent.at(-1)!;
    expect(mail.text).toContain('太郎 様');
    expect(mail.text).toMatch(/締切（10月.+）を過ぎていたため、回数は戻りません。/);
    expect(mail.text).not.toContain('ご本人');
    const d = await studentDetailForAdmin(f.ctx, f.admin, s.id);
    expect(d.creditLedger.find((l) => l.reason === 'consume')!.outcome).toBe('late_cancel');
  });

  test('NT-01 教室が回数を戻して取り消したときは、教室が取り消したことと、戻した回数を書く', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-10', 2);
    const r = await bookAsStudent(f.ctx, s.actor, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(WED, '15:00') });
    await cancelAsAdmin(f.ctx, f.admin, r.id, { refund: true });
    const mail = f.mail.sent.at(-1)!;
    expect(mail.text).toContain('教室で、次のレッスンの予約を取り消しました。');
    expect(mail.text).toContain('回数は1回お戻ししました。');
    // だれの・いつのレッスンの操作かが、操作記録で分かる（OP-03）
    const log = (await auditLogsForAdmin(f.ctx, f.admin, { targetType: 'student', targetId: s.id })).find((l) => l.label === '予約の取り消し')!;
    expect(log.targetName).toBe('太郎');
    expect(log.summary).toBe('10月28日（水）15:00のレッスン・回数を戻した');
  });
});

describe('ST-01 ログインメールの訂正', () => {
  test('ST-01 / OP-06 打ち間違えたメールを直すと、前のリンクは使えなくなり、新しい宛先に招待が届く', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    const old = await issueInvite(f.ctx, s.account);
    expect((await studentDetailForAdmin(f.ctx, f.admin, s.id)).invitePending).toBe(true);
    expect(await updateLoginEmail(f.ctx, f.admin, s.id, { email: 'right@example.test' })).toEqual({ invited: true });
    expect(await passwordTokenAccount(f.ctx, old)).toBeNull();
    expect(f.mail.sent.at(-1)).toMatchObject({ to: 'right@example.test', subject: '【はなまる音楽教室】ご登録のご案内' });
    // ほかの人が使っているメールには変えられない
    const other = await mk('花子');
    await expectError(updateLoginEmail(f.ctx, f.admin, other.id, { email: 'right@example.test' }), 'conflict');
    await expect(updateLoginEmail(f.ctx, s.actor, s.id, { email: 'x@example.test' })).rejects.toThrow();
  });
});

describe('PY-10 前の月の未払い', () => {
  test('PY-10 前の月の月謝が残っているときは、ホームに月と金額を出し、予約できない理由にも月を書く', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await prepareMonth(f.ctx, '2026-10');
    f.clock.now = jst('2026-11-02', '10:00');
    await prepareMonth(f.ctx, '2026-11');
    await recordCashPayment(f.ctx, f.admin, { studentId: s.id, month: '2026-11' });
    const home = await studentHome(f.ctx, s.actor, s.id);
    expect(home.payment).toBe('paid');
    expect(home.overdue).toEqual([{ month: '2026-10', amount: 14300 }]);
    expect(home.blocker).toBe('10月分のお支払いが確認できていないため予約できません');
  });
});

describe('管理の画面に出す情報', () => {
  test('OP-04 回数の履歴に、どのレッスンの分かが入っている', async () => {
    const { f, mk } = await world();
    const s = await mk('太郎');
    await f.grant(s.id, '2026-10', 2);
    await bookAsStudent(f.ctx, s.actor, { studentId: s.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(WED, '15:00') });
    const d = await studentDetailForAdmin(f.ctx, f.admin, s.id);
    expect(d.creditLedger.find((l) => l.reason === 'consume')!.lessonAt).toEqual(jst(WED, '15:00'));
    expect(d.creditLedger.find((l) => l.delta === 2)!.lessonAt).toBeNull();
    // 猶予の最後の日（初期設定は7日）
    expect(d.graceUntil).toBe('2026-10-07');
  });
});

describe('AU-03 招待・再設定のリンク', () => {
  test('使えるかどうかを、入力の前に確かめられる。期限が切れたら使えない', async () => {
    const f = await setupHttp();
    const { account } = await f.mkStudent('太郎');
    const token = await issueInvite(f.ctx, account);
    const b = f.browser('student');
    const check = async (t: string) => (await b.post('/auth/password/check', { token: t })).data;
    const usable = async (t: string) => (await check(t)).usable;
    // どのメールアドレスでログインするかを、パスワードを決める画面に出す
    expect(await check(token)).toEqual({ usable: true, email: account.email });
    expect(await check('ちがう')).toEqual({ usable: false, email: null });
    // 講師の画面からは、生徒のアドレスを見せない
    expect((await f.browser('staff').post('/auth/password/check', { token })).data).toEqual({ usable: false, email: null });
    f.clock.now = new Date(f.clock.now.getTime() + 60 * 24 * 3600_000);
    expect(await usable(token)).toBe(false);
  });
});
