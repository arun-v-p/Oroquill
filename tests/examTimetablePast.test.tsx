import { addDays, format } from 'date-fns';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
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
});
