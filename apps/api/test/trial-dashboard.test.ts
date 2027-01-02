import { describe, expect, test } from 'vitest';
import { eq, like } from 'drizzle-orm';
import { availabilityRules, creditLedger, payments, schoolHours, students } from '../src/db/schema.js';
import { bookAsStudent, cancelAsAdmin, slotsForStudent } from '../src/domain/booking.js';
import { chargeDetail, createCharge, markChargePaid, recordCashPayment } from '../src/domain/billing.js';
import { lessonsOfTeacher } from '../src/domain/people.js';
import { jst } from '../src/lib/time.js';
import { setupHttp } from './http.js';

async function trialWorld() {
  const f = await setupHttp();
  // 講師Aの金曜 10:00-12:00 を体験専用の枠にする
  await f.db.insert(availabilityRules).values({
    teacherId: f.teacherA.teacher.id,
    weekday: 5,
    startTime: '10:00',
    endTime: '12:00',
    lessonTypeId: f.privateType.id,
    forTrial: true,
  });
  const admin = await f.adminBrowser();
  const visitor = f.browser('student');
  return { f, admin, visitor };
}

const applicant = { name: '体験 太郎', email: 'trial@example.test', phone: '090-0000-0000', instrument: 'ピアノ', preferredTimes: '平日夕方' };

describe('TR-01 体験レッスンの申込', () => {
  test('申込が管理者に届き、管理者が代理予約できる。体験では回数を使わない', async () => {
    const { f, admin, visitor } = await trialWorld();
    const res = await visitor.post('/trial/requests', applicant);
    expect(res.status).toBe(201);
    expect(f.mail.sent.map((m) => m.to)).toEqual(['matsuda@example.test', 'trial@example.test']);
    const [req] = (await admin.get('/trial-requests')).data;
    expect(req).toMatchObject({ name: '体験 太郎', status: 'new' });
    const booked = await admin.post(`/trial-requests/${req.id}/reservations`, {
      teacherId: f.teacherA.teacher.id,
      lessonTypeId: f.privateType.id,
      startsAt: jst('2026-10-22', '15:00').toISOString(),
    });
    expect(booked.status).toBe(201);
    expect((await admin.get('/trial-requests')).data[0].status).toBe('scheduled');
    expect(f.mail.sent.at(-1)).toMatchObject({ to: 'trial@example.test', subject: expect.stringContaining('体験レッスンの予約が確定') });
    expect(await f.db.select().from(creditLedger)).toHaveLength(0);
    const day = (await admin.get('/reservations?from=2026-10-22&to=2026-10-22')).data;
    expect(day.map((r: any) => r.trialRequestId)).toEqual([req.id]);
  });

  test('ボット確認に失敗した申込は受け付けない（NF-06）', async () => {
    const { f, visitor } = await trialWorld();
    f.captcha.ok = false;
    expect((await visitor.post('/trial/requests', applicant)).status).toBe(400);
  });
});

describe('TR-02 体験専用の枠の一般公開', () => {
  test('OFF のときは体験枠を表示・予約できない', async () => {
    const { visitor } = await trialWorld();
    expect((await visitor.get('/trial/slots')).status).toBe(404);
  });

  test('ON のときだけ体験枠が誰でも予約でき、通常の枠は表示されない', async () => {
    const { f, admin, visitor } = await trialWorld();
    await admin.patch('/settings', { trialPublicSlots: true });
    const slots = (await visitor.get('/trial/slots')).data;
    // 金曜（10/23、10/30 …）の 10:00 と 11:00 だけ。通常の枠（15:00-18:00）は出ない
    expect(slots.slice(0, 2).map((s: any) => s.startsAt)).toEqual([
      jst('2026-10-23', '10:00').toISOString(),
      jst('2026-10-23', '11:00').toISOString(),
    ]);
    expect(slots.every((s: any) => s.startsAt.endsWith('01:00:00.000Z') || s.startsAt.endsWith('02:00:00.000Z'))).toBe(true);
    const slot = { teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: slots[0].startsAt };
    expect((await visitor.post('/trial/reservations', { ...applicant, slot })).status).toBe(201);
    // 同じ枠は2回予約できない
    expect((await visitor.post('/trial/reservations', { ...applicant, slot })).status).toBe(422);
    // 通常の枠を体験として予約しようとしても拒否される
    const normal = { ...slot, startsAt: jst('2026-10-23', '15:00').toISOString() };
    expect((await visitor.post('/trial/reservations', { ...applicant, slot: normal })).status).toBe(422);
    expect((await admin.get('/trial-requests')).data).toHaveLength(1);
  });

  test('生徒の予約画面には体験専用の枠が出ない', async () => {
    const { f } = await trialWorld();
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    const slots = await slotsForStudent(f.ctx, actor, student.id, f.teacherA.teacher.id, '2026-10-23', '2026-10-23');
    expect(slots.map((s) => s.startsAt)).toEqual([jst('2026-10-23', '15:00'), jst('2026-10-23', '16:00'), jst('2026-10-23', '17:00')]);
  });
});

describe('TR-01 体験の申し込みと予約は、いつも一緒に動く', () => {
  const booked = async () => {
    const w = await trialWorld();
    await w.visitor.post('/trial/requests', applicant);
    const [req] = (await w.admin.get('/trial-requests')).data;
    const slot = { teacherId: w.f.teacherA.teacher.id, lessonTypeId: w.f.privateType.id, startsAt: jst('2026-10-22', '15:00').toISOString() };
    await w.admin.post(`/trial-requests/${req.id}/reservations`, slot);
    const list = async () => (await w.admin.get('/trial-requests')).data[0];
    const day = async () => (await w.admin.get('/reservations?from=2026-10-22&to=2026-10-22')).data;
    return { ...w, req, slot, list, day };
  };

  test('決めた日時と講師が申し込みに出て、予約の一覧と講師の画面には申し込んだ方の名前が出る', async () => {
    const { f, list, day } = await booked();
    expect((await list()).reservation).toMatchObject({ startsAt: jst('2026-10-22', '15:00').toISOString(), teacherName: f.teacherA.teacher.name });
    expect((await day())[0].trialName).toBe('体験 太郎');
    const lessons = await lessonsOfTeacher(f.ctx, f.teacherA.actor, jst('2026-10-22'), jst('2026-10-23'));
    expect(lessons[0]).toMatchObject({ studentId: null, trialName: '体験 太郎' });
  });

  test('申し込みを取り消すと、これからの予約も消えて枠が空き、申し込んだ方にメールが届く', async () => {
    const { f, admin, req, slot, list, day } = await booked();
    await admin.post(`/trial-requests/${req.id}/status`, { status: 'cancelled' });
    expect(await day()).toHaveLength(0);
    expect(await list()).toMatchObject({ status: 'cancelled', reservation: null });
    expect(f.mail.sent.at(-1)).toMatchObject({ to: 'trial@example.test', subject: expect.stringContaining('キャンセルしました') });
    const open = (await admin.get(`/slots?teacherId=${slot.teacherId}&from=2026-10-22&to=2026-10-22`)).data;
    expect(open.find((s: any) => s.startsAt === slot.startsAt)).toMatchObject({ booked: 0 });
  });

  test('TR-01 日時を選び直すと、元の枠が空き、変更前と変更後を1通で知らせる。空いていない日時なら元の予約は残る', async () => {
    const { f, admin, req, slot, list, day } = await booked();
    const sent = f.mail.sent.length;
    const at = (time: string) => ({ ...slot, startsAt: jst('2026-10-22', time).toISOString() });
    // 空いていない時間には変えられず、今の予約はそのまま
    expect((await admin.post(`/trial-requests/${req.id}/reservations`, at('03:00'))).status).toBeGreaterThanOrEqual(400);
    expect((await day()).map((r: any) => r.startsAt)).toEqual([slot.startsAt]);
    expect(f.mail.sent).toHaveLength(sent);
    expect((await admin.post(`/trial-requests/${req.id}/reservations`, at('16:00'))).status).toBe(201);
    expect((await day()).map((r: any) => r.startsAt)).toEqual([at('16:00').startsAt]);
    expect(await list()).toMatchObject({ status: 'scheduled', reservation: { startsAt: at('16:00').startsAt } });
    const mine = f.mail.sent.slice(sent).filter((m) => m.to === 'trial@example.test');
    expect(mine).toHaveLength(1);
    expect(mine[0]!.subject).toContain('日時を変更しました');
    expect(mine[0]!.text).toMatch(/変更前: .*15:00[^]*変更後: .*16:00/);
  });

  test('体験の予約を取り消すと、申し込みは「日時が未定」に戻り、決め直せる', async () => {
    const { admin, req, slot, list, day } = await booked();
    await admin.post(`/reservations/${(await day())[0].id}/cancel`, { refund: true });
    expect(await list()).toMatchObject({ status: 'new', reservation: null });
    expect((await admin.post(`/trial-requests/${req.id}/reservations`, slot)).status).toBe(201);
    expect((await list()).status).toBe('scheduled');
  });
});

describe('TR-01 体験の申し込みの並び順', () => {
  test('日時を決めるもの → 終わって記録するもの → これからのもの（早い順）→ 済んだもの、の順に並ぶ', async () => {
    const { f, admin, visitor } = await trialWorld();
    const ids: Record<string, string> = {};
    for (const name of ['取り消し', '来週', '今週', '終わった', '新しい']) {
      f.clock.now = new Date(f.clock.now.getTime() + 60_000);
      await visitor.post('/trial/requests', { ...applicant, name });
      ids[name] = (await admin.get('/trial-requests')).data.find((t: any) => t.name === name).id;
    }
    const book = (name: string, at: Date) => admin.post(`/trial-requests/${ids[name]}/reservations`, { teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: at.toISOString() });
    expect((await book('来週', jst('2026-10-29', '15:00'))).status).toBe(201);
    expect((await book('今週', jst('2026-10-24', '10:00'))).status).toBeLessThan(500);
    expect((await book('終わった', jst('2026-10-21', '15:00'))).status).toBe(201);
    await admin.post(`/trial-requests/${ids['取り消し']}/status`, { status: 'cancelled' });
    if ((await admin.get('/trial-requests')).data.find((t: any) => t.name === '今週').status === 'new') expect((await book('今週', jst('2026-10-22', '15:00'))).status).toBe(201);
    f.clock.now = jst('2026-10-21', '18:00');
    expect((await admin.get('/trial-requests')).data.map((t: any) => t.name)).toEqual(['新しい', '終わった', '今週', '来週', '取り消し']);
  });
});

describe('DB-01〜04 管理者のダッシュボード', () => {
  test('DB-02 昨日までの、出欠が未入力の予約の件数と、いちばん早い日が「対応が必要なこと」に出る', async () => {
    const { f, admin } = await trialWorld();
    f.clock.now = jst('2026-10-19', '10:00');
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    for (const day of ['2026-10-21', '2026-10-22'])
      await bookAsStudent(f.ctx, actor, { studentId: student.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst(day, '15:00') });
    expect((await admin.get('/dashboard')).data.todo).toMatchObject({ unmarked: 0, firstUnmarkedDate: null });
    f.clock.now = jst('2026-10-23', '10:00');
    expect((await admin.get('/dashboard')).data.todo).toMatchObject({ unmarked: 2, firstUnmarkedDate: '2026-10-21' });
    // 押すと、その予約を選んだ状態で予約の画面が開く
    const [first] = (await admin.get('/reservations?from=2026-10-21&to=2026-10-21')).data;
    expect((await admin.get('/dashboard')).data.todo.firstUnmarkedId).toBe(first.id);
  });

  test('AV-06 予約を公開している月に受付日が1日もないと、その月が「対応が必要なこと」に出る', async () => {
    const { f, admin } = await trialWorld();
    expect((await admin.get('/dashboard')).data.todo.monthWithoutHours).toBeNull();
    await f.db.delete(schoolHours).where(like(schoolHours.date, '2026-11-%'));
    expect((await admin.get('/dashboard')).data.todo.monthWithoutHours).toBe('2026-11');
  });

  test('DB-01 状態別の人数が、生徒一覧の件数と一致する', async () => {
    const { f, admin } = await trialWorld();
    await f.mkStudent('在籍1');
    await f.mkStudent('在籍2');
    const s = await f.mkStudent('休会');
    await f.db.update(students).set({ status: 'suspended' }).where(eq(students.id, s.student.id));
    const counts = (await admin.get('/dashboard')).data.studentCounts;
    expect(counts).toEqual({ trial: 0, enrolling: 0, active: 2, suspended: 1, withdrawn: 0 });
    for (const status of ['active', 'suspended'] as const) {
      expect((await admin.get(`/students?status=${status}`)).data).toHaveLength(counts[status]);
    }
  });

  test('DB-02 今日と今週の予約に、予約の追加・取消が反映される', async () => {
    const { f, admin } = await trialWorld();
    f.clock.now = jst('2026-10-19', '10:00'); // 月曜
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    const r = await bookAsStudent(f.ctx, actor, {
      studentId: student.id,
      teacherId: f.teacherA.teacher.id,
      lessonTypeId: f.privateType.id,
      startsAt: jst('2026-10-21', '15:00'),
    });
    let d = (await admin.get('/dashboard')).data.reservations;
    expect(d.week.map((x: any) => [x.studentName, x.teacherName])).toEqual([['太郎', '講師A']]);
    expect(d.today).toEqual([]);
    expect(d.weekStart).toBe('2026-10-19');
    await cancelAsAdmin(f.ctx, f.admin, r.id, { refund: true });
    d = (await admin.get('/dashboard')).data.reservations;
    expect(d.week).toEqual([]);
    expect(d.cancelledToday).toEqual([]);
    // 今日のレッスンが取り消されたら、どこがなぜ空いたかを、今日の一覧に出す
    const again = await bookAsStudent(f.ctx, actor, { studentId: student.id, teacherId: f.teacherA.teacher.id, lessonTypeId: f.privateType.id, startsAt: jst('2026-10-21', '16:00') });
    f.clock.now = jst('2026-10-21', '09:00');
    await cancelAsAdmin(f.ctx, f.admin, again.id, { refund: false });
    d = (await admin.get('/dashboard')).data.reservations;
    expect(d.today).toEqual([]);
    const at15 = { studentName: '太郎', teacherName: '講師A', cancelledByAdmin: true };
    expect(d.cancelledToday).toHaveLength(2);
    expect(d.cancelledToday).toEqual(expect.arrayContaining([expect.objectContaining({ ...at15, cancelKind: 'admin' }), expect.objectContaining({ ...at15, cancelKind: 'student_late' })]));
  });

  test('DB-03 未払い・決済失敗の生徒と猶予期間の残り日数。入金済みにすると消える', async () => {
    const { f, admin } = await trialWorld();
    f.clock.now = jst('2026-11-03', '10:00');
    const { student } = await f.mkStudent('太郎');
    await f.db
      .insert(payments)
      .values({ studentId: student.id, kind: 'monthly', method: 'cash', month: '2026-11', amount: 14300, status: 'pending' });
    let unpaid = (await admin.get('/dashboard')).data.unpaid;
    expect(unpaid.map((u: any) => [u.studentName, u.graceDaysLeft])).toEqual([['太郎', 5]]);
    await recordCashPayment(f.ctx, f.admin, { studentId: student.id, month: '2026-11' });
    unpaid = (await admin.get('/dashboard')).data.unpaid;
    expect(unpaid).toEqual([]);
  });

  test('DB-03 / PY-17 期限を過ぎた単発の請求の未払いを、人数で知らせる。期限の日までは数えない', async () => {
    const { f, admin } = await trialWorld();
    const a = await f.mkStudent('太郎');
    const b = await f.mkStudent('花子');
    const charge = await createCharge(f.ctx, f.admin, { title: '発表会参加費', amount: 3000, studentIds: [a.student.id, b.student.id], dueDate: '2026-11-10' });
    const overdue = async () => (await admin.get('/dashboard')).data.todo.overdueCharges;
    f.clock.now = jst('2026-11-10', '23:00');
    expect(await overdue()).toBe(0);
    f.clock.now = jst('2026-11-11', '00:00');
    expect(await overdue()).toBe(2);
    await markChargePaid(f.ctx, f.admin, (await chargeDetail(f.ctx, f.admin, charge.id)).items[0]!.id);
    expect(await overdue()).toBe(1);
  });

  test('DB-04 講師別の今月のレッスン数と講師都合キャンセル。月を切り替えて過去の月も見られる', async () => {
    const { f, admin } = await trialWorld();
    const { student, actor } = await f.mkStudent('太郎', { credits: 4 });
    await bookAsStudent(f.ctx, actor, {
      studentId: student.id,
      teacherId: f.teacherA.teacher.id,
      lessonTypeId: f.privateType.id,
      startsAt: jst('2026-10-22', '15:00'),
    });
    const now = (await admin.get('/dashboard')).data.teacherStats;
    expect(now.month).toBe('2026-10');
    expect(now.teachers.find((t: any) => t.name === '講師A')).toMatchObject({ lessons: 1, teacherCancels: 0 });
    const past = (await admin.get('/dashboard?month=2026-09')).data.teacherStats;
    expect(past.teachers.find((t: any) => t.name === '講師A')).toMatchObject({ lessons: 0 });
  });
});
