import { useMemo, useState, type CSSProperties } from 'react';
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  format,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { IcsTransfer } from '../features/ics/IcsTransfer';
import { useStore } from '../store/AppStore';
import { useExamTimetable } from '../store/examTimetable';
import { dayKey } from '../lib/dates';
import { deadlineStatus } from '../lib/status';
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
} from '../reference/Reference';

type DayEvent = {
  id: string;
  title: string;
  detail: string;
  tone: Tone;
  section: 'Deadlines' | 'Completed deadlines' | 'Exams' | 'Events' | 'Plans';
};

const EVENT_COLOR: Record<Tone, string> = {
  lo: '#4f9dff',
  im: '#3fd68c',
  hp: '#e8588f',
  am: '#ffb02e',
};

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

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

function visible(eventTone: Tone, layers: typeof LAYERS): boolean {
  if (eventTone === 'im') return layers.Events;
  if (eventTone === 'hp') return layers.Exams;
  return layers.Classes || layers.Tasks;
}

const LAYERS = { Classes: true, Tasks: true, Exams: true, Events: true };

export function CalendarPage() {
  const { deadlines, calendarEvents, planner } = useStore();
  const exams = useExamTimetable();
  const [month, setMonth] = useState(() => new Date());
  const [selected, setSelected] = useState(() => dayKey(new Date()));
  const [view, setView] = useState<'Month' | 'Week' | 'Agenda'>('Month');
  const [importOpen, setImportOpen] = useState(false);
  const [layers, setLayers] = useState(LAYERS);

  const changeMonth = (next: Date) => {
    setMonth(next);
    setSelected(selectionForMonth(selected, next));
  };

  const days = useMemo(() => {
    const first = startOfMonth(month);
    const start = startOfWeek(first, { weekStartsOn: 1 });
    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const offset = (first.getDay() + 6) % 7;
    const cells = Math.ceil((offset + daysInMonth) / 7) * 7;
    return Array.from({ length: cells }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return date;
    });
  }, [month]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, DayEvent[]>();
    const push = (key: string, event: DayEvent) => map.set(key, [...(map.get(key) ?? []), event]);

    for (const deadline of deadlines.items) {
      push(deadline.dueDate, {
        id: deadline.id,
        title: deadline.title,
        detail: deadline.subject,
        tone: toneFor(deadlineStatus(deadline)),
        section: deadline.completed ? 'Completed deadlines' : 'Deadlines',
      });
    }
    for (const exam of exams.items) {
      push(exam.date, {
        id: exam.id,
        title: exam.subject,
        detail: `${exam.startTime}–${exam.endTime}`,
        tone: 'hp',
        section: 'Exams',
      });
    }
    for (const event of calendarEvents.items) {
      // parseISO keeps yyyy-MM-dd local, matching the app's dayKey convention.
      const start = parseISO(event.startDate);
      const end = parseISO(event.endDate);
      const span = Math.max(0, differenceInCalendarDays(end, start));
      // Mark every covered day, so any selected date sees the event.
      for (let offset = 0; offset <= span; offset += 1) {
        push(dayKey(addDays(start, offset)), {
          id: event.id,
          title: event.title,
          detail: event.startTime
            ? `${event.startTime}${event.endTime ? `–${event.endTime}` : ''}`
            : '',
          tone: 'im',
          section: 'Events',
        });
      }
    }
    for (const entry of planner.items) {
      push(entry.date, {
        id: entry.id,
        title: entry.title,
        detail: entry.category,
        tone: 'lo',
        section: 'Plans',
      });
    }
    return map;
  }, [deadlines.items, exams.items, calendarEvents.items, planner.items]);

  const selectedEvents = (eventsByDay.get(selected) ?? []).filter((event) =>
    visible(event.tone, layers),
  );
  const nextSevenDays = Array.from({ length: 7 }, (_, index) =>
    dayKey(addDays(new Date(`${selected}T12:00:00`), index)),
  );
  const weekSummary = nextSevenDays.reduce(
    (counts, key) => {
      for (const event of eventsByDay.get(key) ?? []) {
        if (event.section === 'Exams') counts.exams += 1;
        else if (event.section === 'Deadlines' || event.section === 'Plans') counts.tasks += 1;
      }
      return counts;
    },
    { exams: 0, tasks: 0 },
  );

  const toggleLayer = (name: keyof typeof layers) =>
    setLayers((current) => ({ ...current, [name]: !current[name] }));

  return (
    <>
      <SectionNav items={PLAN_NAV} active="/calendar" />

      <div className="wh">
        <div>
          <div className="eb">Academic calendar</div>
          <h2 className="t">{format(month, 'MMMM yyyy')}</h2>
        </div>
        <span className="sp" />
        <Segmented
          options={['Month', 'Week', 'Agenda'] as const}
          value={view}
          onChange={setView}
          label="Calendar view"
        />
        <IB label="Previous month" onClick={() => changeMonth(subMonths(month, 1))}>
          <Icon name="left" />
        </IB>
        <IB label="Next month" onClick={() => changeMonth(addMonths(month, 1))}>
          <Icon name="right" />
        </IB>
        <Pill dark onClick={() => setImportOpen((open) => !open)}>
          Import college calendar
        </Pill>
        <Add label="Event" />
      </div>

      {importOpen && (
        <aside className="dw">
          <IcsTransfer />
        </aside>
      )}

      <div className="dr">
        <span className="eb">Layers</span>
        {(['Classes', 'Tasks', 'Exams', 'Events'] as const).map((name) => (
          <label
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

      {view === 'Week' && (
        <Panel style={{ marginTop: 0, marginBottom: 16 }}>
          <div className="cal">
            {Array.from({ length: 7 }, (_, index) => {
              const date = addDays(startOfWeek(parseISO(selected), { weekStartsOn: 1 }), index);
              const key = dayKey(date);
              const rows = (eventsByDay.get(key) ?? []).filter((event) =>
                visible(event.tone, layers),
              );
              return (
                <div
                  className={`d${key === selected ? 's' : ''}${key === dayKey(new Date()) ? 't' : ''}`}
                  key={key}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelected(key)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelected(key);
                    }
                  }}
                >
                  {format(date, 'EEE d')}
                  {rows.map((event) => (
                    <span
                      className="ev"
                      key={event.id}
                      style={{ '--c': EVENT_COLOR[event.tone] } as CSSProperties}
                    >
                      {event.title}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {view === 'Agenda' && (
        <Panel style={{ marginTop: 0, marginBottom: 16 }}>
          {Array.from(eventsByDay.keys())
            .filter((key) => key >= selected)
            .sort()
            .slice(0, 14)
            .map((key) =>
              (eventsByDay.get(key) ?? [])
                .filter((event) => visible(event.tone, layers))
                .map((event) => (
                  <div className="rw" key={`${key}-${event.id}`}>
                    <Icon name="clock" />
                    <span className="g1">
                      {event.title}
                      <small>{format(parseISO(key), 'EEE d MMM')}</small>
                    </span>
                    <Chip tone={event.tone}>{event.section}</Chip>
                  </div>
                )),
            )}
        </Panel>
      )}

      <div className="cols a21" style={{ marginTop: 0 }}>
        <Panel style={{ margin: 0 }}>
          <div className="cal" role="grid" aria-label={format(month, 'MMMM yyyy')}>
            {WEEKDAYS.map((day) => (
              <div className="wd" key={day}>
                {day}
              </div>
            ))}
            {days.map((date) => {
              const key = dayKey(date);
              const day = date.getDate();
              const outside = date.getMonth() !== month.getMonth();
              const real = eventsByDay.get(key) ?? [];
              const shown = real
                .map((event) => ({ label: event.title, tone: event.tone }))
                .filter((event) => visible(event.tone, layers));
              const activeCount = real.filter(
                (event) => event.section !== 'Completed deadlines' && visible(event.tone, layers),
              ).length;
              const itemLabel = activeCount
                ? `, ${activeCount} item${activeCount === 1 ? '' : 's'}`
                : '';
              const className = [
                'd',
                outside ? 'o' : '',
                key === dayKey(new Date()) ? 't' : '',
                key === selected ? 's' : '',
                real.some((event) => event.section === 'Completed deadlines') ? 'h' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <div
                  className={className}
                  key={key}
                  role="gridcell"
                  tabIndex={0}
                  aria-label={`${format(date, 'd MMMM yyyy')}${itemLabel}`}
                  aria-selected={key === selected}
                  aria-current={key === dayKey(new Date()) ? 'date' : undefined}
                  onClick={() => setSelected(key)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelected(key);
                    }
                  }}
                >
                  {day}
                  {shown.map((event, index) => (
                    <span
                      className="ev"
                      key={`${event.label}-${index}`}
                      style={{ '--c': EVENT_COLOR[event.tone] } as CSSProperties}
                    >
                      {event.label}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel style={{ margin: 0 }}>
          <SectionHead
            title={`${format(new Date(`${selected}T12:00:00`), 'EEE, d MMMM')}`}
            meta={`${selectedEvents.length} item${selectedEvents.length === 1 ? '' : 's'}`}
          />
          {selectedEvents.length > 0 &&
            (['Deadlines', 'Completed deadlines', 'Exams', 'Events', 'Plans'] as const).map(
              (section) => {
                const rows = selectedEvents.filter((event) => event.section === section);
                if (rows.length === 0) return null;
                return (
                  <section key={section} aria-label={section}>
                    {rows.map((row) => (
                      <div className="rw" key={row.id}>
                        <Icon
                          name={
                            section === 'Exams' ? 'clock' : section === 'Plans' ? 'book' : 'file'
                          }
                        />
                        <span className="g1">
                          {row.title}
                          <small>{row.detail}</small>
                        </span>
                        <Chip tone={row.tone}>{section}</Chip>
                      </div>
                    ))}
                  </section>
                );
              },
            )}
          {selectedEvents.length === 0 && (
            <p className="text-subtle py-1 text-sm">Nothing scheduled for this day.</p>
          )}
          <h3 style={{ marginTop: 22 }}>Next 7 days</h3>
          <span className="eb">
            {weekSummary.exams} exam{weekSummary.exams === 1 ? '' : 's'} · {weekSummary.tasks} task
            {weekSummary.tasks === 1 ? '' : 's'}
          </span>
        </Panel>
      </div>
    </>
  );
}
