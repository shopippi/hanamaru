import { expect, type Page } from '@playwright/test';

export const STUDENT = 'http://127.0.0.1:5173';
export const STAFF = 'http://127.0.0.1:5174';
export const MANAGE = 'http://127.0.0.1:5175';
export const API = 'http://127.0.0.1:3000';

export async function login(page: Page, base: string, email: string, password = 'password') {
  await page.goto(`${base}/login`);
  await page.getByLabel('メールアドレス').fill(email);
  await page.getByLabel('パスワード').fill(password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  // ログインの結果（画面の移動、二段階認証の画面、誤りの表示）が出るまで待つ
  await Promise.race([
    page.waitForURL((u) => !u.pathname.startsWith('/login')),
    page.getByLabel('確認コード（6桁）').waitFor(),
    page.getByRole('alert').waitFor(),
  ]);
}

export async function loginAdmin(page: Page) {
  await login(page, MANAGE, 'admin@example.test');
  const field = page.getByLabel('確認コード（6桁）');
  await expect(field).toBeVisible();
  const code = await (await fetch(`${API}/dev/totp`)).text();
  await field.fill(code);
  await page.getByRole('button', { name: '確認する' }).click();
  await expect(page.getByRole('heading', { name: 'ホーム', level: 1 })).toBeVisible();
}

/** 予約の画面で、講師・受け方・レッスンの選ぶ欄を開く（いつものレッスンが分かるときは、1行にまとめてある） */
export async function openChoices(page: Page) {
  await page.locator('.timetable').waitFor();
  const change = page.getByRole('button', { name: 'ほかの講師・レッスンを選ぶ' });
  if (await change.isVisible()) await change.click();
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  at: string;
}

/** 開発用サーバーが送ったメール */
export async function mails(): Promise<Mail[]> {
  return (await fetch(`${API}/dev/mails`)).json() as Promise<Mail[]>;
}

/** 開発用サーバーの時計を動かす（null で元に戻す） */
export async function setClock(at: string | null) {
  await fetch(`${API}/dev/clock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ at }) });
}

export async function runJobs() {
  const r = await fetch(`${API}/dev/jobs`, { method: 'POST' });
  return r.json() as Promise<{ name: string; error?: string }[]>;
}

/**
 * 予約の時間割で、空いている枠（押せる時刻）を選ぶ。その日に nth+1 個以上の空きがある日の、nth 番目の枠を返す。
 * skipDays 日ぶんの空いている日を飛ばす（締切の近い日を避けるとき）。見つからなければ次の週へ進む。
 */
export async function findSlot(page: Page, { nth = 0, skipDays = 0 } = {}) {
  await page.locator('.timetable').waitFor();
  const days = new Map<string, string[]>();
  for (let week = 0; week < 8; week++) {
    // 時間割は左上から行ごとに並ぶので、日ごとに時刻の順になる
    for (const slot of await page.locator('.slot:enabled').all()) {
      const label = (await slot.getAttribute('aria-label'))!;
      const day = /^[^（]+/.exec(label)![0];
      days.set(day, [...(days.get(day) ?? []), label]);
    }
    const found = [...days].sort(([a], [b]) => dateFromLabel(a).localeCompare(dateFromLabel(b))).slice(skipDays).find(([, labels]) => labels.length > nth);
    if (found) {
      const label = found[1][nth]!;
      return { label, slot: page.getByRole('button', { name: label, exact: true }) };
    }
    days.clear();
    skipDays = 0;
    await page.getByRole('button', { name: '次の週' }).click();
  }
  throw new Error(`空きが${nth + 1}枠以上ある日がありません`);
}

/** 日付の文字（「10月22日（木）」）を YYYY-MM-DD にする。今日より前の月なら来年 */
export function dateFromLabel(label: string) {
  const [, m, d] = /(\d+)月(\d+)日/.exec(label)!;
  const now = new Date(Date.now() + 9 * 3600_000);
  const year = Number(m) < now.getUTCMonth() + 1 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  return `${year}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
}

/** 管理画面のメニューから移動する（スマホの幅では引き出しを開いてから） */
export async function adminNav(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'メニューを開く' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation', { name: '管理メニュー' }).getByRole('link', { name, exact: true }).click();
}

/** 色の切り替えやフェードなどの動きが終わるまで待つ（終わったあとに始まる動きも待つ）。くり返す動き（シマー）は除く */
export async function settleAnimations(page: Page) {
  await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (let i = 0; i < 20; i++) {
      await frame();
      const running = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
      if (running.length === 0) return;
      await Promise.all(running.map((a) => a.finished.catch(() => {})));
    }
  });
}
