import { expect, test } from '@playwright/test';
import { API, MANAGE, STAFF, adminNav, login, loginAdmin, mails } from './helpers.js';

test('AU-01 講師のアカウントは管理画面に入れない', async ({ page }) => {
  await login(page, MANAGE, 'teacher@example.test');
  await expect(page.getByRole('alert')).toContainText('正しくありません');
});

test('SR-06 講師には住所が表示されず、講師用備考を書ける', async ({ page }) => {
  await login(page, STAFF, 'teacher@example.test');
  await expect(page.getByRole('heading', { name: '担当レッスン' })).toBeVisible();
  await page.getByRole('navigation').getByRole('link', { name: '担当生徒', exact: true }).click();
  await page.getByRole('link', { name: '山田 はな太郎' }).click();
  await expect(page.getByLabel('講師用備考')).toHaveValue(/左手/);
  await expect(page.getByText('千代田区')).toHaveCount(0);
});

test('AV-01 講師の空き時間の画面', async ({ page }) => {
  await login(page, STAFF, 'teacher@example.test');
  await page.getByRole('navigation').getByRole('link', { name: '空き時間', exact: true }).click();
  // カレンダーで日ごとに決め（AV-07）、毎週の基本も持てる
  await expect(page.locator('.cal-title')).toBeVisible();
  await page.getByRole('button', { name: '毎週の基本' }).click();
  await expect(page.getByRole('heading', { name: '毎週の基本の空き時間' })).toBeVisible();
  // ふだんは読むだけ。直したい曜日だけを開く
  await expect(page.getByLabel(/の開始$/)).toHaveCount(0);
  await page.getByRole('button', { name: '月曜日の時間を編集する' }).click();
  await expect(page.getByRole('button', { name: '保存する' })).toBeDisabled();
});

test('AU-06 / DB-01 管理者は二段階認証のあとダッシュボードを見られる', async ({ page }) => {
  await loginAdmin(page);
  await expect(page.getByText('生徒の人数')).toBeVisible();
  await page.getByRole('link', { name: /在籍中/ }).click();
  await expect(page).toHaveURL(/status=active/);
  await expect(page.getByRole('link', { name: '山田 はな太郎' })).toBeVisible();
});

test('3.8 設定を変えて保存できる', async ({ page }) => {
  await loginAdmin(page);
  await adminNav(page, '設定');
  const box = page.getByLabel('予約は、管理者が承認してから確定する');
  const was = await box.isChecked();
  await box.setChecked(!was);
  await page.getByRole('button', { name: '保存する' }).click();
  await expect(page.getByText('設定を保存しました')).toBeVisible();
  // 保存のあとの読み直しが終わってから戻す（読み直しの途中に操作すると、変更なしとみなされる）
  await expect(page.getByText('変更はありません')).toBeVisible();
  await expect(box).toBeChecked({ checked: !was });
  await box.setChecked(was);
  await expect(page.getByText('未保存の変更があります')).toBeVisible();
  await page.getByRole('button', { name: '保存する' }).click();
  await expect(page.getByText('設定を保存しました').first()).toBeVisible();
});

test('OP-06 / OP-08 届けられなかった通知を、システムの状態の画面から送り直せる', async ({ page }) => {
  const email = `e2e-${Date.now()}@example.test`;
  const failing = (on: boolean) => fetch(`${API}/dev/mail-failure`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ failing: on }) });
  await failing(true);
  try {
    const r = await fetch(`${API}/api/student/trial/requests`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '通知 テスト', email, captchaToken: 'ok' }),
    });
    expect(r.status).toBe(201);
  } finally {
    await failing(false);
  }
  await loginAdmin(page);
  await adminNav(page, 'システムの状態');
  await expect(page.getByRole('heading', { name: 'システムの状態', level: 1 })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: email });
  await expect(row).toContainText('自動で送り直します');
  await row.getByRole('button', { name: '送り直す' }).click();
  await expect(page.getByText('メールを送り直しました')).toBeVisible();
  await expect(row).toHaveCount(0);
  expect((await mails()).some((m) => m.to === email && m.subject.includes('体験レッスンのお申し込み'))).toBe(true);
});

test('ST-01 Excel で保存した Shift_JIS の CSV も、文字化けせずに読み込める', async ({ page }) => {
  await loginAdmin(page);
  await adminNav(page, '生徒');
  await page.getByRole('button', { name: 'CSVで登録' }).click();
  // 「ログインメール,保護者名,…」と1行の生徒を Shift_JIS にしたもの
  const sjis = Buffer.from('838d834f834383938381815b838b2c95db8cec8ed296bc2c90b6936b96bc2c9364986294d48d862c90b6936b82cc8381815b838b2c8f5a8f8a0d0a736a6973406578616d706c652e746573742c97e996d82089d42c97e996d82082bb82e72c3039302d303030302d313131312c2c0d0a', 'hex');
  await page.locator('input[type=file]').setInputFiles({ name: 'students.csv', mimeType: 'text/csv', buffer: sjis });
  await expect(page.getByLabel('CSVの内容')).toHaveValue(/^ログインメール,保護者名,生徒名/);
  await expect(page.getByLabel('CSVの内容')).toHaveValue(/鈴木 そら/);
  // 招待メールが出るので、人数と登録のされ方を確かめてから送る（UI-15）
  await page.getByRole('button', { name: '1人を登録する' }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('1人を登録しますか');
  await expect(confirm).toContainText('「入会手続き中」・カード払い');
  await expect(confirm).toContainText('sjis@example.test');
  await confirm.getByRole('button', { name: '戻る' }).click();
  await expect(confirm).toHaveCount(0);
  // 見本のファイルと同じ見出しでも、メールアドレスを読み取る
  await page.getByLabel('CSVの内容').fill('ログイン用のメールアドレス,保護者名,生徒名\nmihon@example.test,見本 花子,見本 太郎');
  await page.getByRole('button', { name: '1人を登録する' }).click();
  await expect(confirm).toContainText('mihon@example.test');
  await expect(confirm).not.toContainText('メールアドレスなし');
  await confirm.getByRole('button', { name: '戻る' }).click();
});

test('UI-15 / UI-16 保存していない変更があるまま戻ろうとしたら止め、失敗の知らせは閉じるまで残る', async ({ page }) => {
  await loginAdmin(page);
  await adminNav(page, '設定');
  const field = page.getByLabel('予約の締切');
  const was = await field.inputValue();
  await field.fill('12');
  // ブラウザの「戻る」で消えない
  await page.goBack();
  await page.getByRole('dialog', { name: '保存していない内容があります' }).getByRole('button', { name: '入力に戻る' }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(field).toHaveValue('12');
  // 保存に失敗したら、理由が残り、自分で閉じられる
  await page.route('**/api/settings', (r) => (r.request().method() === 'GET' ? r.continue() : r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: '保存できませんでした。もう一度お試しください', code: 'internal' }) })));
  await page.getByRole('button', { name: '保存する' }).click();
  const failure = page.locator('.toast-error');
  await expect(failure).toContainText('保存できませんでした');
  await expect(field).toHaveValue('12');
  await failure.getByRole('button', { name: '閉じる' }).click();
  await expect(failure).toHaveCount(0);
  await page.unroute('**/api/settings');
  await page.getByRole('button', { name: '元に戻す' }).click();
  await expect(field).toHaveValue(was);
});

test('PY-06 / RS-07 生徒の詳細から、現金の入金の記録と代理予約へ進める', async ({ page }) => {
  await loginAdmin(page);
  await adminNav(page, '生徒');
  await page.getByRole('link', { name: '山田 はな太郎' }).first().click();
  await page.getByRole('button', { name: '現金の入金を記録する' }).click();
  await expect(page.getByRole('dialog').getByRole('heading')).toHaveText('現金の入金を記録する');
  await page.getByRole('dialog').getByRole('button', { name: '戻る' }).click();
  // 生徒を選び直さずに予約できる
  await page.getByRole('link', { name: '代理予約する' }).click();
  await expect(page.getByLabel('生徒', { exact: true }).locator('option:checked')).toHaveText(/^山田 はな太郎/);
});
