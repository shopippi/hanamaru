import {
  Button,
  Empty,
  Loadable,
  PageHeader,
  Skeleton,
  fmtDateTime,
  useAction,
  useLoad,
  useToast,
} from '@hanamaru/ui';
import { api } from '../api.js';
import { REVIEWS_CHANGED } from '../layout.js';

// 生徒から届いたレビュー（RV-04、RV-05）。誰からかを確かめ、未確認のものには印を付ける

interface TeacherReview {
  id: string;
  authorName: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  edited: boolean;
  checked: boolean;
}

export function Reviews() {
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<{ unread: number; reviews: TeacherReview[] }>('/reviews'), []);
  const changed = () => {
    reload();
    window.dispatchEvent(new Event(REVIEWS_CHANGED));
  };
  const check = useAction(async (id: string) => {
    try {
      await api.post(`/reviews/${id}/check`);
      changed();
    } catch (e) {
      toast(e instanceof Error ? e.message : '確認済みにできませんでした', 'error');
    }
  });
  const checkAll = useAction(async () => {
    try {
      await api.post('/reviews/check-all');
      toast('すべて確認済みにしました');
      changed();
    } catch (e) {
      toast(e instanceof Error ? e.message : '確認済みにできませんでした', 'error');
    }
  });

  return (
    <div>
      <Loadable
        state={state}
        reload={reload}
        skeleton={
          <div className="stack">
            <Skeleton lines={2} />
            <Skeleton block />
          </div>
        }
      >
        {(d) => (
          <>
            <PageHeader
              title="レビュー"
              description={d.unread > 0 ? `未確認が${d.unread}件あります。` : '生徒が書いたレビューが、新しい順に並びます。'}
              actions={
                d.unread > 0 && (
                  <Button variant="secondary" onClick={() => void checkAll.run()} pending={checkAll.pending}>
                    すべて確認済みにする
                  </Button>
                )
              }
            />
            {d.reviews.length === 0 ? (
              <Empty message="レビューはまだありません" text="生徒がレビューを書くと、ここに届きます。" />
            ) : (
              <ul className="list ruled">
                {d.reviews.map((r) => (
                  <li key={r.id} className={r.checked ? 'review-item' : 'review-item unread'}>
                    <div className="stack-sm">
                      <p className="review-meta">
                        {!r.checked && (
                          <>
                            <span className="unread-dot" aria-hidden="true" />
                            <span className="visually-hidden">未確認</span>
                          </>
                        )}
                        <strong className="review-author">{r.authorName}</strong>
                        <span className="num">{fmtDateTime(r.createdAt)}</span>
                        {r.edited && <span>編集済み</span>}
                      </p>
                      <p className="review-full">{r.body}</p>
                      {!r.checked && (
                        <button type="button" className="link-btn" aria-label={`${r.authorName}さんのレビューを確認済みにする`} onClick={() => void check.run(r.id)} disabled={check.pending}>
                          確認済みにする
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Loadable>
    </div>
  );
}
