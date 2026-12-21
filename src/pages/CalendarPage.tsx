import '../features/planning/planning.css';
import '../features/planning/calendar.css';
import { SearchTarget } from '../components/SearchPalette';
import {
  classPause,
  coversDay,
  breakRangeForDay,
  isSecondOrFourthSaturday,
  calendarHolidayKind,
  type CalendarHolidayKind,
} from '../features/calendar/coverage';
import { useNow } from '../hooks/useNow';
import { InlineDialog, Modal, ConfirmDialog } from '../components/ui/Modal';
import { isValidCalendarEvent } from '../store/validators';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  format,
  getISOWeek,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { FileUp } from 'lucide-react';
import { IcsTransfer } from '../features/ics/IcsTransfer';
import { TemplateImportModal } from '../features/semester/SemesterTemplatesPanel';
import { createHolidayPresetTemplate } from '../features/templates/universalTemplate';
import { createId } from '../lib/id';
import { useStore } from '../store/AppStore';
import { useExamTimetable } from '../store/examTimetable';
import { dayKey, isResolvableDayKey } from '../lib/dates';
import { deadlineStatus } from '../lib/status';
import {
  CATEGORIES,
  type CalendarBreakRange,
  type CalendarEvent,
  type Category,
  type PlannerEntry,
  type TimetableEntry,
} from '../types';
import {
  Add,
  Chip,
  IB,
  Icon,
  Panel,
  Pill,
  PLAN_NAV,
  SectionHead,
  SectionNav,
  Segmented,
  type Tone,
  DayGrid,
} from '../reference/Reference';

type LayerName = 'Classes' | 'Tasks' | 'Exams' | 'Events';

export {
  calendarHolidayKind,
  isFullDayHoliday,
  isSecondOrFourthSaturday,
  type CalendarHolidayKind,
} from '../features/calendar/coverage';

type DayEvent = {
  id: string;
  title: string;
  detail: string;
  tone: Tone;
  layer: LayerName;
  section: 'Classes' | 'Deadlines' | 'Completed deadlines' | 'Exams' | 'Events' | 'Plans';
  /** Local HH:mm for chronological ordering/display when known. */
  startTime?: string;
  endTime?: string;
  location?: string;
  calendarEvent?: CalendarEvent;
  plannerEntry?: PlannerEntry;
  holidayKind?: CalendarHolidayKind;
};

type PlannerFormState = {
  date: string;
  title: string;
  description: string;
  category: Category;
};

const EVENT_COLOR: Record<Tone, string> = {
  lo: 'var(--sd-info)',
  im: 'var(--sd-success)',
  hp: 'var(--sd-danger)',
  am: 'var(--sd-warning)',
};

const LAYER_COLOR: Record<LayerName, string> = {
  Classes: 'var(--sd-info)',
  Tasks: 'var(--sd-warning)',
  Exams: 'var(--sd-danger)',
  Events: 'var(--sd-success)',
};

export interface CalendarDateHero {
  dayOfYear: number;
  weekNumber: number;
  relativeDays: number;
  relativeLabel: string;
}

/** Pure local-calendar date summary for the selected calendar day. */
export function calendarDateHero(
  selectedKey: string,
  todayKey: string = dayKey(new Date()),
): CalendarDateHero {
  const selectedDate = parseISO(selectedKey);
  const todayDate = parseISO(todayKey);
  const startOfYear = new Date(selectedDate.getFullYear(), 0, 1);
  const dayOfYear = differenceInCalendarDays(selectedDate, startOfYear) + 1;
  const weekNumber = getISOWeek(selectedDate);
  const relativeDays = differenceInCalendarDays(selectedDate, todayDate);
  const distance = Math.abs(relativeDays);
  const relativeLabel =
    relativeDays === 0
      ? 'Today'
      : relativeDays > 0
        ? `${distance} day${distance === 1 ? '' : 's'} later`
        : `${distance} day${distance === 1 ? '' : 's'} ago`;
  return { dayOfYear, weekNumber, relativeDays, relativeLabel };
}

const WEEKDAYS_MON = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAYS_SUN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function toneFor(status: ReturnType<typeof deadlineStatus>): Tone {
  if (status === 'overdue') return 'hp';
  if (status === 'today') return 'am';
  if (status === 'done') return 'im';
  return 'lo';
}

/** Keep the day number when moving months, clamped to the new month's length. */
function selectionForMonth(selected: string, month: Date): string {
  const day = Number(selected.slice(8, 10)) || 1;
  const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  return dayKey(new Date(month.getFullYear(), month.getMonth(), Math.min(day, lastDay)));
}

function visible(layer: LayerName, layers: Record<LayerName, boolean>): boolean {
  return layers[layer];
}

const LAYERS: Record<LayerName, boolean> = {
  Classes: true,
  Tasks: true,
  Exams: true,
  Events: true,
};

const HOLIDAY_IMPORT_PRESETS = [
  { label: 'Add Holidays', template: createHolidayPresetTemplate() },
] as const;

function eventTimeLabel(event: DayEvent): string {
  if (!event.startTime) return event.endTime ? 'Until ' + event.endTime : 'All day';
  if (event.startTime === '00:00' && event.endTime === '23:59') return 'All day';
  return event.endTime ? `${event.startTime}-${event.endTime}` : event.startTime;
}

function sortDayEvents(events: DayEvent[]): DayEvent[] {
  return [...events].sort((a, b) => {
    const timeA = a.startTime ?? '99:99';
    const timeB = b.startTime ?? '99:99';
    return timeA.localeCompare(timeB) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
}

export function CalendarPage() {
  const {
    deadlines,
    timetable,
    calendarEvents,
    planner,
    newPlannerEntry,
    toast,
    settings,
    updateSettings,
  } = useStore();
  const exams = useExamTimetable();
  const now = useNow();
  const [eventDraft, setEventDraft] = useState<CalendarEvent | null>(null);
  const [eventError, setEventError] = useState('');
  const [deleteEvent, setDeleteEvent] = useState<CalendarEvent | null>(null);
  const [month, setMonth] = useState(() => new Date());
  const [selected, setSelected] = useState(() => dayKey(new Date()));
  const [toolsOpen, setToolsOpen] = useState(false);
  const [view, setView] = useState<'Month' | 'Week' | 'Agenda'>('Month');
  const [importOpen, setImportOpen] = useState(false);
  const [templateImportOpen, setTemplateImportOpen] = useState(false);
  const [layers, setLayers] = useState(LAYERS);
  const [holidayJump, setHolidayJump] = useState('');
  const weekStartsOn = settings.weekStartsOn;
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PlannerFormState>(() => ({
    date: dayKey(new Date()),
    title: '',
    description: '',
    category: 'academic',
  }));
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PlannerEntry | null>(null);
  const [breakEditorOpen, setBreakEditorOpen] = useState(false);
  const [editingBreakId, setEditingBreakId] = useState<string | null>(null);
  const [breakTitle, setBreakTitle] = useState('');
  const [breakStart, setBreakStart] = useState('');
  const [breakEnd, setBreakEnd] = useState('');
  const [breakError, setBreakError] = useState<string | null>(null);

  const breakRanges = useMemo<CalendarBreakRange[]>(() => {
    const raw = settings.calendarBreaks;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (range): range is CalendarBreakRange =>
        Boolean(range) &&
        typeof range === 'object' &&
        typeof range.id === 'string' &&
        typeof range.title === 'string' &&
        isResolvableDayKey(range.startDate) &&
        isResolvableDayKey(range.endDate) &&
        range.startDate <= range.endDate,
    );
  }, [settings.calendarBreaks]);
  const secondFourthSaturdayOff = settings.secondFourthSaturdayOff === true;

  const openBreakEditor = () => {
    setEditingBreakId(null);
    setBreakTitle('');
    setBreakStart(selected);
    setBreakEnd(selected);
    setBreakError(null);
    setBreakEditorOpen(true);
  };

  const startEditBreak = (range: CalendarBreakRange) => {
    setEditingBreakId(range.id);
    setBreakTitle(range.title);
    setBreakStart(range.startDate);
    setBreakEnd(range.endDate);
    setBreakError(null);
    setBreakEditorOpen(true);
  };

  const closeBreakEditor = () => {
    setBreakEditorOpen(false);
    setEditingBreakId(null);
    setBreakError(null);
  };

  const resetBreakForm = () => {
    setEditingBreakId(null);
    setBreakTitle('');
    setBreakStart(selected);
    setBreakEnd(selected);
    setBreakError(null);
  };

  const submitBreak = () => {
    const title = breakTitle.trim();
    if (!title) {
      setBreakError('Break title is required.');
      return;
    }
    if (!isResolvableDayKey(breakStart) || !isResolvableDayKey(breakEnd)) {
      setBreakError('Pick valid start and end dates.');
      return;
    }
    if (breakStart > breakEnd) {
      setBreakError('Break start date must be on or before its end date.');
      return;
    }
    const nextRange: CalendarBreakRange = {
      id: editingBreakId ?? createId(),
      title,
      startDate: breakStart,
      endDate: breakEnd,
    };
    const nextRanges = editingBreakId
      ? breakRanges.map((range) => (range.id === editingBreakId ? nextRange : range))
      : [...breakRanges, nextRange];
    updateSettings({ calendarBreaks: nextRanges });
    toast({
      message: editingBreakId ? 'Break range updated' : 'Break range added',
      tone: 'success',
    });
    setBreakEditorOpen(false);
    setEditingBreakId(null);
    setBreakError(null);
  };

  const removeBreak = (range: CalendarBreakRange) => {
    const previous = breakRanges;
    updateSettings({ calendarBreaks: previous.filter((item) => item.id !== range.id) });
    if (editingBreakId === range.id) resetBreakForm();
    toast({
      message: `Deleted break "${range.title}"`,
      tone: 'danger',
      undoLabel: 'Undo',
      onUndo: () => updateSettings({ calendarBreaks: previous }),
    });
  };

  useEffect(() => {
    if (editingId && !planner.items.some((entry) => entry.id === editingId)) {
      setFormOpen(false);
      setEditingId(null);
      setFormError(null);
    }
    if (pendingDelete && !planner.items.some((entry) => entry.id === pendingDelete.id)) {
      setPendingDelete(null);
    }
  }, [planner.items, editingId, pendingDelete]);

  useEffect(() => {
    setHolidayJump((current) => (current === selected ? current : ''));
  }, [selected]);

  const changeMonth = (next: Date) => {
    setHolidayJump('');
    setMonth(next);
    setSelected(selectionForMonth(selected, next));
  };

  const jumpToDate = (date: string) => {
    if (!isResolvableDayKey(date)) return;
    const target = parseISO(date);
    setHolidayJump(date);
    setSelected(date);
    setMonth(new Date(target.getFullYear(), target.getMonth(), 1));
  };

  const goToToday = () => {
    const today = new Date();
    setHolidayJump('');
    setMonth(new Date(today.getFullYear(), today.getMonth(), 1));
    setSelected(dayKey(today));
  };

  const openEvent = (event?: CalendarEvent) => {
    setFormOpen(false);
    setEventError('');
    const draft = event ?? {
      id: '',
      title: '',
      description: '',
      location: '',
      startDate: selected,
      endDate: selected,
      allDay: true,
      createdAt: '',
      updatedAt: '',
    };
    // The form displays the last occupied date.
    setEventDraft({
      ...draft,
      endDate:
        draft.allDay && draft.endDate > draft.startDate
          ? dayKey(addDays(parseISO(draft.endDate), -1))
          : draft.endDate,
    });
  };
  const saveEvent = () => {
    if (!eventDraft) return;
    const d = eventDraft;
    if (!d.title.trim()) return setEventError('An event title is required.');
    if (
      !isResolvableDayKey(d.startDate) ||
      !isResolvableDayKey(d.endDate) ||
      d.endDate < d.startDate
    )
      return setEventError('Choose a valid event date range.');
    if (
      !d.allDay &&
      (!d.startTime ||
        (!d.endTime && d.endDate !== d.startDate) ||
        (d.endTime && d.endDate === d.startDate && d.endTime <= d.startTime))
    )
      return setEventError('Choose valid start and end times.');
    const stamp = new Date().toISOString();
    const record: CalendarEvent = {
      ...d,
      id: d.id || createId(),
      title: d.title.trim(),
      location: d.location.trim(),
      description: d.description.trim(),
      createdAt: d.createdAt || stamp,
      updatedAt: stamp,
      startTime: d.allDay ? undefined : d.startTime,
      endTime: d.allDay ? undefined : d.endTime || undefined,
      endDate: d.allDay ? dayKey(addDays(parseISO(d.endDate), 1)) : d.endDate,
    };
    if (!isValidCalendarEvent(record)) return setEventError('Check the event details.');
    if (d.id) {
      if (!calendarEvents.items.some((e) => e.id === d.id))
        return setEventError('This event no longer exists.');
      calendarEvents.update(d.id, record);
    } else calendarEvents.add(record);
    setLayers((prev) => ({ ...prev, Events: true }));
    jumpToDate(record.startDate);
    setEventDraft(null);
    toast({ message: d.id ? 'Event updated' : 'Event added', tone: 'success' });
  };
  const removeEvent = () => {
    if (!deleteEvent) return;
    const removed = calendarEvents.remove(deleteEvent.id);
    setDeleteEvent(null);
    if (removed)
      toast({
        message: 'Event deleted',
        tone: 'danger',
        undoLabel: 'Undo',
        onUndo: () => calendarEvents.restore(removed.item, removed.index),
      });
  };

  const openForm = (existing?: PlannerEntry) => {
    setPendingDelete(null);
    setFormError(null);
    if (existing) {
      setEditingId(existing.id);
      setForm({
        date: existing.date,
        title: existing.title,
        description: existing.description ?? '',
        category: CATEGORIES.includes(existing.category) ? existing.category : 'academic',
      });
    } else {
      setEditingId(null);
      setForm({
        date: selected,
        title: '',
        description: '',
        category: 'academic',
      });
    }
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setFormError(null);
  };

  const submitForm = () => {
    const trimmedTitle = form.title.trim();
    if (!trimmedTitle) {
      setFormError('A title is required.');
      return;
    }
    if (!isResolvableDayKey(form.date)) {
      setFormError('Pick a valid date.');
      return;
    }
    const category = CATEGORIES.includes(form.category) ? form.category : 'academic';
    const payload = {
      date: form.date,
      title: trimmedTitle,
      description: form.description.trim(),
      category,
    };

    if (editingId) {
      if (!planner.items.some((entry) => entry.id === editingId)) {
        setFormError('This planner entry no longer exists.');
        return;
      }
      planner.update(editingId, payload);
      toast({ message: 'Planner entry updated', tone: 'success' });
    } else {
      planner.add(newPlannerEntry(payload));
      toast({ message: 'Added to planner', tone: 'success' });
    }

    setSelected(form.date);
    if (form.date.slice(0, 7) !== format(month, 'yyyy-MM')) {
      setMonth(parseISO(form.date));
    }
    closeForm();
  };

  const removeEntry = (entry: PlannerEntry) => {
    const removed = planner.remove(entry.id);
    setPendingDelete(null);
    if (editingId === entry.id) closeForm();
    if (!removed) return;
    toast({
      message: `Deleted “${removed.item.title}”`,
      tone: 'danger',
      undoLabel: 'Undo',
      onUndo: () => planner.restore(removed.item, removed.index),
    });
  };

  const days = useMemo(() => {
    const first = startOfMonth(month);
    const start = startOfWeek(first, { weekStartsOn });
    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const offset = (first.getDay() - weekStartsOn + 7) % 7;
    const cells = Math.ceil((offset + daysInMonth) / 7) * 7;
    return Array.from({ length: cells }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return date;
    });
  }, [month, weekStartsOn]);
  const weekdayLabels = weekStartsOn === 0 ? WEEKDAYS_SUN : WEEKDAYS_MON;

  const eventsByDay = useMemo(() => {
    const map = new Map<string, DayEvent[]>();
    const push = (key: string, event: DayEvent) => map.set(key, [...(map.get(key) ?? []), event]);

    for (const deadline of deadlines.items) {
      push(deadline.dueDate, {
        id: deadline.id,
        title: deadline.title,
        detail: deadline.subject,
        tone: toneFor(deadlineStatus(deadline, now)),
        layer: 'Tasks',
        section: deadline.completed ? 'Completed deadlines' : 'Deadlines',
        startTime: deadline.dueTime || undefined,
      });
    }
    for (const exam of exams.items) {
      push(exam.date, {
        id: exam.id,
        title: exam.subject,
        detail: `${exam.startTime}–${exam.endTime}${exam.room ? ` · ${exam.room}` : ''}`,
        tone: 'hp',
        layer: 'Exams',
        section: 'Exams',
        startTime: exam.startTime,
        endTime: exam.endTime,
        location: exam.room || undefined,
      });
    }
    const classDates = new Map<string, Date>();
    for (const date of days) classDates.set(dayKey(date), date);
    const agendaStart = parseISO(selected);
    for (let offset = 0; offset < 31; offset += 1) {
      const date = addDays(agendaStart, offset);
      classDates.set(dayKey(date), date);
    }
    for (const event of calendarEvents.items) {
      const location = event.location?.trim() || undefined;
      for (const key of classDates.keys()) {
        if (!coversDay(event, key)) continue;
        const startTime = key === event.startDate ? event.startTime : undefined;
        const endTime = key === event.endDate ? event.endTime : undefined;
        const time = event.allDay
          ? 'All day'
          : startTime
            ? [startTime, endTime].filter(Boolean).join('–')
            : endTime
              ? 'Until ' + endTime
              : 'All day';
        push(key, {
          calendarEvent: event,
          id: event.id,
          title: event.title,
          detail: [time, location].filter(Boolean).join(' · '),
          tone: 'im',
          layer: 'Events',
          section: 'Events',
          startTime,
          endTime,
          location,
          holidayKind: calendarHolidayKind(event) ?? undefined,
        });
      }
    }
    for (const entry of planner.items) {
      if (!isResolvableDayKey(entry.date)) continue;
      const category = entry.category ?? 'academic';
      const description = entry.description?.trim();
      push(entry.date, {
        id: entry.id,
        title: entry.title,
        detail: description ? `${category} · ${description}` : category,
        tone: 'lo',
        layer: 'Tasks',
        section: 'Plans',
        plannerEntry: entry,
      });
    }

    // Weekly timetable classes repeat on their weekday in every visible month
    // cell and across the upcoming agenda window.
    const classesByWeekday = new Map<number, TimetableEntry[]>();
    for (const entry of timetable.items) {
      if (!Number.isInteger(entry.day) || entry.day < 0 || entry.day > 6) continue;
      classesByWeekday.set(entry.day, [...(classesByWeekday.get(entry.day) ?? []), entry]);
    }
    for (const date of classDates.values()) {
      const key = dayKey(date);
      const classes = [...(classesByWeekday.get(date.getDay()) ?? [])].sort((a, b) =>
        a.startTime.localeCompare(b.startTime),
      );
      if (classes.length === 0) continue;
      const noClassReason = classPause(
        date,
        breakRanges,
        calendarEvents.items,
        secondFourthSaturdayOff,
      );
      if (noClassReason) {
        push(key, {
          id: `no-classes-${key}`,
          title: `No classes · ${noClassReason}`,
          detail: 'Recurring classes paused',
          tone: 'lo',
          layer: 'Classes',
          section: 'Classes',
        });
        continue;
      }
      for (const entry of classes) {
        push(key, {
          id: `class-${entry.id}`,
          title: entry.subject,
          detail: `${entry.startTime}-${entry.endTime}${entry.room ? ` · ${entry.room}` : ''}`,
          tone: 'lo',
          layer: 'Classes',
          section: 'Classes',
          startTime: entry.startTime,
          endTime: entry.endTime,
          location: entry.room || undefined,
        });
      }
    }

    return map;
  }, [
    now,
    deadlines.items,
    exams.items,
    calendarEvents.items,
    planner.items,
    timetable.items,
    days,
    selected,
    breakRanges,
    secondFourthSaturdayOff,
  ]);

  const selectedEvents = (eventsByDay.get(selected) ?? []).filter((event) =>
    visible(event.layer, layers),
  );
  const nextSevenDays = Array.from({ length: 7 }, (_, index) =>
    dayKey(addDays(new Date(`${selected}T12:00:00`), index)),
  );
  const weekSummary = nextSevenDays.reduce(
    (counts, key) => {
      for (const event of eventsByDay.get(key) ?? []) {
        if (!visible(event.layer, layers)) continue;
        if (event.section === 'Exams') counts.exams += 1;
        else if (event.section === 'Deadlines' || event.section === 'Plans') counts.tasks += 1;
      }
      return counts;
    },
    { exams: 0, tasks: 0 },
  );

  const importedHolidays = useMemo(() => {
    const seen = new Set<string>();
    const entries: Array<{
      key: string;
      date: string;
      title: string;
      kind: CalendarHolidayKind;
    }> = [];
    for (const event of calendarEvents.items) {
      const kind = calendarHolidayKind(event);
      if (!kind || !isResolvableDayKey(event.startDate)) continue;
      const key = `${event.startDate}|${event.title.toLocaleLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ key, date: event.startDate, title: event.title, kind });
    }
    return entries.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }, [calendarEvents.items]);

  const displayedYear = month.getFullYear();
  const holidaysForYear = importedHolidays.filter((holiday) =>
    holiday.date.startsWith(`${displayedYear}-`),
  );
  const yearOptions = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const years = [
      currentYear,
      displayedYear,
      ...importedHolidays.map((holiday) => Number(holiday.date.slice(0, 4))),
    ];
    const minYear = Math.min(...years) - 10;
    const maxYear = Math.max(...years) + 10;
    return Array.from({ length: maxYear - minYear + 1 }, (_, index) => minYear + index);
  }, [displayedYear, importedHolidays]);

  const todayKey = dayKey(now);
  const hero = calendarDateHero(selected, todayKey);
  const selectedDate = parseISO(selected);
  const selectedHolidayEvents = selectedEvents.filter((event) => event.holidayKind);
  const weekDates = Array.from({ length: 7 }, (_, index) =>
    addDays(startOfWeek(parseISO(selected), { weekStartsOn }), index),
  );
  const agendaGroups = useMemo(() => {
    const start = parseISO(selected);
    const groups: Array<{ key: string; rows: DayEvent[] }> = [];
    for (let offset = 0; offset < 30; offset += 1) {
      const key = dayKey(addDays(start, offset));
      const rows = sortDayEvents(
        (eventsByDay.get(key) ?? []).filter((event) => visible(event.layer, layers)),
      );
      if (rows.length > 0) groups.push({ key, rows });
    }
    return groups;
  }, [eventsByDay, selected, layers]);

  const dateSummary = (
    <section className="cal-hero" aria-label="Selected date">
      <div className="cal-hero-day">{format(selectedDate, 'EEE. d')}</div>
      <div className="cal-hero-copy">
        <div className="eb">{format(selectedDate, 'MMMM yyyy')}</div>
        <div className="cal-hero-stats">
          Day {hero.dayOfYear}, Week {hero.weekNumber}
        </div>
        <div className="cal-hero-meta">
          <span className="cal-hero-relative">{hero.relativeLabel}</span>
          {selectedHolidayEvents.map((event) => (
            <span
              className={[
                'cal-hero-holiday',
                event.holidayKind === 'transfer_workday' ? 'workday' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              key={event.id}
            >
              <b>{event.holidayKind === 'transfer_workday' ? 'Workday' : 'Holiday'}</b>
              <span>{event.title}</span>
            </span>
          ))}
        </div>
      </div>
    </section>
  );
  const toggleLayer = (name: keyof typeof layers) =>
    setLayers((current) => ({ ...current, [name]: !current[name] }));

  return (
    <div className="plan-sheet plan-calendar" data-tools={toolsOpen}>
      {eventDraft && (
        <Modal
          open
          title={eventDraft.id ? 'Edit event' : 'Add event'}
          onClose={() => setEventDraft(null)}
          footer={
            <>
              <Pill dark onClick={() => setEventDraft(null)}>
                Cancel
              </Pill>
              <Pill onClick={saveEvent}>Save event</Pill>
            </>
          }
        >
          <label className="f">
            Event title
            <input
              value={eventDraft.title}
              onChange={(e) => setEventDraft({ ...eventDraft, title: e.target.value })}
            />
          </label>
          <label className="f">
            Start date
            <input
              type="date"
              value={eventDraft.startDate}
              onChange={(e) =>
                setEventDraft({
                  ...eventDraft,
                  startDate: e.target.value,
                  endDate:
                    eventDraft.startDate === eventDraft.endDate
                      ? e.target.value
                      : eventDraft.endDate,
                })
              }
            />
          </label>
          <label className="f">
            End date
            <input
              type="date"
              value={eventDraft.endDate}
              onChange={(e) => setEventDraft({ ...eventDraft, endDate: e.target.value })}
            />
          </label>
          <label className="cal-all-day">
            <input
              type="checkbox"
              checked={eventDraft.allDay}
              onChange={(e) => setEventDraft({ ...eventDraft, allDay: e.target.checked })}
            />{' '}
            All day
          </label>
          {!eventDraft.allDay && (
            <>
              <label className="f">
                Start time
                <input
                  type="time"
                  value={eventDraft.startTime ?? ''}
                  onChange={(e) => setEventDraft({ ...eventDraft, startTime: e.target.value })}
                />
              </label>
              <label className="f">
                End time
                <input
                  type="time"
                  value={eventDraft.endTime ?? ''}
                  onChange={(e) => setEventDraft({ ...eventDraft, endTime: e.target.value })}
                />
              </label>
            </>
          )}
          <label className="f">
            Location
            <input
              value={eventDraft.location}
              onChange={(e) => setEventDraft({ ...eventDraft, location: e.target.value })}
            />
          </label>
          <label className="f">
            Description
            <textarea
              value={eventDraft.description}
              onChange={(e) => setEventDraft({ ...eventDraft, description: e.target.value })}
            />
          </label>
          {eventError && <p role="alert">{eventError}</p>}
        </Modal>
      )}
      <ConfirmDialog
        open={!!deleteEvent}
        title="Delete event?"
        description={deleteEvent?.title}
        onCancel={() => setDeleteEvent(null)}
        onConfirm={removeEvent}
      />
      <SearchTarget
        reveal={({ kind, id }) => {
          const date =
            kind === 'event'
              ? calendarEvents.items.find((e) => e.id === id)?.startDate
              : planner.items.find((p) => p.id === id)?.date;
          if (date && isResolvableDayKey(date)) {
            setMonth(parseISO(date));
            setSelected(date);
            setView('Month');
            setLayers((prev) => ({ ...prev, [kind === 'event' ? 'Events' : 'Tasks']: true }));
          }
        }}
      />
      <SectionNav items={PLAN_NAV} active="/calendar" />

      <div className="plan-heading">
        <div>
          <div className="eb">Academic calendar</div>
          <h1>{format(month, 'MMMM yyyy')}</h1>
        </div>
        <span className="sp" />
        <Segmented
          options={['Month', 'Week', 'Agenda'] as const}
          value={view}
          onChange={setView}
          label="Calendar view"
        />
        <button
          type="button"
          className="cal-tools-toggle"
          aria-expanded={toolsOpen}
          aria-controls="calendar-actions calendar-navigation"
          onClick={() => setToolsOpen((v) => !v)}
        >
          Tools {toolsOpen ? '−' : '+'}
        </button>
      </div>
      <div className="cal-actions" id="calendar-actions">
        <button
          type="button"
          className="btn btn--ghost !min-h-9 !py-1.5"
          onClick={() => setTemplateImportOpen(true)}
        >
          <FileUp className="h-4 w-4" aria-hidden="true" /> Import Template (JSON / CSV)
        </button>
        <Pill dark onClick={() => setImportOpen((open) => !open)}>
          Import college calendar
        </Pill>
        <Pill small dark className="cal-today" onClick={goToToday}>
          Today
        </Pill>
        <Add label="Planner entry" onClick={() => openForm()} />
        <Add label="Event" onClick={() => openEvent()} />
      </div>

      <div
        className="cal-jump"
        id="calendar-navigation"
        role="group"
        aria-label="Calendar navigation"
      >
        <IB label="Previous month" onClick={() => changeMonth(subMonths(month, 1))}>
          <Icon name="left" />
        </IB>
        <label className="cal-jump-field">
          <span>Month</span>
          <select
            aria-label="Month"
            value={month.getMonth()}
            onChange={(event) =>
              changeMonth(new Date(displayedYear, Number(event.target.value), 1))
            }
          >
            {MONTH_NAMES.map((name, index) => (
              <option key={name} value={index}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="cal-jump-field">
          <span>Year</span>
          <select
            aria-label="Year"
            value={displayedYear}
            onChange={(event) =>
              changeMonth(new Date(Number(event.target.value), month.getMonth(), 1))
            }
          >
            {yearOptions.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </label>
        <IB label="Next month" onClick={() => changeMonth(addMonths(month, 1))}>
          <Icon name="right" />
        </IB>
        <label className="cal-jump-field cal-extra">
          <span>Holiday</span>
          <select
            aria-label="Holiday"
            value={holidayJump}
            onChange={(event) => {
              const nextDate = event.target.value;
              setHolidayJump(nextDate);
              if (nextDate) jumpToDate(nextDate);
            }}
          >
            <option value="">
              {holidaysForYear.length > 0 ? 'Holiday' : `No holidays in ${displayedYear}`}
            </option>
            {holidaysForYear.map((holiday) => (
              <option key={holiday.key} value={holiday.date}>
                {format(parseISO(holiday.date), 'd MMM')} · {holiday.title}
                {holiday.kind === 'transfer_workday' ? ' (Workday)' : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="cal-jump-field cal-extra">
          <span>Start Day</span>
          <Segmented
            options={['Sun', 'Mon'] as const}
            value={weekStartsOn === 0 ? 'Sun' : 'Mon'}
            onChange={(value) => updateSettings({ weekStartsOn: value === 'Sun' ? 0 : 1 })}
            label="Start Day"
          />
        </div>
        <button
          type="button"
          className="pill d s cal-breaks-toggle cal-extra"
          aria-expanded={breakEditorOpen}
          onClick={() => {
            if (breakEditorOpen) closeBreakEditor();
            else openBreakEditor();
          }}
        >
          Break ranges{breakRanges.length > 0 ? ` (${breakRanges.length})` : ''}
        </button>
        <label className="cp cal-off-sat-toggle cal-extra">
          <input
            type="checkbox"
            aria-label="2nd & 4th Sat off"
            checked={secondFourthSaturdayOff}
            onChange={(event) => updateSettings({ secondFourthSaturdayOff: event.target.checked })}
          />
          2nd &amp; 4th Sat off
        </label>
      </div>

      {breakEditorOpen && (
        <InlineDialog
          className="dw cal-breaks-panel"
          onDismiss={closeBreakEditor}
          aria-label="Break ranges"
          style={{ marginBottom: 16 }}
        >
          <SectionHead
            title="Break ranges"
            action={
              <IB
                label="Close break ranges"
                onClick={closeBreakEditor}
                style={{ marginLeft: 'auto' }}
              >
                <Icon name="close" />
              </IB>
            }
            style={{ marginBottom: 12 }}
          />
          <p className="eb" style={{ marginBottom: 8 }}>
            Recurring classes are hidden on break dates.
          </p>
          {breakRanges.length > 0 ? (
            <ul className="cal-break-list" aria-label="Saved break ranges">
              {breakRanges.map((range) => (
                <li className="rw cal-break-row" key={range.id}>
                  <span className="g1">
                    {range.title}
                    <small>
                      {format(parseISO(range.startDate), 'd MMM yyyy')} –{' '}
                      {format(parseISO(range.endDate), 'd MMM yyyy')}
                    </small>
                  </span>
                  <Pill
                    dark
                    small
                    aria-label={`Edit break ${range.title}`}
                    onClick={() => startEditBreak(range)}
                  >
                    Edit
                  </Pill>
                  <button
                    type="button"
                    className="ib"
                    aria-label={`Delete break ${range.title}`}
                    onClick={() => removeBreak(range)}
                  >
                    <Icon name="close" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-subtle py-1 text-sm">No break ranges yet.</p>
          )}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 12,
              marginTop: 12,
            }}
          >
            <label className="f" style={{ margin: 0 }}>
              Break title
              <input
                aria-label="Break title"
                placeholder="Christmas Vacation"
                value={breakTitle}
                onChange={(event) => {
                  setBreakTitle(event.target.value);
                  if (breakError) setBreakError(null);
                }}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Start date
              <input
                type="date"
                aria-label="Break start date"
                value={breakStart}
                onChange={(event) => {
                  setBreakStart(event.target.value);
                  if (breakError) setBreakError(null);
                }}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              End date
              <input
                type="date"
                aria-label="Break end date"
                value={breakEnd}
                onChange={(event) => {
                  setBreakEnd(event.target.value);
                  if (breakError) setBreakError(null);
                }}
              />
            </label>
          </div>
          {breakError && (
            <p role="alert" style={{ marginTop: 8, color: 'var(--sd-danger)' }}>
              {breakError}
            </p>
          )}
          <p style={{ marginTop: 12 }}>
            <Pill onClick={submitBreak}>{editingBreakId ? 'Save break' : 'Add break'}</Pill>{' '}
            {editingBreakId && (
              <Pill dark onClick={resetBreakForm}>
                Cancel edit
              </Pill>
            )}
          </p>
        </InlineDialog>
      )}

      {importOpen && (
        <aside className="dw" style={{ marginBottom: 16 }}>
          <IcsTransfer />
        </aside>
      )}

      {formOpen && (
        <InlineDialog
          className="dw"
          onDismiss={closeForm}
          aria-label={editingId ? 'Edit planner entry' : 'Add planner entry'}
          style={{ marginBottom: 16 }}
        >
          <SectionHead
            title={editingId ? 'Edit planner entry' : 'Add to planner'}
            action={
              <IB label="Close planner form" onClick={closeForm} style={{ marginLeft: 'auto' }}>
                <Icon name="close" />
              </IB>
            }
            style={{ marginBottom: 12 }}
          />
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 12,
            }}
          >
            <label className="f" style={{ margin: 0 }}>
              Title
              <input
                aria-label="Title"
                placeholder="Study group"
                value={form.title}
                onChange={(event) => {
                  setForm((current) => ({ ...current, title: event.target.value }));
                  if (formError) setFormError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    submitForm();
                  }
                }}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Date
              <input
                type="date"
                aria-label="Date"
                value={form.date}
                onChange={(event) => {
                  setForm((current) => ({ ...current, date: event.target.value }));
                  if (formError) setFormError(null);
                }}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Category
              <select
                aria-label="Category"
                value={form.category}
                onChange={(event) =>
                  setForm((current) => ({ ...current, category: event.target.value as Category }))
                }
              >
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category[0]!.toUpperCase() + category.slice(1)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="f">
            Description
            <textarea
              aria-label="Description"
              rows={2}
              placeholder="Optional notes"
              value={form.description}
              onChange={(event) =>
                setForm((current) => ({ ...current, description: event.target.value }))
              }
              style={{
                display: 'block',
                width: '100%',

                background: 'var(--sd-sunken)',
                border: '1px solid var(--sd-border-input)',
                color: 'var(--sd-fg)',
                padding: '10px 14px',
                marginTop: 6,
              }}
            />
          </label>
          {formError && (
            <p role="alert" style={{ marginTop: 8, color: 'var(--sd-danger)' }}>
              {formError}
            </p>
          )}
          <p style={{ marginTop: 12 }}>
            <Pill onClick={submitForm}>{editingId ? 'Save changes' : 'Add entry'}</Pill>{' '}
            <Pill dark onClick={closeForm}>
              Cancel
            </Pill>
          </p>
        </InlineDialog>
      )}

      {pendingDelete && (
        <InlineDialog
          className="dw"
          onDismiss={() => setPendingDelete(null)}
          aria-label="Delete this planner entry?"
          style={{ marginBottom: 16 }}
        >
          <p>Delete “{pendingDelete.title}”?</p>
          <p style={{ marginTop: 12 }}>
            <Pill onClick={() => removeEntry(pendingDelete)}>Delete</Pill>{' '}
            <Pill dark onClick={() => setPendingDelete(null)}>
              Cancel
            </Pill>
          </p>
        </InlineDialog>
      )}

      <div className="cal-layers">
        <span className="eb">Layers</span>
        {(['Classes', 'Tasks', 'Exams', 'Events'] as const).map((name) => (
          <label
            style={{ '--c': LAYER_COLOR[name] } as CSSProperties}
            className={`cp ${name === 'Classes' ? 'lo' : name === 'Tasks' ? 'am' : name === 'Exams' ? 'hp' : 'im'}`}
            key={name}
          >
            <input
              type="checkbox"
              checked={layers[name]}
              onChange={() => toggleLayer(name)}
              aria-label={`${name} layer`}
            />
            {name}
          </label>
        ))}
      </div>

      {view !== 'Month' && dateSummary}
      {view === 'Week' && (
        <Panel className="cal-week-panel" style={{ marginTop: 0, marginBottom: 16 }}>
          <div className="cal cal-week" role="list" aria-label="Week view">
            {weekDates.map((date) => {
              const key = dayKey(date);
              const isToday = key === todayKey;
              const rows = sortDayEvents(
                (eventsByDay.get(key) ?? []).filter((event) => visible(event.layer, layers)),
              );
              const dateLabel = format(date, 'EEEE d MMMM');
              return (
                <div role="listitem" key={key}>
                  <div
                    className={[
                      'd',
                      'cal-week-col',
                      key === selected ? 's' : '',
                      isToday ? 't' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    role="button"
                    tabIndex={0}
                    aria-label={`${dateLabel}${isToday ? ', Today' : ''}, ${rows.length} item${
                      rows.length === 1 ? '' : 's'
                    }`}
                    aria-current={isToday ? 'date' : undefined}
                    aria-pressed={key === selected}
                    onClick={() => setSelected(key)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelected(key);
                      }
                    }}
                  >
                    <span className="cal-week-head">
                      <span className="cal-week-weekday">{format(date, 'EEE')}</span>
                      <span className="cal-week-date">{format(date, 'd MMM')}</span>
                      {isToday && <span className="cal-week-today">Today</span>}
                    </span>
                    {rows.length === 0 ? (
                      <span className="cal-week-empty">No events</span>
                    ) : (
                      rows.map((event) => (
                        <span
                          className="ev cal-week-ev"
                          key={`${event.section}-${event.id}`}
                          style={{ '--c': EVENT_COLOR[event.tone] } as CSSProperties}
                        >
                          <span className="cal-week-time">{eventTimeLabel(event)}</span>
                          <span className="cal-week-title">{event.title}</span>
                        </span>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {view === 'Agenda' && (
        <Panel className="cal-agenda-panel" style={{ marginTop: 0, marginBottom: 16 }}>
          {agendaGroups.length === 0 ? (
            <p className="text-subtle py-1 text-sm">No upcoming events for these layers.</p>
          ) : (
            agendaGroups.map(({ key, rows }) => {
              const date = parseISO(key);
              const isToday = key === todayKey;
              const dateLabel = `${format(date, 'EEE, d MMM')}${isToday ? ' · Today' : ''}`;
              return (
                <section className="cal-agenda-day" key={key} aria-label={dateLabel}>
                  <h3 className="cal-agenda-date">{dateLabel}</h3>
                  {rows.map((event) => (
                    <div className="rw cal-agenda-row" key={`${event.section}-${event.id}`}>
                      <Icon
                        name={
                          event.section === 'Exams'
                            ? 'clock'
                            : event.section === 'Classes' || event.section === 'Plans'
                              ? 'book'
                              : 'file'
                        }
                      />
                      <span className="g1">
                        <b>{event.title}</b>
                        {event.detail && <small>{event.detail}</small>}
                      </span>
                      <Chip tone={event.tone}>{event.section}</Chip>
                    </div>
                  ))}
                </section>
              );
            })
          )}
        </Panel>
      )}

      {view === 'Month' && (
        <div className="cols a21 calendar-layout" style={{ marginTop: 0 }}>
          <Panel style={{ margin: 0 }}>
            <DayGrid
              key={month.getTime() + ':' + weekStartsOn}
              initialIndex={days.findIndex((date) => dayKey(date) === selected)}
              className="cal"
              label={format(month, 'MMMM yyyy')}
              headings={weekdayLabels.map((day) => (
                <div role="columnheader" className={day === 'Sun' ? 'wd sun' : 'wd'} key={day}>
                  {day}
                </div>
              ))}
            >
              {(focus) =>
                days.map((date, index) => {
                  const key = dayKey(date);
                  const { tabIndex, onFocus } = focus(index);
                  const day = date.getDate();
                  const outside = date.getMonth() !== month.getMonth();
                  const real = eventsByDay.get(key) ?? [];
                  const shown = real.filter(
                    (event) =>
                      event.section !== 'Completed deadlines' && visible(event.layer, layers),
                  );
                  const activeLayers = (['Classes', 'Tasks', 'Exams', 'Events'] as const)
                    .map((layer) => {
                      const items = shown.filter((event) => event.layer === layer);
                      return {
                        layer,
                        items,
                        publicHoliday: items.some(
                          (event) => event.holidayKind === 'public_holiday',
                        ),
                        transferWorkday: items.some(
                          (event) => event.holidayKind === 'transfer_workday',
                        ),
                      };
                    })
                    .filter((entry) => entry.items.length > 0);
                  const isPublicHoliday = activeLayers.some((entry) => entry.publicHoliday);
                  const isTransferWorkday = activeLayers.some((entry) => entry.transferWorkday);
                  const isOffSaturday = secondFourthSaturdayOff && isSecondOrFourthSaturday(date);
                  const breakRange = breakRangeForDay(key, breakRanges);
                  const activeCount = shown.length;
                  const itemLabel = activeCount
                    ? `, ${activeCount} item${activeCount === 1 ? '' : 's'}`
                    : '';
                  const className = [
                    'd',
                    outside ? 'o' : '',
                    key === todayKey ? 't' : '',
                    key === selected ? 's' : '',
                    date.getDay() === 0 ? 'sun' : '',
                    isPublicHoliday ? 'holiday' : '',
                    isTransferWorkday ? 'transfer-workday' : '',
                    isOffSaturday ? 'off-sat' : '',
                    breakRange ? 'break' : '',
                    real.some((event) => event.section === 'Completed deadlines') ? 'h' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <div
                      className={className}
                      key={key}
                      role="gridcell"
                      tabIndex={tabIndex}
                      onFocus={onFocus}
                      aria-label={`${format(date, 'd MMMM yyyy')}${itemLabel}`}
                      aria-describedby={activeLayers.length ? 'layers-' + key : undefined}
                      aria-selected={key === selected}
                      aria-current={key === todayKey ? 'date' : undefined}
                      onClick={() => setSelected(key)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelected(key);
                        }
                      }}
                    >
                      <span className="cal-daynum">{day}</span>
                      {activeLayers.length > 0 && (
                        <span id={'layers-' + key} hidden>
                          {activeLayers
                            .map(({ layer, items }) => layer + ' ' + items.length)
                            .join(', ')}
                        </span>
                      )}
                      {isPublicHoliday && (
                        <span className="cal-holiday" aria-hidden="true">
                          Holiday
                        </span>
                      )}
                      {isTransferWorkday && (
                        <span className="cal-workday" aria-hidden="true">
                          Workday
                        </span>
                      )}
                      {isOffSaturday && (
                        <span className="cal-off-sat-badge" aria-hidden="true">
                          Off
                        </span>
                      )}
                      {activeLayers.length > 0 && (
                        <span className="cal-dots" aria-hidden="true">
                          {activeLayers.map(({ layer, items, publicHoliday, transferWorkday }) => {
                            const isPublic = layer === 'Events' && publicHoliday;
                            const isTransfer = layer === 'Events' && transferWorkday;
                            const dotColor = isPublic
                              ? 'var(--cal-holiday)'
                              : isTransfer
                                ? 'var(--cal-workday)'
                                : LAYER_COLOR[layer];
                            return (
                              <span
                                className={[
                                  'ev',
                                  'cal-dot',
                                  `ev--${layer.toLowerCase()}`,
                                  isPublic ? 'cal-dot--holiday' : '',
                                  !isPublic && isTransfer ? 'cal-dot--workday' : '',
                                ]
                                  .filter(Boolean)
                                  .join(' ')}
                                data-layer={layer}
                                data-holiday={isPublic ? 'true' : undefined}
                                data-transfer-workday={isTransfer ? 'true' : undefined}
                                key={layer}
                                style={
                                  {
                                    '--c': dotColor,
                                    '--weight': Math.min(4, items.length),
                                  } as CSSProperties
                                }
                                title={`${isPublic ? 'Public holiday · ' : ''}${
                                  isTransfer ? 'Transfer workday · ' : ''
                                }${layer} · ${items.length} item${
                                  items.length === 1 ? '' : 's'
                                }: ${items.map((event) => event.title).join(', ')}`}
                              />
                            );
                          })}
                        </span>
                      )}
                    </div>
                  );
                })
              }
            </DayGrid>
          </Panel>

          <Panel className="day-brief" style={{ margin: 0 }}>
            {dateSummary}
            <SectionHead
              title={`${format(new Date(`${selected}T12:00:00`), 'EEE, d MMMM')}`}
              meta={`${selectedEvents.length} item${selectedEvents.length === 1 ? '' : 's'}`}
            />
            {selectedEvents.length > 0 &&
              (
                ['Classes', 'Deadlines', 'Completed deadlines', 'Exams', 'Events', 'Plans'] as const
              ).map((section) => {
                const rows = selectedEvents.filter((event) => event.section === section);
                if (rows.length === 0) return null;
                return (
                  <section key={section} aria-label={section}>
                    {rows.map((row) => (
                      <div
                        className="rw"
                        data-search-row={
                          row.calendarEvent
                            ? 'event:' + row.id
                            : row.plannerEntry
                              ? 'planner:' + row.id
                              : undefined
                        }
                        key={`${section}-${row.id}`}
                      >
                        <Icon
                          name={
                            section === 'Exams'
                              ? 'clock'
                              : section === 'Classes' || section === 'Plans'
                                ? 'book'
                                : 'file'
                          }
                        />
                        <span className="g1">
                          {row.title}
                          <small>{row.detail}</small>
                        </span>
                        <Chip tone={row.tone}>{section}</Chip>
                        {row.calendarEvent && (
                          <>
                            <Pill
                              dark
                              small
                              aria-label={`Edit event ${row.title}`}
                              onClick={() => openEvent(row.calendarEvent)}
                            >
                              Edit
                            </Pill>
                            <IB
                              label={`Delete event ${row.title}`}
                              onClick={() => setDeleteEvent(row.calendarEvent!)}
                            >
                              <Icon name="close" />
                            </IB>
                          </>
                        )}
                        {row.plannerEntry && (
                          <>
                            <button
                              type="button"
                              className="pill d s"
                              aria-label={`Edit “${row.title}”`}
                              onClick={() => openForm(row.plannerEntry)}
                            >
                              Edit
                            </button>
                            <IB
                              label={`Delete “${row.title}”`}
                              onClick={() => {
                                setFormOpen(false);
                                setPendingDelete(row.plannerEntry!);
                              }}
                            >
                              <Icon name="close" />
                            </IB>
                          </>
                        )}
                      </div>
                    ))}
                  </section>
                );
              })}
            {selectedEvents.length === 0 && (
              <p className="text-subtle py-1 text-sm">Nothing scheduled for this day.</p>
            )}
            <h3 style={{ marginTop: 22 }}>Next 7 days</h3>
            <span className="eb">
              {weekSummary.exams} exam{weekSummary.exams === 1 ? '' : 's'} · {weekSummary.tasks}{' '}
              task
              {weekSummary.tasks === 1 ? '' : 's'}
            </span>
          </Panel>
        </div>
      )}

      <TemplateImportModal
        open={templateImportOpen}
        onClose={() => setTemplateImportOpen(false)}
        defaultKind="event"
        presets={HOLIDAY_IMPORT_PRESETS}
      />
    </div>
  );
}
