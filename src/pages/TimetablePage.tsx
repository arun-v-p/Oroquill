import '../features/planning/planning.css';
import '../features/planning/timetable.css';
import { SearchTarget } from '../components/SearchPalette';
import { useState, type CSSProperties } from 'react';
import { useStore } from '../store/AppStore';
import type { TimetableEntry } from '../types';
import { useNow } from '../hooks/useNow';
import { dayKey } from '../lib/dates';
import {
  blockStyle,
  layoutWeek,
  nowLinePx,
  subjectHue,
  toMinutes,
} from '../features/timetable/layout';
import { SemesterTemplatesPanel } from '../features/semester/SemesterTemplatesPanel';
import { Modal } from '../components/ui/Modal';
import {
  Add,
  Panel,
  Pill,
  PLAN_NAV,
  SectionHead,
  SectionNav,
  Segmented,
} from '../reference/Reference';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEK_DAYS = [1, 2, 3, 4, 5] as const;
const HOUR_HEIGHT = 60;
const VIEW_BOUNDS: { minStart: number; maxEnd: number } = { minStart: 8, maxEnd: 17 };

/** Subject hue is a secondary cue. Labels use the full-contrast sheet ink. */
function subjectRail(hue: number, theme: 'dark' | 'light') {
  return theme === 'dark' ? `hsl(${hue} 45% 72%)` : `hsl(${hue} 50% 34%)`;
}
function StoredTimetable({
  entries,
  todayIndex,
  theme,
  onSelectEntry,
}: {
  entries: TimetableEntry[];
  todayIndex: number;
  theme: 'dark' | 'light';
  onSelectEntry: (entry: TimetableEntry) => void;
}) {
  const days: readonly number[] = entries.some((e) => e.day === 0 || e.day === 6)
    ? [...WEEK_DAYS, 6, 0]
    : WEEK_DAYS;
  const [chosen, setChosen] = useState<number | null>(null);
  const visibleDay =
    chosen !== null && days.includes(chosen)
      ? chosen
      : days.includes(todayIndex)
        ? todayIndex
        : days[0];
  const layout = layoutWeek(entries, 0, VIEW_BOUNDS);
  const { invalid } = layout;
  const hours = Array.from(
    { length: layout.endHour - layout.startHour + 1 },
    (_, index) => layout.startHour + index,
  );
  const height = (layout.endHour - layout.startHour) * HOUR_HEIGHT;
  const nowLine = nowLinePx(layout.startHour, layout.endHour, HOUR_HEIGHT);
  const subjects = Array.from(new Set(entries.map((entry) => entry.subject))).sort((a, b) =>
    a.localeCompare(b),
  );

  return (
    <div className="timetable">
      <div className="weekday-picker" role="group" aria-label="Grid day">
        {days.map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={visibleDay === d}
            onClick={() => setChosen(d)}
          >
            {DAY_NAMES[d]}
          </button>
        ))}
      </div>
      {subjects.length > 0 && (
        <ul className="timetable-legend" aria-label="Subject legend">
          {subjects.map((subject) => (
            <li className="timetable-legend__item" key={subject}>
              <span
                className="timetable-legend__dot"
                style={{ background: subjectRail(subjectHue(subject), theme) }}
                aria-hidden="true"
              />
              {subject}
            </li>
          ))}
        </ul>
      )}
      {/* Horizontal scrolling must be reachable without a pointer. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="timetable-scroll" role="region" aria-label="Weekly schedule" tabIndex={0}>
        <div
          className="timetable-grid"
          role="group"
          aria-label="Weekly class timetable"
          style={
            {
              '--tt-days': days.length,
              '--tt-hour': `${HOUR_HEIGHT}px`,
            } as CSSProperties
          }
        >
          <ul className="sr-only" aria-label="All stored classes">
            {entries.map((entry) => (
              <li
                key={entry.id}
                aria-label={`${entry.subject}${entry.room ? ` · ${entry.room}` : ''} · ${entry.startTime} to ${entry.endTime}`}
              >
                {entry.subject}
              </li>
            ))}
          </ul>
          <div className="timetable-head timetable-gutter timetable-corner" aria-hidden="true" />
          {days.map((dayIndex) => {
            const isToday = dayIndex === todayIndex;
            const name = DAY_NAMES[dayIndex];
            return (
              <div
                className={isToday ? 'timetable-head timetable-head--today' : 'timetable-head'}
                key={dayIndex}
                data-visible={dayIndex === visibleDay}
              >
                {isToday ? `${name} · today` : name}
              </div>
            );
          })}
          <div className="timetable-gutter timetable-hours" style={{ height }} aria-hidden="true">
            {hours.map((hour) => (
              <span
                className="timetable-hour-label"
                key={hour}
                style={{ top: (hour - layout.startHour) * HOUR_HEIGHT }}
              >
                {String(hour).padStart(2, '0')}:00
              </span>
            ))}
          </div>
          {days.map((dayIndex) => {
            const isToday = dayIndex === todayIndex;
            return (
              <div
                className={
                  isToday ? 'timetable-daycol timetable-daycol--today' : 'timetable-daycol'
                }
                key={dayIndex}
                data-visible={dayIndex === visibleDay}
                style={{ height }}
              >
                {nowLine != null && isToday && (
                  <span
                    role="img"
                    aria-label="Current time"
                    className="timetable-now"
                    style={{ top: nowLine }}
                  />
                )}
                {layout.entries
                  .filter((entry) => entry.day === dayIndex)
                  .map((entry) => {
                    const label = `${entry.subject}${entry.room ? ` · ${entry.room}` : ''} · ${entry.startTime} to ${entry.endTime}`;
                    const tooltip = `${entry.subject} · ${entry.startTime}–${entry.endTime}${entry.room ? ` · ${entry.room}` : ''}`;
                    const style = {
                      ...blockStyle(entry, HOUR_HEIGHT),
                      '--tt-block-rail': subjectRail(entry.hue, theme),
                    } as CSSProperties;
                    return (
                      <button
                        type="button"
                        data-overlap={entry.lanes > 1}
                        key={entry.id}
                        className="timetable-block"
                        aria-label={label}
                        title={tooltip}
                        style={style}
                        onClick={() => onSelectEntry(entry)}
                      >
                        <span className="timetable-block__title">{entry.subject}</span>
                        <span className="timetable-block__time">
                          {entry.startTime}–{entry.endTime}
                        </span>
                        {entry.room && <small>{entry.room}</small>}
                      </button>
                    );
                  })}
              </div>
            );
          })}
          {invalid.length > 0 && (
            <p role="alert" className="timetable-invalid">
              {invalid.length} class{invalid.length === 1 ? ' has' : 'es have'} invalid times and
              cannot be shown.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function ClassList({
  entries,
  todayIndex,
  theme,
  onEdit,
  onDelete,
}: {
  entries: TimetableEntry[];
  todayIndex: number;
  theme: 'dark' | 'light';
  onEdit: (entry: TimetableEntry) => void;
  onDelete: (entry: TimetableEntry) => void;
}) {
  const sorted = [...entries].sort((a, b) => {
    const dayDiff = (a.day === 0 ? 7 : a.day) - (b.day === 0 ? 7 : b.day);
    if (dayDiff !== 0) return dayDiff;
    return (toMinutes(a.startTime) ?? 0) - (toMinutes(b.startTime) ?? 0);
  });
  const days = Array.from(new Set(sorted.map((entry) => entry.day)));

  return (
    <div className="timetable-list" role="group" aria-label="Classes by day">
      {days.map((dayIndex) => {
        const isToday = dayIndex === todayIndex;
        const dayEntries = sorted.filter((entry) => entry.day === dayIndex);
        return (
          <section className="timetable-daygroup" key={dayIndex}>
            <h3
              className={
                isToday
                  ? 'timetable-daygroup__title timetable-daygroup__title--today'
                  : 'timetable-daygroup__title'
              }
            >
              {DAY_NAMES[dayIndex]}
              {isToday ? ' · today' : ''}
            </h3>
            {dayEntries.map((entry) => (
              <div className="rw c" data-search-row={'class:' + entry.id} key={entry.id}>
                <span
                  className="timetable-row-dot"
                  style={{ background: subjectRail(subjectHue(entry.subject), theme) }}
                  aria-hidden="true"
                />
                <span className="g1">
                  {entry.subject}
                  <small>
                    {entry.startTime}–{entry.endTime}
                    {entry.room ? ` · ${entry.room}` : ''}
                  </small>
                </span>
                <Pill dark small onClick={() => onEdit(entry)}>
                  Edit
                </Pill>
                <button
                  type="button"
                  className="ib"
                  aria-label={`Delete ${entry.subject}`}
                  onClick={() => onDelete(entry)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function classError(entry: Omit<TimetableEntry, 'id'>) {
  if (!entry.subject.trim()) return 'Subject is required.';
  if (!Number.isInteger(entry.day) || entry.day < 0 || entry.day > 6) return 'Choose a valid day.';
  const start = toMinutes(entry.startTime),
    end = toMinutes(entry.endTime);
  if (start == null || end == null || end <= start) return 'End time must be after start time.';
  return null;
}
function endOf(startTime: string) {
  const start = toMinutes(startTime);
  if (start == null || start === 1439) return '';
  const total = Math.min(1439, start + 60);
  return (
    String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0')
  );
}

export function TimetablePage({ theme }: { theme: 'dark' | 'light' }) {
  const { newTimetableEntry, timetable, toast } = useStore();
  const today = useNow();
  const [room, setRoom] = useState(''),
    [note, setNote] = useState(''),
    [addError, setAddError] = useState<string | null>(null);
  const todayIndex = today.getDay();
  const todayKey = dayKey(today);
  const [view, setView] = useState<'Grid' | 'Timeline'>('Grid');
  const [subject, setSubject] = useState('');
  const [day, setDay] = useState<number>(todayIndex);
  const [startTime, setStartTime] = useState('09:00');
  const [adding, setAdding] = useState(false);
  const [endTime, setEndTime] = useState('10:00');
  const [editing, setEditing] = useState<TimetableEntry | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const openEdit = (entry: TimetableEntry) => {
    setEditError(null);
    setEditing({
      id: entry.id,
      day: entry.day,
      startTime: entry.startTime,
      endTime: entry.endTime,
      subject: entry.subject,
      room: entry.room ?? '',
      note: entry.note ?? '',
    });
  };

  const addClass = () => {
    const title = subject.trim();
    const draft = { subject: title, day, startTime, endTime, room: room.trim(), note: note.trim() };
    const problem = classError(draft);
    if (problem) return setAddError(problem);
    timetable.add(newTimetableEntry(draft));
    setAddError(null);
    setRoom('');
    setNote('');
    setSubject('');
    setEndTime(endOf(startTime));
    setAdding(false);
    toast({ message: `Class added to ${DAY_NAMES[day]}, ${startTime}`, tone: 'success' });
  };

  const removeEntry = (entry: TimetableEntry) => {
    const removed = timetable.remove(entry.id);
    if (!removed) return;
    setEditing((current) => (current?.id === entry.id ? null : current));
    setEditError(null);
    toast({
      message: `Deleted “${removed.item.subject}”`,
      tone: 'danger',
      undoLabel: 'Undo',
      onUndo: () => timetable.restore(removed.item, removed.index),
    });
  };

  const saveEdit = () => {
    if (!editing) return;
    const title = editing.subject.trim();
    const problem = classError(editing);
    if (problem) return setEditError(problem);
    if (!timetable.items.some((item) => item.id === editing.id))
      return setEditError('This class no longer exists.');
    timetable.update(editing.id, {
      subject: title,
      day: editing.day,
      note: editing.note.trim(),
      room: editing.room.trim(),
      startTime: editing.startTime,
      endTime: editing.endTime,
    });
    setEditing(null);
    setEditError(null);
  };

  const closeEdit = () => {
    setEditing(null);
    setEditError(null);
  };

  return (
    <div className="plan-sheet plan-timetable">
      <SearchTarget
        reveal={({ kind }) => {
          if (kind === 'class') setView('Timeline');
        }}
      />
      <SectionNav items={PLAN_NAV} active="/timetable" />
      <div className="plan-heading">
        <div>
          <div className="eb">{todayKey}</div>
          <h1>Timetable</h1>
        </div>
        <span className="sp" />
        <Segmented
          options={['Grid', 'Timeline'] as const}
          value={view}
          onChange={setView}
          label="Timetable view"
        />
        <Add label="Class" onClick={() => setAdding((open) => !open)} />
      </div>

      {adding && (
        <div className="class-composer">
          <div style={{ flex: 1, maxWidth: 340 }}>
            <input
              aria-label="Subject"
              placeholder="Subject"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && addClass()}
              style={{ margin: 0 }}
            />
          </div>
          <label className="f" style={{ margin: 0 }}>
            Day
            <select
              aria-label="Class day"
              value={day}
              onChange={(event) => setDay(Number(event.target.value))}
              style={{ margin: 0 }}
            >
              {DAY_NAMES.map((name, index) => (
                <option value={index} key={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="f" style={{ margin: 0 }}>
            Start
            <input
              type="time"
              aria-label="Class start time"
              value={startTime}
              onChange={(event) => {
                setStartTime(event.target.value);
                setEndTime(endOf(event.target.value));
              }}
              style={{ margin: 0 }}
            />
          </label>
          <label className="f" style={{ margin: 0 }}>
            End
            <input
              type="time"
              aria-label="Class end time"
              value={endTime}
              onChange={(event) => setEndTime(event.target.value)}
              style={{ margin: 0 }}
            />
          </label>
          <label className="f">
            Room
            <input aria-label="Class room" value={room} onChange={(e) => setRoom(e.target.value)} />
          </label>
          <label className="f">
            Note
            <input aria-label="Class note" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {addError && <p role="alert">{addError}</p>}
          <Pill onClick={addClass}>Add class</Pill>
        </div>
      )}

      {timetable.items.length === 0 ? (
        <Panel>
          <p className="eb">
            {DAY_NAMES[todayIndex]} · today ({todayKey})
          </p>
          <p className="text-subtle py-1 text-sm">No classes scheduled yet.</p>
        </Panel>
      ) : view === 'Grid' ? (
        <Panel>
          <StoredTimetable
            entries={timetable.items}
            todayIndex={todayIndex}
            theme={theme}
            onSelectEntry={openEdit}
          />
        </Panel>
      ) : (
        <Panel>
          <SectionHead title="All classes" meta={`${timetable.items.length} scheduled`} />
          <ClassList
            entries={timetable.items}
            todayIndex={todayIndex}
            theme={theme}
            onEdit={openEdit}
            onDelete={removeEntry}
          />
        </Panel>
      )}

      <div style={{ marginTop: 16 }}>
        <SemesterTemplatesPanel />
      </div>

      <Modal
        open={editing !== null}
        onClose={closeEdit}
        title="Edit class"
        width="max-w-lg"
        footer={
          editing ? (
            <>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => removeEntry(editing)}
              >
                Delete class
              </button>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn btn--ghost" onClick={closeEdit}>
                Cancel
              </button>
              <button type="button" className="btn btn--primary" onClick={saveEdit}>
                Save changes
              </button>
            </>
          ) : undefined
        }
      >
        {editing && (
          <>
            <div className="cols a11" style={{ marginTop: 0 }}>
              <label className="f" style={{ marginTop: 0 }}>
                Subject
                <input
                  aria-label="Edit class subject"
                  value={editing.subject}
                  onChange={(event) => setEditing({ ...editing, subject: event.target.value })}
                />
              </label>
              <label className="f" style={{ marginTop: 0 }}>
                Room
                <input
                  aria-label="Edit class room"
                  value={editing.room}
                  placeholder="Optional"
                  onChange={(event) => setEditing({ ...editing, room: event.target.value })}
                />
              </label>
            </div>
            <div className="cols a11" style={{ marginTop: 12 }}>
              <label className="f" style={{ marginTop: 0 }}>
                Start
                <input
                  type="time"
                  aria-label="Edit class start"
                  value={editing.startTime}
                  onChange={(event) => setEditing({ ...editing, startTime: event.target.value })}
                />
              </label>
              <label className="f" style={{ marginTop: 0 }}>
                End
                <input
                  type="time"
                  aria-label="Edit class end"
                  value={editing.endTime}
                  onChange={(event) => setEditing({ ...editing, endTime: event.target.value })}
                />
              </label>
            </div>
            <div className="cols a11">
              <label className="f">
                Day
                <select
                  aria-label="Edit class day"
                  value={editing.day}
                  onChange={(e) => setEditing({ ...editing, day: Number(e.target.value) })}
                >
                  {DAY_NAMES.map((name, index) => (
                    <option key={name} value={index}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="f">
                Note
                <input
                  aria-label="Edit class note"
                  value={editing.note}
                  onChange={(e) => setEditing({ ...editing, note: e.target.value })}
                />
              </label>
            </div>
            {editError && (
              <p role="alert" className="timetable-edit-error">
                {editError}
              </p>
            )}
          </>
        )}
      </Modal>
    </div>
  );
}
