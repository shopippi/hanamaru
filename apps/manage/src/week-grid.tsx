import type { CSSProperties, MouseEvent } from 'react';
import { dateKey, mergeRanges, type AvCalendarDay, fmtDate, fmtTime, fmtTimeRange, WEEKDAY_LABELS, weekdayOfKey } from '@hanamaru/ui';
import { whoOf, type LessonType, type ReservationRow } from './api.js';
import type { SchoolDay } from './parts.js';

// 予約の週の表（パソコン）。横が曜日、縦が時刻。空いている時間と重なりが、読まずに分かるように置く。
// 操作は、選んだ予約の行（一覧と同じもの）で行う

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** 受付時間も予約もない週に出す時刻の幅 */
const USUAL: [number, number] = [10 * 60, 20 * 60];

type Range = { startTime: string; endTime: string };
/** 予約を受け付ける時間。講師が何人かのときは、だれか1人でも空いている時間。対面は、教室の受付時間と重なるところだけ（AV-08） */
export function openHours(teachers: AvCalendarDay[][], types: LessonType[]): Map<string, Range[]> {
  const online = new Set(types.filter((t) => t.online).map((t) => t.id));
  const both = (a: Range, b: Range) => ({ startTime: a.startTime > b.startTime ? a.startTime : b.startTime, endTime: a.endTime < b.endTime ? a.endTime : b.endTime });
  const out = new Map<string, Range[]>();
  for (const d of teachers.flat()) {
    const ranges = d.windows.flatMap((w) => (online.has(w.lessonTypeId) ? [w] : d.school.map((s) => both(w, s)).filter((r) => r.startTime < r.endTime)));
    out.set(d.date, mergeRanges([...(out.get(d.date) ?? []), ...ranges]));
  }
  return out;
}

/** 押したところの時刻（1時間ごと）。空き時間が途中から始まるときは、その始まり */
function hourAt(e: MouseEvent<HTMLElement>, w: Range): string {
  const box = e.currentTarget.getBoundingClientRect();
  const start = minutes(w.startTime);
  const at = start + ((e.clientY - box.top) / box.height) * (minutes(w.endTime) - start);
  const hour = Math.max(start, Math.floor(at / 60) * 60);
  return `${String(Math.floor(hour / 60)).padStart(2, '0')}:${String(hour % 60).padStart(2, '0')}`;
}

/** 同じ時間に重なる予約を、横に並べる */
function lanes(rs: ReservationRow[]): { r: ReservationRow; lane: number; of: number }[] {
  const out: { r: ReservationRow; lane: number; of: number }[] = [];
  let group: { r: ReservationRow; lane: number; of: number }[] = [];
  let until = '';
  const close = () => {
    const of = Math.max(0, ...group.map((g) => g.lane)) + 1;
    for (const g of group) out.push({ ...g, of });
    group = [];
  };
  for (const r of [...rs].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    if (r.startsAt >= until) close();
    const taken = new Set(group.filter((g) => g.r.endsAt > r.startsAt).map((g) => g.lane));
    let lane = 0;
    while (taken.has(lane)) lane++;
    group.push({ r, lane, of: 1 });
    if (r.endsAt > until) until = r.endsAt;
  }
  close();
  return out;
}

export function WeekGrid({
  days,
  list,
  school,
  noteOf,
  open: openHours,
  today,
  manyTeachers,
  selected,
  onSelect,
  onOpen,
}: {
  days: string[];
  /** 取り消した予約も含む。表には、入っている予約だけを置く */
  list: ReservationRow[];
  school: Map<string, SchoolDay> | undefined;
  /** 休みの日・休講・受付日が未設定のことば。ふつうの日は空 */
  noteOf: (day: string) => string;
  /** 白く抜く時間。渡さなければ、教室の受付時間 */
  open?: Map<string, Range[]>;
  today: string;
  manyTeachers: boolean;
  selected: string | null;
  onSelect: (id: string) => void;
  /** 空いているところを押したとき（マウスの近道。同じことは「代理予約する」からもできる） */
  onOpen: (day: string, time: string) => void;
}) {
  const live = list.filter((r) => !r.cancelKind);
  const openOf = (d: string) => (openHours ? (openHours.get(d) ?? []) : (school?.get(d)?.windows ?? []));
  const windows = days.flatMap(openOf);
  const starts = [...windows.map((w) => minutes(w.startTime)), ...live.map((r) => minutes(fmtTime(r.startsAt)))];
  const ends = [...windows.map((w) => minutes(w.endTime)), ...live.map((r) => minutes(fmtTime(r.endsAt)) || 24 * 60)];
  const from = Math.floor((starts.length ? Math.min(...starts) : USUAL[0]) / 60);
  const to = Math.ceil((ends.length ? Math.max(...ends) : USUAL[1]) / 60);
  const hours = Array.from({ length: Math.max(1, to - from) }, (_, i) => from + i);
  /** 表の上からの位置と高さ（1時間 = --hour） */
  const place = (start: number, end: number) => ({ '--at': (start - from * 60) / 60, '--len': (end - start) / 60 }) as CSSProperties;
  return (
    <div className="week-grid" style={{ '--hours': hours.length } as CSSProperties}>
      <div className="wg-axis" aria-hidden="true">
        {hours.map((h) => (
          <span key={h} className="num">
            {h}:00
          </span>
        ))}
      </div>
      {days.map((day) => {
        const open = openOf(day);
        const rs = live.filter((r) => dateKey(r.startsAt) === day);
        const note = noteOf(day);
        return (
          <section key={day} className={['wg-day', day === today ? 'today' : day < today ? 'past' : ''].join(' ').trim()} aria-label={`${fmtDate(`${day}T12:00:00+09:00`)}${note ? ` ${note}` : ''}${open.length ? ` ${openHours ? '空き時間' : '受付時間'} ${open.map((w) => `${w.startTime}〜${w.endTime}`).join('、')}` : ''} 予約${rs.length}件`}>
            <h3 aria-hidden="true">
              <strong className="num">{Number(day.slice(8))}</strong>
              {WEEKDAY_LABELS[weekdayOfKey(day)]}
            </h3>
            <p className="wg-note" aria-hidden="true">
              {note}
            </p>
            <div className="wg-body">
              {open.map((w) => (
                <span key={w.startTime} className={day < today ? 'wg-open' : 'wg-open free'} style={place(minutes(w.startTime), minutes(w.endTime))} onClick={day < today ? undefined : (e) => onOpen(day, hourAt(e, w))} />
              ))}
              {lanes(rs).map(({ r, lane, of }) => {
                const start = minutes(fmtTime(r.startsAt));
                const length = (new Date(r.endsAt).getTime() - new Date(r.startsAt).getTime()) / 60_000;
                const late = r.status !== 'pending' && new Date(r.startsAt) < new Date() && r.attendance === 'scheduled';
                const state = r.status === 'pending' ? '仮予約' : r.attendance === 'no_show' ? '欠席' : late ? '出欠が未入力' : r.attendance === 'attended' ? '出席' : '';
                const look = r.status === 'pending' ? 'pending' : r.attendance === 'no_show' ? 'absent' : late ? 'unmarked' : r.attendance === 'attended' ? 'done' : '';
                return (
                  <button
                    key={r.id}
                    type="button"
                    className={['wg-item', look, length < 45 ? 'short' : '', of > 1 ? 'narrow' : ''].join(' ').trim()}
                    style={{ ...place(start, start + length), '--lane': lane, '--of': of } as CSSProperties}
                    aria-pressed={selected === r.id}
                    aria-label={`${fmtTimeRange(r.startsAt, r.endsAt)} ${whoOf(r)} ${r.teacherName}・${r.lessonTypeName}${state ? `（${state}）` : ''}`}
                    // 下に付いてくる操作の帯に、選んだ予約が隠れないようにする
                    onClick={(e) => (onSelect(r.id), e.currentTarget.scrollIntoView({ block: 'nearest' }))}
                  >
                    <span className="wg-line">
                      <span className="num">{fmtTime(r.startsAt)}</span> {length >= 45 && (state ? <em>{late ? '未入力' : state}</em> : manyTeachers && <span className="wg-sub">{r.teacherName}</span>)}
                    </span>
                    <strong>{whoOf(r)}</strong>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
