import { addDays, format } from 'date-fns';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { DeadlinesPage, parseQuickAdd } from '../src/pages/DeadlinesPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';

function renderPage() {
  return render(
    <AppStoreProvider>
      <DeadlinesPage />
    </AppStoreProvider>,
  );
}

function nextWeekday(weekday: number): string {
  const now = new Date();
  let delta = (weekday - now.getDay() + 7) % 7;
  if (delta === 0) delta = 7;
  return format(addDays(now, delta), 'yyyy-MM-dd');
}

function storedDeadlines() {
  const raw = localStorage.getItem(KEYS.deadlines);
  return raw ? (JSON.parse(raw) as { data: Array<Record<string, unknown>> }).data : [];
}

describe('Deadlines quick add and editor', () => {
  beforeEach(() => localStorage.clear());

  it('parses priority aliases, 12-hour and 24-hour times, and strips tokens from the title', () => {
    expect(parseQuickAdd('   ')).toBeNull();
    expect(parseQuickAdd('OS assignment fri 6pm !high')).toEqual({
      title: 'OS assignment',
      dueDate: nextWeekday(5),
      dueTime: '18:00',
      priority: 'high',
    });
    expect(parseQuickAdd('Physics revision 18:00 !low')).toMatchObject({
      title: 'Physics revision',
      dueTime: '18:00',
      priority: 'low',
    });
    expect(parseQuickAdd('Call tutor 6:30pm !med')).toMatchObject({
      title: 'Call tutor',
      dueTime: '18:30',
      priority: 'medium',
    });
    expect(parseQuickAdd('Essay !p1')).toMatchObject({ title: 'Essay', priority: 'high' });
    expect(parseQuickAdd('Essay !p2')).toMatchObject({ title: 'Essay', priority: 'medium' });
    expect(parseQuickAdd('Essay !p3')).toMatchObject({ title: 'Essay', priority: 'low' });
  });

  it('adds a quick deadline and edits title, due date, due time, and priority with validation', async () => {
    const user = userEvent.setup();
    renderPage();

    const quick = screen.getByLabelText('Quick add');
    await user.type(quick, 'OS assignment fri 6pm !high');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(storedDeadlines()).toHaveLength(1));

    const expectedDate = nextWeekday(5);
    expect(storedDeadlines()[0]).toMatchObject({
      title: 'OS assignment',
      dueDate: expectedDate,
      dueTime: '18:00',
      priority: 'high',
    });

    const title = screen.getByLabelText('Title');
    const dueDate = screen.getByLabelText('Due date');
    const dueTime = screen.getByLabelText('Due time');
    const priority = screen.getByLabelText('Priority');
    expect(title).toHaveValue('OS assignment');
    expect(dueDate).toHaveValue(expectedDate);
    expect(dueTime).toHaveValue('18:00');
    expect(priority).toHaveValue('high');

    await user.clear(title);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Deadline title is required.');

    await user.type(title, '  OS assignment revised  ');
    fireEvent.change(dueDate, {
      target: { value: format(addDays(new Date(), 12), 'yyyy-MM-dd') },
    });
    fireEvent.change(dueTime, { target: { value: '25:99' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid due time (HH:mm).');

    fireEvent.change(dueTime, { target: { value: '20:30' } });
    await user.selectOptions(priority, 'low');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const expectedEditedDate = format(addDays(new Date(), 12), 'yyyy-MM-dd');
    await waitFor(() => {
      expect(storedDeadlines()[0]).toMatchObject({
        title: 'OS assignment revised',
        dueDate: expectedEditedDate,
        dueTime: '20:30',
        priority: 'low',
      });
    });
  });

  it('rejects an empty due date in the editor without overwriting the stored deadline', async () => {
    const now = new Date();
    localStorage.setItem(
      KEYS.deadlines,
      JSON.stringify({
        v: SCHEMA_VERSION,
        data: [
          {
            id: 'd1',
            title: 'Graph theory',
            subject: 'Mathematics',
            description: '',
            dueDate: format(addDays(now, 2), 'yyyy-MM-dd'),
            dueTime: '18:00',
            priority: 'high',
            completed: false,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      }),
    );
    const user = userEvent.setup();
    renderPage();

    const dueDate = await screen.findByLabelText('Due date');
    fireEvent.change(dueDate, { target: { value: '' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a valid due date.');
    expect(storedDeadlines()[0]).toMatchObject({
      title: 'Graph theory',
      dueTime: '18:00',
      priority: 'high',
    });
  });
});
