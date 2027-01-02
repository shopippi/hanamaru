import { useSearchParams } from 'react-router-dom';
import { Empty, Loadable, Skeleton, useLoad } from '@hanamaru/ui';
import { api, type TeacherProfile } from '../api.js';
import { TeacherReviews, type MyReviews } from '../reviews.js';
import { useStudent } from '../student-context.js';
import { TeacherCard } from '../teacher-card.js';

// 担当講師のプロフィール（TC-05）とレビュー（RV-01〜03）。プロフィールは押すと開く

export function Teachers() {
  const { current } = useStudent();
  // ホームの「レビューを書く」から来たときは、その講師を開いておく
  const open = useSearchParams()[0].get('open');
  const { state, reload } = useLoad(
    () => Promise.all([api.get<TeacherProfile[]>(`/students/${current.id}/teachers`), api.get<MyReviews>(`/students/${current.id}/reviews`)]),
    [current.id],
  );
  return (
    <div className="stack">
      <h1>担当の講師</h1>
      <Loadable state={state} reload={reload} skeleton={<Skeleton lines={4} />}>
        {([list, reviews]) =>
          list.length === 0 ? (
            <Empty message="担当の講師がまだ決まっていません" text="決まりしだい、教室からご連絡します。" />
          ) : (
            <div>
              {list.map((t) => (
                <TeacherCard key={t.teacherId} teacher={t} defaultOpen={t.teacherId === open}>
                  <TeacherReviews studentId={current.id} teacherId={t.teacherId} teacherName={t.name} data={reviews} onChanged={reload} />
                </TeacherCard>
              ))}
            </div>
          )
        }
      </Loadable>
    </div>
  );
}
