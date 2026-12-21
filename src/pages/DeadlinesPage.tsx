import '../features/planning/planning.css';
import '../features/planning/deadlines.css';
import { SearchTarget } from '../components/SearchPalette';
import { useInRouterContext, useSearchParams } from 'react-router-dom';
import { useNow } from '../hooks/useNow';
import { useRef, useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { useStore } from '../store/AppStore';
import { deadlineStatus, relativeDue, sortDeadlines } from '../lib/status';
import { fromMinutes, isResolvableDayKey, toMinutes } from '../lib/dates';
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

const PRIORITY_TOKENS: Record<string, Priority> = {
  high: 'high',
  p1: 'high',
  important: 'medium',
  med: 'medium',
  medium: 'medium',
  p2: 'medium',
  low: 'low',
  p3: 'low',
};

const WEEKDAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

function extractQuickAddTime(title: string): { title: string; dueTime: string } {
  const twelveHour = title.match(/\b(0?[1-9]|1[0-2])(?::([0-5]\d))?\s*(am|pm)\b/i);
  if (twelveHour) {
    const hour = (Number(twelveHour[1]) % 12) + (twelveHour[3]?.toLowerCase() === 'pm' ? 12 : 0);
    return {
      title: title.replace(twelveHour[0], ' '),
      dueTime: `${String(hour).padStart(2, '0')}:${twelveHour[2] ?? '00'}`,
    };
  }
  const twentyFourHour = title.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (twentyFourHour) {
    return {
      title: title.replace(twentyFourHour[0], ' '),
      dueTime: `${String(Number(twentyFourHour[1])).padStart(2, '0')}:${twentyFourHour[2]}`,
    };
  }
  return { title, dueTime: '' };
}

/** Minimal, honest quick-add: title + optional weekday/time + !priority. */
export function parseQuickAdd(
  text: string,
): { title: string; dueDate: string; dueTime: string; priority: Priority } | null {
  let title = text.trim();
  if (!title) return null;
  let priority: Priority = 'medium';
  let priorityFound = false;
  title = title.replace(/(^|\s)!([a-z0-9]+)\b/gi, (match, lead: string, token: string) => {
    const mapped = PRIORITY_TOKENS[token.toLowerCase()];
    if (!mapped) return match;
    if (!priorityFound) {
      priority = mapped;
      priorityFound = true;
    }
    return lead;
  });

  const date = new Date();
  const weekday = title.match(
    /\b(mon(?:day)?|tue(?:sday|s)?|wed(?:nesday)?|thu(?:rsday|rs)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/i,
  );
  if (weekday) {
    const target = WEEKDAY_NAMES.indexOf(
      weekday[1]!.toLowerCase().slice(0, 3) as (typeof WEEKDAY_NAMES)[number],
    );
    if (target >= 0) {
      let delta = (target - date.getDay() + 7) % 7;
      if (delta === 0) delta = 7;
      date.setDate(date.getDate() + delta);
    }
    title = title.replace(weekday[0], ' ');
  }

  const time = extractQuickAddTime(title);
  title = time.title;
  return {
    title: title.replace(/\s+/g, ' ').trim(),
    dueDate: format(date, 'yyyy-MM-dd'),
    dueTime: time.dueTime,
    priority,
  };
}

function FocusQuickAdd({ input }: { input: React.RefObject<HTMLInputElement | null> }) {
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (!params.has('compose')) return;
    input.current?.focus();
    const next = new URLSearchParams(params);
    next.delete('compose');
    setParams(next, { replace: true });
  }, [input, params, setParams]);
  return null;
}

export function DeadlinesPage() {
  const now = useNow();
  const routed = useInRouterContext();
  const quickInput = useRef<HTMLInputElement>(null);
  const { deadlines, newDeadline, toast } = useStore();
  const [quick, setQuick] = useState('');
  const [filter, setFilter] = useState<'All' | 'Overdue' | 'Today' | 'Upcoming'>('All');
  const [groupBy, setGroupBy] = useState('Due date');
  const titleInput = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [selected, setSelected] = useState<Deadline | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editDueTime, setEditDueTime] = useState('');
  const [editPriority, setEditPriority] = useState<Priority>('medium');
  const [quickError, setQuickError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const active = useMemo(
    () => sortDeadlines(deadlines.items.filter((deadline) => !deadline.completed)),
    [deadlines.items],
  );

  const bindEditor = (deadline: Deadline) => {
    setCollapsed(false);
    setSelected(deadline);
    setEditTitle(deadline.title);
    setEditDueDate(deadline.dueDate);
    setEditDueTime(deadline.dueTime ?? '');
    setEditPriority(deadline.priority ?? 'medium');
    setEditError(null);
  };

  const selectRow = (row: Row) => {
    if (!row.deadline) return;
    if (selected?.id === row.id) setCollapsed(false);
    else bindEditor(row.deadline);
    requestAnimationFrame(() => titleInput.current?.focus());
  };

  const groups: { heading: string; rows: Row[] }[] = useMemo(() => {
    const headings = new Map<string, Deadline[]>();
    for (const deadline of active) {
      const status = deadlineStatus(deadline, now);
      if (
        filter !== 'All' &&
        !(filter === 'Upcoming'
          ? status === 'tomorrow' || status === 'upcoming'
          : status === filter.toLowerCase())
      )
        continue;
      const priority = deadline.priority ?? 'medium';
      const heading =
        groupBy === 'Subject'
          ? deadline.subject?.trim() || 'Unassigned'
          : groupBy === 'Priority'
            ? priority[0]!.toUpperCase() + priority.slice(1) + ' priority'
            : status[0]!.toUpperCase() + status.slice(1);
      if (!headings.has(heading)) headings.set(heading, []);
      headings.get(heading)!.push(deadline);
    }
    const priorities = ['High priority', 'Medium priority', 'Low priority'];
    const rowFor = (deadline: Deadline): Row => ({
      id: deadline.id,
      title: deadline.title,
      meta: [
        deadline.subject,
        format(parseISO(deadline.dueDate), 'd MMM'),
        deadline.dueTime,
        !deadline.completed && relativeDue(deadline, now),
      ]
        .filter(Boolean)
        .join(' · '),
      chips: [
        {
          tone: PRIORITY_TONE[deadline.priority ?? 'medium'],
          label: `${deadline.priority ?? 'medium'} priority`,
        },
        {
          tone: deadlineStatus(deadline, now) === 'overdue' ? 'hp' : 'am',
          label: deadlineStatus(deadline, now),
        },
      ],
      deadline,
    });
    const grouped = [...headings]
      .sort(([a], [b]) =>
        groupBy === 'Subject'
          ? a.localeCompare(b)
          : groupBy === 'Priority'
            ? priorities.indexOf(a) - priorities.indexOf(b)
            : 0,
      )
      .map(([heading, deadlines]) => ({ heading, rows: deadlines.map(rowFor) }));
    if (filter === 'All') {
      const completed = sortDeadlines(deadlines.items.filter((deadline) => deadline.completed));
      if (completed.length) grouped.push({ heading: 'Completed', rows: completed.map(rowFor) });
    }
    return grouped;
  }, [active, deadlines.items, filter, groupBy, now]);

  useEffect(() => {
    const rows = groups.flatMap((group) => group.rows);
    if (selected && deadlines.items.some((d) => d.id === selected.id)) {
      const dirty =
        editTitle !== selected.title ||
        editDueDate !== selected.dueDate ||
        editDueTime !== (selected.dueTime ?? '') ||
        editPriority !== (selected.priority ?? 'medium');
      if (dirty || rows.some((row) => row.id === selected.id)) return;
    }
    const first = rows.find((row) => !row.deadline?.completed)?.deadline;
    if (first) bindEditor(first);
    else if (selected) setSelected(null);
  }, [groups, selected, deadlines.items, editTitle, editDueDate, editDueTime, editPriority]);

  const addQuick = () => {
    const parsed = parseQuickAdd(quick);
    if (!parsed || !parsed.title.trim()) {
      setQuickError('Deadline title is required.');
      return;
    }
    const item = newDeadline({ ...parsed, subject: '', description: '' });
    setFilter('All');
    deadlines.add(item);
    bindEditor(item);
    setQuick('');
    setQuickError(null);
    toast({ message: 'Deadline added', tone: 'success' });
  };

  const save = () => {
    // With no stored deadline the editor is an intentional UI placeholder;
    // saving it must not claim a selection failure.
    if (!selected) return;
    const title = editTitle.trim();
    if (!title) {
      setEditError('Deadline title is required.');
      return;
    }
    if (!isResolvableDayKey(editDueDate)) {
      setEditError('Pick a valid due date.');
      return;
    }
    const dueTimeInput = editDueTime.trim();
    const dueTimeMinutes = dueTimeInput ? toMinutes(dueTimeInput) : 0;
    if (dueTimeMinutes === null) {
      setEditError('Enter a valid due time (HH:mm).');
      return;
    }
    deadlines.update(selected.id, {
      title,
      dueDate: editDueDate,
      dueTime: dueTimeInput ? fromMinutes(dueTimeMinutes) : '',
      priority: editPriority,
    });
    setSelected(null);
    setEditError(null);
    toast({ message: 'Deadline saved', tone: 'success' });
  };

  const remove = (deadline = selected) => {
    if (!deadline) return;
    const removed = deadlines.remove(deadline.id);
    if (selected?.id === deadline.id) setSelected(null);
    if (removed)
      toast({
        message: `Deleted “${removed.item.title}”`,
        tone: 'danger',
        undoLabel: 'Undo',
        onUndo: () => deadlines.restore(removed.item, removed.index),
      });
  };

  return (
    <div className="plan-sheet plan-deadlines">
      {routed && <FocusQuickAdd input={quickInput} />}
      <SearchTarget
        reveal={({ id }) => {
          setFilter('All');
          const row = deadlines.items.find((d) => d.id === id);
          if (row) bindEditor(row);
        }}
      />
      <SectionNav items={PLAN_NAV} active="/deadlines" />
      <div className="plan-heading">
        <div>
          <div className="eb">
            {active.length} active deadline{active.length === 1 ? '' : 's'}
          </div>
          <h1>Deadlines</h1>
        </div>
        <span className="sp" />
        <Add label="New deadline" onClick={() => quickInput.current?.focus()} />
      </div>

      <div className="deadline-tools">
        <div className="quick-deadline">
          <input
            ref={quickInput}
            aria-label="Quick add"
            placeholder="Quick add: OS assignment fri 6pm !high"
            style={{ margin: 0 }}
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
        <label className="deadline-grouping">
          <span className="eb">Group by</span>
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
        </label>
      </div>

      <div className="deadline-desk">
        <Panel className="itinerary">
          <h2>Active deadlines</h2>
          {groups.length === 0 && (
            <p className="text-subtle py-1 text-sm">No deadlines in this view.</p>
          )}
          {groups.map((group) => (
            <div
              className="waypoint"
              key={group.rows[0]?.id}
              data-finished={group.rows[0]?.deadline?.completed}
            >
              <h3>{group.heading}</h3>
              {group.rows.map((row) => (
                <div
                  className="rw c"
                  data-current={selected?.id === row.id && !collapsed}
                  data-search-row={'deadline:' + row.id}
                  key={row.id}
                >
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

        {selected && (
          <aside className="deadline-editor">
            <SectionHead
              title="Edit deadline"
              action={
                <button
                  type="button"
                  aria-expanded={!collapsed}
                  aria-label={collapsed ? 'Expand deadline editor' : 'Close'}
                  onClick={() => setCollapsed(!collapsed)}
                >
                  {collapsed ? 'Expand' : <Icon name="close" />}
                </button>
              }
              style={{ marginBottom: 0 }}
            />
            <div hidden={collapsed}>
              <label className="f">
                Title
                <input
                  ref={titleInput}
                  value={editTitle}
                  onChange={(event) => {
                    setEditTitle(event.target.value);
                    if (editError) setEditError(null);
                  }}
                />
              </label>
              <label className="f">
                Due date
                <input
                  type="date"
                  value={editDueDate}
                  onChange={(event) => {
                    setEditDueDate(event.target.value);
                    if (editError) setEditError(null);
                  }}
                />
              </label>
              <label className="f">
                Due time
                <input
                  type="text"
                  placeholder="HH:mm (optional)"
                  value={editDueTime}
                  onChange={(event) => {
                    setEditDueTime(event.target.value);
                    if (editError) setEditError(null);
                  }}
                />
              </label>
              <label className="f">
                Priority
                <select
                  value={editPriority}
                  onChange={(event) => setEditPriority(event.target.value as Priority)}
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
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
              <p style={{ marginTop: 18 }}>
                <Pill onClick={save}>Save</Pill>{' '}
                <Pill dark onClick={() => remove()}>
                  Delete
                </Pill>
              </p>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
