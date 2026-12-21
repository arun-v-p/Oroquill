import { addDays, format } from 'date-fns';
import { dayKey } from '../../lib/dates';
import type { ExamTimetableEntry } from '../../types';

/** Fourteen local dates, including today. Stacked sittings share a dated tick. */
export function ExamHorizon({ now, exams }: { now: Date; exams: ExamTimetableEntry[] }) {
  const counts = new Map<string, number>();
  for (const exam of exams) counts.set(exam.date, (counts.get(exam.date) ?? 0) + 1);
  return (
    <div className="exam-horizon" role="group" aria-label="Scheduled exams in the next 14 days">
      {Array.from({ length: 14 }, (_, i) => {
        const date = addDays(now, i);
        const key = dayKey(date);
        const count = counts.get(key) ?? 0;
        const label =
          format(date, 'EEEE d MMMM') + ' · ' + count + (count === 1 ? ' exam' : ' exams');
        return (
          <time key={key} dateTime={key} data-count={count} aria-label={label} title={label}>
            {count > 0 && <b aria-hidden="true">{count}</b>}
            <span aria-hidden="true">{i === 0 ? 'Today' : format(date, 'd')}</span>
          </time>
        );
      })}
    </div>
  );
}
