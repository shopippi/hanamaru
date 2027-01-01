// 端末の文字の大きさに合わせる（MB-09）。
//
// 文字の大きさは rem で書いてあるので、html の文字の大きさを変えると画面全体の文字がそろって変わる。
// - Android とアプリ内ブラウザ: ブラウザが文字を拡大するので、何もしなくてよい
// - iPhone・iPad の Safari の「ぁあ」: ブラウザが拡大する
// - iPhone のホーム画面アプリ: Safari の「ぁあ」がなく、端末の設定（文字サイズ）も自動では効かない。
//   端末の標準の本文の大きさ（-apple-system-body。ふつうは 17px）を測り、同じ割合で変える

const DEFAULT_BODY = 17;
/** 画面が読めなくなるほど小さく・大きくはしない */
const MIN = 0.9;
const MAX = 2;

function measure(): number | null {
  const el = document.createElement('span');
  el.style.cssText = 'font:-apple-system-body;position:absolute;visibility:hidden';
  el.textContent = 'あ';
  document.body.appendChild(el);
  const size = parseFloat(getComputedStyle(el).fontSize);
  el.remove();
  return Number.isFinite(size) && size > 0 ? size : null;
}

/** iPhone・iPad だけで働く。Mac の Safari も同じ書体の名前を持つので、指で触る端末かどうかで分ける */
export function followDeviceTextSize(): void {
  const standalone = (navigator as unknown as { standalone?: boolean }).standalone === true;
  if (!standalone || navigator.maxTouchPoints === 0 || !CSS.supports('font', '-apple-system-body')) return;
  const apply = () => {
    const size = measure();
    if (!size) return;
    const ratio = Math.min(MAX, Math.max(MIN, size / DEFAULT_BODY));
    document.documentElement.style.fontSize = ratio === 1 ? '' : `${(16 * ratio).toFixed(2)}px`;
  };
  apply();
  // 設定を変えてアプリに戻ってきたとき
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') apply();
  });
}
