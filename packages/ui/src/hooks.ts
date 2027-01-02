import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** 読み込み中の表示の決まり（UI-10、UI-11） */
export const SKELETON_DELAY_MS = 300;
export const LOAD_TIMEOUT_MS = 10_000;
/** 戻ってきた画面を読み直すまでの時間 */
const REFRESH_AFTER_MS = 60_000;

export type LoadState<T> =
  | { kind: 'idle' } // 0.3秒未満はまだ何も出さない（ちらつき防止）
  | { kind: 'loading' } // スケルトンを出す
  | { kind: 'ready'; data: T; /** 出したあとの読み直しに失敗した。内容は消さず、古いことを知らせる */ outdated?: boolean; /** 前の条件の内容（hold のときだけ） */ stale?: boolean }
  | { kind: 'error'; message: string }; // 失敗・10秒たっても届かない

/**
 * データを読み込む。読み込みが0.3秒未満で終わればスケルトンを出さず、
 * 失敗したときや10秒たっても届かないときは「読み込めませんでした」にする。
 *
 * deps（月・週・講師など）が変わったら、前の内容は出さない。前の月の行が新しい月の見出しの下に残ると、
 * 別の月を入金済みにするような取り違えになる。同じ条件の読み直し（reload）では、届くまで今の内容を残す。
 *
 * hold: 条件が変わっても、届くまで前の内容を渡す（stale が付く）。中身が日付で引けて取り違えの起きないカレンダーのように、
 * 枠を消すとちらつく所だけで使う
 *
 * fresh: 裏に回っていた画面に戻ってきたとき、前に読んでから1分以上たっていれば読み直す（残り回数・予約・出欠のように、
 * ほかの人の操作で変わるもの）。入力の途中と、確認の窓を開いているあいだは読み直さない
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[], { hold = false, fresh = false }: { hold?: boolean; fresh?: boolean } = {}) {
  const key = JSON.stringify(deps.map((d) => (d === undefined ? null : typeof d === 'object' && d !== null ? idOf(d) : d)));
  const [held, setHeld] = useState<{ key: string; state: LoadState<T> }>({ key, state: { kind: 'idle' } });
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  // 条件が変わった直後の描画から、前の条件の内容は渡さない
  const state: LoadState<T> = held.key === key ? held.state : hold && held.state.kind === 'ready' ? { ...held.state, stale: true } : { kind: 'idle' };

  useEffect(() => {
    let done = false;
    let cancelled = false;
    const set = (next: (s: LoadState<T>) => LoadState<T>) =>
      !cancelled && setHeld((h) => ({ key, state: next(h.key === key ? h.state : { kind: 'idle' }) }));
    // 待っているあいだの切り替え。前の内容を残すときは、何もしない
    const wait = (next: (s: LoadState<T>) => LoadState<T>) =>
      !cancelled && setHeld((h) => (h.key !== key && hold && h.state.kind === 'ready' ? h : { key, state: next(h.key === key ? h.state : { kind: 'idle' }) }));
    const fail = (message: string) => set((s) => (s.kind === 'ready' ? { ...s, outdated: true } : { kind: 'error', message }));
    wait((s) => (s.kind === 'ready' ? s : { kind: 'idle' }));
    const delay = setTimeout(() => !done && wait((s) => (s.kind === 'ready' ? s : { kind: 'loading' })), SKELETON_DELAY_MS);
    const timeout = setTimeout(() => !done && fail('読み込めませんでした'), LOAD_TIMEOUT_MS);
    loadRef
      .current()
      .then((data) => {
        done = true;
        set(() => ({ kind: 'ready', data }));
      })
      .catch((e: unknown) => {
        done = true;
        fail(e instanceof Error ? e.message : '読み込めませんでした');
      })
      .finally(() => {
        clearTimeout(delay);
        clearTimeout(timeout);
      });
    return () => {
      cancelled = true;
      clearTimeout(delay);
      clearTimeout(timeout);
    };
  }, [key, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const loadedAt = useRef(0);
  useEffect(() => {
    loadedAt.current = Date.now();
  }, [held]);
  useEffect(() => {
    if (!fresh) return;
    const back = () => {
      if (document.visibilityState !== 'visible' || Date.now() - loadedAt.current < REFRESH_AFTER_MS) return;
      if (document.querySelector('dialog[open]') || document.activeElement?.matches('input, textarea, select')) return;
      reload();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [fresh, reload]);
  // 電波が戻ったら、読めなかった画面だけを読み直す。入力の途中と、確認の窓を開いているあいだは待つ
  const broken = state.kind === 'error' || (state.kind === 'ready' && !!state.outdated);
  useEffect(() => {
    if (!broken) return;
    const retry = () => {
      if (!document.querySelector('dialog[open]') && !document.activeElement?.matches('input, textarea, select')) reload();
    };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [broken, reload]);
  return { state, reload, data: state.kind === 'ready' ? state.data : undefined };
}

/** 中身のあるもの（読み込んだデータなど）を条件にしたとき、同じものかどうかを見分ける番号 */
const ids = new WeakMap<object, number>();
let lastId = 0;
function idOf(o: object): string {
  if (!ids.has(o)) ids.set(o, ++lastId);
  return `#${ids.get(o)}`;
}

/** 押した直後に押せなくし、処理中を表示する（UI-13） */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      if (busy.current) return undefined;
      busy.current = true;
      setPending(true);
      try {
        return await fn(...args);
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [fn],
  );
  return { run, pending };
}

/** 中身を置く場所（#main）が、文字の大きさに対して rem 以上の幅か。中身の組み立てごと変えるときだけ使い、並べ方の違いは CSS で書く */
export function useRoomy(rem: number): boolean {
  const [hit, setHit] = useState(false);
  useLayoutEffect(() => {
    const main = document.getElementById('main');
    if (!main) return;
    const update = () => setHit(main.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize) >= rem);
    update();
    const watch = new ResizeObserver(update);
    watch.observe(main);
    return () => watch.disconnect();
  }, [rem]);
  return hit;
}

/** 電波の有無（PW-04） */
export function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** 入力に誤りがあるとき、最初の誤りの欄へ移る（長い画面で、どこが誤りか探さなくてよいように） */
export function focusFirstError(): void {
  requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()));
}

/** 次の描画のあとで、そこへキーボードの位置を移す（押したボタンが消える操作で、位置が先頭に戻らないように） */
export function focusSoon(find: () => HTMLElement | null | undefined): void {
  requestAnimationFrame(() => requestAnimationFrame(() => find()?.focus()));
}

/** 並んだ行の1つを消したあと、次の行（なければ、その下の「足す」ボタン）へ移る。消すボタンを押したときに呼ぶ */
export function focusNextRow(button: HTMLElement, row: string): void {
  const r = button.closest(row);
  const box = r?.parentElement;
  if (!r || !box) return;
  const i = [...box.children].indexOf(r);
  focusSoon(() => box.children[i]?.querySelector<HTMLElement>('input, button'));
}

/** 欄を閉じて、その中にあったキーボードの位置が失われたら、開いたボタンへ戻す */
export function useReturnFocus(on = true): void {
  const opener = useRef<HTMLElement | null>(null);
  if (on && !opener.current && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
  useEffect(() => {
    if (!on) return;
    return () => {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && opener.current?.isConnected) opener.current.focus();
      });
    };
  }, [on]);
}

/**
 * 画面を移ったときの作法（WCAG 2.4.2・2.4.3）。題名を「予約｜はなまる音楽教室」の形にし、先頭から見せ、
 * 読み上げやキーボードが新しい画面の見出しから始まるようにする。見出しは読み込みのあとに変わることがあるので、見張る。
 */
export function usePageEffects(pathname: string, site: string): void {
  const first = useRef(true);
  useEffect(() => {
    const update = () => {
      const h1 = document.querySelector('h1')?.textContent?.trim();
      const title = h1 ? `${h1}｜${site}` : site;
      if (document.title !== title) document.title = title;
    };
    update();
    const watch = new MutationObserver(update);
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [site]);
  // 見えている高さを CSS に渡す。キーボードが出ても、確認の窓のボタンが隠れないように（iPhone は画面の高さが変わらない）。
  // 文字の大きさは、端末・ブラウザ・アプリ内ブラウザのどこで変えても分かるよう、実際の大きさで見る
  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    const update = () => {
      if (vv && vv.scale === 1) root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      root.classList.toggle('large-text', parseFloat(getComputedStyle(root).fontSize) >= 24);
    };
    update();
    vv?.addEventListener('resize', update);
    // 文字の大きさだけが変わったときは、1文字分の箱の大きさで気づく
    const em = document.createElement('span');
    em.style.cssText = 'position:absolute;width:1rem;height:0;visibility:hidden';
    em.ariaHidden = 'true';
    document.body.appendChild(em);
    const watch = new ResizeObserver(update);
    watch.observe(em);
    return () => {
      vv?.removeEventListener('resize', update);
      watch.disconnect();
      em.remove();
    };
  }, []);
  // 下のタブの高さ（文字を大きくすると変わる）を CSS に渡す。知らせと保存の帯を、その上に置く
  useEffect(() => {
    const bar = document.querySelector('.tabbar');
    if (!bar) return;
    const update = () => document.documentElement.style.setProperty('--tabbar-h', `${getComputedStyle(bar).position === 'fixed' ? Math.ceil(bar.getBoundingClientRect().height) : 0}px`);
    const watch = new ResizeObserver(update);
    watch.observe(bar);
    window.addEventListener('resize', update);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [pathname]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [pathname]);
}

/**
 * 中身が枠に入りきらないときだけ、枠に tight の印を付ける。文字だけを大きくするアプリ内ブラウザでは、
 * 幅や rem では分からないので、実際の大きさで決める。tight にしても入らなければ tighter も付ける。select: はみ出していないかを見るもの
 */
export function useTight<T extends HTMLElement>(select: string) {
  const ref = useRef<T>(null);
  const check = useRef(() => {
    const box = ref.current;
    if (!box) return;
    const over = () => [...box.querySelectorAll<HTMLElement>(select)].some((e) => e.offsetParent && e.parentElement && e.getBoundingClientRect().right > e.parentElement.getBoundingClientRect().right + 1);
    box.classList.remove('tight', 'tighter');
    if (!over()) return;
    box.classList.add('tight');
    // 短くしても入らないとき
    if (over()) box.classList.add('tighter');
  });
  useEffect(() => check.current());
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const watch = new ResizeObserver(() => check.current());
    watch.observe(box);
    for (const e of box.querySelectorAll(select)) watch.observe(e);
    return () => watch.disconnect();
  }, [select]);
  return ref;
}

/** 枠の中を横に送れるとき、左右のどちらに続きがあるか */
export function useSideScroll<T extends HTMLElement>(deps: unknown[]) {
  const ref = useRef<T>(null);
  const [side, setSide] = useState({ left: false, right: false });
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const update = () => {
      const left = box.scrollLeft > 4;
      const right = box.scrollWidth - box.scrollLeft - box.clientWidth > 4;
      setSide((s) => (s.left === left && s.right === right ? s : { left, right }));
    };
    update();
    const watch = new ResizeObserver(update);
    watch.observe(box);
    if (box.firstElementChild) watch.observe(box.firstElementChild);
    box.addEventListener('scroll', update, { passive: true });
    return () => {
      watch.disconnect();
      box.removeEventListener('scroll', update);
    };
  }, deps);
  return { ref, ...side };
}

/** 保存していない内容があるときの確認の窓。アプリ内ブラウザでは標準の確認が出ないことがあるので、自前の窓で聞く（ToastProvider が置く） */
type Ask = (leave: () => void, stay?: () => void) => void;
let ask: Ask = (leave, stay) => (window.confirm('保存していない内容があります。このまま進むと、入力した内容は消えます。進みますか') ? leave() : stay?.());
export const setLeaveDialog = (f: Ask): void => void (ask = f);

/** 入力の欄を閉じる・別の日に切り替える前に確かめる。変えたところがなければ、そのまま進む */
export const discard = (dirty: boolean, go: () => void): void => (dirty ? ask(go) : go());

/** 今、確かめる必要のある画面の数（同じ画面に2つの入力欄があることもある） */
let guards = 0;

/**
 * 保存していない内容があるとき、画面を閉じる・移る前に確かめる。
 * 端末の「戻る」は止められないので、同じ画面の履歴を1つ足しておき、それが戻されたところで確かめる
 */
export function useUnsaved(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    guards += 1;
    const mark = () => {
      if ((history.state as { guard?: boolean } | null)?.guard) return;
      // 足した履歴を片付けるときに、見ている位置が動かないようにする
      history.scrollRestoration = 'manual';
      history.pushState({ ...(history.state as object | null), guard: true }, '');
    };
    mark();
    const leave = (e: BeforeUnloadEvent) => e.preventDefault();
    // 画面の中のリンクは、押したところで止めて確かめる
    const click = (e: MouseEvent) => {
      // 新しいタブで開く操作は、この画面を離れない
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!a || a.getAttribute('target') === '_blank' || /^(tel|mailto):|^#/.test(a.getAttribute('href') ?? '')) return;
      e.preventDefault();
      e.stopPropagation();
      ask(() => {
        window.removeEventListener('beforeunload', leave);
        document.removeEventListener('click', click, true);
        (a as HTMLElement).click();
      });
    };
    const back = () => {
      if ((history.state as { guard?: boolean } | null)?.guard) return;
      ask(() => {
        window.removeEventListener('popstate', back);
        window.removeEventListener('beforeunload', leave);
        history.back();
      }, mark);
    };
    window.addEventListener('beforeunload', leave);
    window.addEventListener('popstate', back);
    document.addEventListener('click', click, true);
    return () => {
      guards -= 1;
      window.removeEventListener('beforeunload', leave);
      window.removeEventListener('popstate', back);
      document.removeEventListener('click', click, true);
      // 保存したあと、足した履歴が残っていれば片付ける（「戻る」が1回空振りしないように）
      setTimeout(() => {
        if (guards > 0 || !(history.state as { guard?: boolean } | null)?.guard) return;
        window.addEventListener('popstate', () => (history.scrollRestoration = 'auto'), { once: true });
        history.back();
      }, 0);
    };
  }, [dirty]);
}
