import { SearchTarget } from '../components/SearchPalette';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { format } from 'date-fns';
import { useStore } from '../store/AppStore';
import { useNow } from '../hooks/useNow';
import { dayKey, isResolvableDayKey, isValidDayKey, toMinutes } from '../lib/dates';
import { createId } from '../lib/id';
import { deadlineStatus, sortDeadlines } from '../lib/status';
import { selectActiveDeadlines } from '../store/selectors';
import { classPause } from '../features/calendar/coverage';
import { layoutWeek, entriesForDay, nowMinutes, nowLinePx } from '../features/timetable/layout';
import {
  completedSubtasks,
  isValidMinutes,
  MAX_TASK_MINUTES,
  normalizeTask,
  taskCompletionPatch,
  taskWorkloadLabel,
} from '../features/tasks/workload';
import {
  Add,
  Chip,
  IB,
  Icon,
  Panel,
  Pill,
  SafeLink as Link,
  SectionHead,
} from '../reference/Reference';
import type { ResolvedTheme } from '../hooks/useTheme';
import type { Task, TaskSubtask } from '../types';

const GOAL_RING_RADIUS = 15;
const GOAL_RING_CIRCUMFERENCE = 2 * Math.PI * GOAL_RING_RADIUS;

/**
 * The shell only renders this page after the account profile is ready, and
 * collections are read synchronously from validated local storage. An empty
 * array therefore means "no records", not "still loading".
 */
export function TodayPage({ theme: _theme }: { theme: ResolvedTheme }) {
  const now = useNow(60_000);
  const { tasks, deadlines, timetable, newTask, toast, settings, calendarEvents } = useStore();
  const [dayOffset, setDayOffset] = useState(0);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [addDetailsOpen, setAddDetailsOpen] = useState(false);
  const [addDueDate, setAddDueDate] = useState(() => dayKey(new Date()));
  const [addEstimated, setAddEstimated] = useState('');
  const [addSubtasks, setAddSubtasks] = useState<TaskSubtask[]>([]);
  const [addSubtaskDraft, setAddSubtaskDraft] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<Task | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editEstimated, setEditEstimated] = useState('');
  const [editActual, setEditActual] = useState('');
  const [editSubtasks, setEditSubtasks] = useState<TaskSubtask[]>([]);
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const normalizedTasks = useMemo(() => tasks.items.map(normalizeTask), [tasks.items]);

  useEffect(() => {
    if (!editing) return;
    const current = normalizedTasks.find((task) => task.id === editing.id);
    if (!current || current.completed) {
      setEditing(null);
      setEditError(null);
      return;
    }
    // Keep the draft intact while a linked session updates the stored total.
    if (current.actualFocusMinutes !== editing.actualFocusMinutes) {
      setEditActual((value) =>
        value === String(editing.actualFocusMinutes ?? '')
          ? String(current.actualFocusMinutes ?? '')
          : value,
      );
    }
  }, [normalizedTasks, editing]);

  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setEditing(null);
        setEditError(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [editing]);

  const today = useMemo(() => {
    const date = new Date(now);
    date.setDate(date.getDate() + dayOffset);
    return date;
  }, [now, dayOffset]);
  const todayKey = dayKey(today);
  const realTodayKey = dayKey(now);
  const isViewingToday = dayOffset === 0;

  const openTasks = useMemo(
    () =>
      normalizedTasks
        .filter((task) => !task.completed)
        .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '')),
    [normalizedTasks],
  );
  const completedTasks = useMemo(
    () => normalizedTasks.filter((task) => task.completed),
    [normalizedTasks],
  );
  const completedToday = completedTasks.filter((task) => {
    if (!task.completedAt) return false;
    const completedAt = new Date(task.completedAt);
    return !Number.isNaN(completedAt.getTime()) && dayKey(completedAt) === todayKey;
  }).length;
  const dailyOpen = openTasks.filter(
    (task) => task.dueDate === todayKey || (!task.dueDate && isViewingToday),
  );
  const total = dailyOpen.length + completedToday;
  const percent = total === 0 ? 0 : Math.round((completedToday / total) * 100);
  const allGoalsDone = total > 0 && completedToday === total;
  const goalRingOffset = GOAL_RING_CIRCUMFERENCE * (1 - (total === 0 ? 0 : completedToday / total));
  const focusMinutes = normalizedTasks.reduce(
    (sum, task) => sum + (task.actualFocusMinutes ?? 0),
    0,
  );
  const focusLabel =
    focusMinutes >= 60
      ? `${Math.floor(focusMinutes / 60)}h ${focusMinutes % 60}m`
      : `${focusMinutes}m`;

  const activeDeadlines = useMemo(
    () => sortDeadlines(selectActiveDeadlines(deadlines.items)).slice(0, 5),
    [deadlines.items],
  );
  const pause = classPause(
    today,
    settings.calendarBreaks,
    calendarEvents.items,
    settings.secondFourthSaturdayOff,
  );
  const {
    entries: classes,
    startHour,
    endHour,
  } = useMemo(
    () =>
      layoutWeek(pause ? [] : entriesForDay(timetable.items, today.getDay()), 0, {
        minStart: 8,
        maxEnd: 20,
      }),
    [pause, timetable.items, today],
  );
  const hours = endHour - startHour;
  const marker = isViewingToday
    ? nowLinePx(startHour, endHour, 100 / hours, nowMinutes(now))
    : null;
  const currentMinutes = nowMinutes(now);
  const nextClass = useMemo(() => {
    if (!isViewingToday) return todayKey > realTodayKey ? (classes[0] ?? null) : null;
    return (
      classes.find((entry) => {
        const cutoff = toMinutes(entry.endTime) ?? toMinutes(entry.startTime);
        return cutoff == null || cutoff > currentMinutes;
      }) ?? null
    );
  }, [classes, isViewingToday, currentMinutes, todayKey, realTodayKey]);
  const inClass =
    nextClass && isViewingToday && currentMinutes >= (toMinutes(nextClass.startTime) ?? 1440);
  const laneHeight = Math.max(156, ...classes.map((entry) => entry.lanes * 52));

  const resetAddForm = (defaultDueDate = todayKey) => {
    setDraft('');
    setAddDetailsOpen(false);
    setAddDueDate(defaultDueDate);
    setAddEstimated('');
    setAddSubtasks([]);
    setAddSubtaskDraft('');
    setAddError(null);
  };

  const addInitialSubtask = () => {
    const title = addSubtaskDraft.trim();
    if (!title) {
      setAddError('Subtask title is required.');
      return;
    }
    setAddSubtasks((items) => [...items, { id: createId(), title, completed: false }]);
    setAddSubtaskDraft('');
    setAddError(null);
  };

  const add = () => {
    const title = draft.trim();
    if (!title) {
      setAddError('Task title is required.');
      return;
    }
    const trimmedDueDate = addDueDate.trim();
    if (trimmedDueDate && !isResolvableDayKey(trimmedDueDate)) {
      setAddError('Pick a valid due date.');
      return;
    }
    const estimateRaw = addEstimated.trim();
    const estimateValue = estimateRaw === '' ? 0 : Number(estimateRaw);
    if (!isValidMinutes(estimateValue)) {
      setAddError(
        `Estimated effort must be a whole number from 0 to ${MAX_TASK_MINUTES.toLocaleString()} minutes.`,
      );
      return;
    }
    if (addSubtasks.some((subtask) => !subtask.title.trim())) {
      setAddError('Subtask titles cannot be empty.');
      return;
    }
    const created = newTask(title, trimmedDueDate || undefined);
    tasks.add({
      ...created,
      estimatedMinutes: estimateValue,
      subtasks: addSubtasks.map((subtask) => ({ ...subtask, title: subtask.title.trim() })),
    });
    resetAddForm(todayKey);
    setAdding(false);
    toast({ message: 'Task added', tone: 'success' });
  };

  const toggleExpandedTask = (taskId: string) => {
    setExpandedTaskIds((current) => ({ ...current, [taskId]: !current[taskId] }));
  };

  const toggleInlineSubtask = (task: Task, subtaskId: string, completed: boolean) => {
    tasks.update(task.id, {
      subtasks: (task.subtasks ?? []).map((item) =>
        item.id === subtaskId ? { ...item, completed } : item,
      ),
    });
  };

  const openEdit = (task: Task) => {
    if (task.completed) return;
    setEditing(task);
    setEditTitle(task.title);
    setEditDueDate(task.dueDate ?? '');
    setEditEstimated(task.estimatedMinutes ? String(task.estimatedMinutes) : '');
    setEditActual(task.actualFocusMinutes != null ? String(task.actualFocusMinutes) : '');
    setEditSubtasks(task.subtasks ?? []);
    setSubtaskDraft('');
    setEditError(null);
  };

  const closeEdit = () => {
    setEditing(null);
    setEditError(null);
  };

  const addSubtask = () => {
    const title = subtaskDraft.trim();
    if (!title) {
      setEditError('Subtask title is required.');
      return;
    }
    setEditSubtasks((items) => [...items, { id: createId(), title, completed: false }]);
    setSubtaskDraft('');
    setEditError(null);
  };

  const saveEdit = () => {
    if (!editing) return;
    const trimmedTitle = editTitle.trim();
    if (!trimmedTitle) {
      setEditError('Task title is required.');
      return;
    }
    const trimmedDueDate = editDueDate.trim();
    if (trimmedDueDate && !isResolvableDayKey(trimmedDueDate)) {
      setEditError('Pick a valid due date.');
      return;
    }
    const estimateRaw = editEstimated.trim();
    const estimateValue = estimateRaw === '' ? 0 : Number(estimateRaw);
    if (!isValidMinutes(estimateValue)) {
      setEditError(
        `Estimated effort must be a whole number from 0 to ${MAX_TASK_MINUTES.toLocaleString()} minutes.`,
      );
      return;
    }
    const actualRaw = editActual.trim();
    const actualValue = actualRaw === '' ? undefined : Number(actualRaw);
    if (actualValue !== undefined && !isValidMinutes(actualValue)) {
      setEditError(
        `Recorded focus time must be a whole number from 0 to ${MAX_TASK_MINUTES.toLocaleString()} minutes.`,
      );
      return;
    }
    if (editSubtasks.some((subtask) => !subtask.title.trim())) {
      setEditError('Subtask titles cannot be empty.');
      return;
    }
    const current = normalizedTasks.find((task) => task.id === editing.id);
    if (!current) {
      setEditError('This task no longer exists.');
      return;
    }
    if (current.completed) {
      closeEdit();
      return;
    }
    if (
      current.actualFocusMinutes !== editing.actualFocusMinutes &&
      actualValue !== current.actualFocusMinutes
    ) {
      setEditError(
        'Recorded focus changed to ' +
          (current.actualFocusMinutes ?? 0) +
          ' minutes. Review the new total before saving again.',
      );
      setEditing({ ...editing, actualFocusMinutes: current.actualFocusMinutes });
      return;
    }
    tasks.update(editing.id, {
      title: trimmedTitle === editing.title ? current.title : trimmedTitle,
      dueDate:
        trimmedDueDate === (editing.dueDate ?? '') ? current.dueDate : trimmedDueDate || undefined,
      estimatedMinutes:
        estimateValue === editing.estimatedMinutes ? current.estimatedMinutes : estimateValue,
      actualFocusMinutes: actualValue,
      subtasks:
        JSON.stringify(editSubtasks) === JSON.stringify(editing.subtasks)
          ? current.subtasks
          : editSubtasks.map((subtask) => ({ ...subtask, title: subtask.title.trim() })),
    });
    closeEdit();
    toast({ message: 'Task updated', tone: 'success' });
  };

  const removeTask = (task: Task) => {
    const removed = tasks.remove(task.id);
    if (editing?.id === task.id) closeEdit();
    if (!removed) return;
    toast({
      message: `Deleted “${removed.item.title}”`,
      tone: 'danger',
      undoLabel: 'Undo',
      onUndo: () => tasks.restore(removed.item, removed.index),
    });
  };

  return (
    <>
      <SearchTarget
        reveal={({ id, kind }) => {
          if (kind === 'task') setExpandedTaskIds((prev) => ({ ...prev, [id]: true }));
        }}
      />
      <div className="hero">
        <div>
          <div className="eb">Your daily plan</div>
          <h1>Stay on Track Today</h1>
        </div>
        <span className="vr" />
        <div className="note">
          <span
            className={[
              'ic',
              'today-ring',
              total === 0 ? 'is-idle' : '',
              allGoalsDone ? 'is-complete' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-progress={percent}
            aria-hidden="true"
          >
            <svg className="today-ring-svg" viewBox="0 0 44 44" focusable="false">
              <circle className="today-ring-track" cx="22" cy="22" r={GOAL_RING_RADIUS} />
              <circle
                className="today-ring-progress"
                cx="22"
                cy="22"
                r={GOAL_RING_RADIUS}
                strokeDasharray={GOAL_RING_CIRCUMFERENCE}
                strokeDashoffset={goalRingOffset}
                transform="rotate(-90 22 22)"
              />
              {allGoalsDone && (
                <path className="today-ring-check" d="M14 22.5l5 5 11-12" pathLength={100} />
              )}
            </svg>
          </span>
          <div>
            {allGoalsDone ? (
              <>
                <b>
                  {isViewingToday ? 'All done for today' : `All done for ${format(today, 'd MMM')}`}
                </b>
                <span>
                  {completedToday} task{completedToday === 1 ? '' : 's'} completed{' '}
                  {isViewingToday ? 'today' : `on ${format(today, 'd MMM')}`}
                </span>
              </>
            ) : (
              <>
                <b>
                  {isViewingToday ? 'Your Daily Goals' : `Goals for ${format(today, 'EEE, d MMM')}`}
                </b>
                <span>
                  {total === 0
                    ? 'Add a task to start your day.'
                    : `${completedToday} of ${total} tasks completed`}
                </span>
              </>
            )}
          </div>
        </div>
        <span className="sp" />
        <Add
          label="Task"
          onClick={() => {
            if (adding) {
              setAdding(false);
              resetAddForm(todayKey);
            } else {
              resetAddForm(todayKey);
              setAdding(true);
            }
          }}
        />
        <Add label="Note" to="/notes?compose=1" />
        <Add label="Deadline" to="/deadlines?compose=1" />
        <Link className="pill" to="/timer">
          Start focus
        </Link>
      </div>

      {adding && (
        <div style={{ marginBottom: 18 }}>
          <div className="dr" style={{ marginBottom: addDetailsOpen ? 10 : 0 }}>
            <div style={{ flex: 1, maxWidth: 520 }}>
              <input
                aria-label="New task"
                placeholder="Add a task and press Enter"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (addError) setAddError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    add();
                  }
                }}
              />
            </div>
            <Pill onClick={add}>Add task</Pill>
            <Pill
              dark
              small
              aria-expanded={addDetailsOpen}
              onClick={() => setAddDetailsOpen((open) => !open)}
            >
              {addDetailsOpen ? 'Hide details' : 'Details'}
            </Pill>
            {!addDetailsOpen && addError && (
              <p role="alert" style={{ width: '100%', color: 'var(--sd-danger)', margin: 0 }}>
                {addError}
              </p>
            )}
          </div>
          {addDetailsOpen && (
            <div className="dw" style={{ marginTop: 10 }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 12,
                }}
              >
                <label className="f" style={{ marginTop: 0 }}>
                  Due date
                  <input
                    type="date"
                    aria-label="New task due date"
                    value={addDueDate}
                    onChange={(event) => {
                      setAddDueDate(event.target.value);
                      if (addError) setAddError(null);
                    }}
                  />
                </label>
                <label className="f" style={{ marginTop: 0 }}>
                  Estimated effort (minutes)
                  <input
                    type="number"
                    min="0"
                    max={MAX_TASK_MINUTES}
                    step="1"
                    inputMode="numeric"
                    aria-label="New task estimated effort (minutes)"
                    value={addEstimated}
                    onChange={(event) => {
                      setAddEstimated(event.target.value);
                      if (addError) setAddError(null);
                    }}
                  />
                </label>
              </div>
              <div style={{ marginTop: 14 }}>
                <span className="eb">Initial subtasks</span>
                <div className="dr" style={{ marginTop: 6, marginBottom: 8 }}>
                  <div style={{ flex: 1 }}>
                    <input
                      aria-label="New task initial subtask"
                      placeholder="Add a subtask"
                      value={addSubtaskDraft}
                      onChange={(event) => {
                        setAddSubtaskDraft(event.target.value);
                        if (addError) setAddError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          addInitialSubtask();
                        }
                      }}
                      style={{ marginTop: 0 }}
                    />
                  </div>
                  <Pill dark small onClick={addInitialSubtask}>
                    Add initial subtask
                  </Pill>
                </div>
                {addSubtasks.map((subtask) => (
                  <div className="rw c" key={subtask.id}>
                    <span className="g1">{subtask.title}</span>
                    <IB
                      label={`Remove initial subtask “${subtask.title}”`}
                      onClick={() =>
                        setAddSubtasks((items) => items.filter((item) => item.id !== subtask.id))
                      }
                    >
                      <Icon name="close" />
                    </IB>
                  </div>
                ))}
              </div>
              {addError && (
                <p role="alert" style={{ marginTop: 10, color: 'var(--sd-danger)' }}>
                  {addError}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <div className="dr">
        <div className="dc">
          {format(today, 'd')}
          <small>{format(today, 'MMM')}</small>
        </div>
        <span className="eb">
          {isViewingToday ? 'Your Daily Goals' : format(today, 'EEEE, d MMM')}
        </span>
        <b style={{ fontWeight: 500 }}>
          {completedToday}/{total} completed
        </b>
        <span className="sp" />
        {!isViewingToday && (
          <Pill dark small onClick={() => setDayOffset(0)}>
            Today
          </Pill>
        )}
        <IB label="Previous" onClick={() => setDayOffset((offset) => offset - 1)}>
          <Icon name="left" />
        </IB>
        <IB label="Next" onClick={() => setDayOffset((offset) => offset + 1)}>
          <Icon name="right" />
        </IB>
      </div>

      <Panel style={{ marginTop: 0 }}>
        <SectionHead
          title={isViewingToday ? 'Today’s Schedule' : `${format(today, 'EEEE')}’s Schedule`}
          meta={`| ${classes.length} items`}
          action={
            <Link
              to="/timetable"
              style={{ marginLeft: 'auto', color: 'var(--sd-fg)', fontSize: 12 }}
            >
              Manage classes
            </Link>
          }
        />
        <div style={{ overflowX: 'auto' }}>
          <div style={{ minWidth: hours * 54 }}>
            <div className="ax" aria-hidden="true" style={{ position: 'relative', height: 18 }}>
              {Array.from({ length: hours + 1 }, (_, index) => {
                const hour = (startHour + index) % 24;
                return (
                  <span
                    key={index}
                    style={{
                      position: 'absolute',
                      left: `${(index * 100) / hours}%`,
                      transform:
                        index === 0
                          ? 'none'
                          : index === hours
                            ? 'translateX(-100%)'
                            : 'translateX(-50%)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {hour % 12 || 12} {hour < 12 ? 'AM' : 'PM'}
                  </span>
                );
              })}
            </div>
            {classes.length === 0 ? (
              <p className="text-subtle py-1 text-sm">
                No classes scheduled for {format(today, 'EEEE')}. {pause && <span>{pause} · </span>}
                <Link
                  to="/timetable"
                  style={{ color: 'var(--sd-fg)', textDecoration: 'underline' }}
                >
                  Add a class in Timetable
                </Link>
              </p>
            ) : (
              <div
                className="lane"
                style={{ '--h': `${laneHeight}px`, '--s': `${100 / hours}%` } as CSSProperties}
              >
                {marker !== null && (
                  <div
                    role="img"
                    aria-label={`Current time ${format(now, 'HH:mm')}`}
                    style={{
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      left: `${marker}%`,
                      borderLeft: '2px solid var(--sd-danger)',
                      zIndex: 1,
                      pointerEvents: 'none',
                    }}
                  />
                )}
                {classes.map((entry) => {
                  const duration = toMinutes(entry.endTime)! - toMinutes(entry.startTime)!;
                  const label = `${entry.subject} · ${entry.startTime}–${entry.endTime}`;
                  return (
                    <div
                      key={entry.id}
                      className="tk"
                      role="img"
                      title={label}
                      aria-label={label}
                      style={{
                        left: `${(entry.topMin / (hours * 60)) * 100}%`,
                        width: `${(duration / (hours * 60)) * 100}%`,
                        top: `${entry.lane * 52}px`,
                        minWidth: 0,
                        boxSizing: 'border-box',
                        paddingInline: duration < hours * 12 ? 3 : undefined,
                      }}
                    >
                      {duration >= hours * 12 && <Icon name="book" />}
                      <span className="tk-label">{entry.subject}</span>
                      {duration >= hours * 16 && <Chip tone="lo">Class</Chip>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </Panel>

      <div className="g3" style={{ marginTop: 16, gridTemplateColumns: '1fr 1fr 1fr' }}>
        <section className="gl m1">
          <div className="ct">Deep Work Time</div>
          <small className="eb">All-time task focus</small>
          <Link
            className="pb"
            to="/timer"
            aria-label="Open focus timer"
            title="Open focus timer"
            style={{ color: 'var(--sd-fg)', textDecoration: 'none' }}
          >
            <Icon name="clock" />
          </Link>
          <div className="val">{focusLabel}</div>
        </section>
        <section className="gl m2">
          <div className="ct">Study Progress</div>
          <div className="val">{percent}%</div>
          <span className="nt">
            {completedToday} of {total} tasks
          </span>
        </section>
        <section className="gl m4">
          <div className="ct">{inClass ? 'In class' : 'Next up'}</div>
          <div style={{ fontSize: 22, marginTop: 16 }}>
            {nextClass?.subject ?? 'Nothing scheduled'}
          </div>
          <div className="eb" style={{ marginTop: 4 }}>
            {nextClass
              ? `${nextClass.startTime}${nextClass.room ? ` · ${nextClass.room}` : ''}`
              : 'Your next class will appear here'}
          </div>
          <div className="val" style={{ fontSize: 30 }}>
            {inClass ? 'In progress' : nextClass ? 'Up next' : '—'}
          </div>
        </section>
      </div>

      <div className="cols a11">
        <Panel>
          <h3>Priority tasks</h3>
          {editing && (
            <aside
              className="dw"
              role="dialog"
              aria-label="Edit task"
              style={{ marginTop: 12, marginBottom: 14 }}
            >
              <SectionHead
                title="Edit task"
                action={
                  <IB label="Close task editor" onClick={closeEdit} style={{ marginLeft: 'auto' }}>
                    <Icon name="close" />
                  </IB>
                }
                style={{ marginBottom: 10 }}
              />
              <label className="f" style={{ marginTop: 0 }}>
                Task title
                <input
                  aria-label="Task title"
                  value={editTitle}
                  onChange={(event) => {
                    setEditTitle(event.target.value);
                    if (editError) setEditError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      saveEdit();
                    }
                  }}
                />
              </label>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                  gap: 12,
                }}
              >
                <label className="f">
                  Due date
                  <input
                    type="date"
                    aria-label="Due date"
                    value={editDueDate}
                    onChange={(event) => {
                      setEditDueDate(event.target.value);
                      if (editError) setEditError(null);
                    }}
                  />
                </label>
                <label className="f">
                  Estimated effort (minutes)
                  <input
                    type="number"
                    min="0"
                    max={MAX_TASK_MINUTES}
                    step="1"
                    inputMode="numeric"
                    aria-label="Estimated effort (minutes)"
                    value={editEstimated}
                    onChange={(event) => {
                      setEditEstimated(event.target.value);
                      if (editError) setEditError(null);
                    }}
                  />
                </label>
                <label className="f">
                  Recorded focus time (minutes)
                  <input
                    type="number"
                    min="0"
                    max={MAX_TASK_MINUTES}
                    step="1"
                    inputMode="numeric"
                    aria-label="Recorded focus time (minutes)"
                    value={editActual}
                    onChange={(event) => {
                      setEditActual(event.target.value);
                      if (editError) setEditError(null);
                    }}
                  />
                </label>
              </div>
              <div style={{ marginTop: 14 }}>
                <span className="eb">Subtasks</span>
                <div className="dr" style={{ marginTop: 6, marginBottom: 8 }}>
                  <div style={{ flex: 1 }}>
                    <input
                      aria-label="New subtask"
                      placeholder="Add a subtask"
                      value={subtaskDraft}
                      onChange={(event) => {
                        setSubtaskDraft(event.target.value);
                        if (editError) setEditError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          addSubtask();
                        }
                      }}
                      style={{ marginTop: 0 }}
                    />
                  </div>
                  <Pill dark small onClick={addSubtask}>
                    Add subtask
                  </Pill>
                </div>
                {editSubtasks.map((subtask) => (
                  <div className="rw c" key={subtask.id}>
                    <input
                      type="checkbox"
                      checked={subtask.completed === true}
                      aria-label={`Mark subtask “${subtask.title}” as ${subtask.completed ? 'incomplete' : 'complete'}`}
                      onChange={(event) =>
                        setEditSubtasks((items) =>
                          items.map((item) =>
                            item.id === subtask.id
                              ? { ...item, completed: event.target.checked }
                              : item,
                          ),
                        )
                      }
                    />
                    <input
                      aria-label="Subtask title"
                      value={subtask.title}
                      onChange={(event) => {
                        const value = event.target.value;
                        setEditSubtasks((items) =>
                          items.map((item) =>
                            item.id === subtask.id ? { ...item, title: value } : item,
                          ),
                        );
                        if (editError) setEditError(null);
                      }}
                      style={{ marginTop: 0, height: 34 }}
                    />
                    <IB
                      label={`Remove subtask “${subtask.title}”`}
                      onClick={() =>
                        setEditSubtasks((items) => items.filter((item) => item.id !== subtask.id))
                      }
                    >
                      <Icon name="close" />
                    </IB>
                  </div>
                ))}
              </div>
              {editError && (
                <p role="alert" style={{ marginTop: 10, color: 'var(--sd-danger)' }}>
                  {editError}
                </p>
              )}
              <p style={{ marginTop: 14 }}>
                <Pill onClick={saveEdit}>Save changes</Pill>{' '}
                <Pill dark onClick={closeEdit}>
                  Cancel
                </Pill>
              </p>
            </aside>
          )}
          {openTasks.length === 0 ? (
            <p className="text-subtle py-1 text-sm">No open tasks.</p>
          ) : (
            openTasks.map((task) => {
              const subtasks = task.subtasks ?? [];
              const isExpanded = Boolean(expandedTaskIds[task.id]);
              const workload =
                task.estimatedMinutes > 0 ||
                (task.actualFocusMinutes ?? 0) > 0 ||
                subtasks.length > 0
                  ? taskWorkloadLabel(task)
                  : 'No estimate';
              return (
                <div data-search-row={'task:' + task.id} key={task.id}>
                  <div className="rw">
                    <input
                      type="checkbox"
                      aria-label={`Mark “${task.title}” as done`}
                      onChange={() => {
                        tasks.update(task.id, taskCompletionPatch(task, true));
                        toast({ message: 'Task completed', tone: 'success' });
                      }}
                    />
                    <span className="g1">
                      {task.title}
                      <small>{workload}</small>
                    </span>
                    {subtasks.length > 0 && (
                      <button
                        type="button"
                        className="pill d s"
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Hide' : 'Show'} subtasks for “${task.title}”`}
                        onClick={() => toggleExpandedTask(task.id)}
                      >
                        {completedSubtasks(subtasks)}/{subtasks.length} subtasks
                      </button>
                    )}
                    <Chip
                      tone={
                        isValidDayKey(task.dueDate) && task.dueDate < realTodayKey
                          ? 'hp'
                          : task.dueDate === realTodayKey
                            ? 'am'
                            : 'lo'
                      }
                    >
                      {isValidDayKey(task.dueDate) && task.dueDate < realTodayKey
                        ? 'Overdue'
                        : task.dueDate === realTodayKey
                          ? 'Today'
                          : 'Task'}
                    </Chip>
                    <button
                      type="button"
                      className="pill d s"
                      aria-label={`Edit “${task.title}”`}
                      onClick={() => openEdit(task)}
                    >
                      Edit
                    </button>
                    <IB label={`Delete “${task.title}”`} onClick={() => removeTask(task)}>
                      <Icon name="close" />
                    </IB>
                  </div>
                  {isExpanded && subtasks.length > 0 && (
                    <div style={{ marginLeft: 28 }}>
                      {subtasks.map((subtask) => (
                        <div className="rw c" key={subtask.id}>
                          <input
                            type="checkbox"
                            checked={subtask.completed === true}
                            aria-label={`Mark subtask “${subtask.title}” as ${subtask.completed ? 'incomplete' : 'complete'}`}
                            onChange={(event) =>
                              toggleInlineSubtask(task, subtask.id, event.target.checked)
                            }
                          />
                          <span
                            className="g1"
                            style={
                              subtask.completed
                                ? { textDecoration: 'line-through', color: 'var(--sd-subtle)' }
                                : undefined
                            }
                          >
                            {subtask.title}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
          {completedTasks.length > 0 && (
            <details style={{ marginTop: 12 }}>
              <summary style={{ cursor: 'pointer', fontSize: 13 }}>
                Completed tasks ({completedTasks.length})
              </summary>
              {completedTasks.map((task) => (
                <div className="rw" data-search-row={'task:' + task.id} key={task.id}>
                  <input
                    type="checkbox"
                    checked
                    aria-label={`Mark “${task.title}” as incomplete`}
                    onChange={() => tasks.update(task.id, taskCompletionPatch(task, false))}
                  />
                  <span className="g1">
                    {task.title}
                    <small>Completed</small>
                  </span>
                  <button
                    type="button"
                    className="pill d s"
                    onClick={() => tasks.update(task.id, taskCompletionPatch(task, false))}
                  >
                    Reopen
                  </button>
                  <IB label={`Delete “${task.title}”`} onClick={() => removeTask(task)}>
                    <Icon name="close" />
                  </IB>
                </div>
              ))}
            </details>
          )}
        </Panel>
        <Panel>
          <h3>Upcoming deadlines</h3>
          {activeDeadlines.length === 0 ? (
            <p className="text-subtle py-1 text-sm">Nothing due yet.</p>
          ) : (
            activeDeadlines.map((deadline) => (
              <div className="rw" key={deadline.id}>
                <Icon name="file" />
                <span className="g1">
                  {deadline.title}
                  <small>{deadline.subject}</small>
                </span>
                <Chip
                  tone={
                    deadlineStatus(deadline, now) === 'overdue'
                      ? 'hp'
                      : deadlineStatus(deadline, now) === 'today'
                        ? 'am'
                        : 'lo'
                  }
                >
                  {format(new Date(`${deadline.dueDate}T12:00:00`), 'd MMM')}
                </Chip>
              </div>
            ))
          )}
          <Link
            to="/deadlines"
            style={{ display: 'inline-block', marginTop: 14, color: 'var(--sd-fg)', fontSize: 13 }}
          >
            View all deadlines
          </Link>
        </Panel>
      </div>
    </>
  );
}
