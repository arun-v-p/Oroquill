import { addDays, format } from 'date-fns';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CalendarPage,
  calendarHolidayKind,
  isFullDayHoliday,
  isSecondOrFourthSaturday,
} from '../src/pages/CalendarPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import { IcsTransfer } from '../src/features/ics/IcsTransfer';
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

function timetableForToday() {
  const today = new Date();
  return {
    id: `class-${today.getDay()}`,
    day: today.getDay(),
    startTime: '09:00',
    endTime: '10:00',
    subject: 'Physics',
    room: 'Lab 1',
    note: '',
  };
}

describe('Calendar breaks and no-class rules', () => {
  beforeEach(() => localStorage.clear());

  it('identifies 2nd and 4th Saturdays only', () => {
    expect(isSecondOrFourthSaturday(new Date(2026, 11, 12))).toBe(true);
    expect(isSecondOrFourthSaturday(new Date(2026, 11, 26))).toBe(true);
    expect(isSecondOrFourthSaturday(new Date(2026, 11, 5))).toBe(false);
    expect(isSecondOrFourthSaturday(new Date(2026, 11, 19))).toBe(false);
    expect(isSecondOrFourthSaturday(new Date(2026, 11, 13))).toBe(false);
  });

  it('treats only full-day public holidays as class-suppressing holidays', () => {
    const base = {
      id: 'event-1',
      title: 'Republic Day',
      description: 'Public holiday (India / Kerala)',
      location: '',
      startDate: '2026-01-26',
      endDate: '2026-01-26',
      allDay: false,
      startTime: '00:00',
      endTime: '23:59',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    expect(calendarHolidayKind(base)).toBe('public_holiday');
    expect(isFullDayHoliday(base)).toBe(true);
    expect(isFullDayHoliday({ ...base, startTime: '09:00', endTime: '10:00' })).toBe(false);
    expect(
      isFullDayHoliday({
        ...base,
        title: 'Puthuvalsara Dinam',
        description: 'Transfer workday (transfer_workday)',
      }),
    ).toBe(false);
    expect(
      isFullDayHoliday({ ...base, allDay: true, startTime: undefined, endTime: undefined }),
    ).toBe(true);
  });

  it('adds, edits, and deletes a break range that suppresses recurring classes', async () => {
    const user = userEvent.setup();
    const today = new Date();
    const todayKey = dayKey(today);
    persistCollection(KEYS.timetable, [timetableForToday()]);
    renderCalendar();

    expect(
      within(screen.getByRole('region', { name: 'Classes' })).getByText('Physics'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Break ranges/ }));
    const dialog = screen.getByRole('dialog', { name: 'Break ranges' });
    await user.type(within(dialog).getByLabelText('Break title'), 'Christmas Vacation');
    fireEvent.change(within(dialog).getByLabelText('Break start date'), {
      target: { value: todayKey },
    });
    fireEvent.change(within(dialog).getByLabelText('Break end date'), {
      target: { value: todayKey },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Add break' }));

    expect(screen.queryByRole('dialog', { name: 'Break ranges' })).not.toBeInTheDocument();
    const classes = screen.getByRole('region', { name: 'Classes' });
    expect(within(classes).queryByText('Physics')).not.toBeInTheDocument();
    expect(within(classes).getByText('No classes · Christmas Vacation')).toBeInTheDocument();
    const todayCell = screen.getByRole('gridcell', {
      name: new RegExp(`^${format(today, 'd MMMM yyyy')}`),
    });
    expect(todayCell).toHaveClass('break');
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(KEYS.settings) ?? '{}');
      expect(stored.data.calendarBreaks).toEqual([
        expect.objectContaining({ title: 'Christmas Vacation', startDate: todayKey }),
      ]);
    });

    await user.click(screen.getByRole('button', { name: /^Break ranges/ }));
    const savedDialog = screen.getByRole('dialog', { name: 'Break ranges' });
    expect(within(savedDialog).getByText('Christmas Vacation')).toBeInTheDocument();
    await user.click(
      within(savedDialog).getByRole('button', { name: 'Edit break Christmas Vacation' }),
    );
    fireEvent.change(within(savedDialog).getByLabelText('Break title'), {
      target: { value: 'Winter Vacation' },
    });
    await user.click(within(savedDialog).getByRole('button', { name: 'Save break' }));
    expect(
      within(screen.getByRole('region', { name: 'Classes' })).getByText(
        'No classes · Winter Vacation',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Break ranges/ }));
    const deleteDialog = screen.getByRole('dialog', { name: 'Break ranges' });
    await user.click(
      within(deleteDialog).getByRole('button', { name: 'Delete break Winter Vacation' }),
    );
    expect(
      within(screen.getByRole('region', { name: 'Classes' })).getByText('Physics'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(
      within(screen.getByRole('region', { name: 'Classes' })).getByText(
        'No classes · Winter Vacation',
      ),
    ).toBeInTheDocument();
  });

  it('suppresses recurring classes on full-day public holidays', () => {
    const today = new Date();
    const todayKey = dayKey(today);
    persistCollection(KEYS.timetable, [timetableForToday()]);
    persistCollection(KEYS.calendarEvents, [
      {
        id: 'holiday-1',
        title: 'Republic Day',
        description: 'Public holiday (India / Kerala)',
        location: '',
        startDate: todayKey,
        endDate: todayKey,
        allDay: false,
        startTime: '00:00',
        endTime: '23:59',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    renderCalendar();

    const classes = screen.getByRole('region', { name: 'Classes' });
    expect(within(classes).queryByText('Physics')).not.toBeInTheDocument();
    expect(within(classes).getByText('No classes · Republic Day')).toBeInTheDocument();
  });

  it('marks 2nd/4th Saturdays red and suppresses classes when toggled', async () => {
    const user = userEvent.setup();
    const today = new Date();
    const year = today.getFullYear();
    const month = today.getMonth();
    const secondSaturday = new Date(year, month, 1);
    secondSaturday.setDate(1 + ((6 - secondSaturday.getDay() + 7) % 7) + 7);
    const firstSaturday = new Date(secondSaturday);
    firstSaturday.setDate(secondSaturday.getDate() - 7);
    persistCollection(KEYS.timetable, [
      {
        id: 'sat-class',
        day: 6,
        startTime: '09:00',
        endTime: '10:00',
        subject: 'Saturday Lab',
        room: '',
        note: '',
      },
    ]);
    renderCalendar();

    fireEvent.click(
      screen.getByRole('gridcell', {
        name: new RegExp(`^${format(secondSaturday, 'd MMMM yyyy')}`),
      }),
    );
    expect(
      within(screen.getByRole('region', { name: 'Classes' })).getByText('Saturday Lab'),
    ).toBeInTheDocument();

    const toggle = screen.getByRole('checkbox', { name: '2nd & 4th Sat off' });
    await user.click(toggle);
    expect(toggle).toBeChecked();
    const saturdayCell = screen.getByRole('gridcell', {
      name: new RegExp(`^${format(secondSaturday, 'd MMMM yyyy')}`),
    });
    expect(saturdayCell).toHaveClass('off-sat');
    expect(within(saturdayCell).getByText('Off')).toBeInTheDocument();
    const classes = screen.getByRole('region', { name: 'Classes' });
    expect(within(classes).queryByText('Saturday Lab')).not.toBeInTheDocument();
    expect(within(classes).getByText('No classes · 2nd & 4th Sat off')).toBeInTheDocument();

    const firstSaturdayCell = screen.getByRole('gridcell', {
      name: new RegExp(`^${format(firstSaturday, 'd MMMM yyyy')}`),
    });
    expect(firstSaturdayCell).not.toHaveClass('off-sat');
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(KEYS.settings) ?? '{}');
      expect(stored.data.secondFourthSaturdayOff).toBe(true);
    });
  });

  it('keeps a category-only imported holiday in the Holiday jump dropdown', async () => {
    const year = new Date().getFullYear();
    const holidayIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:holiday-import@example.test',
      `DTSTART;VALUE=DATE:${year}0105`,
      `DTEND;VALUE=DATE:${year}0106`,
      'CATEGORIES:HOLIDAY',
      'SUMMARY:Imported Founders Day',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const user = userEvent.setup();
    render(
      <AppStoreProvider>
        <IcsTransfer />
        <CalendarPage />
      </AppStoreProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Import ICS' }));
    const file = new File([holidayIcs], 'holiday.ics', { type: 'text/calendar' });
    Object.defineProperty(file, 'text', { value: async () => holidayIcs });
    fireEvent.change(screen.getByLabelText('Choose an iCalendar file'), {
      target: { files: [file] },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Import iCalendar file' });
    await user.click(within(dialog).getByRole('button', { name: 'Import 1 event' }));

    const holidaySelect = await screen.findByRole('combobox', { name: 'Holiday' });
    expect(
      within(holidaySelect).getByRole('option', { name: /Imported Founders Day/ }),
    ).toBeInTheDocument();
    const stored = await waitFor(() => {
      const parsed = JSON.parse(localStorage.getItem(KEYS.calendarEvents) ?? '{}');
      expect(parsed.data?.[0]?.category).toBe('HOLIDAY');
      return parsed;
    });
    expect(stored.data[0].title).toBe('Imported Founders Day');
  });

  it('shows a break across an inclusive date range including the stored range endpoints', async () => {
    const user = userEvent.setup();
    const start = new Date();
    const end = addDays(start, 2);
    persistCollection(KEYS.timetable, [timetableForToday()]);
    persistCollection(KEYS.settings, {
      calendarBreaks: [
        {
          id: 'break-1',
          title: 'Christmas Vacation',
          startDate: dayKey(start),
          endDate: dayKey(end),
        },
      ],
    });
    renderCalendar();

    expect(
      within(screen.getByRole('region', { name: 'Classes' })).getByText(
        'No classes · Christmas Vacation',
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Break ranges/ }));
    expect(
      within(screen.getByRole('dialog', { name: 'Break ranges' })).getByText('Christmas Vacation'),
    ).toBeInTheDocument();
  });
});
