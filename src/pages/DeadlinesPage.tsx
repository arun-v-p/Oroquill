import { useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { useStore } from '../store/AppStore';
import { deadlineStatus, relativeDue, sortDeadlines } from '../lib/status';
import { isResolvableDayKey } from '../lib/dates';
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
import type { Deadline, Priority } from '../types';

type Row = {
  id: string;
  title: string;
  meta: string;
  chips: { tone: Tone; label: string }[];
  deadline?: Deadline;
};

const PRIORITY_TONE: Record<Priority, Tone> = { low: 'lo', medium: 'im', high: 'hp' };

/** Minimal, honest quick-add: title + optional weekday/time + !priority. */
function parseQuickAdd(
  text: string,
): { title: string; dueDate: string; dueTime: string; priority: Priority } | null {
  let title = text.trim();
  if (!title) return null;
  let priority: Priority = 'medium';
  if (/\s!high\b/i.test(title)) {
    priority = 'high';
    title = title.replace(/\s!high\b/i, '');
  } else if (/\s!(important|medium)\b/i.test(title)) {
    priority = 'medium';
    title = title.replace(/\s!(important|medium)\b/i, '');
  } else if (/\s!low\b/i.test(title)) {
    priority = 'low';
    title = title.replace(/\s!low\b/i, '');
  }

  const date = new Date();
  const weekday = title.match(/\b(mon|tue|wed|thu|fri|sat|sun)(day)?\b/i);
  if (weekday) {
    const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const target = names.indexOf(weekday[1]?.toLowerCase().slice(0, 3) ?? '');
    if (target >= 0) {
      let delta = (target - date.getDay() + 7) % 7;
      if (delta === 0) delta = 7;
      date.setDate(date.getDate() + delta);
    }
    title = title.replace(weekday[0], '');
  }
  let dueTime = '';
  const time = title.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (time) {
    const hour = (Number(time[1]) % 12) + ((time[3] ?? '').toLowerCase() === 'pm' ? 12 : 0);
    dueTime = `${String(hour).padStart(2, '0')}:${time[2] ?? '00'}`;
    title = title.replace(time[0] ?? '', '');
  }
  return {
    title: title.replace(/\s+/g, ' ').trim(),
    dueDate: format(date, 'yyyy-MM-dd'),
    dueTime,
    priority,
  };
}

export function DeadlinesPage() {
  const { deadlines, newDeadline, toast } = useStore();
  const [quick, setQuick] = useState('');
  const [filter, setFilter] = useState<'All' | 'Overdue' | 'Today' | 'Upcoming'>('All');
  const [groupBy, setGroupBy] = useState('Due date');
  const [selected, setSelected] = useState<Deadline | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [quickError, setQuickError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const active = useMemo(
    () => sortDeadlines(deadlines.items.filter((deadline) => !deadline.completed)),
    [deadlines.items],
  );

  // Keep the editor bound to a real row whenever one exists. A stale selection
  // was the reason the editor could show a deadline while Save said none was
  // selected.
  useEffect(() => {
    if (active.length === 0) {
      setSelected(null);
      return;
    }
    if (!selected || !active.some((item) => item.id === selected.id)) {
      setSelected(active[0]!);
      setEditTitle(active[0]!.title);
    }
  }, [active, selected]);

  const selectRow = (row: Row) => {
    if (!row.deadline) return;
    setSelected(row.deadline);
    setEditTitle(row.deadline.title);
  };

  const groups: { heading: string; rows: Row[] }[] = useMemo(() => {
    const headings: Record<string, Deadline[]> = {
      Overdue: [],
      Today: [],
      Tomorrow: [],
      Upcoming: [],
    };
    active
      .filter((deadline) => {
        if (filter === 'All') return true;
        const status = deadlineStatus(deadline);
        if (filter === 'Upcoming') return status === 'tomorrow' || status === 'upcoming';
        return status === filter.toLowerCase();
      })
      .forEach((deadline) => {
        const status = deadlineStatus(deadline);
        const heading =
          status === 'overdue'
            ? 'Overdue'
            : status === 'today'
              ? 'Today'
              : status === 'tomorrow'
                ? 'Tomorrow'
                : 'Upcoming';
        headings[heading]!.push(deadline);
      });
    const rowFor = (deadline: Deadline): Row => ({
      id: deadline.id,
      title: deadline.title,
      meta: [
        deadline.subject,
        format(parseISO(deadline.dueDate), 'd MMM'),
        deadline.dueTime,
        relativeDue(deadline),
      ]
        .filter(Boolean)
        .join(' · '),
      chips: [
        { tone: PRIORITY_TONE[deadline.priority], label: `${deadline.priority} priority` },
        {
          tone: deadlineStatus(deadline) === 'overdue' ? 'hp' : 'am',
          label: deadlineStatus(deadline),
        },
      ],
      deadline,
    });
    const grouped = Object.entries(headings)
      .filter(([, deadlines]) => deadlines.length > 0)
      .map(([heading, deadlines]) => ({ heading, rows: deadlines.map(rowFor) }));
    if (filter === 'All') {
      const completed = sortDeadlines(deadlines.items.filter((deadline) => deadline.completed));
      if (completed.length) grouped.push({ heading: 'Completed', rows: completed.map(rowFor) });
    }
    return grouped;
  }, [active, deadlines.items, filter]);

  const addQuick = () => {
    const parsed = parseQuickAdd(quick);
    if (!parsed || !parsed.title.trim()) {
      setQuickError('Deadline title is required.');
      return;
    }
    const item = newDeadline({ ...parsed, subject: '', description: '' });
    deadlines.add(item);
    setSelected(item);
    setEditTitle(item.title);
    setQuick('');
    setQuickError(null);
    toast({ message: 'Deadline added', tone: 'success' });
  };

  const save = () => {
    // With no stored deadline the editor is an intentional UI placeholder;
    // saving it must not claim a selection failure.
    if (!selected) return;
    if (!editTitle.trim()) {
      setEditError('Deadline title is required.');
      return;
    }
    if (!isResolvableDayKey(selected.dueDate)) {
      setEditError('Pick a valid due date.');
      return;
    }
    deadlines.update(selected.id, { title: editTitle.trim() });
    setSelected(null);
    setEditError(null);
    toast({ message: 'Deadline saved', tone: 'success' });
  };

  const remove = (deadline = selected) => {
    if (!deadline) return;
    const removed = deadlines.remove(deadline.id);
    setSelected(null);
    if (removed)
      toast({
        message: `Deleted “${removed.item.title}”`,
        tone: 'danger',
        undoLabel: 'Undo',
        onUndo: () => deadlines.restore(removed.item, removed.index),
      });
  };

  return (
    <>
      <SectionNav items={PLAN_NAV} active="/deadlines" />
      <div className="wh">
        <div>
          <div className="eb">
            {active.length} active deadline{active.length === 1 ? '' : 's'}
          </div>
          <h2 className="t">Deadlines</h2>
        </div>
        <span className="sp" />
        <Add
          label="New deadline"
          onClick={() => toast({ message: 'Use the quick-add field below.', tone: 'info' })}
        />
      </div>

      <div className="dr">
        <div style={{ flex: 1, maxWidth: 520 }}>
          <input
            aria-label="Quick add"
            placeholder="Quick add: OS assignment fri 6pm !high"
            style={{ margin: 0, borderRadius: 999 }}
            value={quick}
            onChange={(event) => {
              setQuick(event.target.value);
              setQuickError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addQuick();
              }
            }}
          />
          {quickError && (
            <p role="alert" style={{ margin: '6px 0 0', color: 'var(--sd-danger)' }}>
              {quickError}
            </p>
          )}
        </div>
        <Segmented
          options={['All', 'Overdue', 'Today', 'Upcoming'] as const}
          value={filter}
          onChange={setFilter}
          label="Deadline filter"
        />
        <span className="sp" />
        <span className="eb">Group by</span>
        <div style={{ width: 150 }}>
          <select
            aria-label="Group by"
            style={{ margin: 0 }}
            value={groupBy}
            onChange={(event) => setGroupBy(event.target.value)}
          >
            <option>Due date</option>
            <option>Subject</option>
            <option>Priority</option>
          </select>
        </div>
      </div>

      <div className="cols a21" style={{ marginTop: 0 }}>
        <Panel style={{ margin: 0 }}>
          <h3>Active deadlines</h3>
          {groups.length === 0 && (
            <p className="text-subtle py-1 text-sm">No deadlines in this view.</p>
          )}
          {groups.map((group) => (
            <div key={group.heading}>
              <h3 style={group.heading !== groups[0]?.heading ? { marginTop: 20 } : undefined}>
                {group.heading}
              </h3>
              {group.rows.map((row) => (
                <div className="rw c" key={row.id}>
                  <input
                    type="checkbox"
                    checked={row.deadline?.completed ?? false}
                    aria-label={`${row.deadline?.completed ? 'Reopen' : 'Mark'} “${row.title}” as ${row.deadline?.completed ? 'open' : 'done'}`}
                    onChange={(event) =>
                      row.deadline &&
                      deadlines.update(row.deadline.id, { completed: event.target.checked })
                    }
                  />
                  <button
                    type="button"
                    className="g1 row-edit"
                    onClick={() => selectRow(row)}
                    aria-label={`Edit ${row.title}`}
                  >
                    {row.title} <span className="eb">{row.meta}</span>
                  </button>
                  {row.chips.map((chip, index) => (
                    <Chip key={`${chip.label}-${index}`} tone={chip.tone}>
                      {chip.label}
                    </Chip>
                  ))}
                  {row.deadline && (
                    <Pill
                      dark
                      small
                      onClick={() =>
                        deadlines.update(row.deadline!.id, { completed: !row.deadline!.completed })
                      }
                    >
                      {row.deadline.completed ? 'Reopen' : 'Complete'}
                    </Pill>
                  )}
                  {row.deadline && (
                    <IB label={`Delete ${row.title}`} onClick={() => remove(row.deadline)}>
                      <Icon name="close" />
                    </IB>
                  )}
                </div>
              ))}
            </div>
          ))}
        </Panel>

        <aside className="dw">
          <SectionHead
            title="Edit deadline"
            action={
              <a href="#close" aria-label="Close" style={{ marginLeft: 'auto' }}>
                <Icon name="close" />
              </a>
            }
            style={{ marginBottom: 0 }}
          />
          {!selected ? (
            <p className="text-subtle py-1 text-sm">Select a deadline to edit.</p>
          ) : (
            <>
              <label className="f">
                Title
                <input value={editTitle} onChange={(event) => setEditTitle(event.target.value)} />
              </label>
              <p className="eb" style={{ marginTop: 12 }}>
                {selected.subject} · {format(parseISO(selected.dueDate), 'd MMM')}
                {selected.dueTime ? ` · ${selected.dueTime}` : ''} · {selected.priority} priority
              </p>
              {editError && (
                <p role="alert" style={{ color: 'var(--sd-danger)' }}>
                  {editError}
                </p>
              )}
            </>
          )}
          <p style={{ marginTop: 18 }}>
            <Pill onClick={save} disabled={!selected}>
              Save
            </Pill>{' '}
            <Pill dark onClick={() => remove()} disabled={!selected}>
              Delete
            </Pill>
          </p>
        </aside>
      </div>
    </>
  );
}
