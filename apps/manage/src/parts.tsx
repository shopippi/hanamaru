import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button, ConfirmDialog, Loadable, PageHeader, Skeleton, fmtDate, fmtDateKey, fmtTime, fmtTimeRange, useLoad } from '@hanamaru/ui';
import { api, type LessonType, type Slot } from './api.js';

// 管理の画面だけで使う小さな部品

/** 1つ上の一覧へ戻るリンク（PageHeader の back に渡す） */
export const backTo = (to: string, label: string): NonNullable<Parameters<typeof PageHeader>[0]['back']> => ({
  to,
  label,
  as: ({ to: href, className, children }) => (
    <Link to={href} className={className}>
      {children}
    </Link>
  ),
});

/** 表や一覧の代わりに出す、1行だけの「ありません」。パネルの中で使う */
export const None = ({ children }: { children: ReactNode }) => <p className="none-yet">{children}</p>;

/** 人が気づくべき状態の札。ふつうの状態（在籍中・入金済みなど）は文字だけにする */
export const Flag = ({ children }: { children: ReactNode }) => <span className="badge-strong">{children}</span>;

/**
 * 講師の1日の空きから時刻を選ぶ（代理予約・体験）。押しただけでは決まらず、内容を確かめてから予約する（UI-15）。
 * 講師や日付を変えたら key で作り直し、前の日の時刻を残さない
 */
export function SlotPicker({
  teacherId,
  teacherName,
  date,
  types,
  only,
  personLabel,
  personName,
  title,
  note,
  confirmLabel,
  pending,
  onBook,
}: {
  teacherId: string;
  teacherName: string;
  date: string;
  types: LessonType[];
  only?: (s: Slot) => boolean;
  personLabel: string;
  personName: string;
  title: string;
  note: string;
  confirmLabel: string;
  pending: boolean;
  onBook: (s: Slot) => Promise<unknown>;
}) {
  const { state, reload } = useLoad(() => api.get<Slot[]>(`/slots?teacherId=${teacherId}&from=${date}&to=${date}`), []);
  const [pick, setPick] = useState<Slot | null>(null);
  const typeName = (s: Slot) => types.find((t) => t.id === s.lessonTypeId)?.name ?? '';
  return (
    <div className="stack-sm">
      <p className="field-label">{fmtDateKey(date)}の空き</p>
      <Loadable state={state} reload={reload} skeleton={<Skeleton lines={2} />}>
        {(slots) => {
          const open = slots.filter((s) => s.booked < s.capacity && (only?.(s) ?? true));
          return open.length === 0 ? (
            <p>この日は空いている時間がありません。</p>
          ) : (
            <div className="slot-buttons">
              {open.map((s) => (
                <Button key={s.startsAt + s.lessonTypeId} variant="secondary" onClick={() => setPick(s)}>
                  {fmtTime(s.startsAt)} {typeName(s)}
                </Button>
              ))}
            </div>
          );
        }}
      </Loadable>
      <ConfirmDialog
        open={!!pick}
        title={title}
        confirmLabel={confirmLabel}
        pending={pending}
        onCancel={() => setPick(null)}
        onConfirm={() => pick && void onBook(pick).then(() => (setPick(null), reload()))}
      >
        {pick && (
          <div className="stack">
            <dl className="summary">
              <div>
                <dt>{personLabel}</dt>
                <dd>{personName}</dd>
              </div>
              <div>
                <dt>日時</dt>
                <dd className="num">
                  <span className="nowrap">{fmtDate(pick.startsAt)}</span>
                  <span className="nowrap">{fmtTimeRange(pick.startsAt, pick.endsAt)}</span>
                </dd>
              </div>
              <div>
                <dt>講師</dt>
                <dd>{teacherName}</dd>
              </div>
              <div>
                <dt>レッスン</dt>
                <dd>{typeName(pick)}</dd>
              </div>
            </dl>
            <p>{note}</p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** お知らせの届き先（NT-02）。保護者のつもりで本人のアドレスを入れると、保護者に届かなくなる */
export const STUDENT_EMAIL_HINT = '入れると、お知らせはこのアドレスだけに届きます。保護者に送るときは、空のままにしてください';
