import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Empty, Loadable, Segmented, Skeleton, useLoad } from '@hanamaru/ui';
import { api, type StudentSummary } from './api.js';
import { Contact } from './contact.js';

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
  // メールや決済画面からのリンクには、どの子のものかが付いている（?student=）。自分の子と一致するときだけ切り替える
  const [params, setParams] = useSearchParams();
  const [asked] = useState(() => params.get('student'));
  const [selected, setSelected] = useState<string | null>(remembered);
  const [usedLink, setUsedLink] = useState(!asked);
  const select = (id: string) => {
    setUsedLink(true);
    setSelected(id);
    // 前の子のお支払いの案内や、変更中の予約を持ち越さない。見ていた週だけは、次の子でも同じところから見せる
    setParams((p) => new URLSearchParams(p.has('from') ? { from: p.get('from')! } : undefined), { replace: true });
  };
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
        if (students.length === 0) return <Empty message="生徒の登録がありません。教室にご連絡ください。" action={<Contact />} />;
        const linked = usedLink ? undefined : students.find((s) => s.id === asked);
        const current = linked ?? students.find((s) => s.id === selected) ?? students[0]!;
        return (
          <StudentContext.Provider value={{ students, current, select }}>
            {linked && <Remember id={linked.id} onDone={(id) => (setSelected(id), setUsedLink(true))} />}
            {children}
          </StudentContext.Provider>
        );
      }}
    </Loadable>
  );
}

/** リンクで開いた子を、選んだ子として覚える */
function Remember({ id, onDone }: { id: string; onDone: (id: string) => void }) {
  useEffect(() => onDone(id), []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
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
      options={students.map((s) => [s.id, s.name, undefined, s.paymentDue ? 'お支払いをご確認ください' : undefined] as const)}
      onChange={select}
    />
  );
}
