import { addDays, addMonths, format } from 'date-fns';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { CalendarPage } from '../src/pages/CalendarPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import { dayKey } from '../src/lib/dates';

function renderPage() {
  return render(
    <AppStoreProvider>
      <CalendarPage />
    </AppStoreProvider>,
  );
}

function cell(name: string) {
  return screen.getByRole('gridcell', { name });
}

function heading() {
  return screen.getByRole('heading', { name: /^\w+ \d{4}$/ }).textContent ?? '';
}

/** Navigate to a specific month/year using only the calendar controls. */
function goToMonth(target: Date) {
  for (let index = 0; index < 60; index += 1) {
    const current = heading();
    if (current === format(target, 'MMMM yyyy')) return;
    const forward =
      new Date(`${current} 1`).getTime() < new Date(format(target, 'MMMM yyyy') + ' 1').getTime();
    fireEvent.click(
      screen.getByRole('button', { name: forward ? 'Next month' : 'Previous month' }),
    );
  }
  throw new Error(`Could not navigate to ${format(target, 'MMMM yyyy')}`);
}

describe('calendar date synchronization', () => {
  it('opens on the current month with today selected and keeps the day when navigating', async () => {
    const user = userEvent.setup();
    const today = new Date();
    renderPage();

    expect(heading()).toBe(format(today, 'MMMM yyyy'));
    expect(screen.getByText(format(today, 'EEE, d MMMM'))).toBeInTheDocument();
    expect(cell(format(today, 'd MMMM yyyy'))).toHaveAttribute('aria-selected', 'true');

    const nextMonth = addMonths(today, 1);
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    const clampedDay = Math.min(
      today.getDate(),
      new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0).getDate(),
    );
    expect(
      cell(
        format(new Date(nextMonth.getFullYear(), nextMonth.getMonth(), clampedDay), 'd MMMM yyyy'),
      ),
    ).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(cell(format(today, 'd MMMM yyyy'))).toHaveAttribute('aria-selected', 'true');
  });

  it('renders February lengths including leap years', () => {
    renderPage();

    goToMonth(new Date(2028, 1, 1));
    expect(
      screen
        .getAllByRole('gridcell')
        .some((day) => day.getAttribute('aria-label') === '29 February 2028'),
    ).toBe(true);

    goToMonth(new Date(2030, 1, 1));
    expect(
      screen
        .getAllByRole('gridcell')
        .some((day) => day.getAttribute('aria-label') === '29 February 2030'),
    ).toBe(false);
    expect(
      screen
        .getAllByRole('gridcell')
        .some((day) => day.getAttribute('aria-label') === '28 February 2030'),
    ).toBe(true);
  });

  it('shows only genuine entries belonging to the selected date', () => {
    const today = new Date();
    const eventDate = dayKey(addDays(today, 2));
    localStorage.setItem(
      KEYS.calendarEvents,
      JSON.stringify({
        v: SCHEMA_VERSION,
        data: [
          {
            id: 'e1',
            title: 'Orientation',
            description: '',
            location: '',
            startDate: eventDate,
            endDate: eventDate,
            allDay: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
      }),
    );
    renderPage();

    const eventDay = new Date(`${eventDate}T12:00:00`);
    fireEvent.click(cell(`${format(eventDay, 'd MMMM yyyy')}, 1 item`));
    expect(
      within(screen.getByRole('region', { name: 'Events' })).getByText('Orientation'),
    ).toBeInTheDocument();

    const followingDay = new Date(`${dayKey(addDays(eventDay, 1))}T12:00:00`);
    fireEvent.click(cell(format(followingDay, 'd MMMM yyyy')));
    expect(screen.queryByRole('region', { name: 'Events' })).not.toBeInTheDocument();
  });

  it('does not fabricate events on an empty calendar', () => {
    renderPage();
    expect(screen.queryByText(/Christmas|OS exam|Submit record|CN report/)).not.toBeInTheDocument();
  });
});
