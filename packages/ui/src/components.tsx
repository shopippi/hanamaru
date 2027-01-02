import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ErrorInfo,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { useLocation } from 'react-router-dom';
import type { LoadState } from './hooks.js';
import { useTight, focusSoon, useAction, useOnline, usePageEffects, useReturnFocus, setLeaveDialog } from './hooks.js';
import { OFFLINE_MESSAGE } from './api.js';
import { dateParts, fmtTime } from './format.js';
import { IconAlert, IconCheckCircle, IconChevronLeft, IconChevronRight, IconInfo, IconWifiOff } from './icons.js';

// 3つのロールで共通の部品（UI-06）

// --- ボタン ---------------------------------------------------------------

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** link: 下線の文字だけの操作。押したら待つことは、ボタンと同じに扱う */
  variant?: 'primary' | 'secondary' | 'ghost' | 'quiet' | 'link';
  block?: boolean;
  /**
   * 処理中は押せなくし、処理中の表示を出す（UI-13）。サーバーに送る操作のボタンには必ず渡す。
   * 渡したボタンは、電波がないあいだは送らず、オフラインであることを知らせる（PW-04）
   */
  pending?: boolean;
  pendingLabel?: string;
};

export function Button({ variant = 'primary', block, pending, pendingLabel = '処理中…', className, children, disabled, type = 'button', onClick, ...rest }: ButtonProps) {
  const online = useOnline();
  const offline = pending !== undefined && !online;
  const toast = useToast();
  const held = pending || offline;
  const cls = [variant === 'link' ? 'link-btn' : `btn btn-${variant}`, block ? 'btn-block' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    // 処理中・オフラインは disabled にしない。キーボードの位置が外れて、どこにいたか分からなくなるため
    <button type={held ? 'button' : type} className={cls} disabled={disabled && !held} aria-disabled={held || undefined} aria-busy={pending || undefined} onClick={pending ? undefined : offline ? () => toast(OFFLINE_RETRY, 'error') : onClick} {...rest} aria-label={pending ? undefined : rest['aria-label']}>
      {pending ? (
        <>
          <span className="spinner" aria-hidden="true" />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </button>
  );
}

// --- 入力欄（UI-16、UI-17、UI-19） ------------------------------------------

type FieldShell = {
  label: string;
  /** 欄の下に出す補足 */
  hint?: ReactNode;
  error?: string | undefined;
  /** 書かなくてもよい欄に「任意」と付ける */
  optional?: boolean;
  /** 欄の右に置く単位（「回」「時間前まで」など） */
  unit?: string;
};

function Shell({ id, label, hint, error, optional, unit, children }: FieldShell & { id: string; children: ReactNode }) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
        {optional && <span className="field-optional">任意</span>}
      </label>
      {unit ? (
        <span className="input-unit">
          {children}
          <span>{unit}</span>
        </span>
      ) : (
        children
      )}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
      {hint && (
        <span className="field-hint" id={`${id}-hint`}>
          {sentence(hint)}
        </span>
      )}
    </div>
  );
}

/** 誤りの理由。欄の下に出す（UI-16） */
export const FieldError = ({ id, children }: { id: string; children: ReactNode }) => (
  <span className="field-error" id={id}>
    <IconAlert size={18} />
    {sentence(children)}
  </span>
);

/** 文になっている説明には「。」を付ける（言葉だけの見出し・状態・例には付けない） */
const PREDICATE = /(ます|です|ません|ました|でした|ください|ましょう)$/;
export const sentence = (node: ReactNode): ReactNode => (typeof node === 'string' && PREDICATE.test(node) ? `${node}。` : node);

const described = (id: string, hint?: ReactNode, error?: string) =>
  [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;

export function TextField({ label, hint, error, optional, unit, required, ...rest }: FieldShell & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <Shell id={id} label={label} hint={hint} error={error} optional={optional} unit={unit}>
      <input id={id} className={unit ? 'input input-short' : 'input'} aria-invalid={error ? true : undefined} aria-required={required} aria-describedby={described(id, hint, error)} {...rest} />
    </Shell>
  );
}

export function TextArea({ label, hint, error, optional, unit, required, ...rest }: FieldShell & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <Shell id={id} label={label} hint={hint} error={error} optional={optional} unit={unit}>
      <textarea id={id} className="textarea" aria-invalid={error ? true : undefined} aria-required={required} aria-describedby={described(id, hint, error)} {...rest} />
    </Shell>
  );
}

export function Select({ label, hint, error, optional, unit, required, children, ...rest }: FieldShell & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <Shell id={id} label={label} hint={hint} error={error} optional={optional} unit={unit}>
      <select id={id} className="select" aria-invalid={error ? true : undefined} aria-required={required} aria-describedby={described(id, hint, error)} {...rest}>
        {children}
      </select>
      <PickedText />
    </Shell>
  );
}

/** 選んだ名前が欄の中で切れているときだけ、欄の下に全部書く。すぐ前の select を測る（文字を大きくしたとき: MB-09） */
export function PickedText() {
  const ref = useRef<HTMLSpanElement>(null);
  const [text, setText] = useState('');
  useEffect(() => {
    const box = ref.current?.previousElementSibling;
    if (!(box instanceof HTMLSelectElement)) return;
    const check = () => {
      const s = getComputedStyle(box);
      const pen = document.createElement('canvas').getContext('2d');
      const t = box.selectedOptions[0]?.text ?? '';
      if (!pen || box.clientWidth === 0) return;
      pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      setText(pen.measureText(t).width > box.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 1 ? t : '');
    };
    check();
    const watch = new ResizeObserver(check);
    watch.observe(box);
    return () => watch.disconnect();
  });
  return (
    <span ref={ref} className="type-full" aria-hidden="true">
      {text}
    </span>
  );
}

export function Checkbox({ label, ...rest }: { label: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="checkbox">
      <input type="checkbox" {...rest} />
      {label}
    </label>
  );
}

// --- 読み込み中・失敗・0件（UI-07〜12） ------------------------------------

/** 完成後と同じ配置・大きさの枠（UI-07） */
export function Skeleton({ lines = 1, block, width }: { lines?: number; block?: boolean; width?: string }) {
  if (block) return <div className="skeleton skeleton-block" aria-hidden="true" />;
  return (
    <div aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton skeleton-line" style={{ width: i === lines - 1 && lines > 1 ? '60%' : (width ?? '100%') }} />
      ))}
    </div>
  );
}

/** 一覧の読み込み中。1件ずつの高さを、出てくる行にそろえる */
export function RowsSkeleton({ rows = 6, tools }: { rows?: number; /** 上に絞り込みや切り替えがある画面 */ tools?: boolean }) {
  return (
    <div aria-hidden="true">
      {tools && <div className="skeleton" style={{ height: 48, marginBottom: 16 }} />}
      <ul className="list ruled">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i}>
            <div className="skeleton skeleton-line" style={{ width: '40%' }} />
            <div className="skeleton skeleton-line" style={{ width: '65%' }} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 左右に分かれた画面の読み込み中。狭いときは1列に並ぶ */
export function ColumnsSkeleton({ head }: { /** 上に全幅で出るもの */ head?: ReactNode }) {
  return (
    <div className="stack-lg" aria-hidden="true">
      {head}
      <div className="detail-cols">
        <RowsSkeleton rows={6} />
        <RowsSkeleton rows={4} />
      </div>
    </div>
  );
}

/** 月のカレンダーの読み込み中。見出しと7列のマスを、出てくる形にそろえる */
export function CalendarSkeleton() {
  return (
    <div className="cal-area" aria-hidden="true">
      <div className="cal-layout">
        <div className="cal">
          <div className="cal-head">
            <div className="skeleton" style={{ height: 24, width: '8rem', margin: '0 auto' }} />
          </div>
          <div className="cal-grid">
            {Array.from({ length: 35 }, (_, i) => (
              <span key={i} className="cal-day" />
            ))}
          </div>
        </div>
        <Skeleton lines={4} />
      </div>
    </div>
  );
}

/**
 * 読み込みの状態に応じて、スケルトン・失敗の表示・中身を出し分ける。
 * skeleton は完成後の画面と同じ大きさにする（画面がガタッと動かない）。
 */
export function Loadable<T>({
  state,
  reload,
  skeleton,
  children,
}: {
  state: LoadState<T>;
  reload: () => void;
  skeleton: ReactNode;
  children: (data: T) => ReactNode;
}) {
  // 読み込み中と、読み込めたことを読み上げる。中身が入れ替わっても、この要素は残す
  const waited = useRef(false);
  if (state.kind === 'loading') waited.current = true;
  const said = state.kind === 'loading' ? '読み込み中' : state.kind === 'ready' && waited.current ? '読み込みました' : '';
  return (
    <>
      <LoadableBody state={state} reload={reload} skeleton={skeleton}>
        {children}
      </LoadableBody>
      <span className="visually-hidden" role="status">
        {said}
      </span>
    </>
  );
}

function LoadableBody<T>({ state, reload: load, skeleton, children }: { state: LoadState<T>; reload: () => void; skeleton: ReactNode; children: (data: T) => ReactNode }) {
  // 押した「再読み込み」は読み込みが済むと消える。キーボードの位置がページの先頭へ飛ばないよう、中身の始まりへ移しておく
  const reload = () => {
    document.getElementById('main')?.focus({ preventScroll: true });
    load();
  };
  if (state.kind === 'ready') {
    return (
      <>
        {state.outdated && (
          <div className="outdated" role="status">
            <span>最新の内容を読み込めませんでした。</span>
            <button type="button" className="link-btn" onClick={reload}>
              再読み込み
            </button>
          </div>
        )}
        {children(state.data)}
      </>
    );
  }
  if (state.kind === 'error') return <LoadError message={state.message} onRetry={reload} />;
  return (
    <div aria-busy="true">
      {/* 0.3秒未満は透明にしてちらつきを防ぐ（UI-10）。場所だけは確保する */}
      <div style={{ visibility: state.kind === 'idle' ? 'hidden' : 'visible' }}>{skeleton}</div>
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="notice warning" role="alert">
      <span className="notice-icon" aria-hidden="true">
        <IconAlert />
      </span>
      <div className="notice-body stack-sm">
        <p>読み込めませんでした。</p>
        {message !== '読み込めませんでした' && <p>{sentence(message)}</p>}
        <div>
          <Button variant="secondary" onClick={onRetry}>
            再読み込み
          </Button>
        </div>
      </div>
    </div>
  );
}

/** 0件のときは空白にせず、理由と次の操作を出す（UI-12） */
export function Empty({ message, text, action }: { message: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <p>{sentence(message)}</p>
      {text && <p className="empty-text">{text}</p>}
      {action}
    </div>
  );
}

// --- 案内・警告（UI-02） ------------------------------------------------------

/** live: 待っているあいだに内容が変わるもの（お支払いの確認など）。変わったら読み上げる */
export function Notice({ children, icon, live }: { children: ReactNode; icon?: ReactNode; live?: boolean }) {
  return (
    <div className="notice" role={live ? 'status' : 'note'}>
      <span className="notice-icon" aria-hidden="true">
        {icon ?? <IconInfo />}
      </span>
      <div className="notice-body">{children}</div>
    </div>
  );
}

/**
 * 強い警告。色に頼らず、太い黒枠・警告アイコン・太字で目立たせる。
 * live: 押した結果として出すもの（送信の失敗など）。出たときに読み上げる。はじめから出ている案内には付けない
 */
export function Warning({ title, children, icon, live }: { title: string; children?: ReactNode; icon?: ReactNode; live?: boolean }) {
  return (
    <div className="notice warning" role={live ? 'alert' : 'note'}>
      <span className="notice-icon" aria-hidden="true">
        {icon ?? <IconAlert />}
      </span>
      <div className="notice-body">
        <p>
          <strong>{title}</strong>
        </p>
        {children && <div>{children}</div>}
      </div>
    </div>
  );
}

/** 画面の組み立てに失敗したとき、真っ白にせず、読み直しと戻り先を出す。resetKey（画面の場所）が変わったら、もう一度出してみる */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }
  override componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="stack crashed" role="alert">
        <h1>画面を表示できませんでした</h1>
        <p>もう一度読み込んでも出ないときは、時間をおいてお試しください。</p>
        <div className="row">
          <Button onClick={() => location.reload()}>もう一度読み込む</Button>
          <a className="btn btn-secondary" href="/">
            ホームへ戻る
          </a>
        </div>
      </div>
    );
  }
}

/** 画面ごとの受け皿。ほかの画面へ移れば、失敗した画面の表示は残らない */
export function PageBoundary({ children }: { children: ReactNode }) {
  return <ErrorBoundary resetKey={useLocation().pathname}>{children}</ErrorBoundary>;
}

// --- トースト（UI-14） --------------------------------------------------------

/** 知らせに付ける、その場で戻すためのボタン（押し間違えやすい操作だけ） */
type ToastAction = { label: string; run: () => void };
type Toast = { id: number; message: string; action?: ToastAction | undefined };
type ToastKind = 'success' | 'error';
const ToastContext = createContext<(message: string, kind?: ToastKind, action?: ToastAction) => void>(() => {});
/** 失敗の知らせ。確認の窓が開いているときは、窓の中に出す（窓の裏に隠れないように） */
const FailureContext = createContext<{ failures: Toast[]; clear: () => void; setCovered: (on: boolean) => void }>({ failures: [], clear: () => {}, setCovered: () => {} });

/**
 * 操作の結果の知らせ。うまくいったときは数秒で消える。
 * 失敗は、読み終わる前に消えないよう、閉じるか次の操作をするまで残す
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [failures, setFailures] = useState<Toast[]>([]);
  const [covered, setCovered] = useState(false);
  const seq = useRef(0);
  const { pathname } = useLocation();
  const clear = useCallback(() => setFailures((f) => (f.length ? [] : f)), []);
  // 「閉じる」を押すとボタンが消えるので、前にいた所（なければ本文）へ戻す
  const before = useRef<Element | null>(null);
  const dismiss = () => {
    clear();
    const back = before.current instanceof HTMLElement && before.current.isConnected && before.current !== document.body ? before.current : document.getElementById('main');
    back?.focus({ preventScroll: true });
  };
  const show = useCallback((message: string, kind: ToastKind = 'success', action?: ToastAction) => {
    const t = { id: ++seq.current, message, action };
    if (kind === 'error') {
      before.current = document.activeElement;
      setFailures([t]);
      return;
    }
    setFailures([]);
    setToasts((list) => [...list, t]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== t.id)), Math.max(action ? 8000 : 3500, message.length * 180));
  }, []);
  // ほかの画面へ移ったら、前の画面の失敗は残さない
  const shownOn = useRef(pathname);
  useEffect(() => {
    if (shownOn.current !== pathname) clear();
    shownOn.current = pathname;
  }, [pathname, clear]);
  return (
    <ToastContext.Provider value={show}>
      <FailureContext.Provider value={{ failures, clear, setCovered }}>
        {children}
        <LeaveDialog />
        <div className="toasts">
          <div role="status" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className="toast">
                <IconCheckCircle size={18} />
                <span>{t.message}</span>
                {t.action && (
                  <button type="button" className="link-btn" onClick={() => (setToasts((list) => list.filter((x) => x.id !== t.id)), t.action!.run())}>
                    {t.action.label}
                  </button>
                )}
              </div>
            ))}
          </div>
          <div aria-live="assertive">
            {!covered &&
              failures.map((t) => (
                <div key={t.id} className="toast toast-error">
                  <IconAlert size={18} />
                  <span>{t.message}</span>
                  <button type="button" className="link-btn" onClick={dismiss}>
                    閉じる
                  </button>
                </div>
              ))}
          </div>
        </div>
      </FailureContext.Provider>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

// --- 確認画面（UI-15） --------------------------------------------------------

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = '戻る',
  destructive,
  pending,
  confirmDisabled,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** 元に戻せない操作。残すほうを目立たせて、うっかり押さないようにする */
  destructive?: boolean;
  pending?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const titleId = useId();
  /** 下に続きがあるか（ボタンの上に線を出して、送れることを示す） */
  const [more, setMore] = useState(false);
  /** 中身を送れるとき。キーボードでも送れるように、位置を置けるようにする */
  const [long, setLong] = useState(false);
  /** 読むだけの窓なら、開いたときに中身も読み上げる。入力欄があるときは、欄の順に読んでもらう */
  const [readAll, setReadAll] = useState(false);
  const { failures, clear, setCovered } = useContext(FailureContext);
  const online = useOnline();
  // 開いているあいだの失敗は、この窓の中に出す。開いたとき・閉じたときに、前の失敗は消す
  useEffect(() => {
    if (!open) return;
    clear();
    setCovered(true);
    return () => setCovered(false);
  }, [open, clear, setCovered]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      scroll.current?.scrollTo(0, 0);
    }
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    const box = scroll.current;
    if (!open || !box || !content.current) return;
    setReadAll(!content.current.querySelector('input, select, textarea'));
    const update = () => (setMore(box.scrollHeight - box.scrollTop - box.clientHeight > 4), setLong(box.scrollHeight > box.clientHeight));
    update();
    const watch = new ResizeObserver(update);
    watch.observe(box);
    watch.observe(content.current);
    box.addEventListener('scroll', update, { passive: true });
    return () => {
      watch.disconnect();
      box.removeEventListener('scroll', update);
    };
  }, [open]);
  const close = () => (clear(), onCancel());
  // 端末の「戻る」を2回押すと、止めても窓が閉じることがある。送っている途中なら開き直し、そうでなければ「戻る」と同じに扱う
  const reopen = () => {
    if (!open) return;
    if (pending) ref.current?.showModal();
    else close();
  };
  return (
    <dialog ref={ref} className="dialog" aria-labelledby={titleId} aria-describedby={readAll ? `${titleId}-body` : undefined} onCancel={(e) => (e.preventDefault(), !pending && close())} onClose={reopen}>
      <div className={more ? 'dialog-body more' : 'dialog-body'}>
        {/* 中身が長いときは、ここだけを送る。下のボタンはいつも見える */}
        <div className="dialog-scroll" ref={scroll} {...(long ? { tabIndex: 0, role: 'region', 'aria-label': '確認の内容' } : {})}>
          <h2 id={titleId}>{title}</h2>
          <div id={`${titleId}-body`} ref={content}>
            {children}
          </div>
        </div>
        <div className="dialog-failure" aria-live="assertive">
          {open &&
            failures.map((f) => (
              <p key={f.id}>
                <IconAlert size={18} />
                {f.message}
              </p>
            ))}
          {open && !online && failures.length === 0 && (
            <p>
              <IconWifiOff size={18} />
              {OFFLINE_RETRY}
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <Button variant={destructive ? 'primary' : 'secondary'} onClick={close} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button variant={destructive ? 'secondary' : 'primary'} onClick={onConfirm} pending={!!pending} disabled={confirmDisabled}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

/** 書きかけのまま離れるときの確認（useUnsaved・discard から開く） */
function LeaveDialog() {
  const [asked, setAsked] = useState<{ leave: () => void; stay: (() => void) | undefined } | null>(null);
  useEffect(() => setLeaveDialog((leave, stay) => setAsked({ leave, stay })), []);
  return (
    <ConfirmDialog
      open={!!asked}
      title="保存していない内容があります"
      destructive
      confirmLabel="保存せずに進む"
      cancelLabel="入力に戻る"
      onCancel={() => (setAsked(null), asked?.stay?.())}
      onConfirm={() => (setAsked(null), setTimeout(() => asked?.leave(), 0))}
    >
      <p>このまま進むと、入力した内容は消えます。</p>
    </ConfirmDialog>
  );
}

/** 設定などの、まとめて保存する帯。変えたところがあるあいだ、画面の下に付いてくる */
export function SaveBar({ changed, pending, disabled, onSave, onReset }: { changed: boolean; pending: boolean; disabled?: boolean; onSave: () => void; onReset: () => void }) {
  const status = useRef<HTMLSpanElement>(null);
  const off = !changed || disabled;
  return (
    <div className={changed ? 'save-bar changed' : 'save-bar'}>
      <span role="status" ref={status} tabIndex={-1}>{changed ? '未保存の変更があります' : '変更はありません'}</span>
      <div className="row">
        {changed && (
          <Button variant="quiet" onClick={() => (onReset(), focusSoon(() => status.current))} disabled={pending}>
            元に戻す
          </Button>
        )}
        {/* 保存したあとにキーボードの位置が外れないよう、disabled にはしない */}
        <Button onClick={() => !off && onSave()} pending={pending} {...(off && !pending ? { 'aria-disabled': true } : {})}>
          保存する
        </Button>
      </div>
    </div>
  );
}

/** 帯のログアウト。押し間違えても、確かめてからログアウトする */
export function LogoutButton({ onLogout }: { onLogout: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  const logout = useAction(async () => {
    try {
      await onLogout();
    } catch {
      toast(LOGOUT_FAILED, 'error');
    }
  });
  return (
    <>
      <button type="button" className="appbar-end appbar-logout" onClick={() => setAsking(true)}>
        ログアウト
      </button>
      <ConfirmDialog
        open={asking}
        title="ログアウトしますか"
        confirmLabel="ログアウトする"
        pending={logout.pending}
        onCancel={() => setAsking(false)}
        onConfirm={() => void logout.run()}
      >
        <p>次に開くときは、メールアドレスとパスワードが必要です。</p>
      </ConfirmDialog>
    </>
  );
}

export const LOGOUT_FAILED = 'ログアウトできませんでした。電波のある場所で、もう一度お試しください';

// --- オフライン（PW-04） ---------------------------------------------------------

export const OFFLINE_RETRY = 'オフラインです。電波のある場所で、もう一度押してください';

/** 電波が切れたときに読み上げられるよう、入れ物はいつも置いておく */
export function OfflineBanner() {
  const online = useOnline();
  return (
    <div className="offline" role="status">
      {!online && (
        <Warning title={OFFLINE_MESSAGE} icon={<IconWifiOff />}>
          予約や保存は、電波のある場所で行ってください。
        </Warning>
      )}
    </div>
  );
}

/** オフラインのときは押せないボタン */
export function OnlineButton(props: Parameters<typeof Button>[0]) {
  const online = useOnline();
  return <Button {...props} disabled={props.disabled || !online} />;
}

// --- ページの見出し・区切り --------------------------------------------------------

/** ページの見出し。右側に主な操作を置く */
export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { to: string; label: string; as?: (p: { to: string; className: string; children: ReactNode }) => ReactNode };
}) {
  return (
    <header className="page-header">
      {back && (
        <div className="back-row">
          {back.as ? (
            back.as({ to: back.to, className: 'back', children: <><IconChevronLeft size={16} />{back.label}</> })
          ) : (
            <a className="back" href={back.to}>
              <IconChevronLeft size={16} />
              {back.label}
            </a>
          )}
        </div>
      )}
      <div className="page-header-text">
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  );
}

/** 画面を移ったときの題名・位置・読み上げの始まり（hooks の usePageEffects）。BrowserRouter の中に1つ置く */
export function PageEffects({ site }: { site: string }) {
  usePageEffects(useLocation().pathname, site);
  return null;
}

/** ない URL を開いたとき。メニューは出したまま、戻り先を示す */
export function NotFound({ home = '/' }: { home?: string }) {
  return (
    <div className="stack">
      <h1>ページが見つかりません</h1>
      <p>リンクが古いか、アドレスが間違っているようです。</p>
      <p>
        <a className="btn btn-secondary" href={home}>
          ホームへ戻る
        </a>
      </p>
    </div>
  );
}

/** キーボードや読み上げで、メニューを飛ばして本文へ移るリンク */
export const SkipLink = () => (
  <a className="skip-link" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}>
    本文へ移る
  </a>
);

/** 枠で囲んだまとまり。見出しと右側の操作を持てる */
export function Panel({
  title,
  actions,
  children,
  flush,
  footer,
  onClose,
  id,
  className,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  footer?: ReactNode;
  /** 一覧の上に開く欄。見出しの右に「閉じる」を出す（閉じ方はどの欄も同じ） */
  onClose?: () => void;
  id?: string;
  className?: string;
}) {
  useReturnFocus(!!onClose);
  return (
    <section className={['panel', onClose ? 'opened' : '', className ?? ''].filter(Boolean).join(' ')} id={id}>
      {(title || actions || onClose) && (
        <div className="panel-header">
          {title && <h2>{title}</h2>}
          {(actions || onClose) && (
            <div className="row">
              {actions}
              {onClose && (
                <button type="button" className="link-btn" onClick={onClose}>
                  閉じる
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <div className={flush ? 'panel-body flush' : 'panel-body'}>{children}</div>
      {footer && <div className="panel-footer">{footer}</div>}
    </section>
  );
}

/** いくつかから1つを選ぶ切り替え。3つ以上や名前の長いもの（講師・お子さま）は many で折り返す */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  full,
  many,
  disabled,
  caption,
}: {
  label: string;
  /** 見出しを左に出す（画面に同じ形の切り替えが並ぶとき） */
  caption?: boolean;
  value: T;
  /** [値, 名前, 顔写真（無い人は null）, 名前の下の補足] */
  options: readonly (readonly [T, string, (string | null)?, string?])[];
  onChange: (v: T) => void;
  /** 横幅いっぱいに広げる */
  full?: boolean;
  many?: boolean;
  /** 処理中。disabled にすると、キーボードの位置が外れるので、押しても動かないようにするだけ */
  disabled?: boolean;
}) {
  const group = (
    <div className={['segmented', full ? 'full' : '', many ? 'many' : ''].join(' ').trim()} role="group" aria-label={label}>
      {options.map(([k, text, image, note]) => (
        <button key={k} type="button" aria-pressed={value === k} aria-disabled={disabled || undefined} onClick={() => !disabled && onChange(k)}>
          {image !== undefined && <Avatar name={text} photo={image} size={34} />}
          {note ? (
            <span>
              {text}
              <span className="seg-note">{note}</span>
            </span>
          ) : (
            text
          )}
        </button>
      ))}
    </div>
  );
  return caption ? (
    <div className="segmented-row">
      <span className="small muted" aria-hidden="true">
        {label}
      </span>
      {group}
    </div>
  ) : (
    group
  );
}

/** 年・月・日の数字を、「年」「月」より大きく見せる（「2027年1月」） */
export const BigDigits = ({ children }: { children: string }) => (
  <>
    {children.split(/(\d+)/).map((part, i) =>
      i % 2 ? (
        <span key={i} className="fig">
          {part}
        </span>
      ) : (
        part
      ),
    )}
  </>
);

/**
 * 前後に送る見出し（週・月）。どの画面でも同じ形で、スマホでは左右の矢印と真ん中の名前、幅があれば名前のすぐ右に矢印。
 * words: 矢印に「前の週」「次の週」の文字も出す。1段に入らないときは、矢印だけにする
 */
export function Stepper({ words, label, prev, next, onPrev, onNext, canPrev = true, canNext = true, as: As = 'h2' }: { words?: boolean; label: ReactNode; prev: string; next: string; onPrev: () => void; onNext: () => void; canPrev?: boolean; canNext?: boolean; as?: 'h2' | 'h3' | 'p' }) {
  const box = useTight<HTMLDivElement>('.btn, .week-nav-label');
  return (
    <div ref={box} className={words ? 'week-nav words' : 'week-nav'}>
      <button type="button" className={words ? 'btn' : 'btn btn-icon'} aria-label={words ? undefined : prev} aria-disabled={!canPrev || undefined} onClick={() => canPrev && onPrev()}>
        <IconChevronLeft />
        {words && <span>{prev}</span>}
      </button>
      <As className="week-nav-label" aria-live="polite">
        {typeof label === 'string' ? <BigDigits>{label}</BigDigits> : label}
      </As>
      <button type="button" className={words ? 'btn' : 'btn btn-icon'} aria-label={words ? undefined : next} aria-disabled={!canNext || undefined} onClick={() => canNext && onNext()}>
        {words && <span>{next}</span>}
        <IconChevronRight />
      </button>
    </div>
  );
}

/** 顔写真。まだ無い人は、名字の1文字を同じ大きさの枠に入れる */
export function Avatar({ name, photo, size = 64 }: { name: string; photo?: string | null; size?: number }) {
  return photo ? (
    <img className="profile-photo" src={photo} alt="" width={size} height={size} style={{ width: size, height: size }} />
  ) : (
    <span className="profile-photo photo-empty" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {[...name.trim()][0]}
    </span>
  );
}

/** メールアドレス。長いときは「@」の前で折り返す */
export function MailText({ children }: { children: string }) {
  const at = children.lastIndexOf('@');
  return at < 1 ? children : (
    <>
      {children.slice(0, at)}
      <wbr />
      {children.slice(at)}
    </>
  );
}

/** レッスンの種類の名前。「ポピュラーピアノ（対面）60分」は、「（対面）60分」をひとまとまりで折り返す */
export function LessonName({ children }: { children: string }) {
  const at = children.lastIndexOf('（');
  return at < 1 || children.length - at > 12 ? children : (
    <>
      {children.slice(0, at)}
      <wbr />
      <span className="lesson-sub">{children.slice(at)}</span>
    </>
  );
}

/** 「松田 悠義・ポピュラーピアノ（対面）60分」。狭くて2段になるときは、「・」を出さずに講師とレッスンを分ける */
export function LessonLine({ teacher, lesson }: { teacher: string; lesson: string }) {
  return (
    <span className="dot-line">
      <span>{teacher}</span>{' '}
      <span>
        <LessonName>{lesson}</LessonName>
      </span>
    </span>
  );
}

/** 左に見出しのマス、右に値を置く1行（.rows の中で使う） */
export function Row({ id, title, children }: { id: string; title: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <div>{children}</div>
    </section>
  );
}

/** 今日の日付を大きく出す見出し（管理のホーム、講師の担当レッスン）。label は読み上げる画面の名前 */
export function DayDate({ at, label }: { at: Date | string; label: string }) {
  const p = dateParts(at);
  return (
    <span className="day-date">
      <span className="visually-hidden">{label} </span>
      <span className="visually-hidden">{`${p.month}月${p.day}日`}</span>
      <strong className="num" aria-hidden="true">
        {p.day}
      </strong>
      <span>
        <span aria-hidden="true">{p.month}月</span>
        <span>{p.weekday}曜</span>
      </span>
    </span>
  );
}

/** 今日の予約を1文で。次がいつ・だれかを、開いてすぐ分かるように */
export function todayLine(what: string, list: { startsAt: string; who: string }[]): ReactNode {
  if (list.length === 0) return `今日の${what}はありません。`;
  const next = list.find((r) => new Date(r.startsAt) > new Date());
  return (
    <>
      <span className="unit">
        今日の{what}は{list.length}件。
      </span>
      {next ? (
        <span className="unit">
          次は{fmtTime(next.startsAt)}、<span className="unit">{next.who}です。</span>
        </span>
      ) : (
        <span className="unit">すべて始まりました。</span>
      )}
    </>
  );
}

/** 今日の面に並べるマスの数。これより多い日は、残りを「ほか5件」にまとめる */
const DAY_CELLS = 12;

/** 今日の面の1マス。生徒の回数券と同じ形で、次の予約だけを白くする */
export interface DayItem {
  startsAt: string;
  endsAt: string;
  name: string;
  pending: boolean;
}

/** 今日の面。日付を見出しにして、右に今日のことを1文で、下に今日の予約を時刻の順に並べる（管理のホーム、講師の担当レッスン） */
export function DayPanel({ label, children, items = [] }: { label: string; children: ReactNode; items?: DayItem[] }) {
  const now = Date.now();
  const next = items.find((r) => new Date(r.endsAt).getTime() > now);
  return (
    <header className="day-panel">
      <h1>
        <DayDate at={new Date()} label={label} />
      </h1>
      <p>{children}</p>
      {items.length > 0 && (
        <ol className="day-items" aria-label="今日の予定">
          {items.slice(0, items.length > DAY_CELLS ? DAY_CELLS - 1 : DAY_CELLS).map((r, i) => (
            <li key={i} className={r === next ? 'next' : new Date(r.endsAt).getTime() <= now ? 'past' : r.pending ? 'pending' : undefined}>
              <strong className="num">{fmtTime(r.startsAt)}</strong>
              <span>{r.name}</span>
            </li>
          ))}
          {items.length > DAY_CELLS && <li>ほか{items.length - DAY_CELLS + 1}件</li>}
        </ol>
      )}
    </header>
  );
}

/** 一覧の左に置く日付のマス。今年でなければ年も出す */
export function DayCell({ at, as: As = 'p', month = true }: { at: Date | string; as?: 'p' | 'h2' | 'h3'; month?: boolean }) {
  const p = dateParts(at);
  return (
    <As className={month ? 'day-cell' : 'day-cell day-only'}>
      {p.otherYear && <span className="num">{p.year}年<br /></span>}
      {month && `${p.month}月`}
      <strong>
        {p.day}
        {!month && <span className="visually-hidden">日</span>}
      </strong>
      {p.weekday}
      <span className={month ? undefined : 'visually-hidden'}>曜</span>
    </As>
  );
}
