import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { AccountProfileProvider } from '../src/features/sync/AccountProfile';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import { TimetablePage } from '../src/pages/TimetablePage';
import { DeadlinesPage } from '../src/pages/DeadlinesPage';
import { ExamTimetablePage } from '../src/pages/ExamTimetablePage';
import { TimerPage } from '../src/pages/TimerPage';
import { RevisionPage } from '../src/pages/RevisionPage';
import { NotesPage } from '../src/pages/NotesPage';
import { MaterialsPage } from '../src/pages/MaterialsPage';
import { SettingsPage } from '../src/pages/SettingsPage';
import { dayKey } from '../src/lib/dates';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function renderPage(page: React.ReactNode) {
  return render(<AppStoreProvider>{page}</AppStoreProvider>);
}

function stored(key: string): { v: number; data: unknown[] } {
  return JSON.parse(localStorage.getItem(key) ?? '{}');
}

describe('dark-glass data integrity corrections', () => {
  it('marks the real current day in the timetable', () => {
    const today = new Date();
    renderPage(<TimetablePage theme="dark" />);
    expect(
      screen.getByText(new RegExp(`${DAY_NAMES[today.getDay()]} · today`)),
    ).toBeInTheDocument();
    expect(screen.queryByText('Mon · today')).not.toBeInTheDocument();
    expect(screen.queryByText(/December/)).not.toBeInTheDocument();
  });

  it('adds a class on the selected day and time', async () => {
    const user = userEvent.setup();
    renderPage(<TimetablePage theme="dark" />);
    await user.click(screen.getByRole('button', { name: /Class/ }));
    await user.type(screen.getByLabelText('Subject'), 'Algorithms');
    fireEvent.change(screen.getByLabelText('Class day'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Class start time'), { target: { value: '14:30' } });
    await user.click(screen.getByRole('button', { name: 'Add class' }));

    expect(await screen.findByText('Class added to Wed, 14:30')).toBeInTheDocument();
    await waitFor(() => expect(stored(KEYS.timetable).data).toHaveLength(1));
    expect(stored(KEYS.timetable).data[0]).toMatchObject({
      day: 3,
      startTime: '14:30',
      endTime: '15:30',
      subject: 'Algorithms',
    });
  });

  it('shows an honest empty state on the deadlines page', () => {
    renderPage(<DeadlinesPage />);
    expect(screen.getByText('0 active deadlines')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Active deadlines' })).toBeInTheDocument();
    for (const fabricated of [
      'Python lab record',
      'OS assignment 3',
      'CN lab report',
      '2 overdue · 3 due this week',
      'Q1–Q5',
      '7 Dec 2026, 18:00',
    ]) {
      expect(screen.queryByText(fabricated)).not.toBeInTheDocument();
    }
  });

  it('shows only stored exams and no fabricated metrics or syllabus', () => {
    renderPage(<ExamTimetablePage />);
    expect(screen.getByText('No exams scheduled yet.')).toBeInTheDocument();
    expect(screen.getByText('No upcoming exams')).toBeInTheDocument();
    for (const fabricated of [
      'Operating Systems',
      'DBMS',
      'Computer Networks',
      '8 days',
      '40%',
      'OS syllabus',
      'M3 Deadlocks',
    ]) {
      expect(screen.queryByText(fabricated)).not.toBeInTheDocument();
    }
    expect(screen.getByText('Scheduled exams')).toBeInTheDocument();
  });

  it('shows no fabricated timer subjects, history or false persistence claim', () => {
    renderPage(<TimerPage />);
    expect(screen.getByText('No focus time recorded today.')).toBeInTheDocument();
    expect(screen.getByText('No sessions recorded today.')).toBeInTheDocument();
    for (const fabricated of [
      'Deadlocks',
      'OS · Deadlocks',
      'DS · Trees',
      'keeps running on other pages',
    ]) {
      expect(screen.queryByText(fabricated)).not.toBeInTheDocument();
    }
  });

  it('shows an honest empty state for revision plans', () => {
    renderPage(<RevisionPage />);
    expect(screen.getByText('No revision plans yet.')).toBeInTheDocument();
    for (const fabricated of ['Paging', 'Deadlocks', '9 reviews this week', 'Spaced review']) {
      expect(screen.queryByText(fabricated)).not.toBeInTheDocument();
    }
  });

  it('shows only stored notes and no fabricated note content', () => {
    renderPage(<NotesPage />);
    expect(screen.getByText('0 notes · 0 pinned')).toBeInTheDocument();
    expect(screen.getByText('No notes yet.')).toBeInTheDocument();
    expect(screen.getByText('Select a note to read it.')).toBeInTheDocument();
    for (const fabricated of [
      'Deadlock conditions',
      'Normal forms',
      '24 notes · 3 pinned',
      'Four conditions must hold together:',
    ]) {
      expect(screen.queryByText(fabricated)).not.toBeInTheDocument();
    }
  });

  it('shows only stored materials and links', () => {
    renderPage(<MaterialsPage />);
    expect(screen.getByText('No folders yet.')).toBeInTheDocument();
    expect(screen.getByText('No files uploaded yet.')).toBeInTheDocument();
    expect(screen.getByText('No resource links yet.')).toBeInTheDocument();
    for (const fabricated of [
      'Module 3 notes.pdf',
      'DBMS record',
      '18 items · 42 MB',
      'Page 1 of 12',
    ]) {
      expect(screen.queryByText(fabricated)).not.toBeInTheDocument();
    }
  });

  it('shows only real subjects in Settings', async () => {
    // Phase 2 made Settings profile-aware; render it inside the real provider.
    render(
      <AccountProfileProvider>
        <AppStoreProvider>
          <SettingsPage />
        </AppStoreProvider>
      </AccountProfileProvider>,
    );
    expect(await screen.findByText('No subjects yet.')).toBeInTheDocument();
    for (const fabricated of [
      'Data Structures',
      'Operating Systems',
      'KTU 2019',
      'Attendance minimum',
      'Last backup: never',
    ]) {
      expect(screen.queryByText(fabricated)).not.toBeInTheDocument();
    }
  });

  it('renders a real revision plan from persisted data', () => {
    const now = new Date().toISOString();
    localStorage.setItem(
      KEYS.revisionPlans,
      JSON.stringify({
        v: SCHEMA_VERSION,
        data: [
          {
            id: 'plan-1',
            title: 'Calculus final',
            examAt: `${dayKey(new Date(now))}T09:00`,
            subjectIds: ['math'],
            materialIds: [],
            targetSessionMinutes: 45,
            sessions: [
              {
                id: 'session-1',
                subjectId: 'math',
                materialIds: [],
                scheduledDate: dayKey(new Date(now)),
                scheduledTime: '09:00',
                durationMinutes: 45,
                completed: false,
                createdAt: now,
                updatedAt: now,
              },
            ],
            status: 'active',
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
    );
    renderPage(<RevisionPage />);
    expect(screen.getByText('Calculus final')).toBeInTheDocument();
    expect(screen.getByText('1 plan · 0 of 1 sessions complete')).toBeInTheDocument();
  });
});
