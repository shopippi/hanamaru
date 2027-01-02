import { AvailabilityEditor, Loadable, PageHeader, CalendarSkeleton, useLoad, type AvCalendar, type AvChange, type AvDayInput, type AvResult } from '@hanamaru/ui';
import { api, type Exception, type LessonType, type Rule } from '../api.js';

// 自分の空き時間の設定（AV-01、AV-07）。カレンダーで日ごとに決め、毎週の基本も持てる。予約がある時間帯の変更は警告する（AV-02、AV-03）

export function Availability() {
  const { state, reload } = useLoad(() => api.get<LessonType[]>('/lesson-types'), []);
  return (
    <div>
      <PageHeader title="空き時間の設定" description="対面のレッスンは、教室の受付時間内だけ予約できます。" />
      <Loadable state={state} reload={reload} skeleton={<CalendarSkeleton />}>
        {(types) => (
          <AvailabilityEditor
            lessonTypes={types}
            load={() => api.get<{ rules: Rule[]; exceptions: Exception[] }>('/availability')}
            save={(change: AvChange, confirm: boolean) => api.post<AvResult>('/availability', { change, confirm })}
            loadCalendar={(month) => api.get<AvCalendar>(`/availability/calendar?month=${month}`)}
            saveDay={(input: AvDayInput, confirm: boolean) => api.put<AvResult>('/availability/days', { ...input, confirm })}
          />
        )}
      </Loadable>
    </div>
  );
}
