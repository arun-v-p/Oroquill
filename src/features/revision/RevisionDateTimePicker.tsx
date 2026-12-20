import { useEffect, useRef, useMemo, useState } from 'react';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  parseISO,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { dayKey, isResolvableDayKey } from '../../lib/dates';
import { DayGrid, Pill } from '../../reference/Reference';

const PICKER_WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

export interface RevisionDateTimePickerProps {
  /** Prefix used to keep picker labels unique across forms. */
  labelPrefix: string;
  date: string;
  time: string;
  onChange: (next: { date: string; time: string }) => void;
}

/**
 * Compact custom date/time popover used by revision scheduling forms.
 * Day/time edits are drafted until OK commits them and closes the popover.
 */
export function RevisionDateTimePicker({
  labelPrefix,
  date,
  time,
  onChange,
}: RevisionDateTimePickerProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() =>
    startOfMonth(isResolvableDayKey(date) ? parseISO(date) : new Date()),
  );
  const [draftDate, setDraftDate] = useState(date);
  const [draftTime, setDraftTime] = useState(time);

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(viewMonth), { weekStartsOn: 1 });
    const end = endOfWeek(endOfMonth(viewMonth), { weekStartsOn: 1 });
    return eachDayOfInterval({ start, end });
  }, [viewMonth]);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('.rdt-day[tabindex="0"]')?.focus();
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const openPicker = () => {
    const base = isResolvableDayKey(date) ? parseISO(date) : new Date();
    setViewMonth(startOfMonth(base));
    setDraftDate(date);
    setDraftTime(time);
    setOpen(true);
  };

  const commit = () => {
    onChange({ date: draftDate, time: draftTime });
    close();
  };

  const clear = () => {
    setDraftDate('');
    setDraftTime('');
    onChange({ date: '', time: '' });
  };

  const selectToday = () => {
    const today = new Date();
    const key = dayKey(today);
    const nextTime = draftTime || time || '10:00';
    setViewMonth(startOfMonth(today));
    setDraftDate(key);
    setDraftTime(nextTime);
    onChange({ date: key, time: nextTime });
  };

  const displayValue =
    isResolvableDayKey(date) && time ? `${date} ${time}` : date || time || 'Pick date & time';

  return (
    <div className="rdt-field">
      <button
        type="button"
        ref={trigger}
        className="pill d s rdt-trigger"
        aria-label={`Open ${labelPrefix} picker`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openPicker())}
      >
        {displayValue}
      </button>
      {open && (
        // Escape belongs to this dialog even when a child field has focus.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <div
          ref={panel}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              event.preventDefault();
              close();
            }
          }}
          className="rdt-popover"
          role="dialog"
          aria-label={`${labelPrefix} date and time picker`}
        >
          <div className="rdt-head">
            <button
              type="button"
              className="ib"
              aria-label="Previous picker month"
              onClick={() => setViewMonth((current) => subMonths(current, 1))}
            >
              ‹
            </button>
            <b>{format(viewMonth, 'MMMM yyyy')}</b>
            <button
              type="button"
              className="ib"
              aria-label="Next picker month"
              onClick={() => setViewMonth((current) => addMonths(current, 1))}
            >
              ›
            </button>
          </div>
          <DayGrid
            className="rdt-grid"
            key={viewMonth.getTime()}
            initialIndex={days.findIndex(
              (day) => dayKey(day) === (draftDate || dayKey(new Date())),
            )}
            label="Picker days"
            headings={PICKER_WEEKDAYS.map((weekday) => (
              <span className="rdt-weekday" key={weekday} role="columnheader">
                {weekday}
              </span>
            ))}
          >
            {(focus) =>
              days.map((day, index) => {
                const key = dayKey(day);
                const selected =
                  isResolvableDayKey(draftDate) && isSameDay(day, parseISO(draftDate));
                return (
                  <div role="gridcell" key={key}>
                    <button
                      type="button"
                      {...focus(index)}
                      className={[
                        'rdt-day',
                        isSameMonth(day, viewMonth) ? '' : 'outside',
                        selected ? 'on' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      aria-label={`Select ${format(day, 'd MMMM yyyy')}`}
                      aria-pressed={selected}
                      onClick={() => setDraftDate(key)}
                    >
                      {format(day, 'd')}
                    </button>
                  </div>
                );
              })
            }
          </DayGrid>
          <label className="f rdt-time-field">
            Time
            <input
              type="time"
              aria-label={`${labelPrefix} picker time`}
              value={draftTime}
              onChange={(event) => setDraftTime(event.target.value)}
            />
          </label>
          <div className="rdt-actions">
            <Pill dark small onClick={clear}>
              Clear
            </Pill>
            <Pill dark small onClick={selectToday}>
              Today
            </Pill>
            <Pill small className="rdt-ok" onClick={commit}>
              OK
            </Pill>
          </div>
        </div>
      )}
    </div>
  );
}
