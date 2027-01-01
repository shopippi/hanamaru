import { useId, useState, type ReactNode } from 'react';
import { IconChevronDown, IconTeacher } from '@hanamaru/ui';
import type { TeacherProfile } from './api.js';

// 講師のプロフィール（TC-05）。名前と写真だけを出しておき、押すとメッセージと経歴が下へ滑らかに伸びる。
// 端末の「視差効果を減らす」がオンなら、動かさずに開く（UI-09 と同じ考え方）

export function TeacherCard({
  teacher,
  defaultOpen = false,
  heading: Heading = 'h2',
  children,
}: {
  teacher: TeacherProfile;
  defaultOpen?: boolean;
  /** 置く場所に合わせた見出しの段 */
  heading?: 'h2' | 'h3';
  /** 開いたときにプロフィールの下に出すもの（レビューなど） */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return (
    <article className="accordion" data-open={open || undefined}>
      <Heading className="accordion-heading">
        <button type="button" className="accordion-trigger" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
          {teacher.photo ? (
            <img className="profile-photo" src={teacher.photo} alt="" width={64} height={64} />
          ) : (
            <span className="profile-photo photo-empty" aria-hidden="true">
              <IconTeacher size={28} />
            </span>
          )}
          <span className="accordion-title">
            <span className="accordion-name">{teacher.name}</span>
            {teacher.instruments.length > 0 && <span className="list-meta">{teacher.instruments.join('、')}</span>}
            <span className="small accordion-hint">{open ? '閉じる' : 'プロフィールを見る'}</span>
          </span>
          <IconChevronDown className="accordion-chevron" />
        </button>
      </Heading>
      <div className="accordion-body" id={bodyId} role="region" aria-label={`${teacher.name}のプロフィール`} inert={!open}>
        <div className="accordion-inner">
          <div className="panel-body stack">
            {teacher.message && <blockquote className="profile-quote prose-text">{teacher.message}</blockquote>}
            {teacher.career && (
              <div className="stack-sm">
                <p className="card-title">経歴</p>
                <p className="pre prose-text">{teacher.career}</p>
              </div>
            )}
            {children}
          </div>
        </div>
      </div>
    </article>
  );
}
