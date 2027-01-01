import { useEffect, useState } from 'react';
import { Button, Warning } from '@hanamaru/ui';

// アプリ内ブラウザの案内（MB-05）と、ホーム画面への追加の案内（PW-03、MB-06）

/** Instagram・LINE などのアプリ内ブラウザ。Apple Pay や PayPay への切り替えが失敗することがある */
export function isInAppBrowser(ua = navigator.userAgent): boolean {
  return /Instagram|FBAN|FBAV|FB_IAB|Line\/|MicroMessenger|BytedanceWebview|musical_ly|Twitter/i.test(ua);
}

/** LINE は、この印を付けたアドレスを開くと、端末の標準のブラウザに切り替わる */
const externalUrl = () => {
  const u = new URL(location.href);
  u.searchParams.set('openExternalBrowser', '1');
  return u.toString();
};

export function InAppBrowserNotice() {
  if (!isInAppBrowser()) return null;
  return (
    <Warning title="SafariまたはChromeで開いてください">
      {/Line\//i.test(navigator.userAgent) ? (
        <p>
          このままでは、お支払いがうまくいかないことがあります。
          <a href={externalUrl()}>ブラウザで開く</a>
        </p>
      ) : (
        <p>このままでは、お支払いがうまくいかないことがあります。画面の端のメニュー（︙や…）から「ブラウザで開く」を選んでください。</p>
      )}
    </Warning>
  );
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

type InstallPrompt = Event & { prompt: () => Promise<void> };
const DISMISS_KEY = 'hanamaru.addToHome.dismissedAt';
/** 「今は追加しない」を押したあと、もう一度案内するまでの日数 */
const ASK_AGAIN_DAYS = 30;

/** 追加済み（ホーム画面から開いている）なら出さない */
export function AddToHomeGuide() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return Date.now() - Number(localStorage.getItem(DISMISS_KEY) ?? 0) < ASK_AGAIN_DAYS * 86_400_000;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
    };
    // 追加が済んだら、その場で案内を消す
    const onInstalled = () => setDismissed(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  if (isStandalone() || dismissed || isInAppBrowser()) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // 保存できなくても動く
    }
  };
  return (
    <section className="stack-sm add-to-home">
      <h2 className="card-title">ホーム画面に追加すると、アプリのようにすぐ開けます。</h2>
      {isIos() ? (
        <details>
          <summary>追加のしかた</summary>
          <ol className="checklist">
            <li>共有ボタン（四角から矢印が出たマーク）を押す</li>
            <li>「ホーム画面に追加」を選ぶ</li>
            <li>右上の「追加」を押す</li>
          </ol>
          <p className="small muted">ホーム画面から初めて開いたときは、もう一度ログインしてください。</p>
        </details>
      ) : prompt ? (
        <Button variant="secondary" onClick={() => void prompt.prompt().then(() => setPrompt(null))}>
          ホーム画面に追加する
        </Button>
      ) : (
        <p className="small">ブラウザの右上のメニュー（︙）から「ホーム画面に追加」を選んでください。</p>
      )}
      <Button variant="quiet" className="btn-flush" onClick={dismiss}>
        今は追加しない
      </Button>
    </section>
  );
}
