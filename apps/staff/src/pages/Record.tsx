import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button, Loadable, PageHeader, Skeleton, TextArea, Warning, fieldErrors, focusFirstError, fmtDateTime, useAction, useLoad, useToast, useUnsaved } from '@hanamaru/ui';
import { api, type Lesson, type StudentDetail } from '../api.js';

// レッスン記録の入力（SR-04）。レッスンの内容と、進み具合

export function Record() {
  const { id } = useParams();
  const navigate = useNavigate();
  const week = (useLocation().state as { week?: string } | null)?.week;
  const list = week ? `/?week=${week}` : '/';
  const toast = useToast();
  const { state, reload } = useLoad(async () => {
    const lesson = await api.get<Lesson>(`/lessons/${id}`);
    if (!lesson.studentId) throw new Error('体験レッスンには記録を書けません');
    return [lesson, await api.get<StudentDetail>(`/students/${lesson.studentId}`)] as const;
  }, [id]);
  return (
    <div className="page-narrow">
      <PageHeader
        title="レッスン記録"
        description="教室と、この生徒の担当講師が読めます。生徒には見えません。"
        back={{ to: list, label: '担当レッスン', as: ({ to, className, children }) => <Link to={to} className={className}>{children}</Link> }}
      />
      <Loadable state={state} reload={reload} skeleton={<Skeleton lines={6} />}>
        {([lesson, s]) => (
          <RecordForm
            reservationId={id!}
            lesson={lesson}
            student={s}
            onSaved={() => {
              toast('記録を保存しました');
              navigate(list);
            }}
          />
        )}
      </Loadable>
    </div>
  );
}

function RecordForm({ reservationId, lesson, student, onSaved }: { reservationId: string; lesson: Lesson; student: StudentDetail; onSaved: () => void }) {
  const existing = student.lessonRecords.find((r) => r.reservationId === reservationId);
  const [content, setContent] = useState(existing?.content ?? '');
  const [progress, setProgress] = useState(existing?.progress ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const last = student.lessonRecords.filter((r) => r.reservationId !== reservationId && new Date(r.startsAt) < new Date(lesson.startsAt)).at(-1);

  const changed = content !== (existing?.content ?? '') || progress !== (existing?.progress ?? '');
  const save = useAction(async () => {
    setError(null);
    try {
      await api.put(`/lessons/${reservationId}/record`, { content, progress });
      onSaved();
    } catch (err) {
      const fields = fieldErrors(err);
      setErrors(fields);
      focusFirstError();
      if (Object.keys(fields).length === 0) setError(err instanceof Error ? err.message : '記録を保存できませんでした。もう一度お試しください');
    }
  });
  useUnsaved(!save.pending && changed);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (content.trim()) return void save.run();
    setErrors({ content: 'レッスンの内容を入力してください' });
    focusFirstError();
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <dl className="summary">
        <div>
          <dt>生徒</dt>
          <dd>{student.name}</dd>
        </div>
        <div>
          <dt>日時</dt>
          <dd className="num">{fmtDateTime(lesson.startsAt)}</dd>
        </div>
      </dl>
      {student.teacherNote && (
        <section className="last-record" aria-labelledby="note-title">
          <h2 id="note-title" className="field-label">
            講師用備考
          </h2>
          <p className="pre">{student.teacherNote}</p>
        </section>
      )}
      {last && (
        <section className="last-record" aria-labelledby="last-title">
          <h2 id="last-title" className="field-label">
            前回の記録
          </h2>
          <p className="small muted num">
            {fmtDateTime(last.startsAt)}・{last.teacherName}
          </p>
          <p className="pre">{last.content}</p>
          {last.progress && <p className="small">進み具合: {last.progress}</p>}
        </section>
      )}
      <TextArea label="レッスンの内容" required value={content} error={errors.content} onChange={(e) => setContent(e.target.value)} />
      <TextArea label="進み具合" optional value={progress} error={errors.progress} onChange={(e) => setProgress(e.target.value)} />
      {error && <Warning live title={error} />}
      <Button type="submit" block pending={save.pending} disabled={!changed}>
        記録を保存する
      </Button>
    </form>
  );
}
