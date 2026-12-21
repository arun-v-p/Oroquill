import { format } from 'date-fns';
import { fireEvent, render, screen, within } from '@testing-library/react';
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

describe('Calendar layers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders one compact dot per active layer and full selected-day items, filtered by layer', () => {
    const today = new Date();
    persistCollection(KEYS.timetable, [
      {
        id: 'class-physics',
        day: today.getDay(),
        startTime: '09:00',
        endTime: '10:00',
        subject: 'Physics',
        room: 'Lab 1',
        note: '',
      },
      {
        id: 'class-maths',
        day: today.getDay(),
        startTime: '10:15',
        endTime: '11:15',
        subject: 'Mathematics',
        room: 'Room 2',
        note: '',
      },
    ]);
    renderCalendar();

    const todayCell = screen.getByRole('gridcell', {
      name: `${format(today, 'd MMMM yyyy')}, 2 items`,
    });
    expect(screen.getByRole('grid').closest('.calendar-layout')).not.toBeNull();
    expect(todayCell).toHaveAccessibleDescription('Classes 2');
    const tools = screen.getByRole('button', { name: /Tools/ });
    expect(tools).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(tools);
    expect(tools).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('combobox', { name: 'Holiday' })).toBeInTheDocument();
    const dots = todayCell.querySelectorAll('.cal-dot');
    expect(dots).toHaveLength(1);
    expect(dots[0]).toHaveClass('ev', 'ev--classes', 'cal-dot');
    expect(dots[0]).toHaveAttribute('data-layer', 'Classes');
    expect((dots[0] as HTMLElement).style.getPropertyValue('--weight')).toBe('2');
    expect(dots[0]).toHaveAttribute('title', expect.stringContaining('Physics'));
    expect(dots[0]).toHaveAttribute('title', expect.stringContaining('Mathematics'));
    expect(todayCell).not.toHaveTextContent('Physics');
    expect(todayCell).not.toHaveTextContent('Mathematics');

    const classesRegion = screen.getByRole('region', { name: 'Classes' });
    expect(within(classesRegion).getByText('Physics')).toBeInTheDocument();
    expect(within(classesRegion).getByText('Mathematics')).toBeInTheDocument();
    expect(classesRegion).toHaveTextContent('09:00-10:00');
    expect(classesRegion).toHaveTextContent('Lab 1');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Classes layer' }));
    const hiddenCell = screen.getByRole('gridcell', {
      name: format(today, 'd MMMM yyyy'),
    });
    expect(hiddenCell.querySelector('.cal-dot')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Classes' })).not.toBeInTheDocument();
  });

  it('renders at most one dot for each active layer when four layers share a day', () => {
    const today = new Date();
    const date = dayKey(today);
    persistCollection(KEYS.timetable, [
      {
        id: 'class-1',
        day: today.getDay(),
        startTime: '09:00',
        endTime: '10:00',
        subject: 'Physics',
        room: 'Lab 1',
        note: '',
      },
      {
        id: 'class-2',
        day: today.getDay(),
        startTime: '10:15',
        endTime: '11:15',
        subject: 'Mathematics',
        room: 'Room 2',
        note: '',
      },
    ]);
    persistCollection(KEYS.deadlines, [
      {
        id: 'deadline-1',
        title: 'Lab report',
        subject: 'Physics',
        description: '',
        dueDate: date,
        dueTime: '',
        priority: 'high',
        completed: false,
        createdAt: new Date().toISOString(),
      },
    ]);
    persistCollection('studydesk.examTimetable', [
      {
        id: 'exam-1',
        subject: 'Calculus final',
        date,
        startTime: '09:00',
        endTime: '12:00',
        room: '',
        note: '',
        validFrom: '2020-01-01',
        validUntil: '2099-12-31',
      },
    ]);
    persistCollection(KEYS.calendarEvents, [
      {
        id: 'event-1',
        title: 'Orientation',
        description: '',
        location: '',
        startDate: date,
        endDate: date,
        allDay: false,
        startTime: '10:00',
        endTime: '11:00',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    renderCalendar();

    const todayCell = screen.getByRole('gridcell', {
      name: `${format(today, 'd MMMM yyyy')}, 5 items`,
    });
    const dots = Array.from(todayCell.querySelectorAll('.cal-dot'));
    expect(dots).toHaveLength(4);
    expect(dots.map((dot) => dot.getAttribute('data-layer'))).toEqual([
      'Classes',
      'Tasks',
      'Exams',
      'Events',
    ]);
    expect(todayCell).not.toHaveTextContent('Physics');
    expect(todayCell).not.toHaveTextContent('Lab report');
    expect(todayCell).not.toHaveTextContent('Calculus final');
    expect(todayCell).not.toHaveTextContent('Orientation');

    const classesRegion = screen.getByRole('region', { name: 'Classes' });
    expect(within(classesRegion).getByText('Physics')).toBeInTheDocument();
    expect(within(classesRegion).getByText('Mathematics')).toBeInTheDocument();
  });

  it('keeps six month-cell classes compact while listing every class in the selected-day panel', () => {
    const today = new Date();
    const titles = [
      'Advanced Numerical Methods and Partial Differential Equations',
      'Thermodynamics and Statistical Mechanics',
      'Object Oriented Programming Laboratory',
      'Linear Algebra and Matrix Computations',
      'Electromagnetic Field Theory',
      'Professional Communication and Ethics',
    ];
    persistCollection(
      KEYS.timetable,
      titles.map((subject, index) => ({
        id: `class-${index}`,
        day: today.getDay(),
        startTime: `${String(9 + index).padStart(2, '0')}:00`,
        endTime: `${String(10 + index).padStart(2, '0')}:00`,
        subject,
        room: `Room ${index + 1}`,
        note: '',
      })),
    );
    renderCalendar();

    const todayCell = screen.getByRole('gridcell', {
      name: `${format(today, 'd MMMM yyyy')}, 6 items`,
    });
    expect(todayCell.querySelectorAll('.cal-dot')).toHaveLength(1);
    for (const title of titles) {
      expect(todayCell).not.toHaveTextContent(title);
    }

    const classesRegion = screen.getByRole('region', { name: 'Classes' });
    for (const title of titles) {
      expect(within(classesRegion).getByText(title)).toBeInTheDocument();
    }
  });

  it('styles Sunday headers and date numbers in red', () => {
    const today = new Date();
    renderCalendar();

    expect(within(screen.getByRole('grid')).getByText('Sun')).toHaveClass('wd', 'sun');
    const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const firstSunday = new Date(firstOfMonth);
    firstSunday.setDate(1 + ((7 - firstOfMonth.getDay()) % 7));
    const sundayCell = screen.getByRole('gridcell', {
      name: format(firstSunday, 'd MMMM yyyy'),
    });
    expect(sundayCell).toHaveClass('sun');
    expect(within(sundayCell).getByText(String(firstSunday.getDate()))).toHaveClass('cal-daynum');
  });

  it('styles imported holiday events with a red badge and dot while keeping the Events layer', () => {
    const today = new Date();
    const eventDate = dayKey(today);
    persistCollection(KEYS.calendarEvents, [
      {
        id: 'holiday-1',
        title: 'Republic Day',
        description: 'Public holiday (India / Kerala)',
        location: '',
        startDate: eventDate,
        endDate: eventDate,
        allDay: false,
        startTime: '00:00',
        endTime: '23:59',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    renderCalendar();

    const todayCell = screen.getByRole('gridcell', {
      name: `${format(today, 'd MMMM yyyy')}, 1 item`,
    });
    expect(todayCell).toHaveClass('holiday');
    expect(within(todayCell).getByText('Holiday')).toBeInTheDocument();
    expect(todayCell).not.toHaveTextContent('Republic Day');
    const dot = todayCell.querySelector('.cal-dot[data-layer="Events"]');
    expect(dot).toHaveClass('ev', 'ev--events', 'cal-dot--holiday');
    expect(dot).toHaveAttribute('data-holiday', 'true');
    expect(dot).toHaveAttribute('title', expect.stringContaining('Republic Day'));
    expect(
      within(screen.getByRole('region', { name: 'Events' })).getByText('Republic Day'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Selected date' })).getByText('Republic Day'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Events layer' }));
    const hiddenCell = screen.getByRole('gridcell', { name: format(today, 'd MMMM yyyy') });
    expect(hiddenCell).not.toHaveClass('holiday');
    expect(hiddenCell.querySelector('.cal-dot')).toBeNull();
    expect(within(hiddenCell).queryByText('Holiday')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Events' })).not.toBeInTheDocument();
  });

  it('styles transfer workdays with a distinct badge and dot', () => {
    const today = new Date();
    const eventDate = dayKey(today);
    persistCollection(KEYS.calendarEvents, [
      {
        id: 'workday-1',
        title: 'Puthuvalsara Dinam',
        description:
          'Transfer workday (transfer_workday) · Regional name: Puthuvalsara Dinam · Region: Kerala',
        location: '',
        startDate: eventDate,
        endDate: eventDate,
        allDay: false,
        startTime: '00:00',
        endTime: '23:59',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    renderCalendar();

    const todayCell = screen.getByRole('gridcell', {
      name: `${format(today, 'd MMMM yyyy')}, 1 item`,
    });
    expect(todayCell).toHaveClass('transfer-workday');
    expect(todayCell).not.toHaveClass('holiday');
    expect(within(todayCell).getByText('Workday')).toBeInTheDocument();
    const dot = todayCell.querySelector('.cal-dot[data-layer="Events"]');
    expect(dot).toHaveClass('cal-dot--workday');
    expect(dot).not.toHaveClass('cal-dot--holiday');
    expect(dot).toHaveAttribute('data-transfer-workday', 'true');
    expect(dot).not.toHaveAttribute('data-holiday');

    const hero = screen.getByRole('region', { name: 'Selected date' });
    expect(within(hero).getByText('Puthuvalsara Dinam')).toBeInTheDocument();
    expect(within(hero).getByText('Workday')).toBeInTheDocument();
  });

  it('shows classes imported through the Calendar template modal', async () => {
    const user = userEvent.setup();
    const today = new Date();
    renderCalendar();

    await user.click(screen.getByRole('button', { name: 'Import Template (JSON / CSV)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import template' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Template JSON or CSV' }), {
      target: {
        value: JSON.stringify({
          format: 'studydesk-template',
          version: 1,
          name: 'Weekly classes',
          kind: 'academic_weekly',
          items: [
            {
              title: 'Organic Chemistry',
              dayOfWeek: today.getDay(),
              startTime: '11:00',
              endTime: '12:00',
              room: 'Room 4',
            },
          ],
        }),
      },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Preview items' }));
    await user.click(within(dialog).getByRole('button', { name: 'Import 1 item' }));
    await screen.findByText(/Imported 1 item/);

    const todayCell = screen.getByRole('gridcell', {
      name: `${format(today, 'd MMMM yyyy')}, 1 item`,
    });
    expect(todayCell.querySelectorAll('.cal-dot[data-layer="Classes"]')).toHaveLength(1);
    expect(todayCell).not.toHaveTextContent('Organic Chemistry');

    const classesRegion = screen.getByRole('region', { name: 'Classes' });
    expect(within(classesRegion).getByText('Organic Chemistry')).toBeInTheDocument();
    expect(classesRegion).toHaveTextContent('11:00-12:00');
    expect(classesRegion).toHaveTextContent('Room 4');
  });
});
