import { useState } from 'react';
import { Panel, Select, dateKey, fmtDate, fmtTime, fmtTimeRange, useAction, useToast } from '@hanamaru/ui';
import { api, type LessonType, type ReservationRow, type Slot } from '../../api.js';
import { SlotPicker, UnpaidNotice, useMailNote } from '../../parts.js';
import { useStudentTeachers } from './student.js';

// 予約の日時の変更（RS-04、RS-07）

/** これからの予約を、別の日時へ移す。元の取り消しと新しい予約は1回で済み、生徒へのメールも1通 */
export function MovePanel({ from, types, onDone, onCancel }: { from: ReservationRow; types: LessonType[]; /** 移したあとの予約 */ onDone: (id: string, startsAt: string) => void; onCancel: () => void }) {
  const toast = useToast();
  const mail = useMailNote();
  const studentId = from.studentId!;
  const assigned = useStudentTeachers(studentId);
  const teachers = assigned.data?.teachers ?? [];
  const [chosen, setChosen] = useState(from.teacherId);
  const teacherId = teachers.some((t) => t.id === chosen) ? chosen : teachers.length === 1 ? teachers[0]!.id : '';
  const name = from.studentName ?? '';
  const move = useAction(async (s: Slot) => {
    try {
      const r = await api.post<{ id: string; warning: string | null }>(`/reservations/${from.id}/move`, { teacherId, lessonTypeId: s.lessonTypeId, startsAt: s.startsAt });
      toast(`${name}さんの予約を、${fmtDate(s.startsAt)}${fmtTime(s.startsAt)}に変更しました${r.warning ? `（${r.warning}）` : ''}`, r.warning ? 'error' : 'success');
      onDone(r.id, s.startsAt);
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
      return false;
    }
  });
  return (
    <Panel title={`${name}さんの日時を変更する`} onClose={onCancel}>
      <div className="stack">
        <p>
          今の予約は{' '}
          <strong className="num">
            <span className="nowrap">{fmtDate(from.startsAt)}</span><wbr />
            <span className="nowrap">{fmtTimeRange(from.startsAt, from.endsAt)}</span>
          </strong>{' '}
          です。新しい日時を選ぶまで、そのまま残ります。
        </p>
        {teachers.length > 1 && (
          <div className="grid-form">
            <Select label="担当講師" value={teacherId} onChange={(e) => setChosen(e.target.value)}>
              <option value="">選んでください</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        {assigned.data && <UnpaidNotice studentId={studentId} months={assigned.data.unpaidMonths} />}
        {teacherId && assigned.data && (
          <SlotPicker
            key={teacherId}
            teacherId={teacherId}
            teacherName={teachers.find((t) => t.id === teacherId)?.name ?? ''}
            types={types}
            only={(x) => !x.forTrial}
            initialDate={dateKey(from.startsAt)}
            before={from}
            personLabel="生徒"
            personName={name}
            title="この日時に変更しますか"
            note={mail('reservation_changed', '生徒に、日時の変更をメールでお知らせします。')}
            credits={assigned.data.credits}
            planned={assigned.data.planned}
            upcoming={assigned.data.upcoming}
            blockedMonths={assigned.data.unpaidMonths}
            confirmLabel="変更する"
            pending={move.pending}
            onBook={move.run}
          />
        )}
      </div>
    </Panel>
  );
}
