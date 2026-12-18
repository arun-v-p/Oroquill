import { format } from 'date-fns';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { CalendarPage, calendarDateHero } from '../src/pages/CalendarPage';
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

function heading() {
  return screen.getByRole('heading', { name: /^\w+ \d{4}$/ }).textContent ?? '';
}

describe('Calendar date hero', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('calculates day of year, week number and relative day labels with local dates', () => {
    expect(calendarDateHero('2026-03-01', '2026-02-26')).toEqual({
      dayOfYear: 60,
      weekNumber: 9,
      relativeDays: 3,
      relativeLabel: '3 days later',
    });
    expect(calendarDateHero('2026-03-01', '2026-03-01')).toMatchObject({
      relativeDays: 0,
      relativeLabel: 'Today',
    });
    expect(calendarDateHero('2026-03-02', '2026-03-01')).toMatchObject({
      relativeDays: 1,
      relativeLabel: '1 day later',
    });
    expect(calendarDateHero('2026-02-28', '2026-04-01')).toMatchObject({
      relativeDays: -32,
      relativeLabel: '32 days ago',
    });
    expect(calendarDateHero('2028-12-31', '2028-12-31')).toMatchObject({
      dayOfYear: 366,
      relativeLabel: 'Today',
    });
  });

  it('renders the selected day box, month, day/week and relative offset', () => {
    const today = new Date();
    renderCalendar();

    const hero = screen.getByRole('region', { name: 'Selected date' });
    const details = calendarDateHero(dayKey(today), dayKey(today));
    expect(within(hero).getByText(format(today, 'EEE. d'))).toBeInTheDocument();
    expect(within(hero).getByText(format(today, 'MMMM yyyy'))).toBeInTheDocument();
    expect(
      within(hero).getByText(`Day ${details.dayOfYear}, Week ${details.weekNumber}`),
    ).toBeInTheDocument();
    expect(within(hero).getByText('Today')).toBeInTheDocument();
  });

  it('navigates with Month, Year and Holiday jump controls and resets with Today', async () => {
    const user = userEvent.setup();
    const today = new Date();
    const currentYear = today.getFullYear();
    const holidayMonth = (today.getMonth() + 5) % 12;
    const holidayDate = new Date(currentYear, holidayMonth, 14);
    const nextYearDate = new Date(currentYear + 1, holidayMonth, 15);
    persistCollection(KEYS.calendarEvents, [
      {
        id: 'holiday-1',
        title: 'Republic Day',
        description: 'Public holiday (public_holiday) - Regional name: Republic Dinam',
        location: '',
        startDate: dayKey(holidayDate),
        endDate: dayKey(holidayDate),
        allDay: false,
        startTime: '00:00',
        endTime: '23:59',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'holiday-2',
        title: 'Future Holiday',
        description: 'Public holiday (public_holiday)',
        location: '',
        startDate: dayKey(nextYearDate),
        endDate: dayKey(nextYearDate),
        allDay: false,
        startTime: '00:00',
        endTime: '23:59',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    renderCalendar();

    const monthSelect = screen.getByRole('combobox', { name: 'Month' });
    const yearSelect = screen.getByRole('combobox', { name: 'Year' });
    expect(monthSelect).toHaveValue(String(today.getMonth()));
    expect(yearSelect).toHaveValue(String(currentYear));

    const holidaySelect = screen.getByRole('combobox', { name: 'Holiday' });
    expect(within(holidaySelect).getByRole('option', { name: /Republic Day/ })).toBeInTheDocument();
    expect(
      within(holidaySelect).queryByRole('option', { name: /Future Holiday/ }),
    ).not.toBeInTheDocument();

    await user.selectOptions(holidaySelect, dayKey(holidayDate));
    expect(heading()).toBe(format(holidayDate, 'MMMM yyyy'));
    expect(
      screen.getByRole('gridcell', {
        name: new RegExp(`^${format(holidayDate, 'd MMMM yyyy')}`),
      }),
    ).toHaveAttribute('aria-selected', 'true');

    const selectedMonth = (holidayMonth + 1) % 12;
    await user.selectOptions(monthSelect, String(selectedMonth));
    expect(heading()).toBe(format(new Date(currentYear, selectedMonth, 1), 'MMMM yyyy'));

    await user.selectOptions(yearSelect, String(currentYear + 1));
    expect(heading()).toBe(format(new Date(currentYear + 1, selectedMonth, 1), 'MMMM yyyy'));

    const nextYearHolidaySelect = screen.getByRole('combobox', { name: 'Holiday' });
    expect(
      within(nextYearHolidaySelect).getByRole('option', { name: /Future Holiday/ }),
    ).toBeInTheDocument();
    expect(
      within(nextYearHolidaySelect).queryByRole('option', { name: /Republic Day/ }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Today' }));
    expect(heading()).toBe(format(today, 'MMMM yyyy'));
    expect(screen.getByRole('gridcell', { name: format(today, 'd MMMM yyyy') })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('wires Start Day to Settings.weekStartsOn and reorders weekday headers', async () => {
    const user = userEvent.setup();
    renderCalendar();

    expect(screen.getByRole('grid').querySelector('.wd')?.textContent).toBe('Mon');
    const startDay = screen.getByRole('group', { name: 'Start Day' });
    await user.click(within(startDay).getByRole('button', { name: 'Sun' }));

    expect(screen.getByRole('grid').querySelector('.wd')?.textContent).toBe('Sun');
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(KEYS.settings) ?? '{}').data.weekStartsOn).toBe(0),
    );

    await user.click(within(startDay).getByRole('button', { name: 'Mon' }));
    expect(screen.getByRole('grid').querySelector('.wd')?.textContent).toBe('Mon');
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem(KEYS.settings) ?? '{}').data.weekStartsOn).toBe(1),
    );
  });
});
