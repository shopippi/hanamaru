import { describe, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { creditLedger, enrollmentPackages, payments, students } from '../src/db/schema.js';
import { recordCashEnrollment } from '../src/domain/billing.js';
import { bookAsStudent, cancelAsAdmin, cancelAsStudent, markAttendance, reservationsOfStudent, slotsForStudent } from '../src/domain/booking.js';
import { studentHome } from '../src/domain/home.js';
import { studentDetailForAdmin } from '../src/domain/people.js';
import { createClosure } from '../src/domain/schedule.js';
import { jst } from '../src/lib/time.js';
import { setup } from './fixtures.js';

// 生徒のホームの記録と、予約の画面に渡す値

describe('RS-02 残り回数が0のときは、予約の画面に入る前に理由を示す', () => {
  test('公開中のすべての月が0回なら creditBlocker に理由が入る。回数があれば null', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 1 });
    await f.db.update(students).set({ stripeSubscriptionId: null }).where(eq(students.id, student.id));
    expect((await studentHome(f.ctx, actor, student.id)).creditBlocker).toBeNull();
    await bookAsStudent(f.ctx, actor, { studentId: student.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-10-22', '15:00') });
    const home = await studentHome(f.ctx, actor, student.id);
    expect(home.creditBlocker).toBe('今月の回数を使い切りました');
    // 日時の変更は回数を使わないので、ほかの理由（休会・未払い）とは分けて返す
    expect(home.blocker).toBeNull();
  });

  test('PY-05 月の初め、引き落としの確認が届く前は「使い切りました」と言わない', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 0 });
    // カードの自動引き落としがあり、今月分の月謝の記録がまだない
    await f.db.update(students).set({ stripeSubscriptionId: 'sub_test' }).where(eq(students.id, student.id));
    await f.db.delete(payments).where(eq(payments.studentId, student.id));
    const home = await studentHome(f.ctx, actor, student.id);
    expect(home.months[0]!.blocker).toBe('10月分のお支払いを確認しています。確認できると予約できます');
  });

  test('今月が0回でも来月の分があれば予約でき、使い切った月だけに理由が付く', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 0 });
    await f.db.insert(payments).values({ studentId: student.id, kind: 'monthly', method: 'card', month: '2026-10', amount: 12000, status: 'succeeded' });
    await f.grant(student.id, '2026-11', 2);
    const home = await studentHome(f.ctx, actor, student.id);
    expect(home.creditBlocker).toBeNull();
    expect(home.months[0]).toEqual({ month: '2026-10', remaining: 0, blocker: '今月の回数を使い切りました' });
    expect(home.months[1]).toMatchObject({ month: '2026-11', blocker: null });
  });

  test('休会・退会が決まっている日から後の枠は、はじめから出さない', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    const args = [f.ctx, actor, student.id, f.teacherA.teacher.id, '2026-10-20', '2026-11-20'] as const;
    expect((await slotsForStudent(...args)).some((s) => s.startsAt >= jst('2026-11-01'))).toBe(true);
    await f.db.update(students).set({ scheduledStatus: 'suspended', scheduledStatusAt: jst('2026-11-01') }).where(eq(students.id, student.id));
    const after = await slotsForStudent(...args);
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((s) => s.startsAt >= jst('2026-11-01'))).toBe(false);
  });
});

describe('MB-01 予約の画面で、はじめに選んでおくレッスン', () => {
  test('MB-01 直近に予約したレッスンと講師を返す。まだ予約がなければ null', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 2 });
    expect((await studentHome(f.ctx, actor, student.id)).usual).toBeNull();
    await bookAsStudent(f.ctx, actor, { studentId: student.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-10-22', '15:00') });
    expect((await studentHome(f.ctx, actor, student.id)).usual).toEqual({ teacherId: f.teacherA.teacher.id, lessonTypeName: f.privateType.name });
  });
});

describe('MB-01 今月の記録の状態', () => {
  test('予約 → レッスン中 → 受講。欠席と締切後のキャンセルは回数を使ったまま残り、締切前のキャンセルは消える', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    const book = (day: string, time: string) =>
      bookAsStudent(f.ctx, actor, { studentId: student.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(day, time) });
    const a = await book('2026-10-22', '15:00');
    const b = await book('2026-10-22', '16:00');
    const c = await book('2026-10-22', '17:00');
    const d = await book('2026-10-29', '15:00');
    const marks = async () => (await studentHome(f.ctx, actor, student.id)).lessons.map((l) => l.mark);
    expect(await marks()).toEqual(['booked', 'booked', 'booked', 'booked']);
    await cancelAsStudent(f.ctx, actor, d.id);
    expect(await marks()).toEqual(['booked', 'booked', 'booked']);

    f.clock.now = jst('2026-10-22', '10:00');
    await cancelAsStudent(f.ctx, actor, c.id);
    f.clock.now = new Date(a.startsAt.getTime() + 60_000);
    expect(await marks()).toEqual(['now', 'booked', 'late_cancel']);
    f.clock.now = jst('2026-10-22', '20:00');
    await markAttendance(f.ctx, f.admin, b.id, 'no_show');
    expect(await marks()).toEqual(['attended', 'absent', 'late_cancel']);
    // 翌月になったら、新しい月の記録に変わる
    f.clock.now = jst('2026-11-01', '00:00');
    expect(await marks()).toEqual([]);
  });

  test('RS-04 変更と取り消しができるかを、予約ごとに返す', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    const r = await bookAsStudent(f.ctx, actor, { studentId: student.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-10-22', '15:00') });
    const flags = async () => (await reservationsOfStudent(f.ctx, actor, student.id)).map((x) => [x.canChange, x.canCancel]);
    f.clock.now = jst('2026-10-21', '15:00');
    expect(await flags()).toEqual([[true, true]]);
    expect((await studentHome(f.ctx, actor, student.id)).nextReservation).toMatchObject({ canChange: true });
    f.clock.now = jst('2026-10-21', '15:01');
    expect(await flags()).toEqual([[false, true]]);
    expect((await studentHome(f.ctx, actor, student.id)).nextReservation).toMatchObject({ canChange: false });
    f.clock.now = r.startsAt;
    expect(await flags()).toEqual([[false, false]]);
  });
});

describe('MB-01 お支払いと回数の説明が、実際と食い違わない', () => {
  test('PY-05 入会の支払いが済んだ月は「支払い済み」。翌月はまだ請求がない', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎');
    await f.db.update(students).set({ status: 'enrolling' }).where(eq(students.id, student.id));
    const [pkg] = await f.db.insert(enrollmentPackages).values({ name: '月4回（最初の月）', admissionFee: 0, lessonCount: 4, lessonsPrice: 20000 }).returning();
    expect((await studentHome(f.ctx, actor, student.id)).payment).toBe('none');
    await recordCashEnrollment(f.ctx, f.admin, student.id, pkg!.id);
    // 管理の画面でも、この月の月謝は「入会のお支払いに含む」と分かる
    expect((await studentDetailForAdmin(f.ctx, f.admin, student.id)).enrollmentMonths).toEqual(['2026-10']);
    expect(await studentHome(f.ctx, actor, student.id)).toMatchObject({ payment: 'paid', remaining: 4, student: { status: 'active' } });
    f.clock.now = jst('2026-11-02', '12:00');
    expect((await studentHome(f.ctx, actor, student.id)).payment).toBe('none');
  });

  test('PY-07 先月から繰り越した回数は、使ったあとも分かる。余りがいつまで使えるかも返す', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    await f.db.insert(creditLedger).values({ studentId: student.id, month: '2026-10', delta: 1, reason: 'carryover', note: '' });
    const home = () => studentHome(f.ctx, actor, student.id);
    expect(await home()).toMatchObject({ remaining: 5, carried: 1, carriedIn: 1, carriesOver: true });
    await bookAsStudent(f.ctx, actor, { studentId: student.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-10-22', '15:00') });
    // 繰り越した分から使う。使ったあとも、マスが1つ多い理由を示せる
    expect(await home()).toMatchObject({ remaining: 4, carried: 0, carriedIn: 1 });
    await f.db.update(students).set({ scheduledStatus: 'withdrawn', scheduledStatusAt: jst('2026-11-01') }).where(eq(students.id, student.id));
    expect((await home()).carriesOver).toBe(false);
  });

  test('RS-04 教室の側で取り消したこれからのレッスンは、時間が過ぎるまでホームと予約一覧に残し、本人のキャンセルと分ける', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    const book = async (day: string) =>
      (await bookAsStudent(f.ctx, actor, { studentId: student.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(day, '15:00') })).id;
    const [mine, school, kept] = [await book('2026-10-22'), await book('2026-10-23'), await book('2026-10-26')];
    await cancelAsStudent(f.ctx, actor, mine);
    await createClosure(f.ctx, f.admin, { date: '2026-10-23' });
    await cancelAsAdmin(f.ctx, f.admin, kept, { refund: false });
    // 回数を戻さずに取り消したときも、本人がキャンセルしたとは書かない
    expect(f.mail.sent.at(-1)!.text).toContain('教室');
    const home = async () => (await studentHome(f.ctx, actor, student.id)).off.map((r) => [r.id, r.cancelKind, r.refunded]);
    expect(await home()).toEqual([[school, 'school', true], [kept, 'student_late', false]]);
    const list = await reservationsOfStudent(f.ctx, actor, student.id);
    expect(Object.fromEntries(list.map((r) => [r.id, [r.bySchool, r.off]]))).toEqual({ [mine]: [false, false], [school]: [true, true], [kept]: [true, true] });
    f.clock.now = jst('2026-10-23', '16:00');
    expect(await home()).toEqual([[kept, 'student_late', false]]);
  });

  test('RS-04 予約ごとに、変更とキャンセルの締切を返す', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    await bookAsStudent(f.ctx, actor, { studentId: student.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-10-22', '15:00') });
    const [r] = await reservationsOfStudent(f.ctx, actor, student.id);
    expect(r).toMatchObject({ changeDeadline: jst('2026-10-21', '15:00'), cancelDeadline: jst('2026-10-21', '20:00') });
  });
});
