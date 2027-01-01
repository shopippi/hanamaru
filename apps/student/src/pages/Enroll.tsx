import { useState } from 'react';
import { Button, Checkbox, Empty, FieldError, Loadable, Notice, Skeleton, datesOfMonth, dateKey, fmtMonthShort, fmtYen, focusFirstError, monthKey, shiftMonthKey, useAction, useLoad, useToast } from '@hanamaru/ui';
import { TERMS_URL, api } from '../api.js';
import { Contact } from '../contact.js';
import { useStudent } from '../student-context.js';

// 入会手続き・支払い（PY-01〜04）。お支払いは Stripe の画面で行い、カード情報はこちらを通らない（2章の7）

interface Options {
  status: string;
  packages: { id: string; name: string; lessonCount: number; admissionFee: number; lessonsPrice: number; total: number }[];
  course: { name: string; lessonsPerMonth: number; amount: number | null } | null;
  methods: { method: 'card' | 'konbini' | 'paypay'; label: string; note: string; recommended: boolean }[];
  terms: { changeDeadlineHours: number; cancelDeadlineHours: number; cancelDeadline: string; /** 翌月へ繰り越せる回数。0 なら繰り越さない */ carryoverMax: number };
}

type Choice = { packageId?: string; method?: Options['methods'][number]['method'] };
const choiceKey = (studentId: string) => `hanamaru.enroll.${studentId}`;
/** 保存できない設定のブラウザでは、覚えないだけにする */
function remember(studentId: string, choice: Choice) {
  try {
    sessionStorage.setItem(choiceKey(studentId), JSON.stringify(choice));
  } catch {
    // 覚えなくても、手続きは続けられる
  }
}
function recall(studentId: string): Choice {
  try {
    return JSON.parse(sessionStorage.getItem(choiceKey(studentId)) ?? '{}') as Choice;
  } catch {
    return {};
  }
}

export function Enroll() {
  const { current } = useStudent();
  const toast = useToast();
  const { state, reload } = useLoad(() => api.get<Options>(`/students/${current.id}/enrollment`), [current.id]);
  const cancelled = new URLSearchParams(location.search).get('checkout') === 'cancel';
  // お支払い画面から戻ったときは、選んだ内容を残す（同意だけは、毎回入れてもらう）
  const [kept] = useState(() => (cancelled ? recall(current.id) : {}));
  const [packageId, setPackageId] = useState<string | null>(kept.packageId ?? null);
  const [method, setMethod] = useState<Options['methods'][number]['method']>(kept.method ?? 'card');
  // 契約の内容と利用規約への同意（お支払いの前の最終確認）
  const [agreed, setAgreed] = useState(false);
  const [errors, setErrors] = useState<{ package?: string; agreed?: string }>({});

  const pay = useAction(async (pkg: string) => {
    try {
      const { url } = await api.post<{ url: string }>(`/students/${current.id}/enrollment`, { packageId: pkg, method, agreed });
      // 決済画面（Stripe）へ。支払い後は自動でこのアプリに戻る（PW-06）
      remember(current.id, { packageId: pkg, method });
      location.assign(url);
    } catch (e) {
      toast(e instanceof Error ? e.message : '手続きを始められませんでした。もう一度お試しください', 'error');
    }
  });

  return (
    <div className="stack">
      <h1>入会手続き</h1>
      {cancelled && <Notice>お支払いは完了していません。内容を確かめて、もう一度お手続きください。</Notice>}
      <Loadable state={state} reload={reload} skeleton={<Skeleton block />}>
        {(o) => {
          if (o.status !== 'enrolling') return <Notice>入会手続きは済んでいます。</Notice>;
          if (!o.course || o.packages.length === 0) return <Empty message="入会手続きの準備ができていません" text="教室でコースを決めると、ここから手続きができます。教室にご連絡ください。" action={<Contact />} />;
          const course = o.course;
          const month = fmtMonthShort(monthKey(new Date()));
          const nextMonth = fmtMonthShort(shiftMonthKey(monthKey(new Date()), 1));
          // 金額が変わるので、はじめから選んでおかない。1つしかなければ、それにする
          const selected = o.packages.find((p) => p.id === packageId) ?? (o.packages.length === 1 ? o.packages[0]! : null);
          // 1か月に付く回数より多く繰り越せるなら、上限は書かない
          const most = Math.max(course.lessonsPerMonth, ...o.packages.map((p) => p.lessonCount));
          const carry = o.terms.carryoverMax === 0 ? null : o.terms.carryoverMax >= most ? '' : `${o.terms.carryoverMax}回まで、`;
          const today = dateKey(new Date());
          const daysLeft = datesOfMonth(today.slice(0, 7)).filter((d) => d >= today).length;
          const chosen = o.methods.find((m) => m.method === method) ?? o.methods[0]!;
          return (
            <form
              className="enroll-cols"
              onSubmit={(e) => {
                e.preventDefault();
                // 押せないボタンにはせず、足りないところを欄の下に書いて、そこへ移る（UI-16）
                const missing = {
                  ...(selected ? {} : { package: `${month}分の回数を選んでください` }),
                  ...(agreed ? {} : { agreed: '契約の内容をお読みのうえ、同意にチェックを入れてください' }),
                };
                setErrors(missing);
                if (Object.keys(missing).length) focusFirstError();
                else if (selected) void pay.run(selected.id);
              }}
            >
              <div className="stack-lg">
              {/* 選ぶ前に、今回だけの金額と、毎月の金額の2つがあることを知らせる */}
              <div>
                <p>{month}分は、通う回数だけお支払いいただきます。</p>
                <p>
                  {nextMonth}からは「{course.name}」{course.amount !== null && <>で、毎月<strong className="nowrap num">{fmtYen(course.amount)}</strong>（税込）</>}です。
                </p>
              </div>
              <fieldset aria-describedby={errors.package ? 'package-error' : undefined}>
                <legend className="section-legend">{month}分の回数</legend>
                <p className="legend-note">
                  {month}末（今日を入れてあと{daysLeft}日）までに通う回数を選んでください。
                  <span className="block-note">空いている日時は、お支払いのあとに選べます。先に知りたいときは、教室にご連絡ください。</span>
                  {carry !== null && <span className="block-note">余った回数は、{carry}{nextMonth}末まで使えます。</span>}
                </p>
                <div className="choices">
                  {o.packages.map((p) => (
                    <label key={p.id} className="choice">
                      <input type="radio" name="package" value={p.id} checked={selected?.id === p.id} aria-invalid={errors.package ? true : undefined} onChange={() => (setPackageId(p.id), setErrors(({ agreed }) => ({ agreed })))} />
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
                {errors.package && <FieldError id="package-error">{errors.package}</FieldError>}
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
                <p className="small muted">現金でのお支払いをご希望の方は、教室にご連絡ください。</p>
                <Contact />
              </fieldset>
              <section className="stack-sm" aria-labelledby="terms-title">
                <h2 id="terms-title">契約の内容</h2>
                <dl className="summary prose">
                  <div>
                    <dt>期間</dt>
                    <dd>
                      <p>退会のお申し出をいただくまで、毎月続きます。</p>
                    </dd>
                  </div>
                  <div>
                    <dt>{nextMonth}からの月謝</dt>
                    <dd>
                      <p>
                        <span className="unit">{course.name}</span>{' '}
                        {course.amount !== null && <span className="unit">{fmtYen(course.amount)}（税込）</span>}
                      </p>
                      <p>{nextMonth}から、毎月1日にお支払いいただきます。</p>
                      <p>日割りはありません。</p>
                    </dd>
                  </div>
                  <div>
                    <dt>休会・退会</dt>
                    <dd>
                      <p>教室にお申し出ください。</p>
                      <p>お申し出の月の末日まで通えます。翌月から、月謝はかかりません。</p>
                      <p>お支払い済みの月謝は返金しません。</p>
                    </dd>
                  </div>
                  {o.terms.changeDeadlineHours > 0 && (
                    <div>
                      <dt>日時の変更</dt>
                      <dd>
                        <p>レッスンの{o.terms.changeDeadlineHours}時間前まで変更できます。</p>
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>キャンセル</dt>
                    <dd>
                      <p>{o.terms.cancelDeadline}のキャンセルは、回数をお戻しします。</p>
                      <p>それより後のキャンセルと欠席は、<span className="nowrap">1回使った</span>ことになります。</p>
                    </dd>
                  </div>
                  <div>
                    <dt>余った回数</dt>
                    <dd>
                      {carry === null ? (
                        <p>使わなかった回数は、その月の末日でなくなります。</p>
                      ) : (
                        <>
                          <p>使わなかった回数は、{carry}翌月末まで使えます。</p>
                          <p>休会・退会のときは、その月の末日までです。</p>
                        </>
                      )}
                    </dd>
                  </div>
                </dl>
                {TERMS_URL && (
                  <p>
                    <a href={TERMS_URL} target="_blank" rel="noreferrer">
                      利用規約を読む
                    </a>
                  </p>
                )}
                <Checkbox label={TERMS_URL ? '契約の内容と利用規約に同意します' : '契約の内容に同意します'} checked={agreed} aria-invalid={errors.agreed ? true : undefined} aria-describedby={errors.agreed ? 'agreed-error' : undefined} onChange={(e) => (setAgreed(e.target.checked), setErrors(({ package: p }) => ({ package: p })))} />
                {errors.agreed && <FieldError id="agreed-error">{errors.agreed}</FieldError>}
              </section>
              </div>
              <section className="enroll-pay" aria-labelledby="pay-heading">
                <h2 id="pay-heading">お支払い</h2>
                <div className="stack-sm">
                <p className="pay-total">
                  <span>今回のお支払い（税込）</span>
                  {selected ? <strong className="num">{fmtYen(selected.total)}</strong> : <span className="muted">回数を選んでください</span>}
                  {course.amount !== null && (
                    <span className="pay-next">
                      <span>{nextMonth}1日から毎月（税込）</span>
                      <span className="num">{fmtYen(course.amount)}</span>
                    </span>
                  )}
                </p>
                <p className="small muted">「申し込む」を押すと、お支払いの画面へ進みます。そこでお支払いが済むと、入会手続きは完了です。</p>
                <Button type="submit" block pending={pay.pending} pendingLabel="お支払い画面へ移動しています…">
                  申し込む
                </Button>
                <p className="small muted">領収書はメールでお送りします。</p>
                </div>
              </section>
            </form>
          );
        }}
      </Loadable>
    </div>
  );
}
