import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AvailabilityEditor,
  Button,
  ConfirmDialog,
  Empty,
  Loadable,
  MailText,
  IconChevronRight,
  PageHeader,
  Panel,
  ProfileEditor,
  type PhotoUpload,
  type TeacherProfileData,
  Skeleton,
  RowsSkeleton,
  CalendarSkeleton,
  discard,
  TextField,
  Warning,
  fieldErrors,
  focusFirstError,
  useAction,
  useLoad,
  useToast,
  type AvChange,
  type AvException,
  type AvResult,
  type AvCalendar,
  type AvDayInput,
  type AvRule,
} from '@hanamaru/ui';
import { api, type LessonType, type Teacher } from '../api.js';
import { CancelledPanel, Flag, backTo } from '../parts.js';

// 講師の管理と、講師の空き時間（AV-01: 講師本人と管理者が設定する）

export function Teachers() {
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<Teacher[]>('/teachers'), []);
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const add = useAction(async () => {
    setError(null);
    try {
      const t = await api.post<{ id: string }>('/teachers', form);
      toast('講師を登録し、招待メールを送りました');
      // 続けてプロフィール・空き時間・担当生徒を入れてもらう
      navigate(`/teachers/${t.id}?new=1`);
    } catch (e) {
      const fields = fieldErrors(e);
      setErrors(fields);
      focusFirstError();
      if (Object.keys(fields).length === 0) setError(e instanceof Error ? e.message : '登録できませんでした');
    }
  });
  const [target, setTarget] = useState<Teacher | null>(null);
  const toggle = useAction(async (t: Teacher) => {
    try {
      await api.post(`/teachers/${t.id}/active`, { active: !t.active });
      toast(`${t.name}さんを${t.active ? '停止' : '再開'}しました`);
      setTarget(null);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : '変更できませんでした', 'error');
    }
  });
  return (
    <div>
      <PageHeader
        title="講師"
        actions={
          <Button variant={adding ? 'secondary' : 'primary'} onClick={() => setAdding(!adding)} aria-expanded={adding}>
            講師を登録する
          </Button>
        }
      />
      <div className="stack-lg">
        {adding && (
          <Panel
            title="講師を登録する"
            footer={
              <Button onClick={() => void add.run()} pending={add.pending}>
                登録して招待メールを送る
              </Button>
            }
            onClose={() => discard(!!(form.name || form.email), () => setAdding(false))}
          >
            <div className="stack">
              <div className="grid-form">
                <TextField label="名前" required value={form.name} error={errors.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                <TextField label="メールアドレス" required type="email" inputMode="email" value={form.email} error={errors.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <p className="muted">続けて、プロフィールと空き時間を入れます。</p>
              {error && <Warning live title={error} />}
            </div>
          </Panel>
        )}
        <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={4} />}>
          {(list) =>
            list.length === 0 ? (
              <Empty message="講師はまだいません" text="「講師を登録する」から追加すると、招待メールが届きます。" />
            ) : (
              <ul className="list ruled">
                {list.map((t) => (
                  <li key={t.id} className="list-row">
                    <span className="list-row-main">
                      <Link className="list-title" to={`/teachers/${t.id}`}>
                        {t.name}
                      </Link>
                      {!t.active && <Flag>停止中</Flag>}
                      <span className="list-meta parts">
                        {t.instruments.length > 0 && <span className="unit">{t.instruments.join('、')}</span>}
                        <span className="unit">
                          <MailText>{t.email}</MailText>
                        </span>
                      </span>
                    </span>
                    <span className="res-actions">
                      <Link className="link-btn" aria-label={`${t.name}の空き時間`} to={`/teachers/${t.id}/availability`}>
                        空き時間
                      </Link>
                      <button type="button" className={t.active ? 'link-btn quiet' : 'link-btn'} aria-label={`${t.name}さんを${t.active ? '停止する' : '再開する'}`} disabled={toggle.pending} onClick={() => (t.active ? setTarget(t) : void toggle.run(t))}>
                        {t.active ? '停止する' : '再開する'}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )
          }
        </Loadable>
      </div>
      <ConfirmDialog open={!!target} title={`${target?.name ?? ''}さんを停止しますか`} confirmLabel="停止する" pending={toggle.pending} onCancel={() => setTarget(null)} onConfirm={() => target && void toggle.run(target)}>
        <p>ログインと、新しい予約ができなくなります。入っている予約は残ります。あとで再開できます。</p>
      </ConfirmDialog>
    </div>
  );
}

export function TeacherAvailability() {
  const { id } = useParams();
  const { state, reload } = useLoad(() => Promise.all([api.get<LessonType[]>('/lesson-types'), api.get<Teacher[]>('/teachers')]), []);
  // 取り消した予約の一覧。電話でも伝えられるよう、閉じるまで残す
  const [gone, setGone] = useState<AvResult['affected'] | null>(null);
  const keep = (result: Promise<AvResult>) => result.then((r) => (r.applied && r.affected.length > 0 && setGone(r.affected), r));
  return (
    <Loadable state={state} reload={reload} skeleton={<CalendarSkeleton />}>
      {([types, teachers]) => (
        <div>
          <PageHeader
            title={`${teachers.find((t) => t.id === id)?.name ?? '講師'}の空き時間`}
            description="講師本人も、講師の画面から変更できます。"
            back={backTo('/teachers', '講師の一覧')}
          />
          <div className="stack-lg">
            {gone && <CancelledPanel affected={gone} lead="講師の都合でお休みになったことを、" onClose={() => setGone(null)} />}
            <AvailabilityEditor
              allowTrial
              lessonTypes={types}
              load={() => api.get<{ rules: AvRule[]; exceptions: AvException[] }>(`/teachers/${id}/availability`)}
              save={(change: AvChange, confirm: boolean) =>
                keep(
                  api.post<AvResult>(`/teachers/${id}/availability`, {
                    change,
                    confirm,
                  }),
                )
              }
              loadCalendar={(month) => api.get<AvCalendar>(`/teachers/${id}/availability/calendar?month=${month}`)}
              saveDay={(input: AvDayInput, confirm: boolean) => keep(api.put<AvResult>(`/teachers/${id}/availability/days`, { ...input, confirm }))}
            />
          </div>
        </div>
      )}
    </Loadable>
  );
}

/** 講師の詳細: プロフィールと写真（TC-06）。登録した直後は「次にすること」を出す */
export function TeacherDetail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const isNew = params.get('new') === '1';
  const { state, reload } = useLoad(() => api.get<Teacher[]>('/teachers'), []);
  return (
    <Loadable state={state} reload={reload} skeleton={<Skeleton lines={8} />}>
      {(teachers) => {
        const t = teachers.find((x) => x.id === id);
        if (!t) return <Empty message="講師が見つかりません" action={<Link className="btn btn-secondary" to="/teachers">講師の一覧へ</Link>} />;
        return (
          <div>
            <PageHeader
              title={t.name}
              description={<MailText>{t.email}</MailText>}
              back={backTo('/teachers', '講師の一覧')}
              actions={
                <Link className="btn btn-secondary" to={`/teachers/${t.id}/availability`}>
                  空き時間
                </Link>
              }
            />
            <div className="stack-lg">
              {isNew && (
                <Panel title="次にすること">
                  <p>招待メールを送りました。講師がメールのリンクからパスワードを決めると、講師の画面にログインできます。</p>
                  <ol className="checklist">
                    <li>
                      <span className="grow">プロフィール（写真・担当の楽器・ひとこと・経歴）を入れる</span>
                      <span className="small muted">この下で入力</span>
                    </li>
                    <li>
                      <span className="grow">空き時間を入れる（講師本人も講師の画面で入れられます）</span>
                      <Link className="btn btn-quiet" to={`/teachers/${t.id}/availability`}>
                        空き時間へ
                        <IconChevronRight size={16} />
                      </Link>
                    </li>
                    <li>
                      <span className="grow">担当する生徒を決める（生徒の詳細の「担当講師」で選びます）</span>
                      <Link className="btn btn-quiet" to="/students">
                        生徒の一覧へ
                        <IconChevronRight size={16} />
                      </Link>
                    </li>
                  </ol>
                </Panel>
              )}
              <ProfileEditor
                description="生徒の画面の「講師」とホームに表示します。講師本人も講師の画面から編集できます。"
                load={() => api.get<TeacherProfileData>(`/teachers/${t.id}/profile`)}
                save={(input) => api.put<TeacherProfileData>(`/teachers/${t.id}/profile`, input)}
                savePhoto={(upload: PhotoUpload) => api.put<TeacherProfileData>(`/teachers/${t.id}/photo`, upload)}
                deletePhoto={() => api.del(`/teachers/${t.id}/photo`)}
              />
            </div>
          </div>
        );
      }}
    </Loadable>
  );
}
