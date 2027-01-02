import type { Page } from '@playwright/test';

/** 画面の中で見た目の問題を探す。見つかったものを文で返す */
export async function layoutIssues(page: Page): Promise<string[]> {
  // スマホの表示では、中身が広いと画面全体が縮んで innerWidth も広がるため、端末の幅と比べる
  const W = page.viewportSize()!.width;
  return page.evaluate(async (W) => {
    const issues: string[] = [];
    const visible = (e: Element) => {
      // 閉じた <details> の中身は見えていない（ブラウザによっては大きさを返す）
      if (e.closest('details:not([open])') && !e.closest('summary')) return false;
      // 1件ずつ積む表では、列の見出しは読み上げのためだけに残している
      const head = e.closest('.rows-sm thead');
      if (head && getComputedStyle(head).position === 'absolute') return false;
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && !e.closest('[aria-hidden="true"],.visually-hidden');
    };
    const label = (e: Element) =>
      `${e.tagName.toLowerCase()}${typeof (e as HTMLElement).className === 'string' && (e as HTMLElement).className ? '.' + (e as HTMLElement).className.trim().split(/\s+/).slice(0, 2).join('.') : ''} 「${((e as HTMLElement).innerText || e.getAttribute('aria-label') || '').trim().slice(0, 20)}」`;
    // 横に送る作りの部品（日付の帯・表・タブ）は、中身が幅を超えてよい
    const scroller = '.table-wrap,.tabs,.timetable-wrap';
    const all = [...document.querySelectorAll('body *')].filter(visible);

    if (document.documentElement.scrollWidth > W + 1) issues.push(`ページが横にはみ出している（${document.documentElement.scrollWidth}px）`);
    for (const e of all) {
      if (e.closest(scroller)) continue;
      const r = e.getBoundingClientRect();
      if (r.right > W + 1) issues.push(`画面の右へはみ出している ${label(e)}`);
    }
    // 値が入らずに崩れた文
    const broken = /undefined|NaN|\[object |Invalid Date|null[回円日月人件]/.exec(document.body.innerText);
    if (broken) issues.push(`文が崩れている 「${document.body.innerText.slice(Math.max(0, broken.index - 15), broken.index + 15)}」`);
    // 枠からのはみ出し（長い URL など）
    for (const e of document.querySelectorAll('p,span,a,strong,dd,li,h1,h2,h3')) {
      if (!visible(e) || e.closest(scroller)) continue;
      const parent = e.parentElement;
      if (!parent || getComputedStyle(parent).overflowX !== 'visible') continue;
      if (e.getBoundingClientRect().right > parent.getBoundingClientRect().right + 2) issues.push(`枠からはみ出している ${label(e)}`);
    }
    // 文章の中の折り返せない文字列（URL など）が、段落の幅を超えている（飾りの図は数えない）
    for (const e of document.querySelectorAll('p,dd,li,h1,h2,h3,label')) {
      if (!visible(e) || e.closest(scroller)) continue;
      const el = e as HTMLElement;
      if (getComputedStyle(el).overflowX !== 'visible' || el.scrollWidth <= el.clientWidth + 2) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const right = el.getBoundingClientRect().right;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        if (!t.textContent?.trim() || t.parentElement!.closest('.visually-hidden')) continue;
        range.selectNodeContents(t);
        if ([...range.getClientRects()].some((r) => r.right > right + 2)) {
          issues.push(`文が枠からはみ出している ${label(e)}`);
          break;
        }
      }
    }
    // 文字の切れ（省略記号や行数の指定で、わざと切っているものは除く）
    for (const e of document.querySelectorAll('h1,h2,h3,p,span,strong,a,button,label,dd,dt,td,th,li')) {
      if (!visible(e)) continue;
      const s = getComputedStyle(e);
      if (s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none')) continue;
      const el = e as HTMLElement;
      if ((s.overflowX === 'hidden' || s.overflow === 'hidden') && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) issues.push(`文字が切れている ${label(e)}`);
    }
    // ボタンや札から、文字がはみ出していないか（文字を大きくしたときに起こりやすい）
    for (const box of document.querySelectorAll('.btn,.badge-strong,.portal-tag,.choice,.slot,.segmented button,.tabs button,.tabbar a,.tabbar button,.nav-link,.day-cell,.cal-day')) {
      if (!visible(box) || box.closest('.tabs')) continue;
      const b = box.getBoundingClientRect();
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        if (!t.textContent?.trim() || t.parentElement!.closest('.visually-hidden') || !visible(t.parentElement!)) continue;
        const range = document.createRange();
        range.selectNodeContents(t);
        const q = range.getBoundingClientRect();
        if (q.width && (q.left < b.left - 2 || q.right > b.right + 2 || q.top < b.top - 4 || q.bottom > b.bottom + 4)) {
          issues.push(`文字が枠から出ている ${label(box)}`);
          break;
        }
      }
    }
    // 入力欄の高さが、文字の高さに足りているか
    for (const e of document.querySelectorAll('select,input:not([type=checkbox]):not([type=radio]):not([type=file])')) {
      if (visible(e) && e.clientHeight < parseFloat(getComputedStyle(e).fontSize) * 1.2) issues.push(`入力欄の文字が上下で切れている ${label(e)}`);
    }
    // 下のタブのお知らせの点が、タブの中にあり、文字に重ならない
    for (const dot of document.querySelectorAll('.tab-dot')) {
      if (!visible(dot)) continue;
      const d = dot.getBoundingClientRect();
      const tab = dot.closest('a,button')!;
      const t = tab.getBoundingClientRect();
      const text = tab.querySelector('.tab-label')?.getBoundingClientRect();
      if (d.left < t.left || d.right > t.right || d.top < t.top || d.bottom > t.bottom) issues.push('お知らせの点がタブの外に出ている');
      if (text && d.right > text.left && d.left < text.right && d.bottom > text.top + 2) issues.push('お知らせの点がタブの文字に重なっている');
    }
    // 画面に貼り付く帯（上の帯・下のタブ・保存の帯）が、高さの3分の1を超えない
    const fixed = [...document.querySelectorAll('.appbar,.tabbar,.save-bar')].filter((e) => visible(e) && ['fixed', 'sticky'].includes(getComputedStyle(e).position)).reduce((n, e) => n + e.getBoundingClientRect().height, 0);
    if (fixed > window.innerHeight * 0.34) issues.push(`上下の帯が画面の${Math.round((fixed / window.innerHeight) * 100)}%をふさいでいる`);
    // 確認画面は、画面に収まり、ボタンがいつも見えている
    const dialog = document.querySelector('dialog[open].dialog');
    if (dialog) {
      const inView = (e: Element) => {
        const r = e.getBoundingClientRect();
        return r.top >= -1 && r.bottom <= window.innerHeight + 1;
      };
      // スマホでは下の端に付き、パソコンでは上下の真ん中に出る
      const d = dialog.getBoundingClientRect();
      const below = window.innerHeight - d.bottom;
      if (W < 600 ? below > 1 : Math.abs(d.top - below) > 2) issues.push(`確認画面の位置がずれている（上${Math.round(d.top)}px、下${Math.round(below)}px）`);
      if (!inView(dialog)) issues.push('確認画面が画面に収まっていない');
      for (const b of dialog.querySelectorAll('.dialog-actions .btn')) if (!inView(b)) issues.push(`確認画面のボタンが見えない ${label(b)}`);
      const scroll = dialog.querySelector('.dialog-scroll')!.getBoundingClientRect();
      if (scroll.height < 60) issues.push(`確認画面の中身が見えない（${Math.round(scroll.height)}px）`);
    }
    // 小さすぎる文字（10px 未満）
    for (const e of all) {
      const hasText = [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (hasText && parseFloat(getComputedStyle(e).fontSize) < 10) issues.push(`文字が小さすぎる（${getComputedStyle(e).fontSize}） ${label(e)}`);
    }
    // 押せる高さを広げるための余白（マイナスの margin で打ち消した分）は、見た目の大きさに数えない
    const seen = (e: Element) => {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      // 背景や枠のある部品は、余白も見えているので数える
      const plain = s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.borderTopWidth === '0px';
      const cut = (margin: string) => (plain ? Math.max(0, -parseFloat(margin)) : 0);
      return { left: r.left, right: r.right, top: r.top + cut(s.marginTop), bottom: r.bottom - cut(s.marginBottom) };
    };
    // 重なり（同じ親の中の、普通に並んでいる要素どうし）
    const parents = new Set(all.map((e) => e.parentElement));
    for (const parent of parents) {
      if (!parent) continue;
      const kids = [...parent.children].filter(
        (k) =>
          visible(k) &&
          // 文の途中で折り返す要素は、四角で比べると重なって見えるので除く
          getComputedStyle(k).display !== 'inline' &&
          !['fixed', 'sticky', 'absolute'].includes(getComputedStyle(k).position) && !k.matches('dialog,svg,input[type=radio],input[type=checkbox]'),
      );
      for (let i = 0; i < kids.length; i++)
        for (let j = i + 1; j < kids.length; j++) {
          const ka = kids[i]!;
          const kb = kids[j]!;
          const a = seen(ka);
          const b = seen(kb);
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 2 && oy > 2) issues.push(`重なっている ${label(ka)} と ${label(kb)}`);
        }
    }
    // 重なり（親の違う、ボタン・リンク・見出し・入力欄どうし）。貼り付く帯と、重ねて出す部品は除く
    const open = document.querySelector('dialog[open]');
    const marks = [...(open ?? document).querySelectorAll('button,a[href],h1,h2,h3,select,input,summary')].filter((e) => {
      if (!visible(e) || e.closest('.appbar,.tabbar,.sidebar,.save-bar,.toast,.toasts,.cal,' + scroller) || e.matches('input[type=radio],input[type=checkbox],input[type=file]')) return false;
      for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) if (['absolute', 'fixed', 'sticky'].includes(getComputedStyle(p).position)) return !!open;
      return true;
    });
    // 途中で折り返すリンクは、行ごとの四角で比べる。送って見る枠の中で、いま隠れている分は数えない
    const boxes = marks.map((e) => {
      const rects = getComputedStyle(e).display === 'inline' ? [...e.getClientRects()].map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })) : [seen(e)];
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
        if (getComputedStyle(p).overflowY === 'visible') continue;
        const c = p.getBoundingClientRect();
        for (const r of rects) (r.top = Math.max(r.top, c.top)), (r.bottom = Math.min(r.bottom, c.bottom));
      }
      return rects;
    });
    for (let i = 0; i < marks.length; i++)
      for (let j = i + 1; j < marks.length; j++) {
        const a = marks[i]!;
        const b = marks[j]!;
        if (a.contains(b) || b.contains(a)) continue;
        if (boxes[i]!.some((x) => boxes[j]!.some((y) => Math.min(x.right, y.right) - Math.max(x.left, y.left) > 3 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 3))) issues.push(`押せる所が重なっている ${label(a)} と ${label(b)}`);
      }
    // 余白を打ち消して広げた分も含めて、押せる所どうしが重なっていないか（上の比較は見た目の大きさだけを見ている）
    const taps = marks.filter((e) => e.matches('button,.btn,.link-btn'));
    for (let i = 0; i < taps.length; i++)
      for (let j = i + 1; j < taps.length; j++) {
        const a = taps[i]!.getBoundingClientRect();
        const b = taps[j]!.getBoundingClientRect();
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 8) issues.push(`広げた押せる所が重なっている ${label(taps[i]!)} と ${label(taps[j]!)}`);
      }
    // 押せる所は縦横44px以上（UI-04）。カレンダーのマスは7列で幅が決まるので除く
    for (const e of document.querySelectorAll('button,.btn,.choice,.tabbar a,select,input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden])')) {
      if (!visible(e) || e.closest('.cal')) continue;
      const r = e.getBoundingClientRect();
      // 週の表の30分の枠は、高さが時間を表す。押せる所は ::after で44pxに広げてある
      if (e.matches('.wg-item.short') && r.width >= 44 && parseFloat(getComputedStyle(e, '::after').height) >= 44) continue;
      if (r.width < 44 || r.height < 44) issues.push(`押せる所が小さい（${Math.round(r.width)}x${Math.round(r.height)}） ${label(e)}`);
    }
    // それだけで置いたリンク（行の名前、電話、次の画面へ）も同じ。文の途中のリンクは除く（WCAG 2.5.8 の例外）
    for (const e of document.querySelectorAll('main a[href]')) {
      if (!visible(e) || e.matches('.btn') || e.closest('.row-link td[data-m=title]')) continue;
      const own = (e as HTMLElement).innerText.trim();
      const around = [...e.parentElement!.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE || (n instanceof HTMLElement && getComputedStyle(n).display === 'inline' && !n.matches('a'))).some((n) => n.textContent!.trim());
      const r = e.getBoundingClientRect();
      if (own && !around && r.height < 43.5) issues.push(`リンクが低い（${Math.round(r.height)}px） ${label(e)}`);
    }
    // 1〜3文字ずつ縦に並んでしまった文字（幅を取り合って押しつぶされたとき）
    for (const e of all) {
      // 今日のマスの名前は2行までで切っている
      if (e.closest('.cal,.timetable,.tabbar,.day-items')) continue;
      for (const n of e.childNodes) {
        if (n.nodeType !== Node.TEXT_NODE || (n.textContent?.trim().length ?? 0) < 4) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        const widest = Math.max(0, ...rects.map((r) => r.width));
        if (new Set(rects.map((r) => Math.round(r.top))).size >= 3 && widest < parseFloat(getComputedStyle(e).fontSize) * 3.5) issues.push(`文字が縦に細長く並んでいる ${label(e)}`);
      }
    }
    // いちばん下まで送ったとき、最後の中身が下のタブに隠れない
    const bar = [...document.querySelectorAll('.tabbar')].find((b) => getComputedStyle(b).position === 'fixed');
    const main = document.querySelector('main');
    if (bar && main && visible(bar) && !document.querySelector('dialog[open]')) {
      // いちばん下まで送り切るまで待つ（読み込みで高さが伸びることがある）
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const atEnd = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
      for (let i = 0; i < 30 && (i === 0 || !atEnd()); i++) {
        window.scrollTo(0, document.documentElement.scrollHeight);
        await frame();
      }
      const top = bar.getBoundingClientRect().top;
      let lastEl: Element | null = null;
      let last = 0;
      for (const e of main.querySelectorAll('*')) {
        if (!visible(e)) continue;
        const b = e.getBoundingClientRect().bottom;
        if (b > last) (last = b), (lastEl = e);
      }
      if (lastEl && last <= window.innerHeight + 1 && last > top + 1) issues.push(`いちばん下の中身が下のタブに隠れている（${Math.round(last)} > ${Math.round(top)}） ${label(lastEl)} scrollY=${Math.round(window.scrollY)}`);
      window.scrollTo(0, 0);
    }
    return [...new Set(issues)];
  }, W);
}

/** 端末の「文字の大きさ」を変えたときの表示にする */
export async function scaleText(page: Page, how: 'text' | 'root', scale: number) {
  if (how === 'root') {
    // iPhone のホーム画面アプリ: 基準の文字の大きさが変わる（packages/ui/src/text-size.ts）
    await page.evaluate((z) => void (document.documentElement.style.fontSize = `${16 * z}px`), scale);
  } else {
    // Android と LINE などのアプリ内ブラウザ: 文字だけが、その場の大きさの何倍かになる
    // 途中で描き直された文字（元の大きさに戻る）もそろうように、いったん戻してから全部を測り直す。描き直しが落ち着くまでくり返す
    for (let i = 0; i < 5; i++) {
      if (i > 0) {
        await page.clock.runFor(300);
        await page.waitForTimeout(120);
        if ((await unscaledText(page)).length === 0) break;
      }
    await page.evaluate((z) => {
      for (const e of document.querySelectorAll<HTMLElement>('[data-scaled]')) {
        e.style.fontSize = '';
        e.style.lineHeight = '';
      }
      const before = [...document.querySelectorAll<HTMLElement>('body, body *')].map((e) => {
        const s = getComputedStyle(e);
        return [e, parseFloat(s.fontSize), s.lineHeight] as const;
      });
      for (const [e, size, line] of before) {
        e.style.fontSize = `${size * z}px`;
        e.dataset.scaled = '1';
        if (line.endsWith('px')) e.style.lineHeight = `${parseFloat(line) * z}px`;
      }
    }, scale);
    }
  }
}

/** 拡大したあとで描き直されて、元の大きさに戻った文字。あれば、拡大した画面を測れていない */
export const unscaledText = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((e) => !e.dataset.scaled && !(e instanceof SVGElement) && [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()) && e.getClientRects().length > 0)
      .map((e) => `文字が拡大されていない「${e.textContent!.trim().slice(0, 20)}」`),
  );
