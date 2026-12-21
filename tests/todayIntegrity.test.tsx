import { buildDayline } from '../src/features/today/dayline';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { NotesPage } from '../src/pages/NotesPage';
import { DeadlinesPage } from '../src/pages/DeadlinesPage';
import { fireEvent } from '@testing-library/react';
import { vi, afterEach, beforeEach } from 'vitest';
import { format } from 'date-fns';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TodayPage } from '../src/pages/TodayPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';

function renderPage() {
  return render(
    <AppStoreProvider>
      <TodayPage theme="dark" />
    </AppStoreProvider>,
  );
}

function save(key: string, data: unknown[]) {
  localStorage.setItem(key, JSON.stringify({ v: SCHEMA_VERSION, data }));
}

const FABRICATED = [
  'Data Structures',
  'Computer Networks',
  'Python lab record',
  'OS assignment 3',
  'CN lab report',
  'Dbms Lab',
  'DBMS record',
  'Room B110',
  '11:00',
  'in 1h 20m',
  'Keep it going!',
];

describe('Today page data integrity', () => {
  it('shows honest empty states with no sample records', () => {
    localStorage.clear();
    renderPage();

    for (const text of FABRICATED) expect(screen.queryByText(text)).not.toBeInTheDocument();

    expect(screen.getByText(/No classes scheduled for/i)).toBeInTheDocument();
    expect(screen.getByText('Nothing scheduled')).toBeInTheDocument();
    expect(screen.getByText('No open tasks.')).toBeInTheDocument();
    expect(screen.getByText('Nothing due yet.')).toBeInTheDocument();
    expect(screen.getByText('Add a task to start your day.')).toBeInTheDocument();
  });

  it('renders only records from the store when data exists', () => {
    localStorage.clear();
    const now = new Date();
    save(KEYS.tasks, [
      {
        id: 't1',
        title: 'Write report',
        completed: false,
        createdAt: now.toISOString(),
        estimatedMinutes: 30,
        subtasks: [],
      },
    ]);
    save(KEYS.deadlines, [
      {
        id: 'd1',
        title: 'Project submission',
        subject: 'Physics',
        description: '',
        dueDate: format(
          new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2),
          'yyyy-MM-dd',
        ),
        dueTime: '18:00',
        priority: 'high',
        completed: false,
        createdAt: now.toISOString(),
      },
    ]);
    save(KEYS.timetable, [
      {
        id: 'c1',
        day: now.getDay(),
        startTime: '09:00',
        endTime: '10:00',
        subject: 'Applied Maths',
        room: 'Room 1',
        note: '',
      },
    ]);

    renderPage();

    expect(screen.getByText('Write report')).toBeInTheDocument();
    expect(screen.getByText('Project submission')).toBeInTheDocument();
    expect(screen.getAllByText('Applied Maths').length).toBeGreaterThan(0);
    for (const text of FABRICATED) expect(screen.queryByText(text)).not.toBeInTheDocument();
  });
});

describe('Selected day dashboard', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 5, 11));
  });
  afterEach(() => vi.useRealTimers());
  it.each([
    ['Note', 'New note title'],
    ['Deadline', 'Quick add'],
  ])('T06 opens the %s composer', (label, input) => {
    render(
      <MemoryRouter>
        <AppStoreProvider>
          <Routes>
            <Route path="/" element={<TodayPage theme="dark" />} />
            <Route path="/notes" element={<NotesPage />} />
            <Route path="/deadlines" element={<DeadlinesPage />} />
          </Routes>
        </AppStoreProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText(label, { selector: 'a' }));
    expect(screen.getByLabelText(input)).toHaveFocus();
  });
  const tasks = () =>
    save(KEYS.tasks, [
      { id: 'a', title: 'Inbox', createdAt: 'a', completed: false },
      {
        id: 'b',
        title: 'Future',
        createdAt: 'b',
        completed: false,
        dueDate: '2026-05-06',
        actualFocusMinutes: 42,
      },
      {
        id: 'c',
        title: 'Done',
        createdAt: 'c',
        completed: true,
        completedAt: new Date().toISOString(),
      },
    ]);
  it('T07 shares daily progress scope while retaining the task list', () => {
    tasks();
    renderPage();
    expect(screen.getByRole('img', { name: 'Completed Done at 11:00' })).toBeVisible();
    expect(screen.getByText('50%')).toBeVisible();
    expect(screen.getByText('1 of 2 tasks completed')).toBeVisible();
    expect(screen.getByText('Future')).toBeVisible();
    fireEvent.click(screen.getByLabelText('Next'));
    expect(screen.getByText('0 of 1 tasks')).toBeVisible();
    expect(screen.queryByRole('img', { name: /Completed Done/ })).toBeNull();
  });
  it('T08 labels cumulative focus', () => {
    tasks();
    renderPage();
    expect(screen.getByText('All-time task focus')).toBeVisible();
    expect(screen.getByText('42m')).toBeVisible();
  });
  const schedule = () =>
    save(KEYS.timetable, [
      { id: 'a', subject: 'Lab', day: 2, startTime: '09:00', endTime: '12:00' },
      { id: 'b', subject: 'Talk', day: 2, startTime: '10:00', endTime: '11:00' },
    ]);
  it('T09 lays out true durations on distinct overlap lanes', () => {
    schedule();
    renderPage();
    const lab = screen.getByTitle(/Lab ·/);
    expect(lab.style.width).toBe('25%');
    expect(lab.style.top).not.toBe(screen.getByTitle(/Talk ·/).style.top);
    expect(screen.getByText('In progress')).toBeVisible();
    const item = screen.getByRole('button', { name: /Lab/ });
    fireEvent.click(item);
    expect(item).toHaveAttribute('aria-pressed', 'true');
    expect(lab).toHaveAttribute('data-active', 'true');
  });
  it('T10 limits the marker to today and suppresses classes on breaks', () => {
    schedule();
    const view = renderPage();
    expect(screen.getByLabelText('Current time 11:00').style.left).toBe('25%');
    fireEvent.click(screen.getByLabelText('Next'));
    expect(screen.queryByLabelText(/Current time/)).toBeNull();
    view.unmount();
    localStorage.setItem(
      KEYS.settings,
      JSON.stringify({
        calendarBreaks: [
          { id: 'a', title: 'Reading week', startDate: '2026-05-05', endDate: '2026-05-05' },
        ],
      }),
    );
    renderPage();
    expect(screen.queryByTitle(/Lab ·/)).toBeNull();
    expect(screen.getByText(/Reading week/)).toBeVisible();
  });
});

describe('Dayline terrain', () => {
  const date = new Date(2026, 4, 5);
  const events = [
    {
      id: 'one',
      startDate: '2026-05-04',
      endDate: '2026-05-05',
      startTime: '22:30',
      endTime: '09:00',
      title: 'Overnight',
      allDay: false,
      description: '',
      location: '',
      createdAt: '',
      updatedAt: '',
    },
  ];
  it('clips overnight events and honors exclusive all-day end dates', () => {
    const line = buildDayline(
      date,
      [],
      [...events, { ...events[0]!, id: 'two', allDay: true }],
      [],
      [],
      [],
    );
    expect(line.stops.map((s) => s.range)).toEqual(['00:00–09:00']);
    expect(line.untimed).toHaveLength(0);
  });
  it('separates point deadlines from durations and uses the union of overlapping intervals for gaps', () => {
    const exam = {
      id: 'e',
      subject: 'A',
      date: '2026-05-05',
      startTime: '12:00',
      endTime: '13:00',
      validFrom: '2026-05-05',
      validUntil: '2026-05-05',
      room: '',
      note: '',
    };
    const due = {
      id: 'd',
      title: 'Due',
      subject: '',
      description: '',
      priority: 'high' as const,
      createdAt: '',
      completed: false,
      dueDate: exam.date,
      dueTime: '11:00',
    };
    const line = buildDayline(
      date,
      [
        {
          id: 'c',
          day: 2,
          startTime: '08:00',
          endTime: '10:00',
          subject: 'Lab',
          room: '',
          note: '',
        },
      ],
      events,
      [exam],
      [due, { ...due, id: 'all', dueTime: '' }],
      [],
    );
    expect(line.lanes).toBe(2);
    expect(line.gaps).toEqual(['10:00–12:00']);
    expect(line.untimed.map((s) => s.id)).toEqual(['deadline:all']);
    expect(line.stops.map((s) => s.kind)).toEqual(['Event', 'Class', 'Deadline', 'Exam']);
  });
});
