import { addDays, format } from 'date-fns';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ExamTimetablePage } from '../src/pages/ExamTimetablePage';
import { AppStoreProvider } from '../src/store/AppStore';
import { EXAM_TIMETABLE_KEY } from '../src/store/examTimetable';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';

interface SeedExam {
  id: string;
  subject: string;
  date: string;
  courseCode?: string;
  semester?: string;
  startTime?: string;
  completed?: boolean;
}

function persistExams(exams: SeedExam[]) {
  localStorage.setItem(
    EXAM_TIMETABLE_KEY,
    JSON.stringify({
      v: SCHEMA_VERSION,
      data: exams.map((exam) => ({
        id: exam.id,
        subject: exam.subject,
        courseCode: exam.courseCode ?? '',
        date: exam.date,
        startTime: exam.startTime ?? '10:00',
        endTime: '11:00',
        room: '',
        note: '',
        semester: exam.semester ?? '',
        validFrom: '2020-01-01',
        validUntil: '2099-12-31',
        completed: exam.completed ?? false,
      })),
    }),
  );
}

function renderPage() {
  return render(
    <AppStoreProvider>
      <ExamTimetablePage />
    </AppStoreProvider>,
  );
}

function metricCard(title: string) {
  const card = screen.getByText(title).closest('section');
  if (!card) throw new Error(`Missing metric card ${title}`);
  return card;
}

describe('Exam timetable row editing and metrics', () => {
  beforeEach(() => localStorage.clear());

  it('renders the Edit exam form inline inside the semester group with autofocus and Escape cancel', async () => {
    const user = userEvent.setup();
    persistExams([
      { id: 'algebra', subject: 'Linear Algebra', date: '2030-03-01', semester: 'IV' },
      { id: 'physics', subject: 'Physics II', date: '2030-03-05', semester: 'IV' },
      { id: 'chem', subject: 'Chemistry', date: '2030-03-08', semester: 'S6' },
    ]);
    renderPage();

    const group = screen.getByRole('region', { name: 'Semester S4' });
    const physicsRow = within(group).getByText('Physics II').closest('.rw') as HTMLElement;
    await user.click(within(physicsRow).getByRole('button', { name: 'Edit Physics II' }));

    const editor = within(group).getByRole('dialog', { name: 'Edit exam' });
    expect(physicsRow.nextElementSibling).toBe(editor);
    expect(screen.getAllByRole('dialog', { name: 'Edit exam' })).toHaveLength(1);
    const subject = within(editor).getByRole('textbox', { name: 'Subject' });
    expect(subject).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Edit exam' })).not.toBeInTheDocument();

    await user.click(within(physicsRow).getByRole('button', { name: 'Edit Physics II' }));
    const reopened = within(group).getByRole('dialog', { name: 'Edit exam' });
    const subjectInput = within(reopened).getByRole('textbox', { name: 'Subject' });
    await user.clear(subjectInput);
    await user.type(subjectInput, 'Physics III');
    await user.click(within(reopened).getByRole('button', { name: 'Save changes' }));

    expect(await within(group).findByText('Physics III')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Edit exam' })).not.toBeInTheDocument();
  });

  it('shows next exam name and date/time, counts past unconfirmed exams, and confirms marking them completed', async () => {
    const user = userEvent.setup();
    const now = new Date();
    const pastDate = format(addDays(now, -2), 'yyyy-MM-dd');
    const upcomingDate = format(addDays(now, 9), 'yyyy-MM-dd');
    const upcomingDay = format(addDays(now, 9), 'd MMM');
    persistExams([
      {
        id: 'past-open',
        subject: 'Past Paper',
        date: pastDate,
        semester: 'S4',
      },
      {
        id: 'past-done',
        subject: 'Done Paper',
        date: pastDate,
        semester: 'S4',
        completed: true,
      },
      {
        id: 'next',
        subject: 'Industrial Economics and Foreign Trade',
        courseCode: 'HUT300',
        semester: 'S6',
        date: upcomingDate,
        startTime: '13:30',
      },
    ]);
    renderPage();

    const nextCard = metricCard('Next Exam In');
    expect(within(nextCard).getByText('9 days')).toBeInTheDocument();
    expect(
      within(nextCard).getByText(
        `HUT300 Industrial Economics and Foreign Trade - S6 Exam · ${upcomingDay}, 13:30`,
      ),
    ).toBeInTheDocument();

    const scheduledCard = metricCard('Scheduled exams');
    expect(within(scheduledCard).getByText('1')).toBeInTheDocument();
    expect(within(scheduledCard).getByText(/1 past unconfirmed/)).toBeInTheDocument();
    expect(within(metricCard('Completed exams')).getByText('1')).toBeInTheDocument();

    const pastRow = screen.getByText('Past Paper').closest('.rw') as HTMLElement;
    expect(within(pastRow).getByText('Past')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mark past as completed' }));
    const confirm = screen.getByRole('dialog', { name: 'Mark past exams as completed?' });
    expect(confirm).toHaveTextContent('Mark 1 past unconfirmed exam as completed?');
    await user.click(within(confirm).getByRole('button', { name: 'Mark as completed' }));

    expect(
      screen.queryByRole('dialog', { name: 'Mark past exams as completed?' }),
    ).not.toBeInTheDocument();
    expect(within(pastRow).getByText('Completed')).toBeInTheDocument();
    expect(within(metricCard('Completed exams')).getByText('2')).toBeInTheDocument();
    expect(
      within(metricCard('Scheduled exams')).getByText(/0 past unconfirmed/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Mark past as completed' }),
    ).not.toBeInTheDocument();
  });
});
