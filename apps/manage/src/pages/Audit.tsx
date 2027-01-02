import { Empty, Loadable, PageHeader, RowsSkeleton, fmtDateTime, useLoad } from '@hanamaru/ui';
import { api, type AuditEntry } from '../api.js';

// 操作記録（OP-03）

/** API が返す件数の上限（domain/audit.ts） */
const LIMIT = 500;

export function Audit() {
  const { state, reload, data } = useLoad(() => api.get<AuditEntry[]>('/audit-logs'), []);
  return (
    <div>
      <PageHeader title="操作記録" description={data && data.length >= LIMIT ? `新しいものから${LIMIT}件まで出しています。` : undefined} />
      <Loadable state={state} reload={reload} skeleton={<RowsSkeleton rows={8} />}>
        {(list) =>
          list.length === 0 ? (
            <Empty message="操作記録はありません" />
          ) : (
            <table role="table" className="table rows-sm" aria-label="操作記録">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">日時</th>
                  <th role="columnheader" scope="col">操作</th>
                  <th role="columnheader" scope="col">対象</th>
                  <th role="columnheader" scope="col">内容</th>
                  <th role="columnheader" scope="col">操作した人</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {list.map((l) => (
                  <tr key={l.id} role="row">
                    <td role="cell" className="nowrap">
                      {fmtDateTime(l.createdAt)}
                    </td>
                    <td role="cell" data-m="title">
                      <strong>{l.label}</strong>
                    </td>
                    <td role="cell">{l.targetName}</td>
                    <td role="cell" className="break">
                      {l.summary}
                    </td>
                    <td role="cell" data-m="end" className="short">
                      {l.byAdmin ? l.actorName : '自動処理'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </Loadable>
    </div>
  );
}
