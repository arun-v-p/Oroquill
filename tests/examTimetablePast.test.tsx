import { addDays, format } from 'date-fns';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { examCountdownDays, ExamTimetablePage } from '../src/pages/ExamTimetablePage';
import { AppStoreProvider } from '../src/store/AppStore';
import { EXAM_TIMETABLE_KEY } from '../src/store/examTimetable';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';

function renderPage() {
  return render(
    <AppStoreProvider>
      <ExamTimetablePage />
    </AppStoreProvider>,
  );
}

function persistExams(data: unknown[]) {
  localStorage.setItem(EXAM_TIMETABLE_KEY, JSON.stringify({ v: SCHEMA_VERSION, data }));
}

function exam(id: string, subject: string, date: string, completed = false) {
  return {
    id,
    subject,
    date,
    startTime: '10:00',
    endTime: '11:00',
    room: '',
    note: '',
    validFrom: '2020-01-01',
    validUntil: '2099-12-31',
    completed,
  };
}

function metricCard(title: string) {
  const card = screen.getByText(title).closest('section');
  if (!card) throw new Error(`Missing metric card ${title}`);
  return card;
}

describe('Exam timetable past-date consistency', () => {
  beforeEach(() => localStorage.clear());

  it('computes countdown days from local calendar day keys', () => {
    expect(examCountdownDays('2026-03-01', '2026-02-28')).toBe(1);
    expect(examCountdownDays('2026-03-01', '2026-03-01')).toBe(0);
    expect(examCountdownDays('2026-02-28', '2026-03-01')).toBe(-1);
  });

  it('marks uncompleted past exams as Past, excludes them from scheduled count and next exam', () => {
    const now = new Date();
    const past = format(addDays(now, -2), 'yyyy-MM-dd');
    const upcoming = format(addDays(now, 4), 'yyyy-MM-dd');
    persistExams([
      exam('past', 'Past paper', past),
      exam('upcoming', 'Upcoming paper', upcoming),
      exam('completed-past', 'Completed paper', past, true),
    ]);
    renderPage();

    expect(within(metricCard('Scheduled exams')).getByText('1')).toBeInTheDocument();
    expect(within(metricCard('Completed exams')).getByText('1')).toBeInTheDocument();
    expect(within(metricCard('Next Exam In')).getByText('4 days')).toBeInTheDocument();
    expect(screen.getByText(/Next: Upcoming paper/)).toBeInTheDocument();

    const pastRow = screen.getByText('Past paper').closest('.rw') as HTMLElement;
    expect(within(pastRow).getByText('Past')).toBeInTheDocument();
    expect(within(pastRow).queryByText('Scheduled')).not.toBeInTheDocument();

    const upcomingRow = screen.getByText('Upcoming paper').closest('.rw') as HTMLElement;
    expect(within(upcomingRow).getByText('Scheduled')).toBeInTheDocument();

    const completedRow = screen.getByText('Completed paper').closest('.rw') as HTMLElement;
    expect(within(completedRow).getByText('Completed')).toBeInTheDocument();
  });

  it('shows an empty next-exam state when every uncompleted exam is in the past', () => {
    const past = format(addDays(new Date(), -5), 'yyyy-MM-dd');
    persistExams([exam('past', 'Old paper', past)]);
    renderPage();

    expect(within(metricCard('Scheduled exams')).getByText('0')).toBeInTheDocument();
    expect(within(metricCard('Next Exam In')).getByText('—')).toBeInTheDocument();
    expect(screen.getByText('No upcoming exams')).toBeInTheDocument();
    const pastRow = screen.getByText('Old paper').closest('.rw') as HTMLElement;
    expect(within(pastRow).getByText('Past')).toBeInTheDocument();
  });

  it('deletes an exam immediately, updates metrics, and offers Undo', async () => {
    const user = userEvent.setup();
    const upcoming = format(addDays(new Date(), 4), 'yyyy-MM-dd');
    persistExams([
      exam('first', 'First paper', upcoming),
      exam('second', 'Second paper', format(addDays(new Date(), 6), 'yyyy-MM-dd')),
    ]);
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Delete First paper' }));

    expect(screen.queryByText('First paper')).not.toBeInTheDocument();
    expect(within(metricCard('Scheduled exams')).getByText('1')).toBeInTheDocument();
    expect(screen.getByText(/Next: Second paper/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('First paper')).toBeInTheDocument();
  });

  it('persists a deletion made before the importer mount write would fire', () => {
    vi.useFakeTimers();
    try {
      const date = format(addDays(new Date(), 4), 'yyyy-MM-dd');
      persistExams([exam('first', 'First paper', date), exam('second', 'Second paper', date)]);
      const view = renderPage();
      act(() => {
        vi.advanceTimersByTime(50);
      });
      fireEvent.click(screen.getByRole('button', { name: 'Delete First paper' }));
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(JSON.parse(localStorage.getItem(EXAM_TIMETABLE_KEY) ?? '{}').data).toEqual([
        expect.objectContaining({ id: 'second' }),
      ]);
      view.unmount();
      renderPage();
      expect(screen.queryByText('First paper')).not.toBeInTheDocument();
      expect(screen.getByText('Second paper')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('plots the real exam date on the two-week scale without legacy cards or looping clocks', () => {
    const upcoming = format(addDays(new Date(), 4), 'yyyy-MM-dd');
    persistExams([exam('upcoming', 'Upcoming paper', upcoming, false)]);
    renderPage();

    expect(document.querySelectorAll('.exam-horizon [data-count="1"]')).toHaveLength(1);
    expect(document.querySelector('.exam-horizon [data-count="1"]')).toHaveAttribute(
      'datetime',
      upcoming,
    );
    expect(document.querySelector('.plan-exams .gl, .exam-running-clock')).toBeNull();
    expect(within(metricCard('Completed exams')).getByText('0')).toBeVisible();
  });
});

describe('Local exam times', () => {
  const date = '2026-05-06';
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 6, 9, 59));
  });
  afterEach(() => vi.useRealTimers());
  it('T18 changes the countdown at local midnight', () => {
    vi.setSystemTime(new Date(2026, 4, 5, 23, 59));
    persistExams([exam('a', 'Math', date)]);
    renderPage();
    expect(screen.getByText('1 day')).toBeVisible();
    act(() => vi.advanceTimersByTime(60100));
    expect(screen.getByText('600 min')).toBeVisible();
  });
  it('T19 rolls through scheduled, running and past without changing completion', () => {
    persistExams([exam('a', 'Math', date)]);
    renderPage();
    expect(screen.getByText('1 min')).toBeVisible();
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByText('In progress')).toBeVisible();
    act(() => vi.advanceTimersByTime(3600000));
    expect(screen.getByText('Past')).toBeVisible();
    expect(screen.getByText('1 past unconfirmed')).toBeVisible();
  });
  it('T20 orders equal dates by start', () => {
    persistExams([
      { ...exam('a', 'Late', date), startTime: '12:00', endTime: '14:00' },
      exam('b', 'Early', date),
    ]);
    renderPage();
    expect(screen.getByText('Next: Early')).toBeVisible();
  });
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const saved = () => JSON.parse(localStorage.getItem(EXAM_TIMETABLE_KEY)!).data[0];
  it('T21 persists entered times, room and note with date-scoped validity', () => {
    renderPage();
    fireEvent.click(screen.getByLabelText('Add exam'));
    change('Subject', 'Math');
    change('Exam date', date);
    change('Start time', '14:10');
    change('End time', '15:30');
    change('Room', 'A8');
    change('Exam note', 'Pen');
    fireEvent.click(screen.getByText('Add exam'));
    act(() => vi.advanceTimersByTime(200));
    expect(saved()).toMatchObject({
      validFrom: date,
      validUntil: date,
      startTime: '14:10',
      endTime: '15:30',
      room: 'A8',
      note: 'Pen',
    });
  });
  it('T22 validates times and preserves imported validity windows', () => {
    persistExams([exam('a', 'Math', date)]);
    renderPage();
    fireEvent.click(screen.getByLabelText('Edit Math'));
    change('End time', '09:00');
    fireEvent.click(screen.getByText('Save changes'));
    expect(screen.getByRole('alert')).toHaveTextContent('after start');
    change('End time', '12:00');
    fireEvent.click(screen.getByText('Save changes'));
    act(() => vi.advanceTimersByTime(200));
    expect(saved()).toMatchObject({
      validFrom: '2020-01-01',
      validUntil: '2099-12-31',
      endTime: '12:00',
    });
  });
});
