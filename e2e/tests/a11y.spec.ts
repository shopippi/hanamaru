import { expect, test, type Page } from '@playwright/test';
import { a11yIssues } from './a11y.js';
import { MANAGE, STAFF, STUDENT, login, loginAdmin, settleAnimations } from './helpers.js';

// アクセシビリティの自動検査（UI-05・UI-19、WCAG 2.1 AA）。
// axe で主な画面を調べ、重い（serious）・とても重い（critical）違反があれば失敗にする。
// 目で見る確認や、画面の読み上げでの操作の確認の代わりにはならない（docs/verification.md）。

async function violations(page: Page, name: string) {
  // 読み込み中の表示（スケルトン）が消えてから調べる
  await page.locator('[aria-busy="true"]').first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {});
  // 開く動き（フェード・スライド）の途中だと色の重なりを正しく測れないため、動きが終わるのを待つ
  await settleAnimations(page);
  return (await a11yIssues(page)).map((v) => `${name}: ${v}`);
}

test('UI-19 / UI-05 ログインなどの画面に、重いアクセシビリティの違反がない', async ({ page }) => {
  const found: string[] = [];
  for (const [base, path] of [
    [STUDENT, '/login'],
    [STUDENT, '/register'],
    [STUDENT, '/trial'],
    [STUDENT, '/reset-password'],
    [STAFF, '/login'],
    [MANAGE, '/login'],
  ] as const) {
    await page.goto(base + path);
    await page.locator('main h1').first().waitFor();
    found.push(...(await violations(page, base.slice(-4) + path)));
  }
  expect(found).toEqual([]);
});

test('UI-19 / UI-05 生徒の画面に、重いアクセシビリティの違反がない', async ({ page }) => {
  await login(page, STUDENT, 'parent@example.test');
  const found: string[] = [];
  for (const path of ['/', '/book', '/reservations', '/teachers']) {
    await page.goto(STUDENT + path);
    await page.locator('main h1, main .big-number').first().waitFor();
    found.push(...(await violations(page, `student${path}`)));
  }
  // 確認画面（ダイアログ）を開いた状態も
  await page.goto(STUDENT + '/book');
  await page.locator('.slot:enabled').first().click();
  await page.getByRole('dialog').waitFor();
  found.push(...(await violations(page, 'student/book(dialog)')));
  expect(found).toEqual([]);
});

test('UI-19 / UI-05 入会手続きの画面に、重いアクセシビリティの違反がない', async ({ page }) => {
  await login(page, STUDENT, 'maruko@example.test');
  await page.goto(STUDENT + '/enroll');
  await page.locator('main h1').first().waitFor();
  expect(await violations(page, 'student/enroll')).toEqual([]);
});

test('UI-19 / UI-05 講師の画面に、重いアクセシビリティの違反がない', async ({ page }) => {
  await login(page, STAFF, 'teacher@example.test');
  const found: string[] = [];
  for (const path of ['/', '/students', '/availability', '/reviews', '/profile']) {
    await page.goto(STAFF + path);
    await page.locator('main h1').first().waitFor();
    found.push(...(await violations(page, `staff${path}`)));
  }
  expect(found).toEqual([]);
});

test('UI-19 / UI-05 管理の画面に、重いアクセシビリティの違反がない', async ({ page }) => {
  await loginAdmin(page);
  const found: string[] = [];
  for (const path of ['/', '/calendar', '/students', '/teachers', '/payments', '/charges', '/trials', '/pricing', '/school-hours', '/closures', '/settings', '/audit', '/system']) {
    await page.goto(MANAGE + path);
    await page.locator('main h1').first().waitFor();
    found.push(...(await violations(page, `manage${path}`)));
  }
  // スマホのメニュー（引き出し）を開いた状態も
  const menu = page.getByRole('button', { name: 'メニューを開く' });
  if (await menu.isVisible()) {
    await menu.click();
    found.push(...(await violations(page, 'manage(drawer)')));
  }
  expect(found).toEqual([]);
});
