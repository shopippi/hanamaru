import { useState } from 'react';
import { Panel, Select, fmtDate, fmtTime, useAction, useToast } from '@hanamaru/ui';
import { api, type LessonType, type Slot, type StudentRow } from '../../api.js';
import { CreditsLeft, SlotPicker, StudentSelect, UnpaidNotice, useMailNote } from '../../parts.js';
import { NoTeacher, useStudentTeachers } from './student.js';

// 代理予約（RS-07）

/** 管理者の代理予約。公開期間より先や締切後でも入れられる（RS-07） */
export function BookPanel({ initial, initialTeacher = '', initialDate, initialTime, types, students, onDone, onCancel }: { initial: string; initialTeacher?: string; initialDate?: string; /** 週の表で押した時刻 */ initialTime?: string; types: LessonType[]; students: StudentRow[]; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const mail = useMailNote();
  const [studentId, setStudentId] = useState(initial);
  const [chosen, setChosen] = useState(initialTeacher);
  const assigned = useStudentTeachers(studentId);
  const teachers = assigned.data?.teachers ?? [];
  // 担当が1人だけなら、選ぶ手間をなくす
  const teacherId = (teachers.some((t) => t.id === chosen) ? chosen : '') || (teachers.length === 1 ? teachers[0]!.id : '');
  const studentName = students.find((x) => x.id === studentId)?.name ?? '';
  const book = useAction(async (s: Slot) => {
    try {
      const r = await api.post<{ warning: string | null }>('/reservations', {
        studentId,
        teacherId,
        lessonTypeId: s.lessonTypeId,
        startsAt: s.startsAt,
      });
      toast(`${studentName}さんの${fmtDate(s.startsAt)}${fmtTime(s.startsAt)}を予約しました${r.warning ? `（${r.warning}）` : ''}`, r.warning ? 'error' : 'success');
      assigned.reload();
      onDone();
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : '予約できませんでした', 'error');
      return false;
    }
  });
  return (
    <Panel title="代理予約" onClose={onCancel}>
      <div className="stack">
        <p className="muted">予約の受付前の日や、締切を過ぎた日時でも予約できます。</p>
        <div className="grid-form">
          <StudentSelect students={students} value={studentId} onChange={(v) => (setStudentId(v), setChosen(initialTeacher))} />
          <Select label="担当講師" value={teacherId} onChange={(e) => setChosen(e.target.value)} disabled={!studentId || teachers.length === 0}>
            <option value="">選んでください</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </div>
        {studentId && assigned.data && <CreditsLeft credits={assigned.data.credits} />}
        {studentId && assigned.data && teachers.length === 0 && <NoTeacher studentId={studentId} />}
        {studentId && assigned.data && <UnpaidNotice studentId={studentId} months={assigned.data.unpaidMonths} />}
        {teacherId && assigned.data && (
          <SlotPicker
            key={studentId + teacherId}
            initialDate={initialDate}
            initialTime={initialTime}
            teacherId={teacherId}
            teacherName={teachers.find((t) => t.id === teacherId)?.name ?? ''}
            types={types}
            only={(x) => !x.forTrial}
            personLabel="生徒"
            personName={studentName}
            title="この内容で予約しますか"
            note={`回数を1回使います。${mail('reservation_confirmed', '生徒に確定のメールを送ります。')}`}
            credits={assigned.data.credits}
            blockedMonths={assigned.data.unpaidMonths}
            confirmLabel="予約する"
            pending={book.pending}
            onBook={book.run}
          />
        )}
      </div>
    </Panel>
  );
}
