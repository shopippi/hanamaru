import { expect, test } from '@playwright/test';
import { STUDENT, findSlot, login, openChoices } from './helpers.js';

test('ST-06 ログインしていなければログイン画面に移る', async ({ page }) => {
  await page.goto(`${STUDENT}/reservations`);
  await expect(page).toHaveURL(/\/login\?next=%2Freservations/);
  await expect(page.getByRole('heading', { name: '生徒・保護者の方のログイン' })).toBeVisible();
});

test('AU-02 ログインの誤りは共通のメッセージ', async ({ page }) => {
  await page.goto(`${STUDENT}/login`);
  await page.getByLabel('メールアドレス').fill('parent@example.test');
  await page.getByLabel('パスワード').fill('wrong-password');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page.getByRole('alert')).toContainText('メールアドレスまたはパスワードが正しくありません');
});

test('MB-01 / RS-01 / RS-04 / UI-15 トップで状況が分かり、予約してキャンセルできる', async ({ page }) => {
  await login(page, STUDENT, 'parent@example.test');
  const remaining = page.locator('.big-number');
  await expect(remaining).toBeVisible();
  const before = Number((await remaining.innerText()).replace(/\D/g, ''));
  await expect(page.getByText('次の予約')).toBeVisible();
  await expect(page.getByRole('heading', { name: '月謝' })).toBeVisible();

  await page.getByRole('link', { name: '予約する' }).first().click();
  // キャンセルの締切は前日20時。時刻に左右されないよう、3つ目の日（明後日以降）を選ぶ
  await (await findSlot(page, { skipDays: 2 })).slot.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('この内容で予約しますか')).toBeVisible();
  await dialog.getByRole('button', { name: '予約する' }).click();
  // サーバーで確定してから「予約しました」と出す（UI-14）
  await expect(page.getByText('予約しました')).toBeVisible();
  await expect(page).toHaveURL(/\/reservations/);

  await page.getByRole('button', { name: /の予約をキャンセル/ }).first().click();
  await expect(page.getByRole('dialog').getByText(/\d+回 → \d+回|\d+回のまま/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'キャンセルする' }).click();
  await expect(page.getByText(/キャンセルしました/)).toBeVisible();

  await page.getByRole('link', { name: 'ホーム' }).click();
  await expect(remaining).toHaveText(new RegExp(`^あと\\s*${before}\\s*回`));
});

test('TC-05 担当講師のプロフィールを見られる', async ({ page }) => {
  await login(page, STUDENT, 'parent@example.test');
  await page.getByRole('link', { name: '講師' }).click();
  // 名前を押すと、プロフィールが下へ開く（アコーディオン）
  const trigger = page.getByRole('button', { name: /松田 悠義/ });
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('region', { name: '松田 悠義のプロフィール' }).getByText('経歴')).toBeVisible();
});

test('PW-04 電波がないときは案内を出し、予約できない', async ({ page, context }) => {
  await login(page, STUDENT, 'parent@example.test');
  await page.getByRole('link', { name: '予約する' }).first().click();
  await expect(page.locator('.slot').first()).toBeEnabled();
  await context.setOffline(true);
  await expect(page.getByText('オフラインです。電波のある場所で開き直してください')).toBeVisible();
  await expect(page.locator('.slot').first()).toBeDisabled();
  await expect(page.locator('.slot:not([aria-disabled="true"])')).toHaveCount(0);
  // 押せない時刻は、押せる時刻と同じ見た目（塗り）にしない
  await expect(page.locator('.slot').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await context.setOffline(false);
});

test('PW-01 / PW-02 ホーム画面アプリの設定', async ({ request }) => {
  const manifest = await (await request.get(`${STUDENT}/manifest.webmanifest`)).json();
  expect(manifest).toMatchObject({ display: 'standalone', background_color: '#ffffff', start_url: '/', lang: 'ja' });
  for (const icon of manifest.icons) expect((await request.get(`${STUDENT}${icon.src}`)).ok()).toBe(true);
  expect((await request.get(`${STUDENT}/sw.js`)).ok()).toBe(true);
});

test('RS-09 ピアノは予約のときに対面かオンラインを選べる', async ({ page }) => {
  await login(page, STUDENT, 'parent@example.test');
  await page.goto(`${STUDENT}/book`);
  // いつものレッスンは1行にまとめて出し、変えるときだけ選ぶ欄を開く
  await openChoices(page);
  const mode = page.getByRole('group', { name: '受け方' });
  await expect(mode.getByRole('button', { name: '対面（教室）' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.slot').first()).toHaveAttribute('aria-label', /（対面）/);
  await mode.getByRole('button', { name: 'オンライン' }).click();
  await expect(page.getByText('参加用のURLは、講師からご連絡します。')).toBeVisible();
  await expect(page.locator('.slot').first()).toHaveAttribute('aria-label', /（オンライン）/);
});
