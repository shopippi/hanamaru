import { describe, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { students } from '../src/db/schema.js';
import { bookAsStudent, cancelAsStudent, markAttendance, reservationsOfStudent, slotsForStudent } from '../src/domain/booking.js';
import { studentHome } from '../src/domain/home.js';
import { jst } from '../src/lib/time.js';
import { setup } from './fixtures.js';

// 生徒のホームの出席票と、予約の画面に渡す値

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

  test('今月が0回でも来月の分があれば予約でき、使い切った月だけに理由が付く', async () => {
    const f = await setup();
    const { student, actor } = await f.mkStudent('太郎', { credits: 0 });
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

describe('MB-01 出席票の印', () => {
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
    // 翌月になったら、新しい月の出席票に変わる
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
    f.clock.now = jst('2026-10-21', '15:01');
    expect(await flags()).toEqual([[false, true]]);
    f.clock.now = r.startsAt;
    expect(await flags()).toEqual([[false, false]]);
  });
});
