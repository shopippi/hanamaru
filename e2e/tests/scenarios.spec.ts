import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import { MANAGE, STAFF, STUDENT, adminNav, dateFromLabel, findSlot, login, loginAdmin, mails, openChoices, runJobs, setClock } from './helpers.js';

// 3章の流れを、管理者・生徒・講師の画面をまたいで通す。
// 前のテストで作ったデータを次のテストで使うので、この順番で1つずつ流す。

test.describe.configure({ mode: 'serial' });

const EMAIL = `e2e-${Date.now()}@example.test`;
const NAME = '通し 太郎';

async function open(browser: Browser, device: 'iPhone 13' | 'Desktop Chrome' = 'iPhone 13') {
  const ctx = await browser.newContext({ ...devices[device], locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  return ctx.newPage();
}

async function adminPage(browser: Browser) {
  const page = await open(browser, 'Desktop Chrome');
  await loginAdmin(page);
  return page;
}

async function studentPage(browser: Browser) {
  const page = await open(browser);
  await login(page, STUDENT, EMAIL, 'student-pass-1');
  await expect(page.locator('.appbar-name')).toHaveText(NAME);
  return page;
}

/** カレンダー（AV-06、AV-07）でその日（YYYY-MM-DD）を押す。月が違えば次の月へ進める */
async function openCalendarDay(page: Page, date: string) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const title = page.locator('.cal-title');
  await title.waitFor();
  for (let i = 0; i < 3 && (await title.innerText()) !== `${y}年${m}月`; i++) {
    await page.getByRole('button', { name: '次の月' }).click();
    await expect(title).toHaveText(`${y}年${m}月`);
  }
  await page.getByRole('button', { name: new RegExp(`^${m}月${d}日（`) }).click();
}

/** 最初の空き枠を予約し、予約した日時の文字列を返す */
async function bookFirstSlot(page: Page, nth = 0) {
  await page.goto(`${STUDENT}/book`);
  const { slot, label } = await findSlot(page, { nth });
  await slot.click();
  await page.getByRole('dialog').getByRole('button', { name: '予約する' }).click();
  await expect(page).toHaveURL(/\/reservations/);
  return label;
}

/**
 * 予約に使える回数（今月分と来月分の合計）。予約は2日以上先の日を選ぶので、月末に流すと来月分を使う。
 * どちらの月の分を使っても数えられるよう、ホームの画面が使う値を足し合わせる
 */
async function remaining(page: Page) {
  await page.goto(`${STUDENT}/`);
  await page.locator('.big-number').waitFor();
  return page.evaluate(async () => {
    const [student] = await (await fetch('/api/students')).json();
    const home = await (await fetch(`/api/students/${student.id}/home`)).json();
    return home.remaining + home.nextMonth.remaining;
  });
}

async function adminSetting(browser: Browser, label: string, on: boolean) {
  const a = await adminPage(browser);
  await adminNav(a, '設定');
  const box = a.getByLabel(label);
  if ((await box.isChecked()) !== on) {
    await box.setChecked(on);
    await a.getByRole('button', { name: '保存する' }).click();
    await expect(a.getByText('設定を保存しました')).toBeVisible();
  }
  await a.context().close();
}

test('ST-01 / AU-03 / PY-01〜05 / SR-02 / OP-04 / MB-03 / UI-12 管理者が登録し、招待メールから入会して回数が付く', async ({ browser }) => {
  const admin = await adminPage(browser);
  await adminNav(admin, '生徒');
  await admin.getByRole('button', { name: '生徒を登録' }).click();
  await admin.getByLabel('生徒の名前').fill(NAME);
  await admin.getByLabel('ログインメール').fill(EMAIL);
  await admin.getByLabel('電話番号').fill('090-1111-2222');
  await admin.getByLabel('月額コース').selectOption({ label: '60分×月4回コース' });
  await admin.getByLabel('松田 悠義').check();
  await admin.getByRole('button', { name: '登録して招待メールを送る' }).click();
  await expect(admin.getByRole('heading', { name: NAME })).toBeVisible();

  // 招待メールのリンクからパスワードを設定する
  const invite = (await mails()).findLast((m) => m.to === EMAIL && m.subject.includes('ご登録のご案内'))!;
  const link = /http\S+invite\?token=\S+/.exec(invite.text)![0];
  const s = await open(browser);
  await s.goto(link.replace('localhost', '127.0.0.1'));
  await s.getByLabel('パスワード', { exact: true }).fill('student-pass-1');
  await s.getByLabel('パスワード（確認）').fill('student-pass-1');
  await s.getByRole('button', { name: '設定する' }).click();
  await expect(s.getByRole('heading', { name: '設定しました' })).toBeVisible();
  // 一度使ったリンクは無効
  await s.goto(link.replace('localhost', '127.0.0.1'));
  await expect(s.getByRole('heading', { name: 'このリンクは使えません' })).toBeVisible();
  await expect(s.getByLabel('パスワード', { exact: true })).toHaveCount(0);

  await s.goto(`${STUDENT}/login`);
  await s.getByLabel('メールアドレス').fill(EMAIL);
  await s.getByLabel('パスワード').fill('student-pass-1');
  await s.getByRole('button', { name: 'ログイン' }).click();
  await s.getByRole('link', { name: '入会手続きへ進む' }).click();
  await expect(s.getByText('（税込）').first()).toBeVisible(); // MB-03
  await s.getByRole('radio', { name: /^4回/ }).check();
  await s.getByLabel(/^契約の内容(と利用規約)?に同意します/).check();
  await s.getByRole('button', { name: '申し込む', exact: true }).click();
  await s.getByRole('button', { name: 'テストで支払う' }).click();
  await expect(s).toHaveURL(/checkout=done/);
  await expect(s.locator('.big-number')).toHaveText(/あと\s*4\s*回/);
  // 0件のときは理由と次の操作（UI-12）
  await s.getByRole('link', { name: '予約一覧' }).click();
  await expect(s.getByText('予約はまだありません')).toBeVisible();
  await expect(s.getByRole('main').getByRole('link', { name: '予約する' })).toBeVisible();

  // 管理者の生徒詳細: 在籍中・入金記録・回数の履歴
  await admin.reload();
  await expect(admin.getByText('在籍中').first()).toBeVisible();
  await expect(admin.getByRole('cell', { name: '入金済み' })).toBeVisible();
  await admin.getByText(/回数の履歴/).click();
  await expect(admin.getByRole('cell', { name: '入会セット' })).toBeVisible();

  // 入会セットはパスワードとは別に、同じ生徒としてもう一度は払えない
  await s.goto(`${STUDENT}/enroll`);
  await expect(s.getByText('入会手続きは済んでいます')).toBeVisible();

  await s.context().close();
  await admin.context().close();
  // 入金確認のメール
  expect((await mails()).some((m) => m.to === EMAIL && m.subject.includes('お支払いを確認しました'))).toBe(true);
});

test('RS-06 承認制のときは仮予約になり、管理者が承認すると確定する', async ({ browser }) => {
  await adminSetting(browser, '予約は、管理者が承認してから確定する', true);
  const s = await studentPage(browser);
  await s.goto(`${STUDENT}/book`);
  await (await findSlot(s)).slot.click();
  await s.getByRole('dialog').getByRole('button', { name: '予約する' }).click();
  await expect(s.getByText(/を仮予約しました。教室の確認後に確定します/)).toBeVisible();
  await expect(s.locator('.badge-strong', { hasText: '仮予約' })).toBeVisible();

  const a = await adminPage(browser);
  await adminNav(a, '予約');
  // パソコンでは週の表。点線の仮予約を押すと、下に操作が出る
  const waiting = a.locator('.wg-item.pending');
  for (let i = 0; i < 4; i++) {
    await a.waitForLoadState('networkidle');
    // 前の週の表示が残っているうちに数えないよう、少し待ってから判断する
    if (await waiting.waitFor({ timeout: 1500 }).then(() => true, () => false)) break;
    await a.getByRole('button', { name: '次の週' }).click();
  }
  await waiting.click();
  await a.getByRole('button', { name: /の仮予約を承認する$/ }).click();
  // 承認すると生徒にメールが届くので、確かめてから（UI-15）
  await a.getByRole('dialog').getByRole('button', { name: '承認する' }).click();
  await expect(a.getByText('承認しました')).toBeVisible();
  await s.reload();
  await expect(s.locator('.badge-strong', { hasText: '仮予約' })).toHaveCount(0);
  await a.context().close();
  await s.context().close();
  await adminSetting(browser, '予約は、管理者が承認してから確定する', false);
});

test('RS-04 生徒は締切前なら日時を変更でき、回数は新しい予約に移る', async ({ browser }) => {
  const s = await studentPage(browser);
  const before = await remaining(s);
  await s.getByRole('link', { name: '予約一覧' }).click();
  await s.getByRole('link', { name: '日時を変更' }).first().click();
  await expect(s.getByRole('heading', { name: '日時を変更する' })).toBeVisible();
  await (await findSlot(s, { nth: 1 })).slot.click();
  await s.getByRole('dialog').getByRole('button', { name: '変更する' }).click();
  await expect(s.getByText(/）\d+:\d+に変更しました/)).toBeVisible();
  expect(await remaining(s)).toBe(before);
  // 変更のメール（NT-01）
  expect((await mails()).some((m) => m.to === EMAIL && m.subject.includes('レッスンの日時を変更しました'))).toBe(true);
  await s.context().close();
});

test('AV-02 / AV-03 / PY-08 講師が予約のある日を不在にすると警告が出て、確認すると講師都合のキャンセルになる', async ({ browser }) => {
  const s = await studentPage(browser);
  const before = await remaining(s);
  const label = await bookFirstSlot(s, 2);
  expect(await remaining(s)).toBe(before - 1);
  // 予約した日（aria-label の「10月22日（木）」）を YYYY-MM-DD にする
  const date = dateFromLabel(label);
  const [, m, d] = date.split('-').map(Number);

  const t = await open(browser);
  await login(t, STAFF, 'teacher@example.test');
  await t.getByRole('navigation').getByRole('link', { name: '空き時間', exact: true }).click();
  // カレンダーでその日を開き、休みにする（AV-07）
  await openCalendarDay(t, date);
  await t.getByRole('button', { name: 'この日は休みにする' }).click();
  const dialog = t.getByRole('dialog');
  await expect(dialog.getByText('予約が入っている時間帯があります')).toBeVisible();
  await expect(dialog.getByText(NAME).first()).toBeVisible();
  // 件数・生徒名・日時を並べる（AV-02）。この生徒の予約が何件取り消されるか数える
  const mine = await dialog.locator('li', { hasText: NAME }).count();
  await expect(dialog.getByText(new RegExp(`${m}月${d}日`)).first()).toBeVisible();
  await dialog.getByRole('button', { name: '予約を取り消して変更する' }).click();
  await expect(t.getByText(/件の予約を、講師の都合で取り消しました/)).toBeVisible();

  // 取り消した分の回数が戻る
  expect(await remaining(s)).toBe(before - 1 + mine);
  await s.getByRole('link', { name: '予約一覧' }).click();
  await s.getByText(/これまでの予約/).click();
  await expect(s.getByText('講師の都合でお休み').first()).toBeVisible();
  const sent = await mails();
  expect(sent.some((x) => x.to === EMAIL && x.text.includes('講師の都合'))).toBe(true);
  expect(sent.some((x) => x.to === 'admin@example.test' && x.text.includes('講師の都合'))).toBe(true);

  // 後片付け: その日を毎週の基本に戻す
  await openCalendarDay(t, date);
  await t.getByRole('button', { name: '毎週の基本に戻す' }).click();
  await expect(t.getByText(/空き時間を変更しました/)).toBeVisible();
  await t.context().close();
  await s.context().close();
});

test('AV-04 休講日を設定すると、その日の予約は教室都合で取り消され回数が戻る', async ({ browser }) => {
  const s = await studentPage(browser);
  const before = await remaining(s);
  const label = await bookFirstSlot(s, 3);
  const date = dateFromLabel(label);
  const [, m, d] = date.split('-').map(Number);

  const a = await adminPage(browser);
  await adminNav(a, '休講');
  await a.getByLabel('日付').fill(date);
  await a.getByLabel('理由').fill('通しテスト');
  await a.getByRole('main').getByRole('button', { name: '休講にする' }).first().click();
  // 取り消される予約を、実行の前に名前つきで見せる（UI-15）
  await expect(a.getByRole('dialog').getByText(NAME)).toBeVisible();
  await a.getByRole('dialog').getByRole('button', { name: /^\d+件を取り消して休講にする$/ }).click();
  await expect(a.getByText(/件の予約を取り消し、回数を戻しました/)).toBeVisible();
  expect(await remaining(s)).toBe(before);
  // 休講日の枠は表示されない
  await s.goto(`${STUDENT}/book`);
  await s.locator('.timetable').waitFor();
  await expect(s.getByRole('button', { name: new RegExp(`^${m}月${d}日（`) })).toHaveCount(0);
  await a.getByRole('button', { name: '休講を取り消す' }).first().click();
  await a.getByRole('dialog').getByRole('button', { name: '休講を取り消す' }).click();
  await expect(a.getByText('休講を取り消しました')).toBeVisible();
  await a.context().close();
  await s.context().close();
});

test('RS-07 管理者が毎週の繰り返し予約を作ると、各回が生徒の予約一覧に出る', async ({ browser }) => {
  const a = await adminPage(browser);
  await adminNav(a, '予約');
  await a.getByRole('button', { name: '繰り返し予約する' }).click();
  // 選択肢には、名前のほかに保護者の名前も出る
  await a.getByLabel('生徒', { exact: true }).selectOption((await a.getByLabel('生徒', { exact: true }).getByRole('option', { name: new RegExp(`^${NAME}`) }).getAttribute('value'))!);
  await a.getByLabel('担当講師').selectOption({ label: '松田 悠義' });
  await a.getByLabel('レッスンの種類').selectOption({ label: 'ポピュラーピアノ（対面）60分' });
  await a.getByLabel('曜日').selectOption({ label: '月曜日' });
  await a.getByLabel('開始時刻').fill('18:00');
  await a.getByRole('button', { name: '内容を確かめる' }).click();
  // 作る前に、だれの・いつの予約か、何回入るか、回数が足りるかを確かめる（UI-15）
  const confirm = a.getByRole('dialog');
  await expect(confirm).toContainText(NAME);
  await expect(confirm).toContainText('毎週月曜日 18:00から');
  await expect(confirm).toContainText('生徒にメールは送りません');
  await expect(confirm.getByText(/回数が\d+回足りません/).first()).toBeVisible();
  await confirm.getByRole('button', { name: /^\d+回を予約する$/ }).click();
  await expect(a.getByText(/\d+回中\d+回を予約しました/)).toBeVisible();
  // 回数が足りない月は警告が出る
  await expect(a.getByText(/回数が\d+回足りません/).first()).toBeVisible();
  await a.context().close();

  const s = await studentPage(browser);
  await s.getByRole('link', { name: '予約一覧' }).click();
  await expect(s.getByText(/18:00〜19:00/).first()).toBeVisible();
  await s.context().close();
});

test('RS-05 管理者が取り消した予約は、その日に細い行で残り、そこから同じ生徒の別の日時を予約できる', async ({ browser }) => {
  const a = await adminPage(browser);
  await adminNav(a, '予約');
  // 繰り返し予約の最初の回がある週まで送る
  const item = a.getByRole('button', { name: new RegExp(`^18:00〜19:00 ${NAME}`) });
  await expect(async () => {
    if (!(await item.count())) await a.getByRole('button', { name: '次の週' }).click();
    await expect(item.first()).toBeVisible({ timeout: 1500 });
  }).toPass();
  // 一覧に切り替えても、同じ予約が同じ操作で出る
  await a.getByRole('button', { name: '一覧', exact: true }).click();
  const row = a.locator('li.res-row', { hasText: NAME }).filter({ hasText: '18:00〜19:00' });
  await expect(row.first().getByRole('button', { name: /取り消す/ })).toBeVisible();
  await a.getByRole('button', { name: '表', exact: true }).click();
  await item.first().click();
  await expect(item.first()).toHaveAttribute('aria-pressed', 'true');
  await a.locator('.wg-picked').getByRole('button', { name: /取り消す/ }).click();
  const confirm = a.getByRole('dialog');
  await expect(confirm).toContainText(NAME);
  await confirm.getByRole('button', { name: '取り消す', exact: true }).click();
  // 講師の都合や休講で消えた予約とは、書き分ける
  const gone = a.locator('.gone-row', { hasText: NAME }).filter({ hasText: '教室で取り消し' });
  await expect(gone).toHaveCount(1);
  await gone.getByRole('button', { name: `${NAME}さんの別の日時を予約する` }).click();
  await expect(a.getByLabel('生徒', { exact: true }).locator('option:checked')).toContainText(NAME);
  await expect(a.getByLabel('担当講師').locator('option:checked')).toHaveText('松田 悠義');
  await a.context().close();
});

test('RS-05 管理者が日時を移すときは、先に新しい予約を入れ、そのあと元の予約の取り消しにつなぐ', async ({ browser }) => {
  const a = await adminPage(browser);
  await adminNav(a, '予約');
  const item = a.getByRole('button', { name: new RegExp(`^18:00〜19:00 ${NAME}`) });
  await expect(async () => {
    if (!(await item.count())) await a.getByRole('button', { name: '次の週' }).click();
    await expect(item.first()).toBeVisible({ timeout: 1500 });
  }).toPass();
  await item.first().click();
  await a.locator('.wg-picked').getByRole('button', { name: /取り消す/ }).click();
  await a.getByRole('dialog').getByRole('button', { name: '先に新しい日時を予約する' }).click();
  await expect(a.getByText(`${NAME}さんの新しい日時を選んでください`)).toBeVisible();
  await expect(a.getByLabel('生徒', { exact: true }).locator('option:checked')).toContainText(NAME);
  await a.locator('.slot:enabled').first().click();
  await a.getByRole('button', { name: /^予約する|予約を確定する/ }).last().click();
  // 予約が済んだら、残っている元の予約を、回数を戻して取り消せる
  await expect(a.getByText(`${NAME}さんの元の予約が残っています`)).toBeVisible();
  await a.getByRole('button', { name: '元の予約を取り消す' }).click();
  await expect(a.getByRole('dialog').getByRole('radio', { name: /回数を戻す/ })).toBeChecked();
  await a.getByRole('dialog').getByRole('button', { name: '取り消す', exact: true }).click();
  await expect(a.getByText(`${NAME}さんの元の予約が残っています`)).toBeHidden();
  await a.context().close();
});

test('SR-04 / SR-05 講師がレッスン記録を書くと、管理者と担当講師は見られ、生徒には出ない', async ({ browser }) => {
  // 記録は、始まったレッスンにだけ書ける。いちばん近い予約が終わった10分後に、サーバーと端末の時計を合わせる
  const student = await studentPage(browser);
  const ends = await student.evaluate(async () => {
    const [me] = await (await fetch('/api/students')).json();
    const list: { endsAt: string; mark: string }[] = await (await fetch(`/api/students/${me.id}/reservations`)).json();
    return list.filter((r) => r.mark === 'booked').map((r) => r.endsAt).sort()[0]!;
  });
  await student.context().close();
  const after = new Date(new Date(ends).getTime() + 10 * 60_000).toISOString();
  const t = await open(browser);
  try {
    await setClock(after);
    await t.clock.setFixedTime(new Date(after));
    await login(t, STAFF, 'teacher@example.test');
    await t.locator('li', { hasText: NAME }).getByRole('link', { name: '記録を書く' }).first().click();
    await t.getByLabel('レッスンの内容').fill('通しテストの記録: ハノン1番');
    await t.getByRole('button', { name: '保存する' }).click();
    await expect(t.getByText('記録を保存しました')).toBeVisible();
  } finally {
    await setClock(null);
  }

  const a = await adminPage(browser);
  await adminNav(a, '生徒');
  await a.getByRole('cell').getByRole('link', { name: NAME, exact: true }).click();
  await expect(a.getByText('通しテストの記録: ハノン1番')).toBeVisible();
  await a.context().close();

  const s = await studentPage(browser);
  for (const path of ['/', '/reservations', '/teachers']) {
    await s.goto(`${STUDENT}${path}`);
    await expect(s.getByText('ハノン1番')).toHaveCount(0);
  }
  await s.context().close();
  await t.context().close();
});

test('ST-02 / UI-16 自己登録は入力の誤りを欄の下に出し、登録後は承認されるまで予約できない', async ({ browser }) => {
  await adminSetting(browser, '生徒が自分で登録できるようにする（管理者の承認が必要）', true);
  const v = await open(browser);
  await v.goto(`${STUDENT}/register`);
  await v.getByLabel('メールアドレス').fill('bad-address');
  await v.getByRole('button', { name: '登録する' }).click();
  await expect(v.getByText('レッスンを受ける方のお名前を入力してください')).toBeVisible();
  await expect(v.getByText('メールアドレスの形式が正しくありません')).toBeVisible();
  await expect(v.getByLabel('メールアドレス')).toHaveValue('bad-address'); // 入力した内容は消さない
  const email = `self-${Date.now()}@example.test`;
  await v.getByLabel('レッスンを受ける方のお名前').fill('自己 登録');
  await v.getByLabel('電話番号').fill('090-0000-9999');
  await v.getByLabel('メールアドレス').fill(email);
  await v.getByLabel('パスワード').fill('self-pass-1');
  await v.getByRole('button', { name: '登録する' }).click();
  await expect(v.getByRole('heading', { name: '登録しました' })).toBeVisible();
  await v.goto(`${STUDENT}/login`);
  await v.getByLabel('メールアドレス').fill(email);
  await v.getByLabel('パスワード').fill('self-pass-1');
  await v.getByRole('button', { name: 'ログイン' }).click();
  await expect(v.getByRole('link', { name: '入会手続きへ進む' })).toBeVisible();

  const a = await adminPage(browser);
  await adminNav(a, '生徒');
  await a.getByRole('button', { name: '承認待ち' }).click();
  await a.getByRole('cell').getByRole('link', { name: '自己 登録', exact: true }).click();
  await a.getByRole('button', { name: '登録を承認する' }).click();
  await expect(a.getByText('承認しました')).toBeVisible();
  await a.context().close();
  await v.context().close();
  await adminSetting(browser, '生徒が自分で登録できるようにする（管理者の承認が必要）', false);
});

test('TR-02 体験枠を公開すると誰でも予約でき、管理者の画面に届く', async ({ browser }) => {
  const v = await open(browser);
  await v.goto(`${STUDENT}/trial`);
  await expect(v.getByRole('group', { name: '日時' })).toHaveCount(0); // OFF のときは出ない
  await adminSetting(browser, '体験専用の時間を、だれでも予約できるようにする', true);
  await v.reload();
  await v.getByLabel('レッスンを受ける方のお名前').fill('体験 通し');
  await v.getByLabel('メールアドレス').fill('trial-open@example.test');
  await v.getByLabel('習いたい楽器').fill('ピアノ');
  await v.getByRole('group', { name: '日時' }).getByRole('radio').first().check();
  await v.getByRole('button', { name: '内容を確かめる' }).click();
  await v.getByRole('dialog').getByRole('button', { name: '予約する' }).click();
  await expect(v.getByRole('heading', { name: '体験レッスンを予約しました' })).toBeVisible();
  const a = await adminPage(browser);
  await adminNav(a, '体験');
  await expect(a.locator('li', { hasText: '体験 通し' }).getByText('日時確定')).toBeVisible();
  await a.context().close();
  await v.context().close();
  await adminSetting(browser, '体験専用の時間を、だれでも予約できるようにする', false);
});

test('TR-01 体験の申込に、管理者が枠を押さえて連絡する', async ({ browser }) => {
  const v = await open(browser);
  await v.goto(`${STUDENT}/trial`);
  await v.getByLabel('レッスンを受ける方のお名前').fill('体験 申込');
  await v.getByLabel('メールアドレス').fill('trial-request@example.test');
  await v.getByLabel('習いたい楽器').fill('ピアノ');
  await v.getByLabel('ご希望の日時').fill('平日の夕方');
  await v.getByRole('button', { name: '内容を確かめる' }).click();
  await v.getByRole('dialog').getByRole('button', { name: '申し込む' }).click();
  await expect(v.getByRole('heading', { name: 'お申し込みを受け付けました' })).toBeVisible();
  await v.context().close();
  expect((await mails()).some((m) => m.to === 'admin@example.test' && m.text.includes('体験 申込'))).toBe(true);

  // 平日（講師Aの空き時間がある日）を選ぶ
  const d = new Date(Date.now() + 2 * 86_400_000);
  while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1);
  const date = d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });

  const a = await adminPage(browser);
  await adminNav(a, '体験');
  const item = a.locator('li', { hasText: '体験 申込' });
  await item.getByRole('button', { name: '日時を決める' }).click();
  // 講師の名前には、教えている楽器も並べて出す（希望の楽器と見比べられるように）
  await item.getByLabel('講師').selectOption((await item.getByRole('option', { name: /^松田 悠義/ }).getAttribute('value'))!);
  await item.getByLabel('日付').fill(date);
  await item.locator('.slot-buttons button').first().click();
  // 時刻を押しただけでは決まらない（UI-15）
  await expect(a.getByRole('dialog').getByText('体験 申込', { exact: true })).toBeVisible();
  await a.getByRole('dialog').getByRole('button', { name: '決めてメールを送る' }).click();
  await expect(a.getByText('日時を決めました。申し込んだ方に確定のメールを送りました')).toBeVisible();
  await expect(item.getByText('日時確定')).toBeVisible();
  await expect(item.getByText('決まった日時')).toBeVisible();
  await a.context().close();
  expect((await mails()).some((m) => m.to === 'trial-request@example.test' && m.subject.includes('ご予約が確定'))).toBe(true);
});

test('TR-01 体験の申し込みを取り消すと、決まっていた予約も一緒に消える', async ({ browser }) => {
  const a = await adminPage(browser);
  await adminNav(a, '体験');
  const item = a.locator('li', { hasText: '体験 申込' });
  await item.getByRole('button', { name: /申し込みを取り消す/ }).click();
  await expect(a.getByRole('dialog').getByText(/の予約も取り消し、申し込んだ方に次のメールを送ります/)).toBeVisible();
  await a.getByRole('dialog').getByRole('button', { name: '取り消す' }).click();
  await expect(item.getByText('決まった日時')).toHaveCount(0);
  await a.context().close();
  expect((await mails()).some((m) => m.to === 'trial-request@example.test' && m.subject.includes('体験レッスンの予約をキャンセルしました'))).toBe(true);
});

test('ST-05 休会は翌月から。実行の前に影響を示し、予定のうちは取りやめられる', async ({ browser }) => {
  const a = await adminPage(browser);
  await adminNav(a, '生徒');
  await a.getByRole('cell').getByRole('link', { name: NAME, exact: true }).click();
  await a.getByRole('button', { name: '状態を変更する' }).click();
  await a.getByLabel('新しい状態').selectOption('suspended');
  await expect(a.getByRole('dialog').getByText(/1日以降の予約/)).toBeVisible();
  await a.getByRole('dialog').getByRole('button', { name: '休会にする' }).click();
  await expect(a.getByText(/在籍中（.+から休会）/)).toBeVisible();
  await a.getByRole('button', { name: '休会の予定を取りやめる' }).click();
  await a.getByRole('dialog').getByRole('button', { name: '予定を取りやめる' }).click();
  await expect(a.getByText('休会の予定を取りやめました')).toBeVisible();
  await expect(a.getByRole('button', { name: '状態を変更する' })).toBeVisible();
  await a.context().close();
});

test('ST-03 招待コードで登録でき、無効なコードは拒否される', async ({ browser }) => {
  await adminSetting(browser, '招待コードで登録できるようにする', true);
  const a = await adminPage(browser);
  await adminNav(a, '設定');
  await a.getByRole('button', { name: '招待コードを作る' }).click();
  const code = (await a.locator('code.list-title').first().innerText()).trim();
  await a.context().close();

  const v = await open(browser);
  await v.goto(`${STUDENT}/register`);
  const fill = async (c: string, email: string) => {
    await v.getByLabel('招待コード').fill(c);
    await v.getByLabel('レッスンを受ける方のお名前').fill('招待 太郎');
    await v.getByLabel('電話番号').fill('090-0000-1234');
    await v.getByLabel('メールアドレス').fill(email);
    await v.getByLabel('パスワード').fill('invite-pass-1');
    await v.getByRole('button', { name: '登録する' }).click();
  };
  await fill('WRONGCODE', `inv-ng-${Date.now()}@example.test`);
  await expect(v.getByRole('alert')).toContainText('招待コードが正しくないか');
  await fill(code, `inv-ok-${Date.now()}@example.test`);
  await expect(v.getByRole('heading', { name: '登録しました' })).toBeVisible();
  await v.context().close();
  await adminSetting(browser, '招待コードで登録できるようにする', false);
});

test('PY-17 / PY-15 単発の請求の入金状況が分かり、入金履歴を CSV で書き出せる', async ({ browser }) => {
  const a = await adminPage(browser);
  await adminNav(a, '単発の請求');
  await a.getByRole('main').getByRole('button', { name: '請求を作る' }).first().click();
  await a.getByLabel('請求の名前').fill('発表会参加費');
  await a.getByLabel('1人あたりの金額（税込）').fill('3000');
  await a.getByRole('button', { name: 'すべて選ぶ' }).click();
  // 作ったあとは直せないので、金額と人数と合計を確かめてから請求する（UI-15）
  await a.getByRole('button', { name: '内容を確かめる' }).click();
  await expect(a.getByRole('dialog')).toContainText(/3,000円 × \d+人 = [\d,]+円/);
  await a.getByRole('dialog').getByRole('button', { name: '請求する' }).click();
  await expect(a.getByText(/\d+人に「発表会参加費」を請求しました/)).toBeVisible();
  await a.getByRole('button', { name: /発表会参加費/ }).click();
  await a.getByRole('button', { name: '入金済みにする' }).first().click();
  await a.getByRole('dialog').getByRole('button', { name: /円を入金済みにする$/ }).click();
  await expect(a.getByText('入金済みにしました')).toBeVisible();
  await expect(a.getByText(/\d+人中1人が入金済み/)).toBeVisible();

  // 日付は日本時間で（UTC の日付だと、日本時間の0時〜9時に流したとき今日の入金が範囲から外れる）
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const res = await a.request.get(`${MANAGE}/api/payments.csv?from=2020-01-01&to=${today}`);
  expect(res.headers()['content-type']).toContain('text/csv');
  const csv = await res.text();
  expect(csv.split('\r\n')[0]).toBe('﻿入金日時,生徒,種類,対象月,方法,金額（税込）');
  expect(csv).toContain('単発');
  await a.context().close();
});

test('DB-02 ダッシュボードの予約は講師別・部屋別に切り替えられる', async ({ browser }) => {
  const a = await adminPage(browser);
  // 予約は2日以上先に入れているので、週末に流すと「今週」に1件もないことがある。
  // 次の予約の日の朝に時計を合わせてから見る（あとで戻す）
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const until = new Date(Date.now() + (9 + 24 * 28) * 3600_000).toISOString().slice(0, 10);
  const list = (await (await a.request.get(`${MANAGE}/api/reservations?from=${today}&to=${until}`)).json()) as { startsAt: string }[];
  const next = list.map((r) => r.startsAt).sort()[0]!;
  const day = new Date(new Date(next).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  await setClock(`${day}T09:00:00+09:00`);
  try {
    await a.reload();
    await a.getByRole('button', { name: '今週' }).click();
    await a.getByRole('button', { name: '部屋別' }).click();
    // 部屋別では部屋の名前（指定がなければ「部屋の指定なし」）でまとめる
    await expect(a.getByRole('heading', { name: /^(レッスン室1|部屋の指定なし)\s*\d+件$/ }).first()).toBeVisible();
    await expect(a.getByRole('heading', { name: /^松田 悠義\s*\d+件$/ })).toHaveCount(0);
    await a.getByRole('button', { name: '講師別' }).click();
    await expect(a.getByRole('heading', { name: /^松田 悠義\s*\d+件$/ })).toBeVisible();
  } finally {
    await setClock(null);
  }
  await a.context().close();
});

test('3.4 / PY-07 / PY-09 / PY-10 月が変わると請求が並び、猶予を過ぎた未払いは予約できず、現金で入金済みにすると戻る', async ({ browser }) => {
  // 「来月」は日本時間で決める（UTC だと、日本時間の1日0時〜9時に流したとき今月を来月と取り違える）
  const now = new Date(Date.now() + 9 * 3600_000);
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const ym = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
  try {
    await setClock(`${ym}-01T00:10:00+09:00`);
    expect((await runJobs()).filter((j) => j.error)).toEqual([]);

    const a = await adminPage(browser);
    await adminNav(a, '入金');
    await a.getByRole('heading', { name: '入金', level: 1 }).waitFor();
    await a.goto(`${MANAGE}/payments?month=${ym}`);
    await a.getByLabel('未払い・決済失敗だけ').check();
    await expect(a.getByRole('cell').getByRole('link', { name: '山田 はな太郎', exact: true })).toBeVisible();
    // 前月の余った回数は失効している（PY-07、繰越なしの設定）
    await a.getByRole('cell').getByRole('link', { name: '山田 はな太郎', exact: true }).click();
    await a.getByText(/回数の履歴/).click();
    await expect(a.getByRole('cell', { name: '失効' }).first()).toBeVisible();

    // 猶予期間（7日）を過ぎると予約できない
    await setClock(`${ym}-09T10:00:00+09:00`);
    await runJobs();
    const p = await open(browser);
    await login(p, STUDENT, 'parent@example.test');
    await expect(p.getByText(/お支払いが確認できていない?/)).toBeVisible();
    await expect(p.getByRole('button', { name: '予約する' })).toBeDisabled();

    // 現金で入金済みにすると、記録が残り、予約できる状態に戻る（PY-06）
    await adminNav(a, '入金');
    await a.getByRole('heading', { name: '入金', level: 1 }).waitFor();
    await a.goto(`${MANAGE}/payments?month=${ym}`);
    await a.locator('tr', { hasText: '山田 はな太郎' }).getByRole('button', { name: '現金の入金を記録' }).click();
    await a.getByRole('dialog').getByRole('button', { name: /円を入金済みにする$/ }).click();
    await expect(a.getByText(/山田 はな太郎さんの\d+月分を入金済みにしました/)).toBeVisible();
    await p.reload();
    await expect(p.getByText(/お支払いが確認できていない?/)).toHaveCount(0);
    await adminNav(a, '操作記録');
    await expect(a.getByText('現金の入金記録').first()).toBeVisible();
    await p.context().close();
    await a.context().close();
  } finally {
    await setClock(null);
  }
});

test('PY-03 / PY-06 カード払いに切り替えた生徒は、メールのリンクからカードを登録すると自動課金になる', async ({ browser }) => {
  const a = await adminPage(browser);
  await adminNav(a, '生徒');
  await a.getByRole('row').filter({ hasText: EMAIL }).getByRole('link', { name: NAME }).click();
  // いったん現金にしてカードの自動課金を止め、もう一度カード払いにする
  for (const value of ['cash', 'card']) {
    await a.getByRole('button', { name: '基本情報を編集する' }).click();
    await a.getByLabel('支払い方法').selectOption(value);
    await a.getByRole('button', { name: '保存する', exact: true }).click();
    // 支払い方法を変えると何が起きるかを、保存の前に確かめる（UI-15）
    await expect(a.getByRole('dialog').getByText(value === 'card' ? /カード登録のお願いをメールで送ります/ : /今月末で止めます/)).toBeVisible();
    await a.getByRole('dialog').getByRole('button', { name: 'この内容で保存する' }).click();
    await expect(a.getByRole('button', { name: '基本情報を編集する' })).toBeVisible();
  }
  // 「戻る」を止めるために足した履歴の片付けが終わってから読み直す（人の操作では重ならない）
  await expect.poll(() => a.evaluate(() => !(history.state as { guard?: boolean } | null)?.guard)).toBe(true);
  await a.waitForTimeout(300);
  await a.reload();
  await expect(a.getByText('カードが登録されていません')).toBeVisible();

  const request = (await mails()).findLast((m) => m.to === EMAIL && m.subject.includes('カードのご登録のお願い'))!;
  const link = /http\S+\?billing=register/.exec(request.text)![0];
  const s = await studentPage(browser);
  await s.goto(link.replace('localhost', '127.0.0.1'));
  await s.getByRole('button', { name: 'テストのカードを登録する' }).click();
  await expect(s.getByText('カードを登録しました。月謝は翌月から、毎月1日に自動で引き落とします。')).toBeVisible();
  await expect(s.getByText('カードの登録をお願いします')).toHaveCount(0);

  await a.reload();
  await expect(a.getByRole('heading', { name: NAME })).toBeVisible();
  await expect(a.getByText('カードが登録されていません')).toHaveCount(0);
  await a.context().close();
  await s.context().close();
});

test('AV-06 / AV-08 教室の受付日をカレンダーで休みにすると、その日は生徒の予約画面に出ず、受付時間を入れ直すと戻る', async ({ browser }) => {
  const s = await studentPage(browser);
  // ここまでで回数を使い切っているので、時間割は出ない。管理者が今月と来月に1回ずつ足す（OP-04）
  await s.goto(`${STUDENT}/book`);
  await expect(s.getByText('今月の回数を使い切りました')).toBeVisible();
  const admin = await adminPage(browser);
  await adminNav(admin, '生徒');
  await admin.getByRole('row').filter({ hasText: EMAIL }).getByRole('link', { name: NAME }).click();
  const jst = new Date(Date.now() + 9 * 3600_000);
  for (const add of [0, 1]) {
    await admin.getByRole('button', { name: '回数を調整する' }).click();
    const box = admin.getByRole('dialog');
    await box.getByLabel('対象月').selectOption(new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() + add, 1)).toISOString().slice(0, 7));
    await box.getByLabel('理由').fill('通しテスト');
    await box.getByRole('button', { name: '調整する' }).click();
    await expect(box).toBeHidden();
  }
  await admin.context().close();
  await s.reload();
  const dayLabel = /^[^）]+）/.exec((await findSlot(s)).label)![0];
  const date = dateFromLabel(dayLabel);
  const daySlots = s.locator(`.slot[aria-label^="${dayLabel}"]`);

  const a = await adminPage(browser);
  await adminNav(a, '受付日');
  await openCalendarDay(a, date);
  await a.getByRole('button', { name: '休みにする', exact: true }).click();
  // その日に予約があれば、確認して教室都合で取り消す（AV-02 と同じ）
  const dialog = a.getByRole('dialog');
  if (await dialog.isVisible().catch(() => false)) await dialog.getByRole('button', { name: '予約を取り消して変更する' }).click();
  await expect(a.getByText(/1日の休みにしました/)).toBeVisible();

  await s.reload();
  await s.locator('.timetable').waitFor();
  await expect(daySlots).toHaveCount(0);

  // 受付時間を入れ直す
  await openCalendarDay(a, date);
  await a.getByLabel('受付時間1の開始').fill('10:00');
  await a.getByLabel('受付時間1の終了').fill('21:00');
  await a.getByRole('button', { name: 'この時間で受け付ける' }).click();
  await expect(a.getByText(/1日の受付時間を設定しました/)).toBeVisible();
  await s.reload();
  await expect(daySlots.first()).toBeVisible();
  await a.context().close();
  await s.context().close();
});

test('ST-04 同じ保護者のお子さま（兄弟）は、1つのログインで切り替えられる', async ({ browser }) => {
  // 見本の家庭はそれぞれ1人なので、ここで兄弟を登録する（同じログインメールで登録すると兄弟として紐付く）
  const admin = await adminPage(browser);
  await adminNav(admin, '生徒');
  await admin.getByRole('button', { name: '生徒を登録' }).click();
  await admin.getByLabel('生徒の名前').fill('通し 次郎');
  await admin.getByLabel('ログインメール').fill(EMAIL);
  await admin.getByRole('button', { name: '登録して招待メールを送る' }).click();
  await expect(admin.getByRole('heading', { name: '通し 次郎' })).toBeVisible();
  await admin.context().close();

  const s = await studentPage(browser);
  await s.getByRole('button', { name: '通し 次郎' }).click();
  await expect(s.getByRole('button', { name: '通し 次郎' })).toHaveAttribute('aria-pressed', 'true');
  await expect(s.locator('.appbar-name')).toHaveText('通し 次郎');
  await s.getByRole('button', { name: NAME }).click();
  await expect(s.locator('.appbar-name')).toHaveText(NAME);
  await s.context().close();
});

test('RV-01〜RV-05 生徒が講師へのレビューを書き、講師は未確認の印を見て確認する。直すと未確認に戻る', async ({ browser }) => {
  const s = await studentPage(browser);
  await s.getByRole('link', { name: '講師' }).click();
  await s.getByRole('button', { name: /松田 悠義/ }).click();
  const region = s.getByRole('region', { name: '松田 悠義のプロフィール' });
  await region.getByRole('button', { name: 'レビューを書く' }).click();
  await region.getByLabel('レビュー', { exact: true }).fill('コード奏法がわかりやすくて、1曲弾けるようになりました。');
  await region.getByRole('button', { name: '投稿する' }).click();
  await expect(s.getByText('レビューを投稿しました')).toBeVisible();
  await expect(region.getByText(/書いたレビュー（1件）/)).toBeVisible();

  // 講師: 未確認の印（点）と、誰からか
  const t = await open(browser);
  await login(t, STAFF, 'teacher@example.test');
  await expect(t.getByRole('link', { name: /レビュー.*未確認 \d+件/ })).toBeVisible();
  await t.getByRole('link', { name: /^レビュー/ }).click();
  const item = t.locator('.review-item', { hasText: 'コード奏法がわかりやすくて' });
  await expect(item.getByText(NAME)).toBeVisible();
  await expect(item.locator('.unread-dot')).toBeVisible();
  await item.getByRole('button', { name: /確認済みにする/ }).click();
  await expect(item.locator('.unread-dot')).toHaveCount(0);

  // 生徒が直すと、講師には未確認として戻る
  await region.getByText('編集・削除').click();
  await region.getByRole('button', { name: '編集する' }).click();
  await region.getByLabel('レビュー', { exact: true }).fill('コード奏法がわかりやすくて、2曲目にも挑戦しています。');
  await region.getByRole('button', { name: '保存する' }).click();
  await expect(s.getByText('レビューを更新しました')).toBeVisible();
  await t.reload();
  const edited = t.locator('.review-item', { hasText: '2曲目にも挑戦しています' });
  await expect(edited.getByText('編集済み')).toBeVisible();
  await expect(edited.locator('.unread-dot')).toBeVisible();
  await t.getByRole('button', { name: 'すべて確認済みにする' }).click();
  await expect(t.locator('.unread-dot')).toHaveCount(0);

  // 生徒が消すと、講師にも出なくなる
  await region.getByText('編集・削除').click();
  await region.getByRole('button', { name: '削除する' }).click();
  await s.getByRole('dialog').getByRole('button', { name: '削除する' }).click();
  await expect(s.getByText('レビューを削除しました')).toBeVisible();
  await t.reload();
  await expect(t.getByText('2曲目にも挑戦しています')).toHaveCount(0);
  await s.context().close();
  await t.context().close();
});

test('TC-06 / TC-07 管理者が講師を登録し、プロフィールと写真・空き時間を入れて生徒の担当にすると、生徒の講師ページと予約に出る', async ({ browser }) => {
  const TEACHER = '新人 講師';
  const teacherEmail = `teacher-${Date.now()}@example.test`;
  // 1×1 の PNG（画面で正方形の JPEG にして送る）
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

  const a = await adminPage(browser);
  await adminNav(a, '講師');
  await a.getByRole('button', { name: '講師を登録' }).click();
  await a.getByLabel('名前').fill(TEACHER);
  await a.getByLabel('メールアドレス').fill(teacherEmail);
  await a.getByRole('button', { name: '登録して招待メールを送る' }).click();
  // 登録したら講師の詳細へ移り、次にすることを出す
  await expect(a.getByRole('heading', { name: TEACHER, level: 1 })).toBeVisible();
  await expect(a.getByRole('heading', { name: '次にすること' })).toBeVisible();
  expect((await mails()).some((m) => m.to === teacherEmail && m.subject.includes('ご登録'))).toBe(true);

  // プロフィールと写真
  await a.getByLabel('担当の楽器').fill('サックス、フルート');
  await a.getByLabel('ひとこと').fill('一緒に楽しく吹きましょう');
  await a.getByRole('button', { name: '保存する', exact: true }).click();
  await expect(a.getByText('プロフィールを保存しました')).toBeVisible();
  await a.locator('input[type=file]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
  await expect(a.getByText('写真を保存しました')).toBeVisible();
  await expect(a.locator('main img.profile-photo')).toBeVisible();

  // 空き時間: 3日後以降の平日を1日だけ入れる
  const day = new Date(Date.now() + 9 * 3600_000);
  day.setUTCDate(day.getUTCDate() + 3);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
  const date = day.toISOString().slice(0, 10);
  await a.getByRole('link', { name: '空き時間' }).first().click();
  await openCalendarDay(a, date);
  await a.getByRole('button', { name: '時間帯を足す' }).click();
  await a.getByLabel('時間帯1のレッスンの種類').selectOption({ label: 'ポピュラーピアノ（対面）60分' });
  await a.getByRole('button', { name: 'この日の空き時間を保存' }).click();
  await expect(a.getByText(/空き時間を変更しました/)).toBeVisible();

  // 生徒の担当にする
  await adminNav(a, '生徒');
  await a.getByRole('row').filter({ hasText: EMAIL }).getByRole('link', { name: NAME }).click();
  await a.getByRole('button', { name: /^担当講師を(決める|変更する)$/ }).click();
  await a.getByRole('checkbox', { name: TEACHER }).check();
  await a.getByRole('button', { name: '担当講師を保存する' }).click();
  await expect(a.getByText('担当講師を保存しました')).toBeVisible();
  await a.context().close();

  // 生徒: 講師ページに写真付きで出て、予約で選べる
  const s = await studentPage(browser);
  await s.getByRole('link', { name: '講師', exact: true }).click();
  const card = s.getByRole('button', { name: new RegExp(TEACHER) });
  await expect(card).toBeVisible();
  await expect(s.locator('img.profile-photo').last()).toBeVisible();
  await s.getByRole('link', { name: '予約する' }).first().click();
  await openChoices(s);
  await s.getByRole('button', { name: TEACHER }).click();
  const [, m, d] = date.split('-').map(Number);
  await expect(s.locator(`.slot[aria-label^="${m}月${d}日（"]`).first()).toBeVisible();
  await s.context().close();

  // 講師本人もプロフィールを直せる（TC-07）
  const t = await open(browser);
  await login(t, STAFF, 'teacher@example.test');
  await t.getByRole('link', { name: 'プロフィール' }).click();
  await expect(t.getByRole('heading', { name: 'プロフィール', level: 1 })).toBeVisible();
  await expect(t.getByLabel('担当の楽器')).toHaveValue(/ピアノ/);
  await t.context().close();
});
