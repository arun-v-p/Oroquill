import { suspendPersistence } from '../src/lib/safeStorage';
import { StrictMode } from 'react';
import { act, fireEvent } from '@testing-library/react';
import { vi, beforeEach, afterEach } from 'vitest';
import { TimerProvider, useTimer } from '../src/features/timer/TimerProvider';
import { KEYS, useStore } from '../src/store/AppStore';
import { addDays, format } from 'date-fns';
import { render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppStoreProvider } from '../src/store/AppStore';
import { usePomodoro, TIMER_STORAGE_KEY } from '../src/features/timer/usePomodoro';
import { TimerPage } from '../src/pages/TimerPage';

function persist(day: Date, completed: number, focusSeconds: number) {
  localStorage.setItem(
    TIMER_STORAGE_KEY,
    JSON.stringify({ day: format(day, 'yyyy-MM-dd'), completed, focusSeconds }),
  );
}

describe('timer metric consistency', () => {
  it('ignores focus seconds recorded on a previous local day', () => {
    persist(addDays(new Date(), -1), 4, 6000);
    const { result } = renderHook(() => usePomodoro());
    expect(result.current.focusSecondsToday).toBe(0);
    expect(result.current.sessionsToday).toBe(0);
  });

  it('derives the daily goal from the same persisted focus seconds', () => {
    persist(new Date(), 2, 5400);
    render(
      <AppStoreProvider>
        <TimerPage />
      </AppStoreProvider>,
    );

    expect(screen.getByText('1h 30m of 3h')).toBeInTheDocument();
    const goal = screen.getByText('Daily goal').closest('.pn')?.querySelector('.pg i');
    expect(goal).toHaveStyle({ width: '50%' });
  });
});

function TaskControls() {
  const { tasks } = useStore();
  return (
    <>
      <button onClick={() => tasks.remove('a')}>Remove task</button>
      <button onClick={() => tasks.update('a', { completed: true })}>Finish task</button>
      <output data-testid="tasks">{JSON.stringify(tasks.items)}</output>
    </>
  );
}
describe('B3 timer lifecycle', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 1, 2, 10));
  });
  afterEach(() => vi.useRealTimers());
  const tick = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  function mount(total = 0) {
    localStorage.setItem(
      KEYS.tasks,
      JSON.stringify([
        {
          id: 'a',
          title: 'Lab',
          completed: false,
          actualFocusMinutes: total,
          estimatedMinutes: 10,
          subtasks: [],
          createdAt: 'now',
        },
      ]),
    );
    const view = render(
      <StrictMode>
        <AppStoreProvider>
          <TimerProvider>
            <TimerPage />
            <TaskControls />
          </TimerProvider>
        </AppStoreProvider>
      </StrictMode>,
    );
    click('Custom');
    change('Custom focus minutes', '1');
    change('Custom break minutes', '1');
    change('Linked to', 'a');
    return view;
  }
  const tasks = () => JSON.parse(screen.getByTestId('tasks').textContent!);
  it('ticks without rerendering timer controls or changing the running tab title', () => {
    const rendered = vi.fn();
    function ControllerProbe() {
      rendered(useTimer());
      return null;
    }
    render(
      <AppStoreProvider>
        <TimerProvider>
          <TimerPage />
          <ControllerProbe />
        </TimerProvider>
      </AppStoreProvider>,
    );
    const original = document.title;
    click('Custom');
    change('Custom focus minutes', '100');
    click('Start');
    const running = document.title;
    rendered.mockClear();
    tick(1000);
    const clock = screen.getByRole('timer');
    expect(clock).toHaveTextContent('099:59');
    const mutations = new MutationObserver(() => {});
    mutations.observe(clock, { childList: true, characterData: true, subtree: true });
    tick(1000);
    const changes = mutations.takeRecords();
    mutations.disconnect();
    expect(clock).toHaveTextContent('099:58');
    expect(changes).toHaveLength(1);
    expect(changes[0]?.target).toBe(clock.lastChild?.firstChild);
    expect(rendered).not.toHaveBeenCalled();
    expect(document.title).toBe(running);
    click('Pause');
    expect(document.title).toBe(original);
  });
  it('T24 T25 checks presets and rejects invalid custom minutes', () => {
    mount();
    for (const [preset, time] of [
      ['25/5', '25:00'],
      ['50/10', '50:00'],
      ['15/3', '15:00'],
    ] as const) {
      click(preset);
      expect(screen.getByRole('timer')).toHaveTextContent(time);
    }
    click('Custom');
    for (const raw of ['', '0', '1.5', '481']) {
      change('Custom focus minutes', raw);
      expect(screen.getByText('Start')).toBeDisabled();
      expect(screen.getByRole('alert')).toBeVisible();
    }
  });
  it('T26 T29 locks configuration through pause and resume and resets cleanly', () => {
    mount();
    click('Start');
    tick(3000);
    click('Pause');
    tick(60000);
    expect(screen.getByRole('timer')).toHaveTextContent('00:57');
    expect(screen.getByLabelText('Linked to')).toBeDisabled();
    expect(screen.getByText('50/10')).toBeDisabled();
    click('Resume');
    tick(2000);
    expect(screen.getByRole('timer')).toHaveTextContent('00:55');
    click('Reset');
    expect(screen.getByRole('timer')).toHaveTextContent('01:00');
    expect(tasks()[0].actualFocusMinutes).toBe(0);
  });
  it('measures elapsed time through pause and reset without crediting unfinished work', () => {
    mount();
    const horizon = screen.getByRole('progressbar', { name: 'Interval elapsed' });
    expect(horizon).toHaveAttribute('aria-valuenow', '0');
    fireEvent.keyDown(document.body, { code: 'Space' });
    tick(15000);
    fireEvent.keyDown(document.body, { code: 'Space' });
    tick(5000);
    expect(screen.getByRole('timer')).toHaveTextContent('00:45');
    expect(horizon).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByText('No focus time recorded today.')).toBeVisible();
    click('Reset');
    expect(horizon).toHaveAttribute('aria-valuenow', '0');
    click('Start');
    tick(60000);
    expect(horizon).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText('0h 1m of 3h')).toBeVisible();
  });
  it('T28 T32 credits exactly once after a delayed tick and never early', () => {
    mount();
    click('Start');
    tick(59750);
    expect(tasks()[0].actualFocusMinutes).toBe(0);
    vi.setSystemTime(Date.now() + 120000);
    tick(2000);
    expect(tasks()[0].actualFocusMinutes).toBe(1);
    expect(screen.getByText('1 session completed today.')).toBeVisible();
    tick(60000);
    expect(tasks()[0].actualFocusMinutes).toBe(1);
  });
  it.each(['delete', 'complete', 'limit'])('T30 handles %s during focus', (action) => {
    mount(action === 'limit' ? 525600 : 0);
    click('Start');
    if (action === 'delete') click('Remove task');
    if (action === 'complete') click('Finish task');
    tick(60000);
    expect(tasks()[0]?.actualFocusMinutes).toBe(
      action === 'limit' ? 525600 : action === 'complete' ? 1 : undefined,
    );
  });
  it('T31 progresses to short breaks, fourth long break, then focus', () => {
    mount();
    for (let i = 1; i <= 4; i++) {
      click('Start');
      tick(60000);
      click(i === 4 ? 'Next: Long break' : 'Next: Short break');
      click('Start');
      tick(i === 4 ? 180000 : 60000);
      click('Next: Focus');
    }
    expect(screen.getByText('Session 1 of 4')).toBeVisible();
    expect(tasks()[0].actualFocusMinutes).toBe(4);
  });
  it('T33 rolls over at midnight and cancels a disposed profile session', () => {
    vi.setSystemTime(new Date(2027, 1, 2, 23, 59, 59));
    persist(new Date(), 2, 600);
    const view = mount();
    click('Start');
    tick(1100);
    expect(screen.getByText('No sessions recorded today.')).toBeVisible();
    view.unmount();
    tick(60000);
    expect(JSON.parse(localStorage.getItem(TIMER_STORAGE_KEY)!).completed).toBe(2);
  });
  it('T33 discards the previous generation and resumes future statistics after replacement', () => {
    mount();
    click('Start');
    tick(1000);
    const resume = suspendPersistence(null);
    try {
      persist(new Date(), 2, 600);
    } finally {
      resume();
    }
    tick(60000);
    expect(screen.getByText('Start')).toBeEnabled();
    expect(tasks()[0].actualFocusMinutes).toBe(0);
    expect(screen.getByText('2 sessions completed today.')).toBeVisible();
    click('Start');
    tick(60000);
    expect(JSON.parse(localStorage.getItem(TIMER_STORAGE_KEY)!).completed).toBe(3);
  });
  it('T34 ignores Space in inputs, dialogs and editable content', () => {
    mount();
    const space = (el: Element) => fireEvent.keyDown(el, { code: 'Space' });
    space(screen.getByLabelText('Custom focus minutes'));
    const content = document.createElement('div');
    content.setAttribute('contenteditable', 'true');
    space(content);
    const dialog = render(<div role="dialog" />);
    space(document.body);
    expect(screen.getByText('Pause')).toBeDisabled();
    dialog.unmount();
    space(document.body);
    expect(screen.getByText('Pause')).toBeEnabled();
  });
});
