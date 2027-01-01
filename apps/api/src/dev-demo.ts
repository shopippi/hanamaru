import { eq, inArray } from 'drizzle-orm';
import * as schema from './db/schema.js';
import type { Ctx } from './domain/context.js';
import { hashPassword } from './lib/crypto.js';
import { addDays, addMonths, dateOf, jst, monthOf, weekdayOf } from './lib/time.js';

// 画面の点検用の見本データ（開発用サーバーの POST /dev/demo だけが使う）。
// 1か月通っている教室の形にする: 受講・予約・欠席・締切後のキャンセル、未払い、仮予約、体験の申し込み、レビュー、きょうだい、長い名前。
// 名前・連絡先はすべて架空

export async function addDemoData(ctx: Ctx): Promise<void> {
  const { db } = ctx;
  const now = ctx.now();
  const today = dateOf(now);
  const month = monthOf(now);
  const pw = await hashPassword('password');
  const [teacher] = await db.select().from(schema.teachers).where(eq(schema.teachers.name, '松田 悠義'));
  const types = await db.select().from(schema.lessonTypes);
  const piano = types.find((t) => t.name.startsWith('ポピュラーピアノ（対面）'))!;
  const online = types.find((t) => t.online)!;
  const drum = types.find((t) => t.name.startsWith('ドラム'))!;
  const [room] = await db.select().from(schema.rooms);
  const allCourses = await db.select().from(schema.courses);
  const course = allCourses.find((c) => c.lessonsPerMonth === 4)!;
  const course2 = allCourses.find((c) => c.lessonsPerMonth === 2)!;

  const grant = (studentId: string, m: string, delta: number, reason: 'grant_monthly' | 'carryover') =>
    db.insert(schema.creditLedger).values({ studentId, month: m, delta, reason, note: '見本' });
  const lesson = async (
    studentId: string,
    date: string,
    time: string,
    type: typeof piano,
    extra: Partial<typeof schema.reservations.$inferInsert> = {},
  ) => {
    const startsAt = jst(date, time);
    const [r] = await db
      .insert(schema.reservations)
      .values({
        studentId,
        teacherId: teacher!.id,
        lessonTypeId: type.id,
        roomId: type.online ? null : room!.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + type.durationMinutes * 60_000),
        lessonMonth: monthOf(startsAt),
        status: 'confirmed',
        attendance: startsAt < now ? 'attended' : 'scheduled',
        ...extra,
      })
      .returning();
    await db.insert(schema.creditLedger).values({ studentId, month: monthOf(startsAt), delta: -1, reason: 'consume', reservationId: r!.id });
    return r!;
  };
  /** 今日から n 日ずらし、日曜（教室の休み）なら翌日にする */
  const day = (n: number) => {
    const d = addDays(today, n);
    return weekdayOf(d) === 0 ? addDays(d, 1) : d;
  };
  const pay = (studentId: string, m: string, amount: number, status: 'succeeded' | 'pending' | 'failed', method: 'card' | 'cash' = 'card') =>
    db.insert(schema.payments).values({ studentId, kind: 'monthly', method, month: m, amount, status, paidAt: status === 'succeeded' ? jst(`${m}-01`, '09:10') : null });

  // --- 山田 はな太郎: 先月からの繰り越し1回、受講2回、次の予約1回
  const [hana] = await db.select().from(schema.students).where(eq(schema.students.name, '山田 はな太郎'));
  const prev = addMonths(month, -1);
  await grant(hana!.id, prev, 4, 'grant_monthly');
  await grant(hana!.id, month, 1, 'carryover');
  await pay(hana!.id, prev, 20000, 'succeeded');
  await pay(hana!.id, month, 20000, 'succeeded');
  const p1 = await lesson(hana!.id, `${prev}-05`, '11:00', drum);
  await lesson(hana!.id, `${prev}-12`, '11:00', drum, { status: 'cancelled', cancelKind: 'student_late', cancelledAt: jst(`${prev}-11`, '22:00'), attendance: 'scheduled' });
  await lesson(hana!.id, `${prev}-19`, '11:00', drum, { attendance: 'no_show' });
  const a = await lesson(hana!.id, day(-11), '17:00', piano);
  const b = await lesson(hana!.id, day(-4), '17:00', piano);
  await lesson(hana!.id, day(3), '16:00', piano);
  for (const [r, content, progress] of [
    [p1, '8ビートの基本。右手のハイハットが走りやすいので、メトロノーム80で練習。', ''],
    [a, '「カノン」の左手。2段目の終わりまで。', 'バイエル60番'],
    [b, '「カノン」を両手で。1段目はほぼ止まらずに弾けた。次回は2段目から。', 'バイエル62番'],
  ] as const) {
    await db.insert(schema.lessonRecords).values({ reservationId: r.id, studentId: hana!.id, teacherId: teacher!.id, content, progress });
  }

  // --- ほかの生徒
  const mk = async (name: string, mail: string, values: Partial<typeof schema.students.$inferInsert> = {}, account?: string) => {
    const accountId =
      account ??
      (await db.insert(schema.accounts).values({ role: 'student', email: mail, displayName: name, passwordHash: pw }).returning())[0]!.id;
    const [s] = await db
      .insert(schema.students)
      .values({ accountId, name, status: 'active', courseId: course.id, billingMethod: 'card', stripeCustomerId: `cus_${mail}${name}`, stripeSubscriptionId: `sub_${mail}${name}`, phone: '090-0000-0002', ...values })
      .returning();
    await db.insert(schema.studentTeachers).values({ studentId: s!.id, teacherId: teacher!.id });
    return s!;
  };
  const sato = await mk('佐藤 結衣', 'sato@example.test', { guardianName: '佐藤 真由美', phone: '090-0000-0003' });
  const suzuki = await mk('鈴木 蓮', 'suzuki@example.test', { guardianName: '鈴木 健一', courseId: course2.id });
  const takahashi = await mk('高橋 美咲', 'takahashi@example.test', { guardianName: '高橋 恵子', phone: '080-0000-0004', billingMethod: 'cash', stripeSubscriptionId: null });
  const long = await mk('グラハム・アレクサンダー 真理子・エリザベス', 'very.long.mail.address.for.testing.purpose@example.test', { courseId: course2.id });
  const ito = await mk('伊藤 陽翔', 'ito@example.test', { stripeSubscriptionId: null });
  const nakamura = await mk('中村 さくら', 'nakamura@example.test', { guardianName: '中村 香織', phone: '090-0000-0005' });
  await mk('小林 大和', 'kobayashi@example.test', { status: 'suspended' });
  await mk('加藤 凛', 'kato@example.test', { status: 'withdrawn' });
  await mk('渡辺 悠人', 'watanabe@example.test', { status: 'enrolling', stripeSubscriptionId: null, approved: false });
  for (const s of [sato, takahashi, ito, nakamura]) await grant(s.id, month, 4, 'grant_monthly');
  for (const s of [suzuki, long]) await grant(s.id, month, 2, 'grant_monthly');
  await pay(sato.id, month, 20000, 'succeeded');
  await pay(suzuki.id, month, 11000, 'failed');
  await db.insert(schema.notifications).values({ channel: 'email', recipient: 'suzuki@example.test', type: 'payment_failed', subject: '【はなまる音楽教室】月謝のお支払いができませんでした', body: `鈴木 蓮 様\n\n${Number(month.slice(0, 4))}年${Number(month.slice(5))}月分の月謝を、カードでお支払いいただけませんでした。`, status: 'sent', sentAt: jst(`${month}-01`, '09:12'), createdAt: jst(`${month}-01`, '09:12') });
  await pay(takahashi.id, month, 20000, 'pending', 'cash');
  await pay(long.id, month, 11000, 'succeeded');
  await pay(nakamura.id, month, 20000, 'succeeded');

  // きょうだい3人（保護者 siblings@example.test）
  const [parent] = await db.insert(schema.accounts).values({ role: 'student', email: 'siblings@example.test', displayName: '吉田 明子', passwordHash: pw }).returning();
  for (const [i, name] of ['吉田 太一', '吉田 花音', '吉田 湊'].entries()) {
    const s = await mk(name, 'siblings', { guardianName: '吉田 明子', phone: '090-0000-0006' }, parent!.id);
    await grant(s.id, month, i === 2 ? 1 : 4, 'grant_monthly');
    await pay(s.id, month, 20000, 'succeeded');
    await lesson(s.id, day(i + 1), '18:00', piano);
  }

  await lesson(sato.id, day(0), '15:00', piano);
  await lesson(nakamura.id, day(0), '16:00', piano);
  await lesson(long.id, day(0), '20:00', online);
  await lesson(takahashi.id, day(-1), '17:00', piano, { attendance: 'scheduled' });
  await lesson(suzuki.id, day(-1), '18:00', piano, { attendance: 'no_show' });
  await lesson(sato.id, day(2), '20:00', online, { status: 'pending' });
  await lesson(nakamura.id, day(5), '17:00', piano);
  await lesson(ito.id, day(6), '19:00', piano);

  // --- 体験の申し込み
  await db.insert(schema.trialRequests).values([
    { name: '森 あおい', guardianName: '森 由美', email: 'mori@example.test', phone: '080-0000-0011', instrument: 'ピアノ', preferredTimes: '平日の17時以降、または土曜の午前', message: '楽器は持っていません。大丈夫でしょうか。', createdAt: new Date(now.getTime() - 5 * 3600_000) },
    { name: '池田 翼', email: 'ikeda@example.test', instrument: 'ドラム', preferredTimes: '土曜日', createdAt: new Date(now.getTime() - 50 * 3600_000) },
    { name: '橋本 直子', email: 'hashimoto@example.test', phone: '090-0000-0012', status: 'done', createdAt: new Date(now.getTime() - 20 * 86400_000) },
  ]);

  // 日時が決まっている体験（土曜の、体験専用の時間）
  const trial = types.find((t) => t.name.startsWith('体験'));
  if (trial) {
    const [req] = await db
      .insert(schema.trialRequests)
      .values({ name: '大野 陸', guardianName: '大野 美香', email: 'ohno@example.test', phone: '090-0000-0013', instrument: 'ドラム', preferredTimes: '土曜の午後', status: 'scheduled', createdAt: new Date(now.getTime() - 3 * 86400_000) })
      .returning();
    const startsAt = jst(day(10), '13:00');
    await db.insert(schema.reservations).values({ trialRequestId: req!.id, teacherId: teacher!.id, lessonTypeId: trial.id, roomId: room!.id, startsAt, endsAt: new Date(startsAt.getTime() + trial.durationMinutes * 60_000), lessonMonth: monthOf(startsAt), status: 'confirmed' });
  }

  // --- レビュー
  const review = (s: { id: string; name: string }, body: string, hours: number, checked: boolean) => {
    const at = new Date(now.getTime() - hours * 3600_000);
    return { teacherName: teacher!.name, teacherId: teacher!.id, studentId: s.id, authorName: s.name, body, createdAt: at, updatedAt: at, checkedAt: checked ? now : null };
  };
  await db.insert(schema.reviews).values([
    review(hana!, '左手が動かなくて困っていましたが、ゆっくり一緒に弾いてもらって少しずつできるようになりました。次のレッスンも楽しみです。', 6, false),
    review(sato, '好きな曲を選ばせてもらえるのがうれしいです。', 30, false),
    review(hana!, 'はじめてのドラム、とても楽しかったです！', 24 * 30, true),
  ]);

  await db.insert(schema.closures).values({ date: day(13), reason: '発表会の準備のため' });
  const [charge] = await db.insert(schema.charges).values({ title: '発表会 参加費', amount: 5000, dueDate: addDays(today, 20) }).returning();
  const active = await db.select({ id: schema.students.id }).from(schema.students).where(inArray(schema.students.id, [hana!.id, sato.id, nakamura.id]));
  await db.insert(schema.chargeItems).values(active.map((s, i) => ({ chargeId: charge!.id, studentId: s.id, amount: 5000, paid: i === 0 })));
}
