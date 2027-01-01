import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Empty, Loadable, Segmented, Skeleton, useLoad } from '@hanamaru/ui';
import { api, type StudentSummary } from './api.js';

// 保護者アカウントの子どもの切り替え（ST-04）。予約・回数・支払いは子どもごとに分かれる

const KEY = 'hanamaru.studentId';

interface Ctx {
  students: StudentSummary[];
  current: StudentSummary;
  select: (id: string) => void;
}

const StudentContext = createContext<Ctx | null>(null);

function remembered(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function StudentProvider({ children }: { children: ReactNode }) {
  const { state, reload } = useLoad(() => api.get<StudentSummary[]>('/students'), []);
  const [selected, setSelected] = useState<string | null>(remembered);
  useEffect(() => {
    try {
      if (selected) localStorage.setItem(KEY, selected);
    } catch {
      // 保存できなくても動く
    }
  }, [selected]);
  return (
    <Loadable state={state} reload={reload} skeleton={<Skeleton block />}>
      {(students) => {
        if (students.length === 0) return <Empty message="生徒の登録がありません。教室にご連絡ください。" />;
        const current = students.find((s) => s.id === selected) ?? students[0]!;
        return <StudentContext.Provider value={{ students, current, select: setSelected }}>{children}</StudentContext.Provider>;
      }}
    </Loadable>
  );
}

export function useStudent(): Ctx {
  const ctx = useContext(StudentContext);
  if (!ctx) throw new Error('StudentProvider is missing');
  return ctx;
}

export function ChildSwitcher() {
  const { students, current, select } = useStudent();
  if (students.length < 2) return null;
  return (
    <Segmented
      label="お子さまの切り替え"
      many={students.length > 2}
      full
      value={current.id}
      options={students.map((s) => [s.id, s.name] as const)}
      onChange={select}
    />
  );
}
