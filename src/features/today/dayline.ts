import { coversDay } from '../calendar/coverage';
import { entriesForDay } from '../timetable/layout';
import { dayKey, fromMinutes, toMinutes } from '../../lib/dates';
import type {
  CalendarEvent,
  Deadline,
  ExamTimetableEntry,
  RevisionPlan,
  TimetableEntry,
} from '../../types';

interface Stop {
  id: string;
  kind: 'Class' | 'Event' | 'Revision' | 'Exam' | 'Deadline';
  title: string;
  start: number;
  end: number;
  detail?: string;
  done?: boolean;
}

export const clockLabel = (minute: number) => (minute === 1440 ? '24:00' : fromMinutes(minute));

export function buildDayline(
  date: Date,
  timetable: TimetableEntry[],
  events: CalendarEvent[],
  exams: ExamTimetableEntry[],
  deadlines: Deadline[],
  plans: RevisionPlan[],
) {
  const key = dayKey(date);
  const timed: Stop[] = [];
  const untimed: Pick<Stop, 'title' | 'kind' | 'id'>[] = [];
  for (const c of entriesForDay(timetable, date.getDay())) {
    const start = toMinutes(c.startTime),
      end = toMinutes(c.endTime);
    if (start !== null && end !== null && end > start)
      timed.push({
        id: 'class:' + c.id,
        kind: 'Class',
        title: c.subject,
        detail: c.room,
        start,
        end,
      });
  }
  for (const e of events) {
    if (!coversDay(e, key)) continue;
    const event = { id: 'event:' + e.id, kind: 'Event' as const, title: e.title };
    const start = key > e.startDate ? 0 : toMinutes(e.startTime ?? '');
    const end = key < e.endDate ? 1440 : toMinutes(e.endTime ?? '');
    if (e.allDay || start === null) untimed.push(event);
    else timed.push({ ...event, start, end: Math.max(start, end ?? start), detail: e.location });
  }
  for (const e of exams) {
    if (e.date !== key) continue;
    const start = toMinutes(e.startTime);
    if (start !== null)
      timed.push({
        kind: 'Exam',
        id: 'exam:' + e.id,
        title: e.subject,
        detail: e.room,
        start,
        end: Math.max(start, toMinutes(e.endTime) ?? start),
        done: e.completed,
      });
  }
  for (const d of deadlines) {
    if (d.dueDate !== key || d.completed) continue;
    const start = toMinutes(d.dueTime);
    const entry = { kind: 'Deadline' as const, id: 'deadline:' + d.id, title: d.title };
    if (start === null) untimed.push(entry);
    else timed.push({ ...entry, start, end: start });
  }
  for (const plan of plans) {
    if (plan.status === 'archived') continue;
    for (const session of plan.sessions) {
      const start = toMinutes(session.scheduledTime);
      if (start === null || session.scheduledDate !== key) continue;
      timed.push({
        kind: 'Revision',
        id: 'revision:' + plan.id + ':' + session.id,
        title: plan.title,
        start,
        end: Math.min(1440, start + session.durationMinutes),
        done: session.completed,
      });
    }
  }
  // Point deadlines never consume a lane or shorten a free interval.
  const ends: number[] = [];
  const gaps: string[] = [];
  let until = 0;
  const stops = timed
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .map((stop) => {
      let lane = 0;
      if (stop.end > stop.start) {
        if (until && stop.start > until)
          gaps.push(clockLabel(until) + '–' + clockLabel(stop.start));
        until = Math.max(until, stop.end);
        while (ends[lane] !== undefined && ends[lane]! > stop.start) lane++;
        ends[lane] = stop.end;
      }
      return {
        ...stop,
        lane,
        range: clockLabel(stop.start) + (stop.end > stop.start ? '–' + clockLabel(stop.end) : ''),
      };
    });
  return { stops, untimed, gaps, lanes: Math.max(1, ends.length) };
}
