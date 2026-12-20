import { addDays, format } from 'date-fns';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { CalendarPage } from '../src/pages/CalendarPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import { dayKey } from '../src/lib/dates';

function persistCollection(key: string, data: unknown) {
  localStorage.setItem(key, JSON.stringify({ v: SCHEMA_VERSION, data }));
}

function renderCalendar() {
  return render(
    <AppStoreProvider>
      <CalendarPage />
    </AppStoreProvider>,
  );
}

describe('Calendar Week and Agenda views', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows seven aligned Week columns with Today highlighted, chronological events, and empty-day state', async () => {
    const user = userEvent.setup();
    const today = new Date();
    persistCollection(KEYS.timetable, [
      {
        id: 'class-physics',
        day: today.getDay(),
        startTime: '10:15',
        endTime: '11:15',
        subject: 'Physics',
        room: 'Lab 1',
        note: '',
      },
      {
        id: 'class-maths',
        day: today.getDay(),
        startTime: '09:00',
        endTime: '10:00',
        subject: 'Mathematics',
        room: 'Room 2',
        note: '',
      },
    ]);
    renderCalendar();

    await user.click(screen.getByRole('button', { name: 'Week' }));

    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Selected date' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Import Template (JSON / CSV)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Classes layer' })).toBeInTheDocument();

    const week = screen.getByRole('list', { name: 'Week view' });
    expect(within(week).getAllByRole('listitem')).toHaveLength(7);
    const todayColumn = within(week).getByRole('button', {
      name: new RegExp(`^${format(today, 'EEEE d MMMM')}, Today`),
    });
    expect(todayColumn).toHaveClass('t');
    expect(todayColumn).toHaveAttribute('aria-current', 'date');
    expect(within(todayColumn).getByText('Today')).toBeInTheDocument();

    const events = Array.from(todayColumn.querySelectorAll('.cal-week-ev')).map(
      (node) => node.textContent ?? '',
    );
    expect(events).toHaveLength(2);
    expect(events[0]).toContain('09:00-10:00');
    expect(events[0]).toContain('Mathematics');
    expect(events[1]).toContain('10:15-11:15');
    expect(events[1]).toContain('Physics');

    const emptyStates = within(week).getAllByText('No events');
    expect(emptyStates).toHaveLength(6);
    expect(emptyStates[0]).toHaveClass('cal-week-empty');
  });

  it('groups Agenda items under concise date headers with time ranges, locations, and type badges', async () => {
    const user = userEvent.setup();
    const today = new Date();
    const later = addDays(today, 3);
    persistCollection(KEYS.timetable, [
      {
        id: 'class-physics',
        day: today.getDay(),
        startTime: '09:05',
        endTime: '09:55',
        subject: 'Physics',
        room: 'Lab 4',
        note: '',
      },
    ]);
    persistCollection(KEYS.calendarEvents, [
      {
        id: 'event-review',
        title: 'Project review',
        description: '',
        location: 'Library',
        startDate: dayKey(later),
        endDate: dayKey(later),
        allDay: false,
        startTime: '15:00',
        endTime: '16:00',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    renderCalendar();

    await user.click(screen.getByRole('button', { name: 'Agenda' }));

    expect(screen.queryByRole('grid')).not.toBeInTheDocument();

    const todayLabel = `${format(today, 'EEE, d MMM')} · Today`;
    const laterLabel = format(later, 'EEE, d MMM');
    const todayHeader = screen.getByRole('heading', { name: todayLabel });
    const laterHeader = screen.getByRole('heading', { name: laterLabel });
    expect(todayHeader).toHaveClass('cal-agenda-date');
    expect(laterHeader).toHaveClass('cal-agenda-date');

    const todaySection = todayHeader.closest('section')!;
    expect(within(todaySection).getByText('Physics')).toBeInTheDocument();
    expect(within(todaySection).getByText('09:05-09:55 · Lab 4')).toBeInTheDocument();
    expect(within(todaySection).getByText('Classes')).toBeInTheDocument();

    const laterSection = laterHeader.closest('section')!;
    expect(within(laterSection).getByText('Project review')).toBeInTheDocument();
    expect(within(laterSection).getByText('15:00–16:00 · Library')).toBeInTheDocument();
    expect(within(laterSection).getByText('Events')).toBeInTheDocument();
  });
});

it('B4 T32 T39 moves focus across complete weeks and selects on activation', async () => {
  const user = userEvent.setup();
  renderCalendar();
  const grid = within(screen.getByRole('grid'));
  const rows = grid.getAllByRole('row');
  expect(grid.getAllByRole('columnheader')).toHaveLength(7);
  for (const row of rows.slice(1)) expect(within(row).getAllByRole('gridcell')).toHaveLength(7);
  const days = grid.getAllByRole('gridcell');
  expect(days.filter((d) => d.tabIndex === 0)).toHaveLength(1);
  days[0]!.focus();
  await user.keyboard('{ArrowRight}{ArrowDown}');
  expect(days[8]).toHaveFocus();
  await user.keyboard('{End}');
  expect(days[13]).toHaveFocus();
  await user.keyboard('{ArrowUp}{ArrowLeft}{Home} ');
  expect(days[0]).toHaveAttribute('aria-selected', 'true');
  expect(days.filter((d) => d.tabIndex === 0)).toEqual([days[0]]);
});
