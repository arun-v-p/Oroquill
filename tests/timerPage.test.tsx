import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { TimerPage } from '../src/pages/TimerPage';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';

const { chime } = vi.hoisted(() => ({ chime: vi.fn() }));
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
  playChime: chime,
  unlockAudio: vi.fn(),
}));

describe('Timer page', () => {
  beforeEach(() => {
    localStorage.clear();
    chime.mockClear();
  });

  it('offers presets, custom durations, and task linking', async () => {
    localStorage.setItem(
      KEYS.tasks,
      JSON.stringify({
        v: SCHEMA_VERSION,
        data: [
          {
            id: 'task-1',
            title: 'Read notes',
            completed: false,
            createdAt: new Date().toISOString(),
            estimatedMinutes: 0,
            subtasks: [],
          },
        ],
      }),
    );
    const user = userEvent.setup();
    render(
      <AppStoreProvider>
        <TimerPage />
      </AppStoreProvider>,
    );
    expect(screen.getByRole('option', { name: 'Read notes' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByLabelText('Custom focus minutes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start' }));
    expect(chime).toHaveBeenCalledWith('start');
  });
});
