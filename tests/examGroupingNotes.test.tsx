import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ExamTimetablePage,
  groupExamsBySemester,
  normalizeSemester,
} from '../src/pages/ExamTimetablePage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { EXAM_TIMETABLE_KEY } from '../src/store/examTimetable';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import type { ExamTimetableEntry } from '../src/types';

function persistExams(data: unknown[]) {
  localStorage.setItem(EXAM_TIMETABLE_KEY, JSON.stringify({ v: SCHEMA_VERSION, data }));
}

function exam(
  id: string,
  subject: string,
  date: string,
  semester: string,
  completed = false,
): ExamTimetableEntry {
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
    semester,
    completed,
  };
}

function renderPage() {
  return render(
    <AppStoreProvider>
      <ExamTimetablePage />
    </AppStoreProvider>,
  );
}

describe('Exam semester grouping', () => {
  it('normalizes S-numbers and roman-semester labels into shared groups', () => {
    expect(normalizeSemester('S6')).toEqual({ key: 's6', label: 'S6', order: 6 });
    expect(normalizeSemester('VI')).toEqual({ key: 's6', label: 'S6', order: 6 });
    expect(normalizeSemester('Semester VI')).toEqual({ key: 's6', label: 'S6', order: 6 });
    expect(normalizeSemester('IV')).toEqual({ key: 's4', label: 'S4', order: 4 });
    expect(normalizeSemester('semester 3')).toEqual({ key: 's3', label: 'S3', order: 3 });
    expect(normalizeSemester('')).toMatchObject({ key: 'unassigned', label: 'Unassigned' });
    expect(normalizeSemester('Honours')).toMatchObject({ label: 'Honours' });
  });

  it('groups by semester S6..S3 and sorts chronologically inside each group', () => {
    const groups = groupExamsBySemester([
      exam('a', 'S4 later', '2030-03-12', 'IV'),
      exam('b', 'S6 later', '2030-02-20', 'S6'),
      exam('c', 'S4 earlier', '2030-03-01', 'S4'),
      exam('d', 'S5 only', '2030-02-01', 'V'),
      exam('e', 'S6 earlier', '2030-02-02', 'VI'),
      exam('f', 'S3 only', '2030-01-10', 'III'),
    ]);
    expect(groups.map((group) => group.label)).toEqual(['S6', 'S5', 'S4', 'S3']);
    expect(groups.map((group) => group.exams.map((entry) => entry.subject))).toEqual([
      ['S6 earlier', 'S6 later'],
      ['S5 only'],
      ['S4 earlier', 'S4 later'],
      ['S3 only'],
    ]);
    const descending = groupExamsBySemester(
      [exam('a', 'S4 later', '2030-03-12', 'IV'), exam('c', 'S4 earlier', '2030-03-01', 'S4')],
      true,
    );
    expect(descending[0]?.exams.map((entry) => entry.subject)).toEqual(['S4 later', 'S4 earlier']);
  });

  it('renders semester headers and keeps status badges with each exam', () => {
    persistExams([
      exam('a', 'Algorithms', '2030-03-12', 'S6'),
      exam('b', 'Databases', '2030-03-01', 'S6'),
      exam('c', 'Networks', '2030-02-20', 'IV'),
      exam('d', 'Signals', '2020-01-02', 'S4', true),
    ]);
    renderPage();

    const headings = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(expect.arrayContaining(['S6', 'S4']));
    const s6 = screen.getByRole('region', { name: 'Semester S6' });
    const s6Rows = Array.from(s6.querySelectorAll('.rw.exam-row'));
    expect(s6Rows.map((row) => row.querySelector('.g1')?.firstChild?.textContent)).toEqual([
      'Databases',
      'Algorithms',
    ]);
    expect(within(s6Rows[0] as HTMLElement).getByText('Scheduled')).toBeInTheDocument();

    const s4 = screen.getByRole('region', { name: 'Semester S4' });
    const s4Rows = Array.from(s4.querySelectorAll('.rw.exam-row'));
    expect(within(s4Rows[0] as HTMLElement).getByText('Completed')).toBeInTheDocument();
    expect(within(s4Rows[0] as HTMLElement).getByText('Signals')).toBeInTheDocument();
    expect(within(s4Rows[1] as HTMLElement).getByText('IV')).toBeInTheDocument();
    expect(within(s4Rows[1] as HTMLElement).getByText('Networks')).toBeInTheDocument();
  });
});

describe('Exam notes', () => {
  beforeEach(() => localStorage.clear());

  it('adds, edits, deletes, and scopes persisted notes to selected exams or general notes', async () => {
    const user = userEvent.setup();
    persistExams([
      exam('physics', 'Physics II', '2030-03-12', 'S6'),
      exam('chemistry', 'Organic Chemistry', '2030-03-14', 'S4'),
    ]);
    const view = renderPage();

    expect(screen.getByText('General exam notes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Note text is required.');

    await user.type(screen.getByLabelText('Exam note text'), 'Check exam hall');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Check exam hall')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Notes for Physics II' }));
    expect(screen.getByText('Notes for Physics II')).toBeInTheDocument();
    expect(screen.queryByText('Check exam hall')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Exam note text'), 'Revise formulas');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Revise formulas')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Notes for Organic Chemistry' }));
    expect(screen.getByText('No exam notes yet.')).toBeInTheDocument();
    expect(screen.queryByText('Revise formulas')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Notes for Physics II' }));
    await user.click(screen.getByRole('button', { name: 'Edit note: Revise formulas' }));
    const editBox = screen.getByLabelText('Edit exam note text');
    await user.clear(editBox);
    await user.type(editBox, 'Revise formulas and units');
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    expect(await screen.findByText('Revise formulas and units')).toBeInTheDocument();

    await waitFor(() => {
      const notes = JSON.parse(localStorage.getItem(KEYS.examNotes) ?? '{}').data;
      expect(notes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ examId: null, text: 'Check exam hall' }),
          expect.objectContaining({
            examId: 'physics',
            text: 'Revise formulas and units',
          }),
        ]),
      );
    });

    await user.click(
      screen.getByRole('button', { name: 'Delete note: Revise formulas and units' }),
    );
    expect(screen.queryByText('Revise formulas and units')).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Revise formulas and units')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'General notes' }));
    expect(screen.getByText('Check exam hall')).toBeInTheDocument();
    expect(screen.queryByText('Revise formulas and units')).not.toBeInTheDocument();

    view.unmount();
    renderPage();
    expect(screen.getByText('Check exam hall')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Notes for Physics II' }));
    expect(screen.getByText('Revise formulas and units')).toBeInTheDocument();
  });
});
