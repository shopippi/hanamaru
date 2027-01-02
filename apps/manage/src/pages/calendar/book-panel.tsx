import { useRef, useState } from 'react';
import { Notice, Panel, Select, dateKey, fmtDate, fmtTime, focusSoon, useAction, useToast } from '@hanamaru/ui';
import { api, type LessonType, type Slot, type StudentRow } from '../../api.js';
import { SlotPicker, StudentNow, StudentSelect, UnpaidNotice, useMailNote } from '../../parts.js';
import { NoTeacher, useStudentTeachers } from './student.js';

// 代理予約（RS-07）

/** 管理者の代理予約。公開期間より先や締切後でも入れられる（RS-07） */
export function BookPanel({ initial, initialTeacher = '', initialDate, initialTime, types, students, staff, onDone, onCancel }: { initial: string; initialTeacher?: string; initialDate?: string; /** 週の表で押した時刻 */ initialTime?: string; types: LessonType[]; students: StudentRow[]; /** すべての講師。生徒を選ぶ前に、先に空きを見るとき */ staff: { id: string; name: string }[]; /** 入れた予約 */ onDone: (r: { id: string; startsAt: string; studentId: string; studentName: string; teacherId: string; warning: string | null }) => void; onCancel: () => void }) {
  const toast = useToast();
  const mail = useMailNote();
  const [studentId, setStudentId] = useState(initial);
  const [chosen, setChosen] = useState(initialTeacher);
  const assigned = useStudentTeachers(studentId);
  const box = useRef<HTMLDivElement>(null);
  // 生徒を選ぶ前に押した時刻。「木曜の夕方は空いていますか」に、名前を聞く前に答えられるように
  const [wish, setWish] = useState<Slot | null>(null);
  const teachers = studentId ? (assigned.data?.teachers ?? []) : staff;
  // 担当が1人だけなら、選ぶ手間をなくす
  const teacherId = (teachers.some((t) => t.id === chosen) ? chosen : '') || (teachers.length === 1 ? teachers[0]!.id : '');
  const studentName = students.find((x) => x.id === studentId)?.name ?? '';
  const book = useAction(async (s: Slot) => {
    try {
      const r = await api.post<{ id: string; warning: string | null }>('/reservations', {
        studentId,
        teacherId,
        lessonTypeId: s.lessonTypeId,
        startsAt: s.startsAt,
      });
      onDone({ id: r.id, startsAt: s.startsAt, studentId, studentName, teacherId, warning: r.warning });
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : '予約できませんでした', 'error');
      return false;
    }
  });
  return (
    <Panel title="代理予約" onClose={onCancel}>
      <div className="stack" ref={box}>
        <p className="muted">予約の受付前の日や、締切を過ぎた日時でも予約できます。</p>
        <div className="grid-form">
          <StudentSelect students={students} value={studentId} onChange={(v) => (setStudentId(v), setChosen(wish ? teacherId : initialTeacher))} />
          <Select label="担当講師" value={teacherId} onChange={(e) => setChosen(e.target.value)} disabled={teachers.length === 0}>
            <option value="">選んでください</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </div>
        {wish && !studentId && (
          <Notice live>
            {fmtDate(wish.startsAt)}
            {fmtTime(wish.startsAt)}に予約する生徒を選んでください。
          </Notice>
        )}
        {studentId && assigned.data && <StudentNow credits={assigned.data.credits} planned={assigned.data.planned} upcoming={assigned.data.upcoming} />}
        {studentId && assigned.data && teachers.length === 0 && <NoTeacher studentId={studentId} />}
        {studentId && assigned.data && <UnpaidNotice studentId={studentId} months={assigned.data.unpaidMonths} />}
        {teacherId && (!studentId || assigned.data) && (
          <SlotPicker
            key={studentId + teacherId}
            initialDate={wish ? dateKey(wish.startsAt) : initialDate}
            initialTime={wish ? fmtTime(wish.startsAt) : initialTime}
            onPick={(s) => {
              if (studentId) return true;
              setWish(s);
              focusSoon(() => box.current?.querySelector<HTMLElement>('input, select'));
              return false;
            }}
            teacherId={teacherId}
            teacherName={teachers.find((t) => t.id === teacherId)?.name ?? ''}
            types={types}
            only={(x) => !x.forTrial}
            personLabel="生徒"
            personName={studentName}
            title="この内容で予約しますか"
            note={`回数を1回使います。${mail('reservation_confirmed', '生徒に確定のメールを送ります。')}`}
            credits={assigned.data?.credits}
            planned={assigned.data?.planned}
            upcoming={assigned.data?.upcoming}
            blockedMonths={studentId ? assigned.data?.unpaidMonths : []}
            confirmLabel="予約する"
            pending={book.pending}
            onBook={book.run}
          />
        )}
      </div>
    </Panel>
  );
}
