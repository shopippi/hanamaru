// ホーム画面アプリ（4.5）の Service Worker。
// - 画面の更新を公開したら、次に開いたときに新しい版に切り替わる（PW-05）
// - 電波がないときは、保存してある画面を出し、画面側で「オフラインです」と案内する（PW-04）
// - API の応答は保存しない（予約・回数は常にサーバーの最新を見る）

const VERSION = '__BUILD_VERSION__';
const CACHE = `hanamaru-student-${VERSION}`;
/** 画面の JS・CSS。公開のときに入れる（vite.config.ts）。はじめて開いた次からは、電波がなくても枠と案内を出せる */
const ASSETS = [/* __BUILD_ASSETS__ */];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icons/icon-192.png', ...ASSETS])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

/** 電波が弱いとき、保存した画面を出すまで待つ時間 */
const WAIT_MS = 4000;

/** 画面。ネットワークを優先し、つながらない・サーバーの調子が悪い・返事が遅いときは、保存した画面を出す */
async function page(req) {
  const fresh = fetch(req).then((res) => {
    // サーバーのエラーの画面は保存しない（次に電波がないとき、それが出てしまう）
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put('/', copy));
    }
    return res;
  });
  // 保存した画面を先に出したあとで失敗しても、何もしない
  fresh.catch(() => {});
  const slow = new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  const res = await Promise.race([fresh, slow]).catch(() => undefined);
  if (res && res.status < 500) return res;
  return (await caches.match('/')) || res || fresh;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    event.respondWith(page(req));
    return;
  }
  // ファイル名にハッシュが付いた JS・CSS は、一度取れば変わらない
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && url.pathname.startsWith('/assets/')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
