import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, ColumnsSkeleton, Loadable, PageHeader, STUDENT_STATUS_LABEL, Skeleton, fmtDate, fmtDateTime, useAction, Warning, useLoad, useToast } from '@hanamaru/ui';
import { api, type AuditEntry, type Course, type Package, type Teacher } from '../api.js';
import { Flag, None, UnpaidNotice, backTo } from '../parts.js';
import { type Detail } from './student/detail.js';
import { Overview } from './student/overview.js';
import { InfoSection } from './student/contract.js';
import { NotesSection, RecordsSection, TeachersSection } from './student/notes.js';
import { CreditsSection } from './student/credits.js';
import { PaymentsSection, type CashTarget } from './student/payments.js';

// 生徒の詳細（4.1）。欄ごとの中身は student/ に分ける

export function StudentDetail() {
  const { id } = useParams();
  const { state, reload } = useLoad(
    () =>
      Promise.all([
        api.get<Detail>(`/students/${id}`),
        api.get<Teacher[]>('/teachers'),
        api.get<Course[]>('/courses'),
        api.get<Package[]>('/packages'),
        api.get<AuditEntry[]>(`/audit-logs?targetType=student&targetId=${id}`),
      ]),
    [id],
  );
  const [cash, setCash] = useState<CashTarget | null>(null);
  return (
    <Loadable state={state} reload={reload} skeleton={<ColumnsSkeleton head={<Skeleton lines={3} />} />}>
      {([d, teachers, courses, packages, logs]) => (
        <div>
          <PageHeader
            back={backTo('/students', '生徒の一覧')}
            title={d.name}
            description={
              <>
                {STUDENT_STATUS_LABEL[d.status]}
                {d.scheduledStatus && d.scheduledStatusAt && `（${fmtDate(d.scheduledStatusAt)}から${STUDENT_STATUS_LABEL[d.scheduledStatus]}）`} {!d.approved && <Flag>承認待ち</Flag>} {d.needsCard && <Flag>カード未登録</Flag>}
              </>
            }
            actions={
              d.status === 'active' &&
              d.approved && (
                <>
                  <Link className="btn btn-secondary" to={`/calendar?series=${d.id}`}>
                    繰り返し予約する
                  </Link>
                  <Link className="btn btn-primary" to={`/calendar?book=${d.id}`}>
                    代理予約する
                  </Link>
                </>
              )
            }
          />
          <div className="stack-lg">
            {!d.approved && <ApproveNotice studentId={d.id} onChanged={reload} />}
            {d.needsCard && <CardRequest studentId={d.id} />}
            {d.unpaidMonths.length > 0 && <UnpaidNotice months={d.unpaidMonths} onRecord={(month) => setCash({ kind: 'monthly', month })} />}
            <Overview d={d} courses={courses} />
            {/* 並びは、スマホで1列にしたときによく使う順。広い画面では左右に分ける */}
            <div className={d.adminNote || d.teacherNote ? 'detail-cols notes-first' : 'detail-cols'}>
              <div className="stack-xl">
                <CreditsSection d={d} onChanged={reload} />
                <PaymentsSection d={d} packages={packages} open={cash} setOpen={setCash} onChanged={reload} />
                <RecordsSection records={d.lessonRecords} />
              </div>
              <div className="stack-xl">
                <div className="notes">
                  <NotesSection d={d} onSaved={reload} />
                </div>
                <TeachersSection d={d} teachers={teachers} onSaved={reload} />
                <InfoSection d={d} courses={courses} onSaved={reload} />
              </div>
            </div>
            <details>
              <summary>操作記録（{logs.length}件）</summary>
              {logs.length === 0 ? (
                <None>操作記録はありません</None>
              ) : (
                <ul className="list">
                  {logs.map((l) => (
                    <li key={l.id}>
                      <p className="list-title">{l.label}</p>
                      {l.summary && <p className="small">{l.summary}</p>}
                      <p className="list-meta num">
                        {fmtDateTime(l.createdAt)}・{l.actorName}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </details>
          </div>
        </div>
      )}
    </Loadable>
  );
}


function ApproveNotice({ studentId, onChanged }: { studentId: string; onChanged: () => void }) {
  const toast = useToast();
  const approve = useAction(async () => {
    try {
      await api.post(`/students/${studentId}/approve`);
      toast('承認しました');
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '承認できませんでした。もう一度お試しください', 'error');
    }
  });
  return (
    <Warning title="この生徒は承認待ちです">
      <p>承認すると、入会手続きができるようになります。予約は、お支払いが済んでからです。</p>
      <p>メールは送らないので、承認したことは直接お伝えください。</p>
      <Button onClick={() => void approve.run()} pending={approve.pending}>
        登録を承認する
      </Button>
    </Warning>
  );
}

/** カード払いなのにカードがない生徒に、登録のお願いを送る（PY-03） */
function CardRequest({ studentId }: { studentId: string }) {
  const toast = useToast();
  const send = useAction(async () => {
    try {
      await api.post(`/students/${studentId}/card-request`);
      toast('カード登録のお願いを送りました');
    } catch (e) {
      toast(e instanceof Error ? e.message : '送れませんでした', 'error');
    }
  });
  return (
    <Warning title="カードが登録されていません">
      <p>月謝の自動引き落としが始まっていません。生徒がホーム画面でカードを登録すると、翌月1日から引き落とします。今月分が未払いなら、登録と一緒に支払われます。</p>
      <Button variant="secondary" onClick={() => void send.run()} pending={send.pending}>
        カード登録のお願いを送る
      </Button>
    </Warning>
  );
}
