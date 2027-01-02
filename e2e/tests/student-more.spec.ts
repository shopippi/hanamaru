import { expect, test } from '@playwright/test';
import { STUDENT, login } from './helpers.js';

test.describe('MB-05 アプリ内ブラウザ', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0' });
  test('Instagram などのアプリ内ブラウザでは Safari・Chrome で開くよう案内する', async ({ page }) => {
    await login(page, STUDENT, 'parent@example.test');
    await expect(page.getByText('SafariまたはChromeで開いてください')).toBeVisible();
  });
});

test('PY-03 / PY-05 / PW-06 入会の支払い後、アプリに戻って回数が付く', async ({ page }, info) => {
  // 入会は1人1回なので、片方の端末だけで流す
  test.skip(info.project.name !== 'iphone', '入会は1回だけ');
  await login(page, STUDENT, 'maruko@example.test');
  await page.getByRole('link', { name: '入会手続きへ進む' }).click();
  // 契約の内容と利用規約に同意するまで、支払いに進めない（PY-04）
  // 足りないところを、その欄の下に出す（押せない理由が分からないボタンにしない）
  await page.getByRole('button', { name: '申し込む', exact: true }).click();
  await expect(page).toHaveURL(/enroll/);
  await expect(page.getByText('契約の内容をお読みのうえ、同意にチェックを入れてください')).toBeVisible();
  await page.getByLabel(/^契約の内容(と利用規約)?に同意します/).check();
  // 金額が変わるので、回数ははじめから選ばれていない
  await expect(page.getByRole('radio', { name: /^4回/ })).not.toBeChecked();
  await page.getByRole('radio', { name: /^4回/ }).check();
  await page.getByRole('button', { name: '申し込む', exact: true }).click();
  // 開発用の決済画面（本番は Stripe の画面）
  await page.getByRole('button', { name: 'テストで支払う' }).click();
  await expect(page).toHaveURL(/checkout=done/);
  await expect(page.locator('.big-number')).toHaveText(/あと\s*4\s*回/);
});

test('TR-01 体験レッスンの申込', async ({ page }) => {
  await page.goto(`${STUDENT}/trial`);
  await page.getByLabel('レッスンを受ける方のお名前').fill('体験 花子');
  await page.getByLabel('メールアドレス').fill('trial-e2e@example.test');
  // 楽器と希望の日時は、決まっていなければ空のままでよい
  await page.getByRole('button', { name: '内容を確かめる' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '申し込む' }).click();
  await expect(page.getByRole('heading', { name: 'お申し込みを受け付けました' })).toBeVisible();
});
