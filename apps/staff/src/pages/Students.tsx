import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Button,
  Empty,
  IconChevronRight,
  Loadable,
  MailText,
  PageHeader,
  ColumnsSkeleton,
  RowsSkeleton,
  TextArea,
  fmtDateTime,
  useAction,
  useLoad,
  useToast,
  useUnsaved,
} from '@hanamaru/ui';
import { api, type StudentDetail } from '../api.js';

// 担当生徒（SR-06: 名前・電話・メール・講師用備考・レッスン記録だけ）

export function Students() {
  const { state, reload } = useLoad(() => api.get<{ id: string; name: string; status: string }[]>('/students'), []);
  return (
    <div className="stack">
      <h1>担当生徒</h1>
      <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={6} />}>
        {(list) =>
          list.length === 0 ? (
            <Empty message="担当している生徒はいません" text="担当は教室が設定します。" />
          ) : (
            <ul className="list ruled people">
              {list.map((s) => (
                <li key={s.id}>
                  <Link className="list-row" to={`/students/${s.id}`}>
                    <span className="list-row-main list-title">{s.name}</span>
                    {s.status === 'suspended' && <span className="small muted">休会中</span>}
                    <IconChevronRight className="muted" size={18} />
                  </Link>
                </li>
              ))}
            </ul>
          )
        }
      </Loadable>
    </div>
  );
}

export function StudentPage() {
  const { id } = useParams();
  const { state, reload } = useLoad(() => api.get<StudentDetail>(`/students/${id}`), [id]);
  return (
    <Loadable state={state} reload={reload} skeleton={<ColumnsSkeleton />}>
      {(s) => <Detail s={s} />}
    </Loadable>
  );
}

function Detail({ s }: { s: StudentDetail }) {
  const toast = useToast();
  const [note, setNote] = useState(s.teacherNote);
  const [saved, setSaved] = useState(s.teacherNote);
  useUnsaved(note !== saved);
  const save = useAction(async () => {
    try {
      await api.put(`/students/${s.id}/teacher-note`, { text: note });
      setSaved(note);
      toast('講師用備考を保存しました');
    } catch (e) {
      toast(e instanceof Error ? e.message : '備考を保存できませんでした。もう一度お試しください', 'error');
    }
  });
  return (
    <div>
      <PageHeader
        title={s.name}
        back={{ to: '/students', label: '担当生徒', as: ({ to, className, children }) => <Link to={to} className={className}>{children}</Link> }}
      />
      <div className="detail-cols records-wide">
        <div className="stack-xl side">
        <dl className="summary">
          <div>
            <dt>電話</dt>
            <dd>{s.phone ? <a href={`tel:${s.phone}`}>{s.phone}</a> : '登録なし'}</dd>
          </div>
          <div>
            <dt>メール</dt>
            <dd>{s.email ? <a href={`mailto:${s.email}`}><MailText>{s.email}</MailText></a> : '登録なし'}</dd>
          </div>
        </dl>
        <section className="stack-sm">
          <TextArea label="講師用備考" hint="教室と、この生徒の担当講師全員が読み書きできます。" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button variant="secondary" onClick={() => void save.run()} pending={save.pending} disabled={note === saved}>
            備考を保存する
          </Button>
        </section>
        </div>
        <section aria-labelledby="records-title">
          <h2 className="section-title" id="records-title">
            レッスン記録
          </h2>
          {s.lessonRecords.length === 0 ? (
            <p className="muted">記録はまだありません。担当レッスンの一覧から書けます。</p>
          ) : (
            <ol className="list ruled">
              {[...s.lessonRecords].reverse().map((r) => (
                <li key={r.id}>
                  <p className="small muted num">
                    {fmtDateTime(r.startsAt)}・{r.teacherName}
                  </p>
                  <p className="pre">{r.content}</p>
                  {r.progress && <p className="small">進み具合: {r.progress}</p>}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
