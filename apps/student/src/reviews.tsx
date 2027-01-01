import { useLayoutEffect, useRef, useState } from 'react';
import { Button, ConfirmDialog, TextArea, fieldErrors, fmtDateTime, discard, useAction, useToast, useUnsaved } from '@hanamaru/ui';
import { api } from './api.js';

// 講師へのレビュー（RV-01〜03）。何件でも書け、自分のレビューは小さくまとめて出し、押すと全文を開く

export interface MyReview {
  id: string;
  teacherId: string | null;
  teacherName: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  edited: boolean;
}
export interface MyReviews {
  maxLength: number;
  reviews: MyReview[];
}

function Editor({
  initial,
  maxLength,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  initial: string;
  maxLength: number;
  submitLabel: string;
  pending: boolean;
  error?: string;
  onSubmit: (body: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const [local, setLocal] = useState<string | undefined>();
  const dirty = text !== initial;
  useUnsaved(dirty && !pending);
  const submit = () => {
    // 送る前に欄の下に理由を出す。入力した内容は消さない（UI-16）
    if (!text.trim()) return setLocal('レビューを入力してください');
    if (text.trim().length > maxLength) return setLocal(`${maxLength}文字以内で入力してください`);
    setLocal(undefined);
    onSubmit(text);
  };
  return (
    <div className="stack-sm">
      <TextArea label="レビュー" required hint="レッスンの感想や、講師へのメッセージ" value={text} error={local ?? error} onChange={(e) => setText(e.target.value)} />
      <p className="counter num">
        {text.trim().length} / {maxLength}文字
      </p>
      {/* 1文字ごとに読み上げると入力のじゃまになるので、残りが少なくなってから知らせる */}
      <p className="visually-hidden" aria-live="polite">
        {maxLength - text.trim().length <= 20 ? (text.trim().length > maxLength ? `${maxLength}文字を超えています` : `あと${maxLength - text.trim().length}文字`) : ''}
      </p>
      <div className="row end">
        <Button variant="quiet" onClick={() => discard(dirty, () => onCancel())} disabled={pending}>
          やめる
        </Button>
        <Button onClick={submit} pending={pending}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

function ReviewItem({ review, studentId, maxLength, onChanged }: { review: MyReview; studentId: string; maxLength: number; onChanged: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // 2行に収まっているときは、開いても出てくるのは「編集」と「削除」だけ。言葉を中身に合わせる
  const preview = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const el = preview.current;
    if (el) setClipped(el.scrollHeight > el.clientHeight + 2);
  }, [review.body, editing]);
  const [error, setError] = useState<string | undefined>();
  const save = useAction(async (body: string) => {
    try {
      await api.patch(`/students/${studentId}/reviews/${review.id}`, { body });
      toast('レビューを更新しました');
      setEditing(false);
      onChanged();
    } catch (e) {
      setError(fieldErrors(e).body ?? (e instanceof Error ? e.message : '保存できませんでした'));
    }
  });
  const remove = useAction(async () => {
    try {
      await api.del(`/students/${studentId}/reviews/${review.id}`);
      toast('レビューを削除しました');
      setConfirming(false);
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '削除できませんでした', 'error');
    }
  });
  if (editing) {
    return (
      <li className="review-item">
        <div>
          <Editor
            initial={review.body}
            maxLength={maxLength}
            submitLabel="保存する"
            pending={save.pending}
            error={error}
            onSubmit={(b) => void save.run(b)}
            onCancel={() => (setEditing(false), setError(undefined))}
          />
        </div>
      </li>
    );
  }
  return (
    <li className="review-item">
      <details>
        <summary>
          <span className="review-meta">
            <span className="num">{fmtDateTime(review.createdAt)}</span>
            {review.edited && '編集済み'}
          </span>
          <span className="review-preview" ref={preview}>{review.body}</span>
          <span className="review-more">
            <span className="more-open">{clipped ? '全文を見る' : '編集・削除'}</span>
            <span className="more-close">閉じる</span>
          </span>
        </summary>
        <p className="review-full">{review.body}</p>
        <div className="review-actions">
          <button type="button" className="link-btn" onClick={() => setEditing(true)}>
            編集する
          </button>
          <button type="button" className="link-btn quiet" onClick={() => setConfirming(true)}>
            削除する
          </button>
        </div>
      </details>
      <ConfirmDialog
        open={confirming}
        title="このレビューを削除しますか"
        confirmLabel="削除する"
        destructive
        cancelLabel="削除しない"
        pending={remove.pending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void remove.run()}
      >
        <p className="review-full">
          {review.body}
        </p>
        <p className="small muted">削除したレビューは元に戻せません。</p>
      </ConfirmDialog>
    </li>
  );
}

/** 講師ごとのレビューの欄。書く・自分のレビューを見る・直す・消す */
export function TeacherReviews({
  studentId,
  teacherId,
  teacherName,
  data,
  onChanged,
}: {
  studentId: string;
  teacherId: string;
  teacherName: string;
  data: MyReviews;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const mine = data.reviews.filter((r) => r.teacherId === teacherId);
  const post = useAction(async (body: string) => {
    try {
      await api.post(`/students/${studentId}/reviews`, { teacherId, body });
      toast('レビューを投稿しました');
      setWriting(false);
      onChanged();
    } catch (e) {
      setError(fieldErrors(e).body ?? (e instanceof Error ? e.message : '投稿できませんでした'));
    }
  });
  return (
    <section className="stack-sm" aria-label={`${teacherName}へのレビュー`}>
      <div className="spread">
        <h3>レビュー</h3>
        {!writing && (
          <Button variant="secondary" onClick={() => setWriting(true)}>
            レビューを書く
          </Button>
        )}
      </div>
      {writing && (
        <Editor
          initial=""
          maxLength={data.maxLength}
          submitLabel="投稿する"
          pending={post.pending}
          error={error}
          onSubmit={(b) => void post.run(b)}
          onCancel={() => (setWriting(false), setError(undefined))}
        />
      )}
      {mine.length > 0 ? (
        <>
          <p className="small muted">書いたレビュー（{mine.length}件）。読めるのは講師だけです。</p>
          <ul className="list">
            {mine.map((r) => (
              <ReviewItem key={r.id} review={r} studentId={studentId} maxLength={data.maxLength} onChanged={onChanged} />
            ))}
          </ul>
        </>
      ) : (
        !writing && <p className="small muted">レッスンの感想を講師に届けられます。読めるのは講師だけです。</p>
      )}
    </section>
  );
}
