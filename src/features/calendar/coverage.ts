import type { CalendarEvent, CalendarBreakRange } from '../../types';
import { dayKey } from '../../lib/dates';
export type CalendarHolidayKind = 'public_holiday' | 'transfer_workday';
export function calendarHolidayKind(event: CalendarEvent): CalendarHolidayKind | null {
  const category = (event as CalendarEvent & { category?: unknown }).category;
  const descriptor = `${typeof category === 'string' ? category : ''} ${event.title} ${
    event.description
  }`;
  if (/transfer[_ -]?workday/i.test(descriptor)) return 'transfer_workday';
  if (/holiday/i.test(descriptor)) return 'public_holiday';
  return null;
}

/** A holiday only suppresses recurring classes when it covers the whole day. */
export function isFullDayHoliday(event: CalendarEvent): boolean {
  if (calendarHolidayKind(event) !== 'public_holiday') return false;
  if (event.allDay) return true;
  if (!event.startTime) return true;
  return event.startTime === '00:00' && (!event.endTime || event.endTime === '23:59');
}

/** True for the 2nd and 4th Saturday of a month (local date). */
export function isSecondOrFourthSaturday(date: Date): boolean {
  if (date.getDay() !== 6) return false;
  const occurrence = Math.ceil(date.getDate() / 7);
  return occurrence === 2 || occurrence === 4;
}

export function breakRangeForDay(
  key: string,
  ranges: readonly CalendarBreakRange[],
): CalendarBreakRange | null {
  for (const range of ranges) {
    if (range.startDate <= key && key <= range.endDate) return range;
  }
  return null;
}

// ICS end dates are exclusive. Older same-day records still occupy their start day.
export function coversDay(event: CalendarEvent, key: string) {
  if (key === event.startDate) return true;
  return (
    key > event.startDate &&
    (key < event.endDate || (key === event.endDate && !event.allDay && event.endTime !== '00:00'))
  );
}
export function classPause(
  date: Date,
  ranges: readonly CalendarBreakRange[],
  events: readonly CalendarEvent[],
  saturdays: boolean,
) {
  const key = dayKey(date);
  return (
    breakRangeForDay(key, ranges)?.title ??
    events.find((e) => coversDay(e, key) && isFullDayHoliday(e))?.title ??
    (saturdays && isSecondOrFourthSaturday(date) ? '2nd & 4th Sat off' : null)
  );
}
