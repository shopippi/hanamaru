import { Link } from 'react-router-dom';
import { PageHeader } from '@hanamaru/ui';
import type { ReactNode } from 'react';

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
