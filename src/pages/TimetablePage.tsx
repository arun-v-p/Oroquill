import { useState, type CSSProperties } from 'react';
import { useStore } from '../store/AppStore';
import type { TimetableEntry } from '../types';
import { dayKey } from '../lib/dates';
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

function Cl({
  subject,
  room,
  color,
  today,
  ariaLabel,
}: {
  subject: string;
  room: string;
  color: string;
  today?: boolean;
  ariaLabel?: string;
}) {
  return (
    <div
      className={`cl${today ? 'm' : ''}`}
      style={{ '--c': color } as CSSProperties}
      aria-label={ariaLabel}
    >
      <b>{subject}</b>
      <small>{room}</small>
    </div>
  );
}

/** Grid built from stored classes when the user has real timetable data. */
function StoredTimetable({
  entries,
  todayIndex,
}: {
  entries: TimetableEntry[];
  todayIndex: number;
}) {
  const hours = [9, 10, 11, 12, 13, 14, 15];
  return (
    <div className="tg" aria-label="Weekly class timetable">
      <div className="h" />
      {DAY_NAMES.slice(1, 6).map((day, index) => (
        <div className={index + 1 === todayIndex ? 'h n' : 'h'} key={day}>
          {index + 1 === todayIndex ? `${day} · today` : day}
        </div>
      ))}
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
      {hours.map((hour, period) => (
        <div key={hour} style={{ display: 'contents' }}>
          <div className="pt">
            P{period + 1}
            <small>{String(hour).padStart(2, '0')}:00</small>
          </div>
          {hour === 12 ? (
            <div className="lunch">Lunch break</div>
          ) : (
            [1, 2, 3, 4, 5].map((day) => {
              const entry = entries.find((item) => {
                const [sh] = item.startTime.split(':').map(Number);
                return item.day === day && sh === hour;
              });
              if (!entry) return <div className="e0" key={day} />;
              return (
                <Cl
                  key={entry.id}
                  subject={entry.subject}
                  room={entry.room || entry.note}
                  color={AMBER}
                  today={day === todayIndex}
                  ariaLabel={`${entry.subject}${entry.room ? ` · ${entry.room}` : ''} · ${entry.startTime} to ${entry.endTime}`}
                />
              );
            })
          )}
        </div>
      ))}
    </div>
  );
}

const AMBER = '#ffb02e';

function endOf(startTime: string): string {
  const [hours, minutes] = startTime.split(':').map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return '10:00';
  const total = hours! * 60 + minutes! + 60;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function TimetablePage({ theme: _theme }: { theme: 'dark' | 'light' }) {
  const { newTimetableEntry, timetable, toast } = useStore();
  const today = new Date();
  const todayIndex = today.getDay();
  const todayKey = dayKey(today);
  const [view, setView] = useState<'Grid' | 'Timeline'>('Grid');
  const [subject, setSubject] = useState('');
  const [day, setDay] = useState<number>(todayIndex);
  const [startTime, setStartTime] = useState('09:00');
  const [adding, setAdding] = useState(false);

  const addClass = () => {
    const title = subject.trim();
    if (!title) return;
    timetable.add(
      newTimetableEntry({
        day,
        startTime,
        endTime: endOf(startTime),
        subject: title,
        room: '',
        note: '',
      }),
    );
    setSubject('');
    setAdding(false);
    toast({ message: `Class added to ${DAY_NAMES[day]}, ${startTime}`, tone: 'success' });
  };

  return (
    <>
      <SectionNav items={PLAN_NAV} active="/timetable" />
      <div className="wh">
        <div>
          <div className="eb">{todayKey}</div>
          <h2 className="t">Timetable</h2>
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
        <div className="dr">
          <div style={{ flex: 1, maxWidth: 340 }}>
            <input
              aria-label="Subject"
              placeholder="Subject"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && addClass()}
              style={{ margin: 0, borderRadius: 999 }}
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
              onChange={(event) => setStartTime(event.target.value)}
              style={{ margin: 0 }}
            />
          </label>
          <Pill onClick={addClass}>Add class</Pill>
        </div>
      )}

      <div className="cols a21" style={{ marginTop: 0 }}>
        <Panel style={{ margin: 0 }}>
          {timetable.items.length > 0 ? (
            <StoredTimetable entries={timetable.items} todayIndex={todayIndex} />
          ) : (
            <>
              <p className="eb">
                {DAY_NAMES[todayIndex]} · today ({todayKey})
              </p>
              <p className="text-subtle py-1 text-sm">No classes scheduled yet.</p>
            </>
          )}
        </Panel>

        <Panel style={{ margin: 0 }}>
          <SectionHead title="Attendance" />
          <p className="text-subtle py-1 text-sm">No attendance records yet.</p>
        </Panel>
      </div>
    </>
  );
}
