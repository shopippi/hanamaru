import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  bookAsStudent,
  cancelAsStudent,
  cancelPreview,
  changeAsStudent,
  reservationsOfStudent,
  slotsForStudent,
} from '../domain/booking.js';
import { billingPortal, enrollmentOptions, failedInvoiceUrl, startCardRegistration, startEnrollment, startMonthlyPayment } from '../domain/billing.js';
import { listLessonTypes } from '../domain/catalog.js';
import { DomainError } from '../domain/errors.js';
import { myStudents, studentHome } from '../domain/home.js';
import { getSettings } from '../domain/settings.js';
import { register, registrationOptions } from '../domain/registration.js';
import { photoForStudent, teacherProfilesForStudent } from '../domain/teacher-profiles.js';
import { createReview, deleteReview, myReviewsPage, updateReview } from '../domain/reviews.js';
import { bookPublicTrial, publicTrialSlots, submitTrialRequest } from '../domain/trial.js';
import { body, rawBody, dateParam, isoDateTime, photoResponse, query, requireAuth, type AppDeps, type Env } from './app.js';
import { authRoutes } from './auth-routes.js';

// 生徒の画面の API（student.hanamarumusic.com/api）

const slotInput = z.object({
  teacherId: z.string().uuid(),
  lessonTypeId: z.string().uuid(),
  startsAt: isoDateTime,
});

export function studentRoutes(deps: AppDeps) {
  const app = new Hono<Env>();
  const { ctx } = deps;

  app.route('/auth', authRoutes(deps, 'student'));

  // 教室の連絡先（設定）。ログイン前の画面にも出すので、ログインなしで返す
  app.get('/contact', async (c) => {
    const { contactPhone, contactEmail } = await getSettings(ctx.db);
    return c.json({ phone: contactPhone, email: contactEmail });
  });

  // 自己登録（ST-02、ST-03）。OFF のときは登録画面を出さない
  app.get('/registration', async (c) => c.json(await registrationOptions(ctx)));
  app.post('/registration', async (c) => {
    const raw = (await rawBody(c)) as Record<string, unknown> | null;
    if (!(await deps.captcha.verify(raw?.captchaToken as string | undefined, c.req.header('cf-connecting-ip')))) {
      throw new DomainError('validation', '送信できませんでした。画面を読み込み直して、もう一度お試しください');
    }
    await register(ctx, raw);
    return c.json({ ok: true }, 201);
  });

  // 体験レッスン（3.7）。ログインなしで使える。フォームには Turnstile を付ける（NF-06）
  const captchaOk = async (c: Context<Env>, raw: unknown) => {
    const token = (raw as { captchaToken?: string } | null)?.captchaToken;
    if (!(await deps.captcha.verify(token, c.req.header('cf-connecting-ip')))) {
      throw new DomainError('validation', '送信できませんでした。画面を読み込み直して、もう一度お試しください');
    }
  };
  app.post('/trial/requests', async (c) => {
    const raw = await rawBody(c);
    await captchaOk(c, raw);
    return c.json(await submitTrialRequest(ctx, raw), 201);
  });
  app.get('/trial/slots', async (c) => c.json(await publicTrialSlots(ctx)));
  app.post('/trial/reservations', async (c) => {
    const raw = (await rawBody(c)) as { slot?: unknown } | null;
    await captchaOk(c, raw);
    const slot = slotInput.safeParse(raw?.slot);
    if (!slot.success) throw new DomainError('validation', '日時を選んでください');
    return c.json(await bookPublicTrial(ctx, raw, slot.data), 201);
  });

  const auth = requireAuth(deps, 'student');
  app.use('/students/*', auth);
  app.use('/students', auth);
  app.use('/reservations/*', auth);
  app.use('/lesson-types', auth);

  app.get('/students', async (c) => c.json(await myStudents(ctx, c.get('actor'))));
  app.get('/lesson-types', async (c) => c.json(await listLessonTypes(ctx)));
  app.get('/students/:sid/home', async (c) => c.json(await studentHome(ctx, c.get('actor'), c.req.param('sid'))));
  app.get('/students/:sid/teachers', async (c) =>
    c.json(await teacherProfilesForStudent(ctx, c.get('actor'), c.req.param('sid'))),
  );
  // 担当講師の写真（TC-05、TC-06）
  app.get('/students/:sid/teachers/:tid/photo', async (c) =>
    photoResponse(c, await photoForStudent(ctx, c.get('actor'), c.req.param('sid'), c.req.param('tid'))),
  );
  app.get('/students/:sid/slots', async (c) => {
    const q = query(c, z.object({ teacherId: z.string().uuid(), from: dateParam, to: dateParam, change: z.string().uuid().optional() }));
    const slots = await slotsForStudent(ctx, c.get('actor'), c.req.param('sid'), q.teacherId, q.from, q.to, q.change);
    // 生徒には空いている枠だけを出す。他の生徒の予約の有無は見せない
    return c.json(slots.map((s) => ({ teacherId: s.teacherId, lessonTypeId: s.lessonTypeId, startsAt: s.startsAt, endsAt: s.endsAt, changeDeadline: s.changeDeadline, cancelDeadline: s.cancelDeadline })));
  });
  app.get('/students/:sid/reservations', async (c) =>
    c.json(await reservationsOfStudent(ctx, c.get('actor'), c.req.param('sid'))),
  );
  app.post('/students/:sid/reservations', async (c) => {
    const input = await body(c, slotInput);
    const r = await bookAsStudent(ctx, c.get('actor'), { studentId: c.req.param('sid'), ...input });
    return c.json({ id: r.id, status: r.status, startsAt: r.startsAt }, 201);
  });
  app.get('/reservations/:id/cancel-preview', async (c) =>
    c.json(await cancelPreview(ctx, c.get('actor'), c.req.param('id'))),
  );
  app.post('/reservations/:id/cancel', async (c) =>
    c.json(await cancelAsStudent(ctx, c.get('actor'), c.req.param('id'))),
  );
  // 入会手続き・支払い（PY-01〜05）。Stripe の決済画面の URL を返す
  app.get('/students/:sid/enrollment', async (c) => c.json(await enrollmentOptions(ctx, c.get('actor'), c.req.param('sid'))));
  app.post('/students/:sid/enrollment', async (c) => {
    const input = await body(c, z.object({ packageId: z.string().uuid(), method: z.enum(['card', 'konbini', 'paypay']), agreed: z.boolean() }));
    return c.json(await startEnrollment(ctx, c.get('actor'), c.req.param('sid'), input));
  });
  // カードの変更は Stripe のカード管理画面で（MB-04）
  app.post('/students/:sid/monthly-payment', async (c) => c.json(await startMonthlyPayment(ctx, c.get('actor'), c.req.param('sid'))));
  // 講師へのレビュー（RV-01〜03）。自分のレビューだけを見る・直す・消す
  app.get('/students/:sid/reviews', async (c) => c.json(await myReviewsPage(ctx, c.get('actor'), c.req.param('sid'))));
  app.post('/students/:sid/reviews', async (c) => c.json(await createReview(ctx, c.get('actor'), c.req.param('sid'), await rawBody(c)), 201));
  app.patch('/students/:sid/reviews/:rid', async (c) =>
    c.json(await updateReview(ctx, c.get('actor'), c.req.param('sid'), c.req.param('rid'), await rawBody(c))),
  );
  app.delete('/students/:sid/reviews/:rid', async (c) => {
    await deleteReview(ctx, c.get('actor'), c.req.param('sid'), c.req.param('rid'));
    return c.json({ ok: true });
  });
  app.post('/students/:sid/card-registration', async (c) => c.json(await startCardRegistration(ctx, c.get('actor'), c.req.param('sid'))));
  app.post('/students/:sid/failed-invoice', async (c) => c.json(await failedInvoiceUrl(ctx, c.get('actor'), c.req.param('sid'))));
  app.post('/students/:sid/billing-portal', async (c) => c.json(await billingPortal(ctx, c.get('actor'), c.req.param('sid'))));

  app.post('/reservations/:id/change', async (c) => {
    const input = await body(c, slotInput);
    const r = await changeAsStudent(ctx, c.get('actor'), c.req.param('id'), input);
    return c.json({ id: r.id, status: r.status, startsAt: r.startsAt });
  });

  return app;
}
