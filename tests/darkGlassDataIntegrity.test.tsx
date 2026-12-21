import { storageForProfile } from '../src/lib/safeStorage';
import { SEED_KEYS } from '../src/store/seed';
import { act, within, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, afterEach, vi, describe, expect, it } from 'vitest';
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

describe('Note interactions', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 3, 1, 10));
    localStorage.setItem(
      KEYS.notes,
      JSON.stringify({
        v: 2,
        data: Array.from({ length: 10 }, (_, i) => ({
          id: String(i),
          title: 'Memo ' + i,
          updatedAt: i === 9 ? 'bad' : new Date().toISOString(),
          content: 'Body ' + i,
          tags: ['tag' + i],
          pinned: false,
        })),
      }),
    );
    renderPage(<NotesPage />);
  });
  afterEach(() => vi.useRealTimers());
  const click = (title: string) => fireEvent.click(screen.getByText(title));
  const edit = () => fireEvent.click(screen.getByLabelText('Edit note'));
  it('captures a title and returns keyboard focus to the index', () => {
    const input = screen.getByLabelText('Quick capture');
    fireEvent.change(input, { target: { value: '  Lab observations  ' } });
    fireEvent.submit(input.closest('form')!);
    expect(screen.getByRole('heading', { name: 'Lab observations' })).toBeVisible();
    expect(screen.getByLabelText('Edit note')).toHaveFocus();
    click('Index');
    expect(screen.getByLabelText('Search notes')).toHaveFocus();
    expect(screen.getByRole('button', { name: /Lab observations/ })).toBeVisible();
  });
  it('T23 visibly edits and validates a title', () => {
    click('Memo 0');
    expect(screen.getByText('Edit')).toBeVisible();
    edit();
    const input = screen.getByLabelText('Note title');
    fireEvent.change(input, { target: { value: '  ' } });
    click('Save note');
    expect(screen.getByRole('alert')).toHaveTextContent('required');
    fireEvent.change(input, { target: { value: 'Edited' } });
    click('Save note');
    act(() => vi.advanceTimersByTime(200));
    expect(stored(KEYS.notes).data[0]).toMatchObject({ title: 'Edited' });
  });
  it('T24 promotes a pinned note beyond the first eight and allows unpinning', () => {
    click('Memo 9');
    expect(screen.getByText('Update time unavailable')).toBeVisible();
    click('Pin');
    expect(screen.getAllByRole('button', { name: /Memo/ })[0]).toHaveTextContent('Memo 9');
    click('Unpin');
    expect(screen.queryByText('Pinned')).toBeNull();
  });
  it('T25 trims and deduplicates tags and searches body and tags', () => {
    click('Memo 0');
    edit();
    fireEvent.change(screen.getByLabelText('Note tags'), {
      target: { value: ' math, math, , lab ' },
    });
    click('Save note');
    expect(screen.getAllByText('lab')).toHaveLength(1);
    for (const value of ['LAB', 'body 0']) {
      fireEvent.change(screen.getByLabelText('Search notes'), { target: { value } });
      expect(screen.getAllByRole('button', { name: /Memo/ })).toHaveLength(1);
    }
  });
  it('T26 closes stale drafts and restores the deleted record', () => {
    click('Memo 0');
    edit();
    click('Memo 1');
    expect(screen.queryByRole('dialog')).toBeNull();
    click('Delete');
    expect(screen.queryByText('Memo 1')).toBeNull();
    click('Undo');
    expect(screen.getByText('Memo 1')).toBeVisible();
  });
  it('T27 updates relative time and distinguishes no results from no notes', () => {
    click('Memo 0');
    act(() => vi.advanceTimersByTime(120000));
    expect(screen.getByText(/Updated 2 minutes ago/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Search notes'), { target: { value: 'no match' } });
    expect(screen.getByText('No matching notes.')).toBeVisible();
  });
});

describe('Settings safeguards', () => {
  async function settings() {
    render(
      <AccountProfileProvider>
        <AppStoreProvider>
          <SettingsPage />
        </AppStoreProvider>
      </AccountProfileProvider>,
    );
    fireEvent.click(await screen.findByText('Preferences'));
    return screen.findByText('Load sample term');
  }
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());
  it('T35 explains merge, scoped replacement and manual transfers', async () => {
    await settings();
    fireEvent.click(screen.getByText('Import backup'));
    expect(screen.getByText(/same ID/)).toBeVisible();
    fireEvent.click(screen.getByText('Replace'));
    expect(screen.getByText(/Older JSON contains no attachment/)).toBeVisible();
    expect(screen.getByText(/Cloud record sync is disabled in v1/)).toBeVisible();
  });
  it('T37 cancels sample replacement without writing sample data', async () => {
    const trigger = await settings();
    const writes = vi.spyOn(storageForProfile(null), 'setItem');
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: /sample term/ });
    expect(dialog).toHaveTextContent(/planner entries/);
    fireEvent.click(within(dialog).getByText('Cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes).not.toHaveBeenCalled();
  });
  it('T38 replaces only the five listed collections after confirmation', async () => {
    localStorage.setItem(KEYS.settings, JSON.stringify({ v: 2, data: { theme: 'dark' } }));
    fireEvent.click(await settings());
    fireEvent.click(screen.getByText('Replace with sample term'));
    expect(screen.getByText('Sample term loaded')).toBeVisible();
    for (const key of Object.values(SEED_KEYS)) {
      expect(stored(key).v).toBe(SCHEMA_VERSION);
      expect(stored(key).data.length).toBeGreaterThan(0);
    }
    expect(stored(KEYS.settings).data).toMatchObject({ theme: 'dark' });
  });
  it('T38 rolls back earlier writes if storage rejects a collection', async () => {
    localStorage.setItem(
      KEYS.tasks,
      JSON.stringify([{ id: 'saved', title: 'Original', completed: false }]),
    );
    fireEvent.click(await settings());
    const store = storageForProfile(null);
    const write = store.setItem.bind(store);
    vi.spyOn(store, 'setItem').mockImplementation((key, value) =>
      key === KEYS.notes ? false : write(key, value),
    );
    const original = store.getItem(KEYS.tasks);
    fireEvent.click(screen.getByText('Replace with sample term'));
    expect(screen.getByText(/Existing records were kept/)).toBeVisible();
    expect(store.getItem(KEYS.tasks)).toBe(original);
  });
});
