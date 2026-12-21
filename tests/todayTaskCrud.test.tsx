import { useStore } from '../src/store/AppStore';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { TodayPage } from '../src/pages/TodayPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import { dayKey } from '../src/lib/dates';
import type { Task } from '../src/types';

function renderToday() {
  return render(
    <AppStoreProvider>
      <TodayPage theme="dark" />
    </AppStoreProvider>,
  );
}

function readStoredTasks(): Task[] {
  const raw = localStorage.getItem(KEYS.tasks);
  if (!raw) return [];
  return (JSON.parse(raw) as { v: number; data: Task[] }).data;
}

function seedTasks(items: Task[]) {
  localStorage.setItem(KEYS.tasks, JSON.stringify({ v: SCHEMA_VERSION, data: items }));
}

describe('Today task management', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('validates empty task input on add and persists valid tasks across refresh', async () => {
    const user = userEvent.setup();
    const view = renderToday();

    await user.click(screen.getByRole('button', { name: 'Task' }));
    await user.click(screen.getByRole('button', { name: 'Add task' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Task title is required.');
    expect(readStoredTasks()).toHaveLength(0);

    await user.type(screen.getByRole('textbox', { name: 'New task' }), 'Solve tutorial sheet');
    await user.click(screen.getByRole('button', { name: 'Add task' }));
    expect(screen.getByText('Solve tutorial sheet')).toBeInTheDocument();

    await waitFor(() => expect(readStoredTasks()).toHaveLength(1));

    view.unmount();
    renderToday();
    expect(screen.getByText('Solve tutorial sheet')).toBeInTheDocument();
  });

  it('renders more than four open tasks so no tasks are hidden from management', () => {
    const now = new Date().toISOString();
    seedTasks(
      ['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5'].map((title, index) => ({
        id: `t-${index + 1}`,
        title,
        completed: false,
        createdAt: `2026-12-01T0${index}:00:00.000Z`,
        estimatedMinutes: 0,
        subtasks: [],
      })),
    );
    expect(now).toBeTruthy();

    renderToday();
    for (const title of ['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5']) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
  });

  it('edits an existing task (title, due date, workload, subtasks) and persists across refresh', async () => {
    const user = userEvent.setup();
    const todayStr = dayKey(new Date());
    seedTasks([
      {
        id: 'task-edit',
        title: 'Read chapter 4',
        completed: false,
        dueDate: todayStr,
        createdAt: '2026-12-01T09:00:00.000Z',
        estimatedMinutes: 30,
        subtasks: [],
      },
    ]);

    const view = renderToday();
    await user.click(screen.getByRole('button', { name: 'Edit “Read chapter 4”' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit task' });
    const titleInput = within(dialog).getByLabelText('Task title');
    await user.clear(titleInput);
    await user.type(titleInput, 'Read chapters 4 and 5');

    fireEvent.change(within(dialog).getByLabelText('Due date'), {
      target: { value: '2030-03-10' },
    });
    const estimatedInput = within(dialog).getByLabelText('Estimated effort (minutes)');
    await user.clear(estimatedInput);
    await user.type(estimatedInput, '90');

    const actualInput = within(dialog).getByLabelText('Recorded focus time (minutes)');
    await user.clear(actualInput);
    await user.type(actualInput, '25');

    await user.type(within(dialog).getByLabelText('New subtask'), 'Summarize key equations');
    await user.click(within(dialog).getByRole('button', { name: 'Add subtask' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Task updated')).toBeInTheDocument();
    expect(screen.getByText('Read chapters 4 and 5')).toBeInTheDocument();
    expect(
      screen.getByText('90m estimated · 25m focused · 65m remaining · 0/1 subtasks'),
    ).toBeInTheDocument();
    expect(screen.getByText('25m')).toBeInTheDocument();

    await waitFor(() => {
      expect(readStoredTasks()[0]).toMatchObject({
        id: 'task-edit',
        title: 'Read chapters 4 and 5',
        dueDate: '2030-03-10',
        estimatedMinutes: 90,
        actualFocusMinutes: 25,
      });
    });
    expect(readStoredTasks()[0]?.subtasks).toHaveLength(1);

    view.unmount();
    renderToday();
    expect(screen.getByText('Read chapters 4 and 5')).toBeInTheDocument();
    expect(
      screen.getByText('90m estimated · 25m focused · 65m remaining · 0/1 subtasks'),
    ).toBeInTheDocument();
  });

  it('T21 validates task edits and refuses invalid titles, dates, or minute values', async () => {
    const user = userEvent.setup();
    seedTasks([
      {
        id: 'task-val',
        title: 'Practice proofs',
        completed: false,
        createdAt: '2026-12-01T09:00:00.000Z',
        estimatedMinutes: 45,
        subtasks: [],
      },
    ]);

    renderToday();
    await user.click(screen.getByRole('button', { name: 'Edit “Practice proofs”' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit task' });

    const titleInput = within(dialog).getByLabelText('Task title');
    await user.clear(titleInput);
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Task title is required.');

    await user.type(titleInput, 'Practice proofs');
    const estimatedInput = within(dialog).getByLabelText('Estimated effort (minutes)');
    await user.clear(estimatedInput);
    fireEvent.change(estimatedInput, { target: { value: '-10' } });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/Estimated effort/i);

    await user.clear(estimatedInput);
    await user.type(estimatedInput, '45');
    const actualInput = within(dialog).getByLabelText('Recorded focus time (minutes)');
    fireEvent.change(actualInput, { target: { value: '525601' } });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/Recorded focus time/i);

    fireEvent.change(actualInput, { target: { value: '' } });
    await user.click(within(dialog).getByRole('button', { name: 'Add subtask' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Subtask title is required.');

    await user.type(within(dialog).getByLabelText('New subtask'), 'Check theorem 2');
    await user.click(within(dialog).getByRole('button', { name: 'Add subtask' }));
    const subtaskTitle = within(dialog).getByLabelText('Subtask title');
    await user.clear(subtaskTitle);
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Subtask titles cannot be empty.');

    expect(screen.getByRole('dialog', { name: 'Edit task' })).toBeInTheDocument();
  });

  it('allows clearing a task due date without corrupting the record', async () => {
    const user = userEvent.setup();
    seedTasks([
      {
        id: 'task-clear-date',
        title: 'Flexible reading',
        completed: false,
        dueDate: dayKey(new Date()),
        createdAt: '2026-12-01T09:00:00.000Z',
        estimatedMinutes: 0,
        subtasks: [],
      },
    ]);

    const view = renderToday();
    await user.click(screen.getByRole('button', { name: 'Edit “Flexible reading”' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit task' });
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: '' } });
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(readStoredTasks()[0]?.dueDate).toBeUndefined();
    });

    view.unmount();
    renderToday();
    expect(screen.getByText('Flexible reading')).toBeInTheDocument();
    expect(screen.queryByText('Today')).not.toBeInTheDocument();
  });

  it('T23 deletes open and completed tasks, supports Undo, and persists deletion across refresh', async () => {
    const user = userEvent.setup();
    seedTasks([
      {
        id: 'task-open',
        title: 'Submit lab sheet',
        completed: false,
        createdAt: '2026-12-01T09:00:00.000Z',
        estimatedMinutes: 0,
        subtasks: [],
      },
      {
        id: 'task-done',
        title: 'Finished quiz',
        completed: true,
        createdAt: '2026-12-01T08:00:00.000Z',
        completedAt: new Date().toISOString(),
        estimatedMinutes: 0,
        subtasks: [],
      },
    ]);

    const view = renderToday();
    await user.click(screen.getByRole('button', { name: 'Delete “Submit lab sheet”' }));
    expect(screen.queryByText('Submit lab sheet')).not.toBeInTheDocument();

    // Undo restores the deleted task.
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(screen.getByText('Submit lab sheet')).toBeInTheDocument();

    // Delete both open and completed tasks permanently.
    await user.click(screen.getByRole('button', { name: 'Delete “Submit lab sheet”' }));
    await user.click(screen.getByText('Completed tasks (1)'));
    await user.click(screen.getByRole('button', { name: 'Delete “Finished quiz”' }));

    await waitFor(() => expect(readStoredTasks()).toHaveLength(0));

    view.unmount();
    renderToday();
    expect(screen.queryByText('Submit lab sheet')).not.toBeInTheDocument();
    expect(screen.queryByText('Finished quiz')).not.toBeInTheDocument();
    expect(screen.getByText('No open tasks.')).toBeInTheDocument();
  });
});

function Credit() {
  const { tasks } = useStore();
  return <button onClick={() => tasks.update('t', { actualFocusMinutes: 35 })}>Credit</button>;
}
describe('B3 task drafts', () => {
  beforeEach(() => {
    localStorage.clear();
    seedTasks([
      {
        id: 't',
        title: 'Chapter',
        completed: false,
        createdAt: 'now',
        estimatedMinutes: 25,
        actualFocusMinutes: 10,
        subtasks: [{ id: 'a', title: 'Intro', completed: false }],
      },
    ]);
  });
  it('T22 preserves a title draft while a focus credit arrives', async () => {
    render(
      <AppStoreProvider>
        <TodayPage theme="dark" />
        <Credit />
      </AppStoreProvider>,
    );
    fireEvent.click(screen.getByLabelText('Edit “Chapter”'));
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Draft' } });
    fireEvent.click(screen.getByText('Credit'));
    expect(screen.getByLabelText('Task title')).toHaveValue('Draft');
    expect(screen.getByLabelText('Recorded focus time (minutes)')).toHaveValue(35);
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() =>
      expect(readStoredTasks()[0]).toMatchObject({ title: 'Draft', actualFocusMinutes: 35 }),
    );
  });
  it('T18 T19 creates an estimate and initial subtask and supports inline completion and removal', async () => {
    renderToday();
    fireEvent.click(screen.getByRole('button', { name: 'Task' }));
    fireEvent.click(screen.getByText('Details'));
    const change = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    change('New task', 'Lab');
    change('New task estimated effort (minutes)', '32');
    change('New task initial subtask', 'Sketch');
    fireEvent.click(screen.getByText('Add initial subtask'));
    fireEvent.click(screen.getByText('Add task'));
    fireEvent.click(screen.getByLabelText('Show subtasks for “Lab”'));
    fireEvent.click(screen.getByLabelText('Mark subtask “Sketch” as complete'));
    expect(screen.getByText(/32m estimated/)).toHaveTextContent('1/1');
    fireEvent.click(screen.getByLabelText('Edit “Lab”'));
    change('Subtask title', 'Diagram');
    fireEvent.click(screen.getByLabelText('Remove subtask “Diagram”'));
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() =>
      expect(readStoredTasks().find((t) => t.title === 'Lab')?.subtasks).toEqual([]),
    );
  });
});

it('T20 completes children and keeps them complete after reopening', async () => {
  localStorage.clear();
  seedTasks([
    {
      id: 'parent',
      title: 'Parent',
      completed: false,
      createdAt: 'now',
      estimatedMinutes: 0,
      subtasks: [{ id: 'child', title: 'Child', completed: false }],
    },
  ]);
  renderToday();
  fireEvent.click(screen.getByLabelText('Mark “Parent” as done'));
  fireEvent.click(screen.getByLabelText('Mark “Parent” as incomplete'));
  await waitFor(() =>
    expect(readStoredTasks()[0]).toMatchObject({
      completed: false,
      subtasks: [{ completed: true }],
    }),
  );
});
