import { formatJa } from '../lib/time.js';
import { SIGNATURE, type Message } from './notify.js';

// 通知の文面。金額は税込の総額で書く（MB-03）

type R = { studentName: string; teacherName: string; startsAt: Date; lessonTypeName?: string; online?: boolean };

const lesson = (r: R) =>
  `生徒: ${r.studentName}\n日時: ${formatJa(r.startsAt)}\n講師: ${r.teacherName}` +
  (r.lessonTypeName ? `\nレッスン: ${r.lessonTypeName}${r.online ? '（オンライン）' : ''}` : '');

/** オンラインのレッスン（RS-09）は、参加用の URL を講師から知らせる */
const onlineNote = (r: R) => (r.online ? '\n\nオンラインのレッスンです。参加用のURLは講師からご連絡します。' : '');

export const messages = {
  reservationConfirmed: (r: R, pending: boolean): Message => ({
    subject: pending ? '【仮予約】レッスンの予約を受け付けました' : '【予約確定】レッスンの予約が確定しました',
    body:
      (pending
        ? '次のレッスンを仮予約として受け付けました。教室が確認すると確定します。\n\n'
        : '次のレッスンの予約が確定しました。\n\n') +
      lesson(r) +
      onlineNote(r) +
      SIGNATURE,
  }),
  reservationApproved: (r: R): Message => ({
    subject: '【予約確定】レッスンの予約が確定しました',
    body: '仮予約していた次のレッスンが確定しました。\n\n' + lesson(r) + onlineNote(r) + SIGNATURE,
  }),
  reservationChanged: (r: R, from: Date, pending: boolean): Message => ({
    subject: pending ? '【仮予約】レッスンの日時の変更を受け付けました' : '【予約変更】レッスンの日時を変更しました',
    body: `${pending ? '日時の変更を仮予約として受け付けました。教室が確認すると確定します。' : 'レッスンの日時を変更しました。'}\n\n変更前: ${formatJa(from)}\n` + lesson(r) + onlineNote(r) + SIGNATURE,
  }),
  /** credits: 回数がどうなったか。お支払いの前の月や休会・退会のように、使える回数が変わらないときは別の一文か、何も書かない */
  reservationCancelled: (r: R, reason: string, credits: string | null, kind?: string): Message => ({
    subject:
      kind === 'rejected'
        ? '【仮予約】ご希望の日時で予約をお取りできませんでした'
        : '【予約キャンセル】レッスンの予約をキャンセルしました',
    body:
      (kind === 'rejected'
        ? '次の仮予約は、ご希望の日時でお取りできませんでした。\n申し訳ありません。別の日時をお選びください。\n\n'
        : kind === 'school' || kind === 'teacher'
          ? // 教室や講師の都合で取り消したときは、おわびと、次にすることを書く
            `次のレッスンの予約をキャンセルしました（${reason}）。\nご迷惑をおかけし申し訳ありません。別の日時をお選びください。\n\n`
          : `次のレッスンの予約をキャンセルしました（${reason}）。\n\n`) +
      lesson(r) +
      (credits ? `\n\n${credits}` : '') +
      SIGNATURE,
  }),
  trialCancelled: (r: R, reason: string): Message => ({
    subject: '【予約キャンセル】体験レッスンの予約をキャンセルしました',
    body:
      `${r.studentName} 様\n\n次の体験レッスンの予約をキャンセルしました（${reason}）。\n` +
      `ご迷惑をおかけし申し訳ありません。日程の調整は教室からご連絡します。\n\n` +
      lesson(r) +
      SIGNATURE,
  }),
  trialWithdrawn: (r: R): Message => ({
    subject: '【予約キャンセル】体験レッスンの予約をキャンセルしました',
    body: `${r.studentName} 様\n\n次の体験レッスンの予約をキャンセルしました。\n\n` + lesson(r) + `\n\nまたのお申し込みをお待ちしています。` + SIGNATURE,
  }),
  reservationReminder: (r: R): Message => ({
    subject: '【明日のレッスン】ご予約のお知らせ',
    body: '明日のレッスンのお知らせです。\n\n' + lesson(r) + onlineNote(r) + SIGNATURE,
  }),
};

export const CANCEL_REASON_LABEL: Record<string, string> = {
  student: 'ご本人のキャンセル',
  student_late: 'ご本人のキャンセル（締切後）',
  teacher: '講師の都合',
  school: '教室の都合・休講',
  admin: '教室によるキャンセル',
  rejected: '予約を承認できなかったため',
  unpaid: 'お支払いが確認できなかったため',
  rescheduled: '日時の変更',
};
