import { expect, test, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { API, login, loginAdmin, MANAGE, settleAnimations, STAFF, STUDENT } from './helpers.js';
import { a11yIssues } from './a11y.js';
import { layoutIssues, scaleText, unscaledText } from './layout.js';

// MB-09 文字を大きくした端末、LINE や Instagram などのアプリ内ブラウザ、小さい画面、キーボードが出たときでも崩れない。
// 条件の一覧は docs/quality-matrix.md。1か月通っている教室の見本データ（POST /dev/demo）で、
// 3つの画面のすべてのページと、開いた状態（確認画面・入力欄・明細）を測り、問題が1つもないことを確かめる。
// STRESS_SHOTS=<フォルダ> で画像を残す。STRESS_ONLY=<正規表現> で画面を絞る。

const NOW = '2027-01-20T12:00:00+09:00';

type Who = 'none' | 'parent' | 'siblings' | 'maruko' | 'teacher' | 'admin';
type Case = { name: string; width: number; height: number; text?: number; root?: number };
/** open: 測る前の操作。mock: API の応答の書き換え（データの条件） */
type Screen = [name: string, base: string, path: string, who: Who, open?: (page: Page) => Promise<unknown>, mock?: (page: Page) => Promise<unknown>];
const CASES: Case[] = [
  { name: '幅320px', width: 320, height: 568 },
  { name: '文字130%（アプリ内ブラウザ）', width: 360, height: 540, text: 1.3 },
  { name: '文字200%', width: 390, height: 844, text: 2 },
  { name: '文字200%（iPhone のホーム画面アプリ）', width: 390, height: 844, root: 2 },
  { name: '文字85%', width: 390, height: 844, root: 0.85 },
  { name: 'LINE の中（高さ560px）', width: 390, height: 560 },
  { name: 'キーボードが出ている（高さ350px）', width: 390, height: 350 },
  { name: '横向き', width: 844, height: 390 },
  { name: 'タブレット', width: 768, height: 1024 },
  { name: 'パソコンで文字200%', width: 1280, height: 800, root: 2 },
  { name: '大きいパソコン', width: 1920, height: 1080 },
] as const;

const click =
  (role: 'button' | 'link', name: string | RegExp, nth = 0) =>
  (p: Page) =>
    p.getByRole(role, { name }).nth(nth).click();
const student = async (p: Page) => {
  await click('link', '山田 はな太郎')(p);
  await p.getByRole('heading', { name: '回数' }).waitFor();
};

/** 選択欄の「山田 はな太郎（保護者 …）」 */
const studentOption = async (p: Page) => (await p.getByLabel('生徒', { exact: true }).getByRole('option', { name: /^山田 はな太郎/ }).getAttribute('value'))!;

const SCREENS: Screen[] = [
  ['生徒 ログイン', STUDENT, '/login', 'none'],
  ['生徒 再設定', STUDENT, '/reset-password', 'none'],
  ['生徒 体験', STUDENT, '/trial', 'none'],
  ['生徒 ホーム', STUDENT, '/', 'parent'],
  ['生徒 ホーム（3人）', STUDENT, '/', 'siblings'],
  ['生徒 ホーム（入会前）', STUDENT, '/', 'maruko'],
  ['生徒 入会', STUDENT, '/enroll', 'maruko'],
  ['生徒 予約する', STUDENT, '/book', 'parent'],
  ['生徒 予約の確認', STUDENT, '/book', 'parent', (p) => p.locator('.slot:enabled').nth(3).click()],
  ['生徒 予約一覧', STUDENT, '/reservations', 'parent', (p) => p.locator('summary').first().click()],
  ['生徒 キャンセル', STUDENT, '/reservations', 'parent', click('button', /の予約をキャンセル/)],
  ['生徒 日時の変更', STUDENT, '/reservations', 'parent', click('link', '日時を変更')],
  ['生徒 期限切れのリンク', STUDENT, '/invite?token=expired', 'none', (p) => p.getByText('有効期限が切れたか').waitFor()],
  ['生徒 講師', STUDENT, '/teachers', 'parent', (p) => p.locator('button[aria-expanded=false]').first().click()],
  ['講師 予約', STAFF, '/', 'teacher'],
  ['講師 生徒', STAFF, '/students', 'teacher'],
  ['講師 生徒の詳細', STAFF, '/students', 'teacher', (p) => p.locator('main a[href^="/students/"]').first().click()],
  ['講師 記録', STAFF, '/', 'teacher', (p) => p.locator('a[href*="/record"]').first().click()],
  ['講師 空き時間', STAFF, '/availability', 'teacher', (p) => p.locator('.cal-day:enabled').nth(3).click()],
  ['講師 毎週の基本', STAFF, '/availability', 'teacher', click('button', /^毎週/)],
  ['講師 毎週の基本を直す', STAFF, '/availability', 'teacher', async (p) => (await click('button', /^毎週/)(p), await click('button', '月曜日の時間を編集する')(p))],
  ['講師 レビュー', STAFF, '/reviews', 'teacher'],
  ['講師 プロフィール', STAFF, '/profile', 'teacher'],
  ['管理 ホーム', MANAGE, '/', 'admin'],
  ['管理 メニュー', MANAGE, '/', 'admin', async (p) => ((await p.getByRole('button', { name: 'メニューを開く' }).isVisible()) ? click('button', 'メニューを開く')(p) : undefined)],
  ['管理 予約', MANAGE, '/calendar', 'admin'],
  ['管理 代理予約', MANAGE, '/calendar', 'admin', click('button', '代理予約')],
  ['管理 繰り返し予約', MANAGE, '/calendar', 'admin', click('button', '繰り返し予約')],
  ['管理 代理予約の確認', MANAGE, '/calendar', 'admin', async (p) => {
    await click('button', '代理予約')(p);
    await p.getByLabel('生徒', { exact: true }).selectOption(await studentOption(p));
    await p.getByLabel('担当講師').selectOption({ index: 1 });
    await p.getByLabel('日付').fill('2027-01-26');
    await p.locator('.slot-buttons button').first().click();
  }],
  ['管理 繰り返し予約の確認', MANAGE, '/calendar', 'admin', async (p) => {
    await click('button', '繰り返し予約')(p);
    await p.getByLabel('生徒', { exact: true }).selectOption(await studentOption(p));
    await p.getByLabel('担当講師').selectOption({ index: 1 });
    await p.getByLabel('レッスンの種類').selectOption({ label: 'ポピュラーピアノ（対面）60分' });
    await p.getByLabel('最初の日').fill('2027-01-28');
    await p.getByRole('button', { name: '15:00', exact: true }).click();
    await p.getByRole('button', { name: '内容を確かめる' }).click();
    await p.getByRole('dialog').waitFor();
  }],
  ['管理 予約の取り消し', MANAGE, '/calendar', 'admin', async (p) => {
    // 広い画面では週の表から選ぶ
    await p.locator('.wg-item, .res-row').first().waitFor();
    if (await p.locator('.wg-item').count()) await p.locator('.wg-item').last().click();
    await click('button', '取り消す')(p);
  }],
  ['管理 予約の日時の変更', MANAGE, '/calendar?date=2027-01-25', 'admin', async (p) => {
    await p.locator('.wg-item, .res-row').first().waitFor();
    if (await p.locator('.wg-item').count()) await p.locator('.wg-item').first().click();
    await click('button', /日時を変更する/)(p);
    await p.locator('.slot-buttons button:enabled').first().click();
    await p.getByRole('dialog').waitFor();
  }],
  ['管理 生徒', MANAGE, '/students', 'admin'],
  ['管理 生徒の登録', MANAGE, '/students', 'admin', async (p) => (await click('button', '生徒を登録')(p), await click('button', /^登録して招待/)(p))],
  ['管理 CSV', MANAGE, '/students', 'admin', click('button', 'CSVで登録')],
  ['管理 生徒の詳細', MANAGE, '/students', 'admin', async (p) => (await student(p), await p.locator('summary').first().click())],
  ['管理 基本情報の編集', MANAGE, '/students', 'admin', async (p) => (await student(p), await click('button', '基本情報を編集する')(p))],
  ['管理 回数の調整', MANAGE, '/students', 'admin', async (p) => (await student(p), await click('button', '回数を調整する')(p))],
  ['管理 備考の編集', MANAGE, '/students', 'admin', async (p) => (await student(p), await click('button', '備考を編集する')(p))],
  ['管理 ログイン用のメールアドレスの変更', MANAGE, '/students', 'admin', async (p) => (await student(p), await click('button', 'ログイン用のメールアドレスを変更する')(p))],
  ['管理 休会の確認', MANAGE, '/students', 'admin', async (p) => (await student(p), await click('button', '状態を変更する')(p), await p.getByLabel('新しい状態').selectOption('suspended'))],
  ['管理 コース変更の確認', MANAGE, '/students', 'admin', async (p) => (await student(p), await click('button', '基本情報を編集する')(p), await p.getByLabel('月額コース').selectOption({ index: 1 }), await p.getByLabel('支払い方法').selectOption('cash'), await p.getByRole('button', { name: '保存する', exact: true }).click())],
  ['管理 生徒の現金の記録', MANAGE, '/students', 'admin', async (p) => (await student(p), await click('button', '現金の入金を記録する')(p))],
  ['管理 承認待ち', MANAGE, '/students?pending=1', 'admin', (p) => p.locator('tbody a').first().click()],
  ['管理 入金', MANAGE, '/payments', 'admin', (p) => p.locator('summary').click()],
  ['管理 現金の記録', MANAGE, '/payments', 'admin', click('button', '現金の入金を記録')],
  ['管理 単発の請求', MANAGE, '/charges', 'admin', (p) => p.locator('.disclosure').first().click()],
  ['管理 請求を作る', MANAGE, '/charges', 'admin', click('button', '請求を作る')],
  ['管理 料金', MANAGE, '/pricing', 'admin'],
  ['管理 入会セットの追加', MANAGE, '/pricing', 'admin', click('button', '入会セットを追加')],
  ['管理 月額コースの編集', MANAGE, '/pricing', 'admin', async (p) => (await click('button', /コースを編集する/)(p), await p.getByRole('dialog').getByText('非表示にする').click())],
  ['管理 料金の改定', MANAGE, '/pricing', 'admin', async (p) => (await click('button', /改定/)(p), await p.getByRole('dialog').getByText('今の生徒にも').click())],
  ['管理 体験', MANAGE, '/trials', 'admin', click('button', '日時を決める')],
  ['管理 体験の日時の変更', MANAGE, '/trials', 'admin', async (p) => {
    await click('button', /の体験の日時を変更する/)(p);
    if (!(await p.getByLabel('講師', { exact: true }).inputValue())) await p.getByLabel('講師', { exact: true }).selectOption({ index: 1 });
    await p.getByLabel('日付').fill('2027-01-26');
    const other = p.getByRole('button', { name: /体験専用でない時間も見る/ });
    await other.or(p.locator('.slot-buttons button').first()).first().waitFor();
    if (await other.count()) await other.click();
    await p.locator('.slot-buttons button').first().click();
  }],
  ['管理 受付日', MANAGE, '/school-hours', 'admin', (p) => p.locator('.cal-day:enabled').nth(3).click()],
  ['管理 休講', MANAGE, '/closures', 'admin', (p) => p.getByLabel('終日').uncheck()],
  ['管理 休講の確認', MANAGE, '/closures', 'admin', async (p) => (await p.getByLabel('日付').fill('2027-01-25'), await p.getByRole('main').getByRole('button', { name: '休講にする' }).first().click(), await p.getByText('予約が取り消されます').waitFor())],
  ['管理 設定', MANAGE, '/settings', 'admin', async (p) => (await p.locator('summary').click(), await p.getByLabel('予約の締切').fill('12'))],
  ['管理 操作記録', MANAGE, '/audit', 'admin'],
  ['管理 システム', MANAGE, '/system', 'admin', (p) => p.locator('summary').click()],
  ['管理 講師', MANAGE, '/teachers', 'admin', click('button', '講師を登録')],
  ['管理 講師の詳細', MANAGE, '/teachers', 'admin', async (p) => (await p.locator('main .list-title').first().click(), await p.getByLabel('担当の楽器').waitFor())],
];

/** API の応答の一部を書き換える */
const patch =
  (url: RegExp, change: (json: any) => unknown) =>
  (p: Page) =>
    p.route(url, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const res = await route.fetch();
      const json = await res.json();
      await route.fulfill({ response: res, json: change(json) ?? json });
    });
const HOME = /\/api\/students\/[^/]+\/home$/;
const home = (change: Record<string, unknown>) => patch(HOME, (h) => ({ ...h, ...change }));
const LONG = '長谷川・ミッチェル・アレクサンドラ 花子';
const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
const sees = (text: string | RegExp) => (p: Page) => p.getByText(text).first().waitFor();
const lessons = (n: number, mark: string) => many(n, (i) => ({ id: `l${i}`, startsAt: `2027-01-${String(i + 1).padStart(2, '0')}T16:00:00+09:00`, mark }));

// データの条件（docs/quality-matrix.md の「データ」「日付」「支払い」「生徒の状態」）。応答を書き換えるので、DB は変わらない
const DATA: Screen[] = [
  // 数秒で消える知らせと、その中の「元に戻す」（RS-05）。記録は送らず、返事だけを差し替える
  ['管理 出欠の知らせ', MANAGE, '/calendar', 'admin', async (p) => {
    await p.locator('.wg-item, .res-row, .day').first().waitFor();
    await p.getByRole('button', { name: /^出欠が未入力の予約/ }).click();
    await p.getByRole('button', { name: '出席', exact: true }).first().click();
    await p.locator('.toast').getByRole('button', { name: '元に戻す' }).waitFor();
  }, (p) => p.route(/\/reservations\/[^/]+\/attendance$/, (r) => r.fulfill({ json: {} }))],
  ['残り0回', STUDENT, '/', 'parent', sees('1月分は使い切りました'), home({ remaining: 0, lessons: lessons(4, 'attended'), creditBlocker: '今月の回数を使い切りました', nextMonth: { month: '2027-02', remaining: 0 } })],
  ['残り0回の予約', STUDENT, '/book', 'parent', sees('今月の回数を使い切りました'), home({ creditBlocker: '今月の回数を使い切りました' })],
  ['今月は0回・来月は4回', STUDENT, '/', 'parent', sees('2月分を予約する'), home({ remaining: 0, lessons: lessons(4, 'attended'), creditBlocker: null, nextMonth: { month: '2027-02', remaining: 4, opensOn: null } })],
  ['残り1回', STUDENT, '/', 'parent', undefined, home({ remaining: 1, lessons: lessons(3, 'booked') })],
  ['残り14回・繰り越しあり', STUDENT, '/', 'parent', sees('うち4回は先月からの分'), home({ remaining: 14, carried: 4, lessons: lessons(9, 'attended') })],
  ['欠席とキャンセル', STUDENT, '/', 'parent', undefined, home({ lessons: [...lessons(2, 'absent'), ...lessons(2, 'late_cancel').map((l) => ({ ...l, id: `x${l.id}` })), { id: 'p', startsAt: '2027-01-25T16:00:00+09:00', mark: 'pending' }] })],
  ['未払い', STUDENT, '/', 'parent', sees('未払い'), home({ payment: 'unpaid', cardPaymentDue: true, autopay: false })],
  ['未払いで予約できない', STUDENT, '/', 'parent', sees(/確認できるまで、新しい予約はできません/), home({ payment: 'unpaid', blocker: 'お支払いが確認できていないため予約できません。教室にご連絡ください' })],
  ['決済失敗', STUDENT, '/', 'parent', sees('カードを変更する'), home({ payment: 'failed', invoicePayable: false })],
  ['決済失敗・すぐに払える', STUDENT, '/', 'parent', sees(/今すぐ払う/), home({ payment: 'failed', invoicePayable: true, paymentAmount: 20000, paymentDueBy: '2027-01-27' })],
  ['入会の支払いが済んだか分からない', STUDENT, '/', 'maruko', sees('お支払いはお済みですか'), home({ payment: 'confirming' })],
  ['カード未登録', STUDENT, '/', 'parent', sees('カードの登録をお願いします'), home({ payment: 'unpaid', needsCard: true })],
  ['支払いの確認中', STUDENT, '/?checkout=done', 'parent', sees('お支払いを確認しています'), home({ payment: 'confirming' })],
  ['休会中', STUDENT, '/', 'parent', undefined, home({ blocker: '休会中のため予約できません。再開をご希望の方は教室にご連絡ください', student: { id: 'x', name: LONG, status: 'suspended', scheduledStatus: null, scheduledStatusAt: null }, course: null, remaining: 0, lessons: [] })],
  ['退会の予定', STUDENT, '/', 'parent', sees(/から退会となります/), patch(HOME, (h) => ({ ...h, student: { ...h.student, scheduledStatus: 'withdrawn', scheduledStatusAt: '2027-02-01T00:00:00+09:00' } }))],
  ['翌年の予約', STUDENT, '/', 'parent', sees(/2028年1月5日/), patch(HOME, (h) => ({ ...h, nextReservation: { ...h.nextReservation, startsAt: '2028-01-05T16:00:00+09:00', endsAt: '2028-01-05T17:00:00+09:00', status: 'pending' } }))],
  ['きょうだい5人', STUDENT, '/', 'parent', undefined, patch(/\/api\/students$/, (l) => [...l, ...many(4, (i) => ({ id: `s${i}`, name: i ? `山田 ${'二三四'[i - 1]}郎` : LONG, status: 'active' }))])],
  ['講師6人の予約', STUDENT, '/book', 'parent', click('button', 'ほかの講師・レッスンを選ぶ'), patch(/\/api\/.*teachers$/, (l) => [...l, ...many(5, (i) => ({ ...l[0], teacherId: `t${i}`, name: i ? `見本 講師${i}` : LONG }))])],
  ['講師6人', STUDENT, '/teachers', 'parent', (p) => p.locator('button[aria-expanded=false]').nth(2).click(), patch(/\/api\/.*teachers$/, (l) => [...l, ...many(5, (i) => ({ ...l[0], teacherId: `t${i}`, name: i ? `見本 講師${i}` : LONG, instruments: many(8, () => 'アコースティックギター'), career: '経歴が長い場合の確認です。'.repeat(40), message: '🎹🎸 ＡＢＣ１２３ '.repeat(12) }))])],
  ['予約が1件もない', STUDENT, '/reservations', 'parent', sees('これからの予約はありません'), patch(/\/api\/.*reservations$/, () => [])],
  ['レビュー50件', STAFF, '/reviews', 'teacher', undefined, patch(/\/api\/.*reviews$/, () => ({ unread: 25, reviews: many(50, (i) => ({ id: `r${i}`, authorName: i % 5 ? '佐藤 結衣' : LONG, body: i % 3 ? '楽しかったです😊' : `${'とても丁寧に教えていただきました。'.repeat(12)}https://example.test/a/very/long/url/without/any/break/points`, createdAt: '2026-12-30T10:00:00+09:00', edited: i % 4 === 0, checked: i % 2 === 0 })) }))],
  ['生徒200人', MANAGE, '/students', 'admin', undefined, patch(/\/api\/students\?/, (l) => many(200, (i) => ({ ...l[i % l.length], id: `s${i}`, name: i % 7 ? l[i % l.length].name : LONG, guardianName: i % 7 ? l[i % l.length].guardianName : LONG })))],
  ['入金200件', MANAGE, '/payments', 'admin', undefined, patch(/\/api\/payments\?/, (l) => many(200, (i) => ({ ...l[i % l.length], id: `p${i}`, studentName: i % 7 ? l[i % l.length].studentName : LONG })))],
  ['取り消しの多い週', MANAGE, '/calendar', 'admin', (p) => p.locator('.gone-row').first().waitFor(), patch(/\/api\/reservations\?/, (l) => l.map((r: any, i: number) => (i % 2 ? r : { ...r, status: 'cancelled', studentName: i % 4 ? r.studentName : LONG, cancelKind: ['student_late', 'school', 'teacher', 'admin'][(i / 2) % 4] })))],
  ['今日の取り消し', MANAGE, '/', 'admin', (p) => p.locator('.res-row.cancelled').first().waitFor(), patch(/\/api\/dashboard/, (d) => ({ ...d, reservations: { ...d.reservations, cancelledToday: d.reservations.today.map((r: any, i: number) => ({ ...r, id: `g${i}`, studentName: i ? r.studentName : LONG, cancelKind: ['student_late', 'admin', 'student'][i % 3], cancelledByAdmin: i === 0 })) } }))],
  ['夏休みの休講', MANAGE, '/closures', 'admin', async (p) => (await p.getByText('8月10日〜16日').waitFor(), await p.getByText(/過去の休講/).click()), patch(/\/api\/closures$/, () => [...many(7, (i) => ({ id: `c${i}`, date: `2027-08-${10 + i}`, startTime: null, endTime: null, reason: '夏休み' })), ...many(3, (i) => ({ id: `d${i}`, date: `2026-12-${29 + i}`, startTime: null, endTime: null, reason: '年末年始のお休みのため。教室の設備の点検も行います' })), { id: 'e', date: '2027-01-30', startTime: '13:00', endTime: '15:00', reason: '' }])],
  ['料金改定の予定', MANAGE, '/pricing', 'admin', click('button', /改定の予定を取りやめる/), patch(/\/api\/courses$/, (l) => l.map((c: any, i: number) => ({ ...c, active: i !== 1, plannedChange: i === 0 ? { effectiveMonth: '2027-04', amount: 7000 } : null })))],
  ['何もないダッシュボード', MANAGE, '/', 'admin', sees('対応が必要なことはありません'), patch(/\/api\/dashboard/, (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, Array.isArray(v) ? [] : v && typeof v === 'object' && k !== 'teacherStats' ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, typeof b === 'number' ? 0 : Array.isArray(b) ? [] : b])) : v])))],
];
const DATA_CASES: Case[] = [
  { name: '幅320px', width: 320, height: 568 },
  { name: '文字200%', width: 390, height: 844, text: 2 },
  { name: 'パソコン', width: 1280, height: 800 },
];

const states = new Map<Who, Awaited<ReturnType<BrowserContext['storageState']>>>();

async function signIn(browser: Browser, who: Exclude<Who, 'none'>) {
  const page = await browser.newPage();
  if (who === 'admin') await loginAdmin(page);
  else await login(page, who === 'teacher' ? STAFF : STUDENT, `${who}@example.test`);
  states.set(who, await page.context().storageState());
  await page.close();
}

test.beforeAll(async ({ browser }) => {
  await fetch(`${API}/dev/reset`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ at: NOW }) });
  await fetch(`${API}/dev/demo`, { method: 'POST' });
  for (const who of ['parent', 'siblings', 'maruko', 'teacher', 'admin'] as const) await signIn(browser, who);
});
test.afterAll(async () => {
  await fetch(`${API}/dev/reset`, { method: 'POST' });
});

/** 画面を4つずつ並べて開き、崩れをすべて集める */
async function measure(browser: Browser, c: Case, screens: Screen[], check: (page: Page) => Promise<string[]> = layoutIssues) {
  const problems: string[] = [];
  const queue = screens.filter((s) => !process.env.STRESS_ONLY || new RegExp(process.env.STRESS_ONLY).test(s[0]));
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const [name, base, path, who, open, mock] = s;
      const context = await browser.newContext({
        viewport: { width: c.width, height: c.height },
        locale: 'ja-JP',
        timezoneId: 'Asia/Tokyo',
        hasTouch: true,
        // 応答を書き換えられるように、Service Worker を通さない
        serviceWorkers: 'block',
        ...(who === 'none' ? {} : { storageState: states.get(who)! }),
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      page.on('pageerror', (e) => problems.push(`${name}: エラー ${e.message}`));
      try {
        await page.clock.install({ time: new Date(NOW) });
        if (mock) await mock(page);
        await page.goto(`${base}${path}`);
        await page.locator('h1').first().waitFor({ state: 'attached' });
        await expect(page.locator('.skeleton')).toHaveCount(0);
        if (open) await open(page);
        await expect(page.locator('.skeleton')).toHaveCount(0);
        // 遅れて出る文字まで出そろってから拡大する
        await page.clock.runFor(600);
        await settleAnimations(page);
        if (c.text) await scaleText(page, 'text', c.text);
        if (c.root) await scaleText(page, 'root', c.root);
        await page.clock.runFor(600);
        await settleAnimations(page);
        if (c.text) for (const issue of await unscaledText(page)) problems.push(`${name}: ${issue}`);
        for (const issue of await check(page)) problems.push(`${name}: ${issue}`);
        if (process.env.STRESS_SHOTS) await page.screenshot({ path: `${process.env.STRESS_SHOTS}/${c.name}/${name}.png`, fullPage: !!process.env.STRESS_FULL });
      } catch (e) {
        problems.push(`${name}: 開けない ${String(e).split('\n')[0]}`);
      }
      await context.close();
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return problems;
}

for (const c of CASES) {
  test(`MB-09 ${c.name}でも、どの画面も崩れない`, async ({ browser }) => {
    test.setTimeout(240_000);
    expect(await measure(browser, c, SCREENS)).toEqual([]);
  });
}

for (const c of DATA_CASES) {
  test(`MB-09 / UI-12 データが極端でも、どの画面も崩れない（${c.name}）`, async ({ browser }) => {
    test.setTimeout(240_000);
    expect(await measure(browser, { ...c, name: `データ ${c.name}` }, DATA)).toEqual([]);
  });
}

// 読み上げ・色の差・題名は、確認画面や入力欄を開いた状態でも調べる（a11y.spec.ts は、開いたばかりの主な画面だけを見る）
for (const c of [{ name: 'スマホ', width: 390, height: 844 }, { name: 'パソコン', width: 1280, height: 800 }]) {
  test(`UI-04 / MB-09 どの画面も、開いた状態まで読み上げで使える（${c.name}）`, async ({ browser }) => {
    test.setTimeout(400_000);
    const check = async (page: Page) => {
      const issues = await a11yIssues(page);
      // 画面の名前が、タブの題名と見出しの両方にある
      const { title, h1 } = await page.evaluate(() => ({ title: document.title, h1: document.querySelectorAll('h1').length }));
      if (!/^.+｜はなまる音楽教室/.test(title)) issues.push(`題名に画面の名前がない「${title}」`);
      if (h1 !== 1) issues.push(`大見出しが${h1}個ある`);
      return issues;
    };
    expect(await measure(browser, { ...c, name: `読み上げ ${c.name}` }, [...SCREENS, ...DATA], check)).toEqual([]);
  });
}

test('UI-18 海外の時差の端末でも、日本時間で同じ内容を出す', async ({ browser }) => {
  const read = async (timezoneId: string) => {
    const context = await browser.newContext({ timezoneId, locale: 'ja-JP', storageState: states.get('parent')! });
    const page = await context.newPage();
    await page.clock.install({ time: new Date(NOW) });
    const texts: string[] = [];
    for (const path of ['/', '/book', '/reservations']) {
      await page.goto(`${STUDENT}${path}`);
      await page.locator('.big-number, .timetable, .days').first().waitFor();
      await expect(page.locator('.skeleton')).toHaveCount(0);
      texts.push(await page.locator('main').innerText());
    }
    texts.push(...(await page.locator('main button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label') ?? ''))));
    await context.close();
    return texts;
  };
  const tokyo = await read('Asia/Tokyo');
  expect(tokyo[0]).toContain('1月23日（土）');
  for (const zone of ['America/Los_Angeles', 'Pacific/Auckland']) expect(await read(zone), zone).toEqual(tokyo);
});

test('UI-13 予約したあとに戻る・再読み込みをしても、予約は1件のまま', async ({ browser }) => {
  const context = await browser.newContext({ storageState: states.get('parent')!, locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  const page = await context.newPage();
  await page.clock.install({ time: new Date(NOW) });
  const count = async () => {
    await page.goto(`${STUDENT}/reservations`);
    await page.locator('ul.days').waitFor();
    return page.locator('ul.days > li').count();
  };
  const before = await count();
  await page.goto(`${STUDENT}/book`);
  await page.locator('.slot:enabled').first().click();
  await page.getByRole('dialog').getByRole('button', { name: '予約する' }).click();
  await expect(page).toHaveURL(/\/reservations/);
  await page.goBack();
  // 確認画面は開いたまま残らない
  await page.locator('.timetable').waitFor();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await page.goForward().catch(() => {});
  expect(await count()).toBe(before + 1);
  await context.close();
});

// きょうだいの取り違え（ST-04）。見本データの3人の家庭を使うので、データを入れ直しているこのファイルに置く
test('ST-04 ?student= の付いたリンクを開くと、その子の画面になる。知らない生徒の番号は無視する', async ({ browser }) => {
  const c = await browser.newContext({ storageState: states.get('siblings'), viewport: { width: 390, height: 844 } });
  const page = await c.newPage();
  await page.clock.install({ time: new Date(NOW) });
  await page.goto(STUDENT);
  const kids: { id: string; name: string }[] = await page.evaluate(async () => (await fetch('/api/students')).json());
  expect(kids.length).toBeGreaterThan(1);
  const target = kids.at(-1)!;
  await page.goto(`${STUDENT}/?student=${target.id}`);
  const current = page.getByRole('group', { name: 'お子さまの切り替え' }).locator('[aria-pressed=true]');
  await expect(current).toHaveText(target.name);
  await page.goto(`${STUDENT}/?student=00000000-0000-4000-8000-000000000000`);
  await page.locator('.big-number').waitFor();
  await expect(current).toHaveCount(1);
  await c.close();
});

// --- 読み込めないとき・ほかの人の操作と重なったとき ---------------------------------------------

async function openAs(browser: Browser, who: Exclude<Who, 'none'>) {
  const c = await browser.newContext({ storageState: states.get(who)!, viewport: { width: 390, height: 844 }, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', serviceWorkers: 'block' });
  const page = await c.newPage();
  await page.clock.install({ time: new Date(NOW) });
  return page;
}

for (const [name, answer] of [
  ['電波がない', (r: Route) => r.abort('internetdisconnected')],
  ['サーバーがエラーを返す', (r: Route) => r.fulfill({ status: 500, json: { error: 'エラーが発生しました', code: 'internal' } })],
] as const) {
  test(`PW-04 / UI-11 ${name}ときに開いても、帯とタブと「再読み込み」が出る`, async ({ browser }) => {
    const page = await openAs(browser, 'parent');
    await page.route(/\/api\//, answer);
    await page.goto(STUDENT);
    await expect(page.getByRole('navigation', { name: 'メインメニュー' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible();
    await expect(page.getByRole('button', { name: '再読み込み' })).toBeVisible();
    // つながったら、そのまま続けられる
    await page.unroute(/\/api\//);
    await page.getByRole('button', { name: '再読み込み' }).click();
    await expect(page.locator('.big-number')).toBeVisible();
    await page.context().close();
  });
}

test('MB-01 裏に回していたアプリに戻ると、残り回数を読み直す', async ({ browser }) => {
  const page = await openAs(browser, 'parent');
  let remaining = 3;
  await home({ remaining: 3 })(page);
  await page.goto(STUDENT);
  await expect(page.locator('.big-number')).toContainText('3');
  await page.unroute(HOME);
  await patch(HOME, (h) => ({ ...h, remaining }))(page);
  remaining = 1;
  const back = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await back(); // すぐ戻ったときは読み直さない
  await expect(page.locator('.big-number')).toContainText('3');
  await page.clock.fastForward(61_000);
  await back();
  await expect(page.locator('.big-number')).toContainText('1');
  await page.context().close();
});

test('TR-02 選んだ体験の日時が先に埋まっても、別の日時に置き換わらない', async ({ page }) => {
  const slot = (h: number) => ({ teacherId: '00000000-0000-4000-8000-000000000001', teacherName: '松田 悠義', lessonTypeId: '00000000-0000-4000-8000-000000000002', lessonTypeName: '体験 30分', startsAt: `2027-01-25T${h}:00:00+09:00`, endsAt: `2027-01-25T${h}:30:00+09:00` });
  let open = [slot(15), slot(16), slot(17)];
  await page.route(/\/api\/trial\/slots/, (r) => r.fulfill({ json: open }));
  await page.route(/\/api\/trial\/reservations/, (r) => {
    open = [slot(16), slot(17)];
    return r.fulfill({ status: 409, json: { error: 'この時間は、先にほかの予約が入りました。ほかの時間を選んでください', code: 'rule' } });
  });
  await page.goto(`${STUDENT}/trial`);
  await page.getByLabel('レッスンを受ける方のお名前').fill('体験 花子');
  await page.getByLabel('メールアドレス').fill('trial-key@example.test');
  const group = page.getByRole('group', { name: '日時' });
  await group.getByRole('radio', { name: /15:00/ }).check();
  await page.getByRole('button', { name: '内容を確かめる' }).click();
  await expect(page.getByRole('dialog')).toContainText('15:00');
  await page.getByRole('dialog').getByRole('button', { name: '予約する' }).click();
  // 理由は日時の欄に出て、何も選ばれていない状態に戻る（となりの日時を選んだことにしない）
  await expect(page.locator('#slot-error')).toContainText('先にほかの予約が入りました');
  await expect(group.getByRole('radio', { name: /15:00/ })).toHaveCount(0);
  await expect(group.locator('input:checked')).toHaveCount(0);
  await expect(page.getByLabel('レッスンを受ける方のお名前')).toHaveValue('体験 花子');
});

test('AV-07 / UI-16 空き時間を書きかけたまま別の日を押すと、消える前に確かめる', async ({ browser }) => {
  const page = await openAs(browser, 'teacher');
  await page.goto(`${STAFF}/availability`);
  const days = page.locator('.cal-day:enabled');
  await days.nth(2).click();
  await page.getByRole('button', { name: '時間帯を足す' }).click();
  const rows = page.locator('.window-row');
  const n = await rows.count();
  await days.nth(4).click();
  await page.getByRole('button', { name: '入力に戻る' }).click();
  await expect(days.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(n);
  await days.nth(4).click();
  await page.getByRole('button', { name: '保存せずに進む' }).click();
  await expect(days.nth(4)).toHaveAttribute('aria-pressed', 'true');
  await page.context().close();
});
