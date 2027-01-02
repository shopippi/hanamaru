import { useState } from 'react';
import { Button, Checkbox, Panel, TextArea, fmtDateTime, useAction, useToast, useUnsaved, discard } from '@hanamaru/ui';
import { api, type Teacher } from '../../api.js';
import { None } from '../../parts.js';
import { type Detail } from './detail.js';

// 担当講師・備考・レッスン記録

/** レッスン記録。新しい順に3件を出し、残りは押して出す */
export function RecordsSection({ records }: { records: Detail['lessonRecords'] }) {
  const [all, setAll] = useState(false);
  const list = [...records].reverse();
  return (
    <Panel title="レッスン記録" flush>
      {list.length === 0 ? (
        <None>記録はまだありません</None>
      ) : (
        <>
          <ul className="list">
            {(all ? list : list.slice(0, 3)).map((r) => (
              <li key={r.id}>
                <p className="small muted num">
                  {fmtDateTime(r.startsAt)}・{r.teacherName}
                </p>
                <p className="pre">{r.content}</p>
                {r.progress && <p className="small">進み具合: {r.progress}</p>}
              </li>
            ))}
          </ul>
          {!all && list.length > 3 && (
            <button type="button" className="link-btn" onClick={() => setAll(true)}>
              すべて見る（{list.length}件）
            </button>
          )}
        </>
      )}
    </Panel>
  );
}

export function TeachersSection({ d, teachers, onSaved }: { d: Detail; teachers: Teacher[]; onSaved: () => void }) {
  const toast = useToast();
  const current = d.teachers.map((t) => t.id);
  const [editing, setEditing] = useState(false);
  const [ids, setIds] = useState(current);
  const changed = ids.length !== current.length || current.some((t) => !ids.includes(t));
  useUnsaved(editing && changed);
  const save = useAction(async () => {
    try {
      await api.put(`/students/${d.id}/teachers`, { teacherIds: ids });
      toast('担当講師を保存しました');
      setEditing(false);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : '担当講師を保存できませんでした', 'error');
    }
  });
  if (!editing)
    return (
      <Panel
        title="担当講師"
        flush
        actions={
          <button type="button" className="link-btn" aria-label={current.length ? '担当講師を変更する' : '担当講師を決める'} onClick={() => (setIds(current), setEditing(true))}>
            {current.length ? '変更する' : '決める'}
          </button>
        }
      >
        <p className="fact-line">{d.teachers.length > 0 ? d.teachers.map((t) => t.name).join('、') : <strong>まだ決まっていません。決めるまで、予約はできません。</strong>}</p>
      </Panel>
    );
  return (
    <Panel
      title="担当講師"
      onClose={() => discard(changed, () => setEditing(false))}
      footer={
        <Button onClick={() => void save.run()} pending={save.pending} disabled={!changed}>
          担当講師を保存する
        </Button>
      }
    >
      <div>
        {teachers.map((t) => (
          <Checkbox
            key={t.id}
            label={t.active ? t.name : `${t.name}（停止中）`}
            checked={ids.includes(t.id)}
            onChange={(e) => setIds(e.target.checked ? [...ids, t.id] : ids.filter((x) => x !== t.id))}
          />
        ))}
        <p className="small muted">外しても、入っている予約は残ります。</p>
      </div>
    </Panel>
  );
}

export function NotesSection({ d, onSaved }: { d: Detail; onSaved: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [admin, setAdmin] = useState(d.adminNote);
  const [teacher, setTeacher] = useState(d.teacherNote);
  const changed = admin !== d.adminNote || teacher !== d.teacherNote;
  useUnsaved(editing && changed);
  const save = useAction(async () => {
    try {
      // 直したほうだけを送る。講師が同時に書き足した内容を、古い内容で上書きしない
      if (admin !== d.adminNote) await api.put(`/students/${d.id}/notes/admin`, { text: admin });
      if (teacher !== d.teacherNote) await api.put(`/students/${d.id}/notes/teacher`, { text: teacher });
      toast('備考を保存しました');
      setEditing(false);
      onSaved();
    } catch (e) {
      toast(e instanceof Error ? e.message : '備考を保存できませんでした', 'error');
    }
  });
  if (!editing)
    return (
      <Panel
        title="備考"
        flush
        actions={
          <button type="button" className="link-btn" aria-label="備考を編集する" onClick={() => (setAdmin(d.adminNote), setTeacher(d.teacherNote), setEditing(true))}>
            編集する
          </button>
        }
      >
        <dl className="facts">
          {(
            [
              ['管理用', d.adminNote],
              ['講師用', d.teacherNote],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="pre">{v || <span className="muted">なし</span>}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    );
  return (
    <Panel
      title="備考"
      onClose={() => discard(changed, () => setEditing(false))}
      footer={
        <Button onClick={() => void save.run()} pending={save.pending} disabled={!changed}>
          備考を保存する
        </Button>
      }
    >
      <div className="stack">
        <TextArea label="管理用備考" hint="講師には見えません" value={admin} onChange={(e) => setAdmin(e.target.value)} />
        <TextArea label="講師用備考" hint="担当講師全員が読み書きできます" value={teacher} onChange={(e) => setTeacher(e.target.value)} />
      </div>
    </Panel>
  );
}
