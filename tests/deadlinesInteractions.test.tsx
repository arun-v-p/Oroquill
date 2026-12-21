import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DeadlinesPage } from '../src/pages/DeadlinesPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import type { Deadline } from '../src/types';

function renderPage() {
  return render(
    <AppStoreProvider>
      <DeadlinesPage />
    </AppStoreProvider>,
  );
}

describe('Deadlines interactions', () => {
  beforeEach(() => localStorage.clear());

  it('T03 rejects a whitespace quick add and groups completed deadlines with reopening', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Quick add'), '   ');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Deadline title is required.');

    const items: Deadline[] = [
      {
        id: 'done',
        title: 'Finished report',
        subject: '',
        description: '',
        dueDate: '2030-01-01',
        dueTime: '',
        priority: 'medium',
        completed: true,
        createdAt: '2029-01-01T00:00:00.000Z',
      },
    ];
    localStorage.setItem(KEYS.deadlines, JSON.stringify({ v: SCHEMA_VERSION, data: items }));
    window.dispatchEvent(new StorageEvent('storage', { key: KEYS.deadlines }));
    // A fresh provider reads the persisted completed row.
    renderPage();
    expect(screen.getAllByText('Completed').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(screen.getAllByText('Upcoming').length).toBeGreaterThan(0);
  });
});

describe('Deadline clock and editor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 5, 9, 59));
    localStorage.setItem(
      KEYS.deadlines,
      JSON.stringify({
        v: 2,
        data: [
          {
            id: 'x',
            title: 'Essay',
            dueDate: '2026-05-05',
            dueTime: '10:00',
            subject: 'Law',
            priority: 'high',
            completed: false,
          },
        ],
      }),
    );
    renderPage();
  });
  afterEach(() => vi.useRealTimers());
  it('can fold the deadline editor without losing the current draft or navigating', () => {
    const title = screen.getByLabelText('Title');
    fireEvent.change(title, { target: { value: 'Revised outline' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(title).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Expand deadline editor' }));
    expect(title).toBeVisible();
    expect(title).toHaveValue('Revised outline');
    expect(screen.getByRole('heading', { name: 'Today' }).closest('.waypoint')).toHaveAttribute(
      'data-finished',
      'false',
    );
  });
  it('T01 crosses the due instant without user interaction', () => {
    expect(screen.getByText(/in 1 minute/)).toBeVisible();
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByRole('heading', { name: 'Overdue' })).toBeVisible();
    expect(screen.getByText(/Due now/)).toBeVisible();
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByText(/1 minute overdue/)).toBeVisible();
  });
  it('T02 changes group headings', () => {
    for (const [value, name] of [
      ['Subject', 'Law'],
      ['Priority', 'High priority'],
      ['Due date', 'Today'],
    ] as const) {
      fireEvent.change(screen.getByLabelText('Group by'), { target: { value } });
      expect(screen.getByRole('heading', { name })).toBeVisible();
    }
  });
  it('T04 rejects token-only capture and empty edits', () => {
    const input = screen.getByLabelText('Quick add');
    fireEvent.change(input, { target: { value: 'fri 6pm !high' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('alert')).toHaveTextContent('title is required');
    fireEvent.change(input, { target: { value: 'a' } });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '  ' } });
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('alert')).toHaveTextContent('title is required');
    expect(screen.getByLabelText('Edit Essay')).toBeVisible();
  });
  it('T05 keeps draft on tick and focuses quick add', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Draft' } });
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByLabelText('Title')).toHaveValue('Draft');
    fireEvent.click(screen.getByText('New deadline'));
    expect(screen.getByLabelText('Quick add')).toHaveFocus();
  });
});
