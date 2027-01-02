import { Link } from 'react-router-dom';
import { Warning, useLoad } from '@hanamaru/ui';
import { api } from '../../api.js';
import { type Credit, type Planned } from '../../parts.js';

// 代理予約と繰り返し予約で、選んだ生徒について調べるもの

/** 選んだ生徒の担当講師・残り回数・これからの予約・未払いの月 */
export function useStudentTeachers(studentId: string) {
  return useLoad(
    () =>
      studentId
        ? api
            .get<{
              teachers: { id: string; name: string }[];
              credits: Credit[];
              planned: Planned;
              upcoming: string[];
              unpaidMonths: string[];
            }>(`/students/${studentId}`)
        : Promise.resolve({ teachers: [], credits: [], planned: {}, upcoming: [], unpaidMonths: [] }),
    [studentId],
  );
}

/** 担当の講師が決まっていない生徒は予約できない。理由と、決める場所を示す */
export function NoTeacher({ studentId }: { studentId: string }) {
  return (
    <Warning title="担当の講師が決まっていません">
      <Link to={`/students/${studentId}`}>生徒の詳細で担当講師を決める</Link>
    </Warning>
  );
}
