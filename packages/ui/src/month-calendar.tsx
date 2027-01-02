import { Fragment, type ReactNode } from 'react';
import { BigDigits } from './components.js';
import { IconChevronLeft, IconChevronRight } from './icons.js';
import { fmtDateKey, fmtMonth, WEEKDAY_LABELS, weekdayOfKey } from './format.js';
import { useTight } from './hooks.js';

// 月のカレンダー（AV-06、AV-07）。教室の受付日と講師の空き時間の設定で同じ部品を使う（UI-06）

/** 'YYYY-MM' を n か月ずらす */
export const shiftMonthKey = (m: string, n: number) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const idx = y * 12 + mo - 1 + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
};

/** その月の日付（'YYYY-MM-DD'）を並べる */
export const datesOfMonth = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`);
};

/** スマホの狭いマス用に、0分は書かない。13:00〜14:30 → 13〜14:30 */
const hourRange = (start: string, end: string) => `${shortTime(start)}〜${shortTime(end)}`;
const shortTime = (t: string) => (t.endsWith(':00') ? String(Number(t.slice(0, 2))) : `${Number(t.slice(0, 2))}${t.slice(2)}`);

/** 続いている・重なっている時間帯を1つにまとめ、早い順に並べる */
export function mergeRanges(list: readonly { startTime: string; endTime: string }[]): { startTime: string; endTime: string }[] {
  const out: { startTime: string; endTime: string }[] = [];
  for (const w of [...list].sort((a, b) => a.startTime.localeCompare(b.startTime))) {
    const last = out.at(-1);
    if (last && w.startTime <= last.endTime) last.endTime = w.endTime > last.endTime ? w.endTime : last.endTime;
    else out.push({ startTime: w.startTime, endTime: w.endTime });
  }
  return out;
}

/** マスの中の1行。スマホでは短い書き方（short）を出す。short を渡さなければ、広いマスにだけ出す。count は予約の件数（下の端に太字） */
export function CalLine({ full, short, count, time }: { full: string; short?: string; count?: boolean; time?: boolean }) {
  // 広いマスでは「〜」のあとで折り返してよい。狭いマスの短い書き方は折り返さず、入らなければ始まりだけにする
  const text = (s: string) => s.split(/(?<=〜)/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
  return (
    <span className={count ? 'cal-line count' : time ? 'cal-line time' : 'cal-line'}>
      <span className="cal-full">{text(full)}</span>
      {short && <span className="cal-short">{short}</span>}
    </span>
  );
}

/**
 * マスの中の時間帯。スマホでは1つめと「ほか1」、パソコンでは2つまで。
 * 時刻が入らなくなったら始まりだけ（「15〜」）、それも入らなければ mini（「空き」「受付」）だけにする。くわしい時刻は、日を選ぶと大きく出る
 */
export function CalTimes({ spans, mini }: { spans: readonly { startTime: string; endTime: string }[]; mini: string }) {
  const range = (s: { startTime: string; endTime: string }) => <CalLine key={s.startTime} time full={`${s.startTime}〜${s.endTime}`} short={hourRange(s.startTime, s.endTime)} />;
  if (spans.length === 0) return null;
  return (
    <>
      {range(spans[0]!)}
      {spans.length === 2 && <CalLine time full={`${spans[1]!.startTime}〜${spans[1]!.endTime}`} short="ほか1" />}
      {spans.length > 2 && <CalLine time full={`ほか${spans.length - 1}つ`} short={`ほか${spans.length - 1}`} />}
      <span className="cal-line mini">
        <span className="cal-from">{shortTime(spans[0]!.startTime)}〜</span>
        <span className="cal-word">{mini}</span>
      </span>
    </>
  );
}

/** 時刻の読み方。その月のマスに実際に出ている時刻を例にする */
export function CalKey({ days, children }: { days: { startTime: string; endTime: string }[][]; children: string }) {
  const day = days.find((d) => d.length > 0);
  const first = day && mergeRanges(day)[0];
  return first ? (
    <>
      <span className="cal-short key-range">
        {hourRange(first.startTime, first.endTime)}　{children}
      </span>
      {/* マスに始まりの時刻だけを出しているとき */}
      <span className="cal-short key-from">
        {shortTime(first.startTime)}〜　{children}の始まり
      </span>
    </>
  ) : null;
}

export function MonthCalendar({
  month,
  onMonth,
  today,
  renderDay,
  describeDay,
  isSelected,
  isMuted,
  onPick,
  busy,
}: {
  month: string;
  onMonth: (m: string) => void;
  /** 今日（'YYYY-MM-DD'）。これより前の日は押せない */
  today: string;
  /** マスの中に出す短い内容 */
  renderDay: (date: string) => ReactNode;
  /** 読み上げ用の説明（日付のあとに続ける） */
  describeDay: (date: string) => string;
  isSelected: (date: string) => boolean;
  /** 教室の休みなど、薄く出す日 */
  isMuted?: (date: string) => boolean;
  onPick: (date: string) => void;
  /** 次の月の中身が届くまで。日付だけ出して、押せないようにする */
  busy?: boolean;
}) {
  // 文字を大きくして時刻がマスに入らないときは、「空き」とだけ書く
  const tight = useTight<HTMLDivElement>('.cal-line.time > span, .cal-day-num, .cal-from');
  const dates = datesOfMonth(month);
  const lead = weekdayOfKey(dates[0]!);
  const tail = (7 - ((lead + dates.length) % 7)) % 7;
  return (
    <div className="cal" ref={tight}>
      <div className="cal-head">
        <button type="button" className="btn btn-icon" aria-label="前の月" onClick={() => onMonth(shiftMonthKey(month, -1))}>
          <IconChevronLeft />
        </button>
        <h2 className="cal-title" aria-live="polite">
          <BigDigits>{fmtMonth(month)}</BigDigits>
        </h2>
        <button type="button" className="btn btn-icon" aria-label="次の月" onClick={() => onMonth(shiftMonthKey(month, 1))}>
          <IconChevronRight />
        </button>
      </div>
      <div className="cal-grid" role="group" aria-label={`${fmtMonth(month)}のカレンダー`} aria-busy={busy || undefined}>
        {WEEKDAY_LABELS.map((w, i) => (
          <span key={w} className={`cal-weekday${i === 0 ? ' sun' : ''}`} aria-hidden="true">
            {w}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} aria-hidden="true" />
        ))}
        {dates.map((d) => {
          const past = d < today;
          return (
            <button
              key={d}
              type="button"
              className={['cal-day', !busy && isMuted?.(d) ? 'muted' : '', d === today ? 'today' : ''].join(' ').trim()}
              aria-pressed={isSelected(d)}
              aria-label={`${fmtDateKey(d)} ${describeDay(d)}`}
              disabled={past || busy}
              onClick={() => onPick(d)}
            >
              <span className="cal-day-num">{Number(d.slice(8))}</span>
              <span className="cal-day-body">{renderDay(d)}</span>
            </button>
          );
        })}
        {Array.from({ length: tail }, (_, i) => (
          <span key={`tail-${i}`} aria-hidden="true" />
        ))}
      </div>
    </div>
  );
}
