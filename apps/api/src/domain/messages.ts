import { formatJa } from '../lib/time.js';
import { SIGNATURE, type Message } from './notify.js';

// 通知の文面。金額は税込の総額で書く（MB-03）

type R = { studentName: string; teacherName: string; startsAt: Date; lessonTypeName?: string; online?: boolean };

const lesson = (r: R) =>
  `生徒: ${r.studentName}\n日時: ${formatJa(r.startsAt)}\n講師: ${r.teacherName}` +
  (r.lessonTypeName ? `\nレッスン: ${r.lessonTypeName}${r.online ? '（オンライン）' : ''}` : '');

/** オンラインのレッスン（RS-09）は、参加用の URL を講師から知らせる */
const onlineNote = (r: R) => (r.online ? '\n\nオンラインのレッスンです。参加用のURLは講師からご連絡します。' : '');

/** 件名はどのお知らせも「【はなまる音楽教室】用件」にそろえる。受信箱で、だれからの何の知らせかが分かるように */
const subject = (about: string) => `【はなまる音楽教室】${about}`;
const dear = (r: R) => `${r.studentName} 様\n\n`;

/** 取り消しのお知らせの書き出し。だれが、なぜ取り消したのか */
export type CancelStory = 'student' | 'school' | 'by_school' | 'teacher' | 'rejected' | 'unpaid' | '休会' | '退会';
const CANCEL_LEAD: Record<CancelStory, string> = {
  student: '次のレッスンの予約をキャンセルしました。',
  by_school: '教室で、次のレッスンの予約を取り消しました。',
  school: '教室の都合により、次のレッスンはお休みになりました。予約は取り消しています。\nご迷惑をおかけし申し訳ありません。別の日時をお選びください。',
  teacher: '講師の都合により、次のレッスンはお休みになりました。予約は取り消しています。\nご迷惑をおかけし申し訳ありません。別の日時をお選びください。',
  rejected: '次の仮予約は、ご希望の日時でお取りできませんでした。\n申し訳ありません。別の日時をお選びください。',
  unpaid: 'お支払いを確認できなかったため、次のレッスンの予約を取り消しました。',
  休会: '休会のため、次のレッスンの予約を取り消しました。',
  退会: '退会のため、次のレッスンの予約を取り消しました。',
};

/** 教室か講師の都合で休みになった。本人の操作の控えと取り違えないよう、件名で日付と「お休み」を伝える */
const off = (story: CancelStory) => story === 'school' || story === 'teacher';
const offSubject = (r: R, what: string) => `${formatJa(r.startsAt, false)}の${what}がお休みになりました`;

export const messages = {
  reservationConfirmed: (r: R, pending: boolean): Message => ({
    subject: subject(pending ? '仮予約を受け付けました' : 'レッスンの予約が確定しました'),
    body:
      dear(r) +
      (pending ? '次のレッスンを仮予約として受け付けました。教室が確認すると確定し、もう一度メールでお知らせします。\n\n' : '次のレッスンの予約が確定しました。\n\n') +
      lesson(r) +
      onlineNote(r) +
      SIGNATURE,
  }),
  reservationApproved: (r: R): Message => ({
    subject: subject('レッスンの予約が確定しました'),
    body: dear(r) + '仮予約していた次のレッスンが確定しました。\n\n' + lesson(r) + onlineNote(r) + SIGNATURE,
  }),
  reservationChanged: (r: R, from: Date, pending: boolean): Message => ({
    subject: subject(pending ? '日時の変更を仮予約として受け付けました' : 'レッスンの日時を変更しました'),
    body: `${dear(r)}${pending ? '日時の変更を仮予約として受け付けました。教室が確認すると確定し、もう一度メールでお知らせします。' : 'レッスンの日時を変更しました。'}\n\n変更前: ${formatJa(from)}\n` + lesson(r) + onlineNote(r) + SIGNATURE,
  }),
  /** credits: 回数がどうなったか。お支払いの前の月や休会・退会のように、使える回数が変わらないときは別の一文か、何も書かない */
  reservationCancelled: (r: R, story: CancelStory, credits: string | null): Message => ({
    subject: subject(story === 'rejected' ? 'ご希望の日時で予約をお取りできませんでした' : off(story) ? offSubject(r, 'レッスン') : story === 'student' ? 'レッスンの予約をキャンセルしました' : 'レッスンの予約を取り消しました'),
    body: `${dear(r)}${CANCEL_LEAD[story]}\n\n` + lesson(r) + (credits ? `\n\n${credits}` : '') + SIGNATURE,
  }),
  trialCancelled: (r: R, story: CancelStory): Message => ({
    subject: subject(off(story) ? offSubject(r, '体験レッスン') : '体験レッスンの予約を取り消しました'),
    // 申し込んだ方の希望で日時を決め直すときにも届くので、休講と講師の都合のほかは、おわびも理由も書かない
    body:
      dear(r) +
      (off(story)
        ? `${story === 'teacher' ? '講師の都合により' : '教室の都合により'}、次の体験レッスンはお休みになりました。予約は取り消しています。\nご迷惑をおかけし申し訳ありません。新しい日時は、教室からご連絡します。\n\n`
        : '次の体験レッスンの予約を取り消しました。新しい日時は、教室からあらためてご連絡します。\n\n') +
      lesson(r) +
      SIGNATURE,
  }),
  trialWithdrawn: (r: R): Message => ({
    subject: subject('体験レッスンの予約をキャンセルしました'),
    body: `${dear(r)}次の体験レッスンの予約をキャンセルしました。\n\n` + lesson(r) + `\n\nまたのお申し込みをお待ちしています。` + SIGNATURE,
  }),
  reservationReminder: (r: R): Message => ({
    subject: subject('明日のレッスンのお知らせ'),
    body: dear(r) + '明日のレッスンのお知らせです。\n\n' + lesson(r) + onlineNote(r) + SIGNATURE,
  }),
};

/** 回数の履歴に残す、取り消しの理由 */
export const CANCEL_REASON_LABEL: Record<string, string> = {
  student: '生徒のキャンセル',
  // 締切のあとに本人が取り消したときと、教室が回数を戻さずに取り消したときの両方
  student_late: '回数を戻さない取り消し',
  teacher: '講師の都合',
  school: '教室の都合・休講',
  admin: '教室での取り消し',
  rejected: '仮予約の却下',
  unpaid: 'お支払いを確認できなかったため',
  rescheduled: '日時の変更',
};
