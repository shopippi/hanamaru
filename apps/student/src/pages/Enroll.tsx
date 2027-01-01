import { useState } from 'react';
import { Button, Checkbox, Empty, Loadable, Notice, Skeleton, datesOfMonth, dateKey, fmtMonthShort, fmtYen, monthKey, shiftMonthKey, useAction, useLoad, useOnline, useToast } from '@hanamaru/ui';
import { TERMS_URL, api } from '../api.js';
import { Contact } from '../contact.js';
import { useStudent } from '../student-context.js';

// 入会手続き・支払い（PY-01〜04）。お支払いは Stripe の画面で行い、カード情報はこちらを通らない（2章の7）

interface Options {
  status: string;
  packages: { id: string; name: string; lessonCount: number; admissionFee: number; lessonsPrice: number; total: number }[];
  course: { name: string; lessonsPerMonth: number; amount: number | null } | null;
  methods: { method: 'card' | 'konbini' | 'paypay'; label: string; note: string; recommended: boolean }[];
  terms: { changeDeadlineHours: number; cancelDeadlineHours: number; cancelDeadline: string; carryover: boolean };
}

export function Enroll() {
  const { current } = useStudent();
  const toast = useToast();
  const online = useOnline();
  const { state, reload } = useLoad(() => api.get<Options>(`/students/${current.id}/enrollment`), [current.id]);
  const [packageId, setPackageId] = useState<string | null>(null);
  const [method, setMethod] = useState<Options['methods'][number]['method']>('card');
  // 契約の内容と利用規約への同意（お支払いの前の最終確認）
  const [agreed, setAgreed] = useState(false);
  const cancelled = new URLSearchParams(location.search).get('checkout') === 'cancel';

  const pay = useAction(async (pkg: string) => {
    try {
      const { url } = await api.post<{ url: string }>(`/students/${current.id}/enrollment`, { packageId: pkg, method, agreed });
      // 決済画面（Stripe）へ。支払い後は自動でこのアプリに戻る（PW-06）
      location.assign(url);
    } catch (e) {
      toast(e instanceof Error ? e.message : '手続きを始められませんでした。もう一度お試しください', 'error');
    }
  });

  return (
    <div className="stack">
      <h1>入会手続き</h1>
      {cancelled && <Notice>お支払いは完了していません。もう一度お手続きください。</Notice>}
      <Loadable state={state} reload={reload} skeleton={<Skeleton block />}>
        {(o) => {
          if (o.status !== 'enrolling') return <Notice>入会手続きは済んでいます。</Notice>;
          if (!o.course || o.packages.length === 0) return <Empty message="入会手続きの準備ができていません" text="教室でコースを決めると、ここから手続きができます。教室にご連絡ください。" action={<Contact />} />;
          const course = o.course;
          const month = fmtMonthShort(monthKey(new Date()));
          const nextMonth = fmtMonthShort(shiftMonthKey(monthKey(new Date()), 1));
          // 金額が変わるので、はじめから選んでおかない。1つしかなければ、それにする
          const selected = o.packages.find((p) => p.id === packageId) ?? (o.packages.length === 1 ? o.packages[0]! : null);
          const today = dateKey(new Date());
          const daysLeft = datesOfMonth(today.slice(0, 7)).filter((d) => d >= today).length;
          const chosen = o.methods.find((m) => m.method === method) ?? o.methods[0]!;
          return (
            <form
              className="enroll-cols"
              onSubmit={(e) => {
                e.preventDefault();
                if (selected) void pay.run(selected.id);
              }}
            >
              <div className="stack-lg">
              <fieldset>
                <legend className="section-legend">{month}分の回数</legend>
                <p className="legend-note">
                  {month}末（今日を入れてあと{daysLeft}日）までに通う回数を選んでください。
                  {o.terms.carryover && <span className="block-note">余った回数は、{nextMonth}末まで使えます。</span>}
                </p>
                <div className="choices">
                  {o.packages.map((p) => (
                    <label key={p.id} className="choice">
                      <input type="radio" name="package" value={p.id} checked={selected?.id === p.id} onChange={() => setPackageId(p.id)} />
                      <span className="grow">
                        <span className="list-title">{p.lessonCount}回</span>
                        {p.admissionFee > 0 && (
                          <span className="list-meta">
                            入会金{fmtYen(p.admissionFee)}、レッスン{fmtYen(p.lessonsPrice)}
                          </span>
                        )}
                      </span>
                      <span className="choice-price num">
                        {fmtYen(p.total)}
                        <small>税込</small>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="stack-sm">
                <legend className="section-legend">お支払い方法</legend>
                {/* 選べる方法が1つだけなら、選ばせずに書くだけにする */}
                {o.methods.length === 1 ? (
                  <div>
                    <p className="strong">{chosen.label}</p>
                    <p className="small muted">{chosen.note}</p>
                  </div>
                ) : (
                  <div className="choices">
                    {o.methods.map((m) => (
                      <label key={m.method} className="choice">
                        <input type="radio" name="method" value={m.method} checked={method === m.method} onChange={() => setMethod(m.method)} />
                        <span className="grow">
                          <span className="list-title">
                            {m.label}
                            {m.recommended && '（おすすめ）'}
                          </span>
                          <span className="list-meta">{m.note}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                <p className="small muted">現金でのお支払いをご希望の方は、教室にご相談ください。</p>
                <Contact />
              </fieldset>
              <section className="stack-sm" aria-labelledby="terms-title">
                <h2 id="terms-title">契約の内容</h2>
                <dl className="summary prose">
                  <div>
                    <dt>期間</dt>
                    <dd>退会のお申し出をいただくまで、毎月続きます。</dd>
                  </div>
                  <div>
                    <dt>{nextMonth}からの月謝</dt>
                    <dd>
                      {course.name}
                      {course.amount !== null && <span className="nowrap">（{fmtYen(course.amount)}・税込）</span>}
                      です。<span className="nowrap">{nextMonth}1日</span>から、毎月1日にお支払いいただきます。日割りはありません。
                    </dd>
                  </div>
                  <div>
                    <dt>退会・休会</dt>
                    <dd>教室にお申し出ください。お申し出の月の末日まで通え、翌月から月謝はかかりません。お支払い済みの月謝は返金しません。</dd>
                  </div>
                  {o.terms.changeDeadlineHours > 0 && (
                    <div>
                      <dt>日時の変更</dt>
                      <dd>レッスンの{o.terms.changeDeadlineHours}時間前まで、変更できます。</dd>
                    </div>
                  )}
                  <div>
                    <dt>キャンセル</dt>
                    <dd>{o.terms.cancelDeadline}のキャンセルは、回数をお戻しします。それより後のキャンセルと欠席は、1回分として数えます。</dd>
                  </div>
                  {o.terms.carryover && (
                    <div>
                      <dt>余った回数</dt>
                      <dd>使わなかった回数は、翌月末まで使えます。休会・退会のときは、その月の末日までです。</dd>
                    </div>
                  )}
                </dl>
                {TERMS_URL && (
                  <p>
                    <a href={TERMS_URL} target="_blank" rel="noreferrer">
                      利用規約を読む
                    </a>
                  </p>
                )}
                <Checkbox label={TERMS_URL ? '契約の内容と利用規約に同意します' : '契約の内容に同意します'} checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              </section>
              </div>
              <section className="enroll-pay" aria-labelledby="pay-heading">
                <h2 id="pay-heading">お支払い</h2>
                <div className="stack-sm">
                <p className="pay-total">
                  <span>今回のお支払い（税込）</span>
                  {selected ? <strong className="num">{fmtYen(selected.total)}</strong> : <span className="muted">回数を選ぶと出ます</span>}
                  {course.amount !== null && (
                    <span className="pay-next">
                      <span>次回 {nextMonth}1日、以後毎月1日（税込）</span>
                      <span className="num">{fmtYen(course.amount)}</span>
                    </span>
                  )}
                </p>
                <Button type="submit" block pending={pay.pending} disabled={!online || !agreed || !selected} pendingLabel="お支払い画面へ移動しています…">
                  申し込む
                </Button>
                {(!agreed || !selected) && <p className="small muted">{selected ? '契約の内容に同意すると押せます。' : agreed ? `${month}分の回数を選ぶと押せます。` : `${month}分の回数を選び、契約の内容に同意すると押せます。`}</p>}
                <p className="small muted">次の画面でお支払いが済むと、入会手続きは完了です。領収書はメールでお送りします。</p>
                </div>
              </section>
            </form>
          );
        }}
      </Loadable>
    </div>
  );
}
