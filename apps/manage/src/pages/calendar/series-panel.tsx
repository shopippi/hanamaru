import { useState, type ReactNode } from 'react';
import { Button, ConfirmDialog, Panel, Select, TextField, WEEKDAY_LABELS, Warning, addDaysKey, dateKey, fmtDateKey, fmtMonthShort, fmtTime, useAction, useLoad, useToast, weekdayOfKey } from '@hanamaru/ui';
import { api, type LessonType, type Slot, type StudentRow } from '../../api.js';
import { StudentNow, StudentSelect, UnpaidNotice } from '../../parts.js';
import { NoTeacher, useStudentTeachers } from './student.js';

// 毎週の繰り返し予約（RS-07）

/** 繰り返し予約で、回数が足りなくなる月の知らせ */
function Shortages({ list, total }: { list: { month: string; left: number }[]; total: number }): ReactNode {
  if (list.length === 0) return null;
  const only = list.length === 1 ? list[0]! : null;
  return (
    <Warning title={only ? `${fmtMonthShort(only.month)}の回数が${-only.left}回足りません` : '回数が足りない月があります'}>
      {!only && <p>{list.map((s) => `${fmtMonthShort(s.month)}は${-s.left}回`).join('、')}足りません。</p>}
      <p>
        月謝で付く回数を入れても足りません。{total}回とも予約できるので、足りない{only ? `${-only.left}回` : '分'}は、あとで生徒の詳細から足してください。
      </p>
    </Warning>
  );
}

/** 予約できない日を、理由ごとにまとめる（同じ理由の行が何十も並ばないように）。曜日はどれも同じなので書かない */
const byReason = (skipped: { date: string; reason: string }[]): [string, string][] =>
  [...new Set(skipped.map((s) => s.reason))].map((reason) => [reason, skipped.filter((s) => s.reason === reason).map((s) => fmtDateKey(s.date).replace(/（.）$/, '')).join('、')]);

/** 毎週の繰り返し予約（RS-07）。各月の回数から使い、足りない月は警告を出す */
export function SeriesPanel({ initial, types, students, onDone, onCancel }: { initial: string; types: LessonType[]; students: StudentRow[]; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({
    studentId: initial,
    teacherId: '',
    lessonTypeId: '',
    weekday: String(weekdayOfKey(dateKey(new Date()))),
    startTime: '16:00',
    startDate: dateKey(new Date()),
    endDate: addDaysKey(dateKey(new Date()), 84),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value, ...(k === 'studentId' ? { teacherId: '' } : {}) }));
  const [confirming, setConfirming] = useState(false);
  // 実際に最初のレッスンになる日（最初の日から数えて、選んだ曜日の最初の日）
  const first = form.startDate ? addDaysKey(form.startDate, (Number(form.weekday) - weekdayOfKey(form.startDate) + 7) % 7) : '';
  const assigned = useStudentTeachers(form.studentId);
  const teachers = assigned.data?.teachers ?? [];
  const teacherId = form.teacherId || (teachers.length === 1 ? teachers[0]!.id : '');
  // 最初の日から4週間の空き。レッスンの種類をこの講師が受け付けるものに絞り、最初の日の空いている時刻を並べる
  const free = useLoad(
    () => (teacherId && first ? api.get<Slot[]>(`/slots?teacherId=${teacherId}&from=${first}&to=${addDaysKey(first, 27)}`) : Promise.resolve([] as Slot[])),
    [teacherId, first],
    { hold: true },
  );
  const slots = (free.data ?? []).filter((s) => !s.forTrial);
  const offered = new Set(slots.map((s) => s.lessonTypeId));
  const choices = types.filter((t) => t.active && (offered.size === 0 || offered.has(t.id) || t.id === form.lessonTypeId));
  const times = [...new Set(slots.filter((s) => s.lessonTypeId === form.lessonTypeId && s.booked < s.capacity && dateKey(s.startsAt) === first).map((s) => fmtTime(s.startsAt)))].sort();
  // 作る前に、入れられる日・除く日・回数が足りない月を API に調べてもらう。取り消しは1件ずつなので、先に見せる
  const [preview, setPreview] = useState<{ dates: string[]; skipped: { date: string; reason: string }[]; shortages: { month: string; left: number }[] } | null>(null);
  const check = useAction(async () => {
    try {
      setPreview(await api.post('/series/preview', { ...form, teacherId, weekday: Number(form.weekday) }));
      setConfirming(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : '予約できる日を調べられませんでした', 'error');
    }
  });
  const [result, setResult] = useState<{
    created: unknown[];
    skipped: { date: string; reason: string }[];
    warnings: string[];
    studentName: string;
  } | null>(null);
  const create = useAction(async () => {
    try {
      const r = await api.post<{
        created: unknown[];
        skipped: { date: string; reason: string }[];
        warnings: string[];
      }>('/series', { ...form, teacherId, weekday: Number(form.weekday) });
      setConfirming(false);
      setResult({ ...r, studentName: students.find((s) => s.id === form.studentId)?.name ?? '' });
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : '作れませんでした', 'error');
    }
  });
  return (
    <Panel
      title="毎週の繰り返し予約"
      onClose={onCancel}
      footer={
        result ? undefined : (
          <Button onClick={() => void check.run()} pending={check.pending} pendingLabel="確かめています…" disabled={!form.studentId || !teacherId || !form.lessonTypeId || !form.startTime || !first || !form.endDate || first > form.endDate}>
            内容を確かめる
          </Button>
        )
      }
    >
      {result ? (
        <div className="stack" role="status">
          <p className="strong">
            {result.studentName}さんの{result.created.length + result.skipped.length}回中{result.created.length}回を予約しました
          </p>
          {(result.warnings.length > 0 || result.skipped.length > 0) && (
            <Warning title={result.skipped.length > 0 ? '予約できなかった日があります' : '回数が足りない月があります'}>
              <ul className="todo-list">
                {result.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
                {byReason(result.skipped).map(([reason, dates]) => (
                  <li key={reason}>
                    {dates}は予約できませんでした（{reason}）
                  </li>
                ))}
              </ul>
            </Warning>
          )}
          <p>
            <Button variant="secondary" onClick={() => setResult(null)}>
              続けて予約する
            </Button>
          </p>
        </div>
      ) : (
      <div className="stack">
        <p className="muted">各月の回数から使います。足りない月があるときは、予約する前に知らせます。</p>
        <div className="grid-form">
          <StudentSelect students={students} value={form.studentId} onChange={(v) => set('studentId')({ target: { value: v } })} />
          <Select label="担当講師" value={teacherId} onChange={set('teacherId')} disabled={!form.studentId || teachers.length === 0}>
            <option value="">選んでください</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <Select label="レッスンの種類" value={form.lessonTypeId} onChange={set('lessonTypeId')}>
            <option value="">選んでください</option>
            {choices.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <Select label="曜日" value={form.weekday} onChange={set('weekday')}>
            {WEEKDAY_LABELS.map((w, i) => (
              <option key={i} value={i}>
                {w}曜日
              </option>
            ))}
          </Select>
          <div className="field-date">
          <TextField label="最初の日" type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value, weekday: e.target.value ? String(weekdayOfKey(e.target.value)) : f.weekday }))} />
          </div>
          <div className="field-date">
          <TextField label="最後の日" type="date" value={form.endDate} onChange={set('endDate')} />
          </div>
          <div className="stack-sm">
            <div className="field-date">
              <TextField label="開始時刻" type="time" step={900} value={form.startTime} onChange={set('startTime')} />
            </div>
            {/* 読み込めなかったことを「空きなし」と取り違えないように、失敗は失敗と書く */}
            {free.state.kind === 'error' && (
              <p className="list-meta">
                空きを読み込めませんでした。
                <button type="button" className="link-btn" onClick={free.reload}>
                  もう一度読み込む
                </button>
              </p>
            )}
            {teacherId && form.lessonTypeId && first && free.data && free.state.kind !== 'error' && (
              times.length > 0 ? (
                <div role="group" aria-label={`${fmtDateKey(first)}の空いている時刻`}>
                  <p className="list-meta">{fmtDateKey(first)}の空き</p>
                  <div className="slot-buttons">
                    {times.map((t) => (
                      <button key={t} type="button" className="slot" aria-pressed={form.startTime === t} onClick={() => setForm((f) => ({ ...f, startTime: t }))}>
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="list-meta">{fmtDateKey(first)}に空きはありません。2回目からの日は、内容を確かめる画面に出ます。</p>
              )
            )}
          </div>
        </div>
        {form.studentId && assigned.data && <StudentNow credits={assigned.data.credits} planned={assigned.data.planned} upcoming={assigned.data.upcoming} />}
        {form.studentId && assigned.data && teachers.length === 0 && <NoTeacher studentId={form.studentId} />}
        {form.studentId && assigned.data && <UnpaidNotice studentId={form.studentId} months={assigned.data.unpaidMonths} />}
        <ConfirmDialog open={confirming} title={preview?.dates.length ? 'この内容で予約しますか' : '予約できる日がありません'} confirmLabel={preview?.dates.length ? `${preview.dates.length}回を予約する` : '予約する'} confirmDisabled={!preview?.dates.length} pending={create.pending} onCancel={() => setConfirming(false)} onConfirm={() => void create.run()}>
          <div className="stack">
            {preview && <Shortages list={preview.shortages} total={preview.dates.length} />}
            <dl className="summary">
              <div>
                <dt>生徒</dt>
                <dd>{students.find((s) => s.id === form.studentId)?.name}</dd>
              </div>
              <div>
                <dt>講師</dt>
                <dd className="regular">{teachers.find((t) => t.id === teacherId)?.name}</dd>
              </div>
              <div>
                <dt>レッスン</dt>
                <dd className="regular">{types.find((t) => t.id === form.lessonTypeId)?.name}</dd>
              </div>
              <div>
                <dt>日時</dt>
                <dd>
                  毎週{WEEKDAY_LABELS[Number(form.weekday)]}曜日 {form.startTime}から
                </dd>
              </div>
              <div>
                <dt>期間</dt>
                <dd className="regular">
                  {/* 入れた日ではなく、実際に最初と最後のレッスンになる日 */}
                  <span className="nowrap">{fmtDateKey(preview?.dates[0] ?? first)}から</span><wbr />
                  <span className="nowrap">{fmtDateKey(preview?.dates.at(-1) ?? form.endDate)}まで</span>
                </dd>
              </div>
              <div>
                <dt>回数</dt>
                <dd className="num">
                  {preview?.dates.length ?? 0}回
                  {!!preview?.dates.length && <span className="summary-note">{preview.dates.map((d) => fmtDateKey(d).replace(/（.）$/, '')).join('、')}</span>}
                </dd>
              </div>
            </dl>
            {preview && preview.skipped.length > 0 && (
              <div>
                <p className="strong">予約しない日</p>
                {byReason(preview.skipped).map(([reason, dates]) => (
                  <p key={reason}>
                    {dates}（{reason}）
                  </p>
                ))}
              </div>
            )}
            {!!preview?.dates.length && <p>生徒にメールは送りません。あとで取り消すときは1件ずつで、そのたびに生徒へメールが届きます。</p>}
          </div>
        </ConfirmDialog>
      </div>
      )}
    </Panel>
  );
}
