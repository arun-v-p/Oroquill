import { memo, useMemo, useState, type RefObject } from 'react';
import { format } from 'date-fns';
import { SafeLink } from '../../reference/Reference';
import { useStore } from '../../store/AppStore';
import { useExamTimetable } from '../../store/examTimetable';
import { classPause } from '../calendar/coverage';
import { nowMinutes } from '../timetable/layout';
import { buildDayline, clockLabel } from './dayline';

const Ridge = memo(function Ridge() {
  return (
    <svg aria-hidden="true" viewBox="0 0 200 100" preserveAspectRatio="none">
      {Array.from({ length: 19 }, (_, i) => {
        const h = 96 - i * 4.95;
        const x = i * 1.45;
        return (
          <path
            key={i}
            vectorEffect="non-scaling-stroke"
            d={`M${x} 100 C${38 + x} ${100 - h * 0.2} 31 ${100 - h * 0.48} 61 ${100 - h * 0.55} S93 ${100 - h} 119 ${100 - h} S148 ${100 - h * 0.46} 164 ${100 - h * 0.34} Q${180 - x * 0.45} ${100 - h * 0.13} ${200 - x} 100`}
          />
        );
      })}
    </svg>
  );
});

// A fine engraved shoreline below the baseline, outside the scheduled area.
const Shore = memo(function Shore() {
  return (
    <svg aria-hidden="true" className="shore" viewBox="0 0 1000 50" preserveAspectRatio="none">
      {Array.from({ length: 11 }, (_, i) => (
        <path
          key={i}
          vectorEffect="non-scaling-stroke"
          d={`M0 ${i * 4} Q120 ${i * 1.2} 220 ${i * 2.1} T430 ${i * 4.3} C560 ${i * 5.5} 650 ${i * 1.2} 780 ${i * 1.4} S900 ${i * 3.8} 1000 ${i * 3.8}`}
        />
      ))}
    </svg>
  );
});

export const Landscape = memo(function Landscape({
  date,
  now,
  isToday,
  ruler,
  completions,
}: {
  date: Date;
  now: Date;
  isToday: boolean;
  completions: { title: string; minute: number; id: string }[];
  ruler: RefObject<HTMLDivElement>;
}) {
  const { timetable, calendarEvents, settings, revisionPlans, deadlines } = useStore();
  const exams = useExamTimetable();
  const [highlight, setHighlight] = useState<string | null>(null);
  const pause = classPause(
    date,
    settings.calendarBreaks,
    calendarEvents.items,
    settings.secondFourthSaturdayOff,
  );
  const { stops, untimed, gaps, lanes } = useMemo(
    () =>
      buildDayline(
        date,
        pause ? [] : timetable.items,
        calendarEvents.items,
        exams.items,
        deadlines.items,
        revisionPlans.items,
      ),
    [
      date,
      pause,
      timetable.items,
      calendarEvents.items,
      exams.items,
      deadlines.items,
      revisionPlans.items,
    ],
  );
  const minute = nowMinutes(now);
  const cursor = isToday ? minute : date < now ? 1440 : -1;
  const start =
    Math.floor(
      stops.reduce(
        (v, s) => Math.min(v, s.start),
        completions.reduce((m, c) => Math.min(m, c.minute), isToday ? Math.min(minute, 480) : 480),
      ) / 60,
    ) * 60;
  const end =
    Math.ceil(
      stops.reduce(
        (v, s) => Math.max(v, s.end),
        completions.reduce(
          (m, c) => Math.max(m, c.minute),
          isToday ? Math.max(minute, 1200) : 1200,
        ),
      ) / 60,
    ) * 60;
  const pct = (delta: number) => (delta / (end - start)) * 100 + '%';
  const position = (time: number) => pct(time - start);
  const next = stops.find((s) => !s.done && s.end > cursor);
  const flag = (s: (typeof stops)[number]) => s.kind === 'Deadline' || s.kind === 'Exam';
  const hasFlag = (s: (typeof stops)[number]) => flag(s) && !s.done && s.end > cursor;
  const flags = stops.filter(hasFlag);
  const noClasses = !stops.some((s) => s.kind === 'Class');
  const empty = !stops.length && !untimed.length;
  const ticks = Math.floor((end - start) / 180);
  return (
    <section className="landscape" aria-label="Daily schedule">
      <div className="survey" ref={ruler}>
        <div className="terrain">
          <div className="plot">
            <Shore />
            {completions.map((c) => (
              <span
                key={c.id}
                className="cut-mark"
                role="img"
                aria-label={'Completed ' + c.title + ' at ' + clockLabel(c.minute)}
                title={c.title + ' · completed ' + clockLabel(c.minute)}
                style={{ left: position(c.minute) }}
              />
            ))}
            {Array.from({ length: ticks + 1 }, (_, i) => {
              const t = start + i * 180;
              return (
                <span
                  key={t}
                  aria-hidden="true"
                  className="graduation"
                  style={{ left: position(t) }}
                >
                  <span>
                    {(t / 60) % 12 || 12} {t >= 720 && t < 1440 ? 'PM' : 'AM'}
                  </span>
                </span>
              );
            })}
            {stops.map((s, i) => {
              const label = s.title + ' · ' + s.range;
              const active = highlight === s.id;
              return (
                <div
                  key={s.id}
                  role="img"
                  title={label}
                  aria-label={label}
                  data-active={active}
                  className={'ridge' + (s.lane ? ' secondary' : '')}
                  style={{
                    left: position(s.start),
                    width: pct(s.end - s.start),
                    top: ((lanes - 1 - s.lane) * 100) / lanes + '%',
                    height: ((s.lane + 1) * 100) / lanes + '%',
                    zIndex: lanes - s.lane,
                  }}
                >
                  {s.end > s.start && <Ridge />}
                  {s.end - s.start >= 32 && lanes <= 3 && (
                    <span className="summit" aria-hidden="true">
                      {i + 1}
                    </span>
                  )}
                  {s.end === s.start && !hasFlag(s) && (
                    <span className="point" aria-hidden="true" />
                  )}
                </div>
              );
            })}
            {flags.map((s, i) => (
              <span
                key={s.id}
                aria-hidden="true"
                className="pennant"
                data-active={highlight === s.id}
                style={{
                  left: position(s.start),
                  zIndex: lanes + 1,
                  height: 90 + (i % 2) * 14 + '%',
                }}
              />
            ))}
            {isToday && (
              <div
                role="img"
                aria-label={'Current time ' + clockLabel(minute)}
                className="live-position"
                style={{ left: position(minute), zIndex: lanes + 2 }}
              >
                <span>Now {clockLabel(minute)}</span>
              </div>
            )}
          </div>
        </div>
        <div className="gazette">
          {empty && (
            <div className="clear-day" data-right={isToday && minute < (start + end) / 2}>
              <h2>Nothing scheduled</h2>
              <p>Room for a quiet study session.</p>
            </div>
          )}
          {stops.length > 0 && (
            <ol aria-label="Timed commitments">
              {stops.map((s, i) => (
                <li key={s.id}>
                  <button
                    type="button"
                    title="Highlight on Dayline"
                    aria-pressed={highlight === s.id}
                    onClick={() => setHighlight(highlight === s.id ? null : s.id)}
                  >
                    <span className="index-no">{String(i + 1).padStart(2, '0')}</span>
                    <span>
                      <small>{s.range}</small>
                      <strong>{s.title}</strong>
                      <small>
                        {s.kind}
                        {s.detail ? ' · ' + s.detail : ''}
                        {s.lane > 0 ? ' · Overlap' : ''}
                      </small>
                      {s.done ? (
                        <em>Completed</em>
                      ) : s.start <= cursor && s.end > cursor ? (
                        <em>In progress</em>
                      ) : s === next ? (
                        <em>Up next</em>
                      ) : s.kind === 'Deadline' && s.start <= cursor ? (
                        <em>Overdue</em>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          {untimed.map((s) => (
            <p key={s.id}>
              {s.kind} · {s.title} · No set time
            </p>
          ))}
        </div>
      </div>
      <div className="survey-foot">
        {flags.length > 0 && <span className="flag-key">Deadline or exam</span>}
        {completions.length > 0 && <span className="cut-key">Task completed</span>}
        {noClasses && (
          <span>
            No classes scheduled for {format(date, 'EEEE')}. {pause}
          </span>
        )}
        {gaps.length > 0 && (
          <details>
            <summary>Open intervals ({gaps.length})</summary>
            <ul>
              {gaps.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </details>
        )}
        <SafeLink to="/timetable">
          {noClasses ? 'Add a class in Timetable' : 'Manage classes'}
        </SafeLink>
      </div>
    </section>
  );
});
