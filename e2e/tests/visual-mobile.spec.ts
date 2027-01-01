import { expect, test, type Page } from '@playwright/test';
import { login, loginAdmin, MANAGE, STAFF, STUDENT } from './helpers.js';
import { layoutIssues } from './layout.js';

// スマホの幅での見た目（UI-00・UI-04・MB-08 の自動化できる部分）。
// 長い名前・長い経歴・長いレビューを入れた状態で、よく使う画面を開き、
//   横のはみ出し・枠からのはみ出し・重なり・文字の切れ・小さすぎる文字・押せる所の大きさ（44px）・
//   いちばん下まで送ったときに下のタブに隠れないこと・確認画面が画面に収まること
// を確かめる。データを書き換えるので、最後に流す（playwright.config.ts の visual）。
// VISUAL_SHOTS=<フォルダ> を付けると、各画面の全体のスクリーンショットを残す。

const LONG_NAME = '長谷川・ミッチェル・アレクサンドラ 花子';
const ORIGINAL_NAME = '山田 はな太郎';
const VIEWPORTS = [
  { name: 'iPhone SE', width: 375, height: 667 },
  { name: 'iPhone 13', width: 390, height: 844 },
  { name: 'Android 小', width: 360, height: 640 },
];

type Screen = { name: string; path: string; open?: (page: Page) => Promise<void> };
const STUDENT_SCREENS: Screen[] = [
  { name: 's-home', path: '/' },
  { name: 's-book', path: '/book' },
  { name: 's-reservations', path: '/reservations' },
  {
    name: 's-teachers',
    path: '/teachers',
    open: async (page) => {
      await page.locator('button[aria-expanded=false]').first().click();
    },
  },
];
const STAFF_SCREENS: Screen[] = [
  { name: 't-lessons', path: '/' },
  { name: 't-availability', path: '/availability' },
  { name: 't-reviews', path: '/reviews' },
  { name: 't-profile', path: '/profile' },
];
const MANAGE_SCREENS: Screen[] = [
  { name: 'm-dashboard', path: '/' },
  { name: 'm-calendar', path: '/calendar' },
  { name: 'm-students', path: '/students' },
  { name: 'm-school-hours', path: '/school-hours' },
  { name: 'm-settings', path: '/settings' },
  { name: 'm-system', path: '/system' },
];

async function check(page: Page, base: string, screens: Screen[], viewport: string) {
  for (const s of screens) {
    await page.goto(`${base}${s.path}`);
    await page.locator('main h1').first().waitFor();
    await expect(page.locator('.skeleton')).toHaveCount(0);
    if (s.open) await s.open(page);
    expect(await layoutIssues(page), `${viewport} ${s.name}`).toEqual([]);
    if (process.env.VISUAL_SHOTS) {
      // 下のタブを最後に置いて、全体を1枚に撮る
      await page.addStyleTag({ content: '.app{position:relative}.tabbar{position:absolute!important;bottom:0}.toasts{display:none}' });
      await page.screenshot({ path: `${process.env.VISUAL_SHOTS}/${viewport.replace(/\s+/g, '-')}/${s.name}.png`, fullPage: true });
    }
  }
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  // 長い名前・経歴・レビューを入れる
  const page = await browser.newPage();
  await loginAdmin(page);
  await page.evaluate(
    async ([name]) => {
      const list = (await (await fetch('/api/students')).json()) as { id: string; accountEmail: string }[];
      const s = list.find((x) => x.accountEmail === 'parent@example.test')!;
      await fetch(`/api/students/${s.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
      // ほかのテストで回数を使い切っていても、予約の確認画面まで進めるようにする
      const month = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7);
      await fetch(`/api/students/${s.id}/credits`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ month, delta: 2, note: '見た目の確認' }) });
    },
    [LONG_NAME],
  );
  await page.context().clearCookies();
  await login(page, STAFF, 'teacher@example.test');
  await page.evaluate(async () => {
    const p = (await (await fetch('/api/profile')).json()) as { career?: string; message?: string; instruments?: string[] };
    await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ instruments: p.instruments, message: p.message ?? '', career: `${p.career ?? ''}\n${'経歴を長く書いた場合の表示の確認です。'.repeat(12)}` }),
    });
  });
  await page.context().clearCookies();
  await login(page, STUDENT, 'parent@example.test');
  await page.evaluate(async () => {
    const [s] = (await (await fetch('/api/students')).json()) as { id: string }[];
    if (!s) return;
    const [t] = (await (await fetch(`/api/students/${s.id}/teachers`)).json()) as { teacherId: string }[];
    if (!t) return;
    const body = `${'とても丁寧に教えていただきました。'.repeat(18)}https://example.test/a/very/long/url/without/any/break/points/to/check/wrapping`;
    await fetch(`/api/students/${s.id}/reviews`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ teacherId: t.teacherId, body }) });
  });
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await loginAdmin(page);
  await page.evaluate(
    async ([name]) => {
      const list = (await (await fetch('/api/students')).json()) as { id: string; accountEmail: string }[];
      const s = list.find((x) => x.accountEmail === 'parent@example.test')!;
      await fetch(`/api/students/${s.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    },
    [ORIGINAL_NAME],
  );
  await page.close();
});

for (const vp of VIEWPORTS) {
  test.describe(`${vp.name}（${vp.width}px）`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test(`UI-00 / UI-04 / MB-08 生徒の画面は重ならず、はみ出さない（${vp.width}px）`, async ({ page }) => {
      await login(page, STUDENT, 'parent@example.test');
      await check(page, STUDENT, STUDENT_SCREENS, vp.name);
      // 予約の確認画面が画面に収まる
      await page.goto(`${STUDENT}/book`);
      await page.locator('.slot:enabled').first().click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      // 下から出てくる動きが終わってから測る
      await dialog.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1);
      expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
      expect(await layoutIssues(page)).toEqual([]);
    });

    test(`UI-00 / UI-04 / MB-08 講師の画面は重ならず、はみ出さない（${vp.width}px）`, async ({ page }) => {
      await login(page, STAFF, 'teacher@example.test');
      await check(page, STAFF, STAFF_SCREENS, vp.name);
    });

    test(`UI-00 / UI-04 / MB-08 管理の画面は重ならず、はみ出さない（${vp.width}px）`, async ({ page }) => {
      await loginAdmin(page);
      await check(page, MANAGE, MANAGE_SCREENS, vp.name);
      // スマホの引き出しメニュー
      await page.getByRole('button', { name: 'メニューを開く' }).click();
      await expect(page.getByRole('navigation', { name: '管理メニュー' })).toBeVisible();
      expect(await layoutIssues(page)).toEqual([]);
    });
  });
}
