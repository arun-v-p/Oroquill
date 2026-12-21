import { InlineDialog } from '../components/ui/Modal';
import { SearchTarget } from '../components/SearchPalette';
import { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { useStore } from '../store/AppStore';
import { useVisibleMinute } from '../components/layout/Dayline';
import { Landscape } from '../features/today/Landscape';
import { TaskEngraving } from '../features/today/TaskEngraving';
import { useExamTimetable } from '../store/examTimetable';
import { Flag, Play } from 'lucide-react';
import '../features/today/today.css';
import { dayKey, isResolvableDayKey } from '../lib/dates';
import { createId } from '../lib/id';
import { deadlineStatus, sortDeadlines } from '../lib/status';
import { selectActiveDeadlines } from '../store/selectors';
import {
  completedSubtasks,
  isValidMinutes,
  MAX_TASK_MINUTES,
  normalizeTask,
  taskCompletionPatch,
  taskWorkloadLabel,
} from '../features/tasks/workload';
import { Add, IB, Icon, Pill, SafeLink as Link, SectionHead } from '../reference/Reference';
import type { ResolvedTheme } from '../hooks/useTheme';
import type { Task, TaskSubtask } from '../types';

/**
 * The shell only renders this page after the account profile is ready, and
 * collections are read synchronously from validated local storage. An empty
 * array therefore means "no records", not "still loading".
 */
export function TodayPage({ theme: _theme }: { theme: ResolvedTheme }) {
  const { now, ruler } = useVisibleMinute();
  const exams = useExamTimetable();
  const { tasks, deadlines, newTask, toast } = useStore();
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
  const completions = useMemo(
    () =>
      completedTasks.flatMap((task) => {
        if (!task.completedAt) return [];
        const completedAt = new Date(task.completedAt);
        return !Number.isNaN(completedAt.getTime()) && dayKey(completedAt) === todayKey
          ? [
              {
                title: task.title,
                id: task.id,
                minute: completedAt.getHours() * 60 + completedAt.getMinutes(),
              },
            ]
          : [];
      }),
    [completedTasks, todayKey],
  );
  const completedToday = completions.length;
  const dailyOpen = openTasks.filter(
    (task) => task.dueDate === todayKey || (!task.dueDate && isViewingToday),
  );
  const total = dailyOpen.length + completedToday;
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
  const nextExams = exams.items
    .filter(
      (e) =>
        !e.completed &&
        (e.date > realTodayKey || (e.date === realTodayKey && e.endTime > format(now, 'HH:mm'))),
    )
    .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime))
    .slice(0, 3);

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
    <div className="today-sheet">
      <SearchTarget
        reveal={({ id, kind }) => {
          if (kind === 'task') setExpandedTaskIds((prev) => ({ ...prev, [id]: true }));
        }}
      />
      <div className="today-heading">
        <div>
          <div className="date-turn">
            <span>Your daily plan</span>
            <time dateTime={todayKey}>{format(today, 'EEEE, d MMMM yyyy')}</time>
            <IB label="Previous" onClick={() => setDayOffset((n) => n - 1)}>
              <Icon name="left" />
            </IB>
            <IB label="Next" onClick={() => setDayOffset((n) => n + 1)}>
              <Icon name="right" />
            </IB>
            {!isViewingToday && (
              <button type="button" onClick={() => setDayOffset(0)}>
                Today
              </button>
            )}
          </div>
          <h1>{isViewingToday ? 'Stay on Track Today' : format(today, 'EEEE, d MMMM')}</h1>
        </div>
        <div className="day-actions">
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
          <Link className="focus-link" to="/timer">
            <Play size={15} aria-hidden="true" fill="currentColor" />
            Start focus
          </Link>
        </div>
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

      <Landscape
        completions={completions}
        date={today}
        now={now}
        isToday={isViewingToday}
        ruler={ruler}
      />
      <div className="day-ledger">
        <section className="desk-tasks">
          <div className="ledger-heading">
            <h2>Priority tasks</h2>
            <span>All dates · Unscheduled</span>
          </div>
          {editing && (
            <InlineDialog
              className="dw"
              onDismiss={closeEdit}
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
            </InlineDialog>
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
                    <span className="task-date">
                      {isResolvableDayKey(task.dueDate)
                        ? task.dueDate < realTodayKey
                          ? 'Overdue'
                          : task.dueDate === realTodayKey
                            ? 'Today'
                            : format(new Date(task.dueDate + 'T12:00:00'), 'd MMM')
                        : 'No date'}
                    </span>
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
        </section>
        <aside className="day-margin">
          <TaskEngraving
            completed={completedToday}
            total={total}
            date={today}
            isToday={isViewingToday}
          />
          <Link className="focus-total" to="/timer" aria-label="Open focus timer">
            <span>All-time task focus</span>
            <strong>{focusLabel}</strong>
          </Link>
          <h2>Upcoming deadlines</h2>
          {activeDeadlines.length === 0 && <p>Nothing due yet.</p>}
          {activeDeadlines.map((d) => (
            <div className="dated-entry" key={d.id}>
              <Flag size={16} aria-hidden="true" />
              <span>
                {d.title}
                <small>{d.subject}</small>
              </span>
              <span>
                {deadlineStatus(d, now) === 'overdue' ? 'Overdue · ' : ''}
                {format(new Date(d.dueDate + 'T12:00:00'), 'd MMM')}
                <small>{d.dueTime}</small>
              </span>
            </div>
          ))}
          <Link className="ledger-link" to="/deadlines">
            View all deadlines
          </Link>
          {nextExams.length > 0 && (
            <>
              <h2>Upcoming exams</h2>
              {nextExams.map((e) => (
                <div className="dated-entry" key={e.id}>
                  <Flag size={16} aria-hidden="true" />
                  <span>{e.subject}</span>
                  <span>
                    {format(new Date(e.date + 'T12:00:00'), 'd MMM')}
                    <small>{e.startTime}</small>
                  </span>
                </div>
              ))}
              <Link className="ledger-link" to="/exams">
                View all exams
              </Link>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
