import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TimerPage } from '../src/pages/TimerPage';
import { AppStoreProvider, KEYS, useStore } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';

vi.mock('../src/features/timer/usePomodoro', () => ({
  usePomodoro: () => ({
    mode: 'focus',
    total: 1500,
    finished: false,
    countdown: { subscribe: () => () => {}, secondsLeft: () => 1500 },
    focusSecondsToday: 0,
    sessionsToday: 0,
    switchMode: vi.fn(),
    start: vi.fn(),
    pause: vi.fn(),
    reset: vi.fn(),
  }),
  playChime: vi.fn(),
  unlockAudio: vi.fn(),
}));

function CompleteLinkedTask() {
  const { tasks } = useStore();
  return (
    <button type="button" onClick={() => tasks.update('task-open', { completed: true })}>
      Complete linked task
    </button>
  );
}

describe('Timer linked-task selector', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      KEYS.tasks,
      JSON.stringify({
        v: SCHEMA_VERSION,
        data: [
          {
            id: 'task-open',
            title: 'Read notes',
            completed: false,
            createdAt: '2026-01-01T00:00:00.000Z',
            estimatedMinutes: 0,
            subtasks: [],
          },
          {
            id: 'task-closed',
            title: 'Finished problem set',
            completed: true,
            createdAt: '2026-01-01T00:00:00.000Z',
            estimatedMinutes: 0,
            subtasks: [],
          },
        ],
      }),
    );
  });

  it('excludes completed tasks and keeps an actively linked task visible when it completes mid-session', async () => {
    const user = userEvent.setup();
    render(
      <AppStoreProvider>
        <TimerPage />
        <CompleteLinkedTask />
      </AppStoreProvider>,
    );

    const selector = screen.getByLabelText('Linked to');
    expect(screen.getByRole('option', { name: 'Read notes' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Finished problem set' })).not.toBeInTheDocument();

    await user.selectOptions(selector, 'task-open');
    expect(selector).toHaveValue('task-open');

    await user.click(screen.getByRole('button', { name: 'Complete linked task' }));
    expect(selector).toHaveValue('task-open');
    expect(screen.getByRole('option', { name: 'Read notes' })).toBeInTheDocument();

    await user.selectOptions(selector, '');
    expect(screen.queryByRole('option', { name: 'Read notes' })).not.toBeInTheDocument();
  });
});
