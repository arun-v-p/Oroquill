import { act } from '@testing-library/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SemesterTemplatesPanel } from '../src/features/semester/SemesterTemplatesPanel';
import { ExamTimetablePage } from '../src/pages/ExamTimetablePage';
import { AppStoreProvider, KEYS, useStore } from '../src/store/AppStore';
import { EXAM_TIMETABLE_KEY, useExamTimetable } from '../src/store/examTimetable';
import type {
  CalendarEvent,
  ExamTimetableEntry,
  SemesterTemplate,
  TimetableEntry,
} from '../src/types';

interface Summary {
  timetable: TimetableEntry[];
  templates: SemesterTemplate[];
  calendarEvents: CalendarEvent[];
  exams: ExamTimetableEntry[];
}

function Harness() {
  const store = useStore();
  const exams = useExamTimetable();
  return (
    <>
      <SemesterTemplatesPanel />
      <output data-testid="summary">
        {JSON.stringify({
          timetable: store.timetable.items,
          templates: store.semesterTemplates.items,
          calendarEvents: store.calendarEvents.items,
          exams: exams.items,
        })}
      </output>
    </>
  );
}

function renderPanel() {
  return render(
    <AppStoreProvider>
      <Harness />
    </AppStoreProvider>,
  );
}

function getSummary(): Summary {
  return JSON.parse(screen.getByTestId('summary').textContent ?? '{}') as Summary;
}

async function openImporter(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Import Template (JSON / CSV)' }));
  return screen.findByRole('dialog', { name: 'Import template' });
}

function enterTemplate(dialog: HTMLElement, text: string) {
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Template JSON or CSV' }), {
    target: { value: text },
  });
}

async function previewTemplate(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  text: string,
) {
  enterTemplate(dialog, text);
  await user.click(within(dialog).getByRole('button', { name: 'Preview items' }));
}

const weeklyJson = JSON.stringify({
  format: 'studydesk-template',
  version: 1,
  name: 'Autumn plan',
  kind: 'academic_weekly',
  defaultRoom: 'Hall A',
  items: [
    {
      title: 'Physics',
      shortCode: 'PHY101',
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '10:30',
      room: 'B-204',
      notes: 'Lecture',
    },
    {
      title: 'Lab',
      dayOfWeek: 2,
      startTime: '14:00',
      endTime: '16:00',
      room: 'Lab 3',
    },
  ],
});

describe('Universal Template Importer UI', () => {
  it('previews and appends weekly JSON classes with fresh IDs and a reusable template', async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openImporter(user);

    await previewTemplate(user, dialog, weeklyJson);
    expect(within(dialog).getByText('Autumn plan')).toBeInTheDocument();
    expect(within(dialog).getByText(/Weekly classes · 2 items · 2 selected/)).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: 'Import Physics' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Import Lab' })).toBeChecked();

    await user.click(within(dialog).getByRole('checkbox', { name: /Also save selected/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Import 2 items' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );

    const summary = getSummary();
    expect(summary.timetable).toHaveLength(2);
    expect(new Set(summary.timetable.map((entry) => entry.id)).size).toBe(2);
    expect(summary.timetable[0]).toMatchObject({
      day: 1,
      startTime: '09:00',
      endTime: '10:30',
      subject: 'Physics',
      room: 'B-204',
      note: 'Lecture',
    });
    expect(summary.timetable[1]).toMatchObject({
      day: 2,
      startTime: '14:00',
      endTime: '16:00',
      subject: 'Lab',
      room: 'Lab 3',
      note: '',
    });
    expect(summary.templates).toHaveLength(1);
    expect(summary.templates[0]).toMatchObject({ name: 'Autumn plan' });
    expect(summary.templates[0]?.timetable).toHaveLength(2);
    expect(summary.templates[0]?.timetable[0]).not.toHaveProperty('id');
    expect(
      await screen.findByText(/Imported 2 items\. Existing records were not changed\./),
    ).toBeInTheDocument();
  });

  it('allows weekly imports without saving a reusable semester template', async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openImporter(user);
    await previewTemplate(
      user,
      dialog,
      JSON.stringify({
        format: 'studydesk-template',
        version: 1,
        name: 'One-off plan',
        kind: 'academic_weekly',
        items: [
          {
            title: 'Physics',
            dayOfWeek: 1,
            startTime: '09:00',
            endTime: '10:00',
          },
        ],
      }),
    );
    const saveTemplate = within(dialog).getByRole('checkbox', {
      name: 'Also save selected classes as a reusable semester template',
    });
    expect(saveTemplate).not.toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Import 1 item' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );
    const summary = getSummary();
    expect(summary.timetable).toHaveLength(1);
    expect(summary.templates).toEqual([]);
  });

  it('uses the default room and skips exact duplicates unless explicitly opted in', async () => {
    const existing: TimetableEntry = {
      id: 'class-existing',
      day: 1,
      startTime: '09:00',
      endTime: '10:30',
      subject: 'Physics',
      room: 'Old room',
      note: 'Original note',
    };
    localStorage.setItem(KEYS.timetable, JSON.stringify([existing]));
    const user = userEvent.setup();
    renderPanel();

    const addChemistry = JSON.stringify({
      format: 'studydesk-template',
      version: 1,
      name: 'Autumn corrections',
      kind: 'academic_weekly',
      defaultRoom: 'Hall A',
      items: [
        {
          title: 'Physics',
          dayOfWeek: 1,
          startTime: '09:00',
          endTime: '10:30',
          room: 'New room',
        },
        {
          title: 'Chemistry',
          dayOfWeek: 4,
          startTime: '13:00',
          endTime: '14:00',
        },
      ],
    });

    let dialog = await openImporter(user);
    await previewTemplate(user, dialog, addChemistry);
    const duplicatePhysics = within(dialog).getByRole('checkbox', { name: 'Import Physics' });
    expect(duplicatePhysics).toBeDisabled();
    expect(duplicatePhysics).not.toBeChecked();
    const chemistry = within(dialog).getByRole('checkbox', { name: 'Import Chemistry' });
    expect(chemistry).toBeChecked();
    expect(
      within(dialog).getByText(/2 items · 1 selected · 1 possible duplicate skipped by default/),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('checkbox', { name: /Also save selected/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Import 1 item' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );
    let summary = getSummary();
    expect(summary.timetable).toHaveLength(2);
    expect(summary.timetable[0]).toEqual(existing);
    expect(summary.timetable[1]).toMatchObject({
      subject: 'Chemistry',
      room: 'Hall A',
      day: 4,
    });
    expect(summary.templates[0]?.timetable).toHaveLength(1);

    dialog = await openImporter(user);
    await previewTemplate(user, dialog, addChemistry);
    expect(within(dialog).getByRole('checkbox', { name: 'Import Physics' })).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: 'Import Chemistry' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Import 0 items' })).toBeDisabled();
    expect(
      within(dialog).getByText(/2 items · 0 selected · 2 possible duplicates skipped by default/),
    ).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole('checkbox', { name: 'Include possible duplicate items' }),
    );
    expect(within(dialog).getByRole('checkbox', { name: 'Import Physics' })).toBeEnabled();
    expect(within(dialog).getByRole('checkbox', { name: 'Import Physics' })).toBeChecked();
    await user.click(within(dialog).getByRole('checkbox', { name: /Also save selected/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Import 2 items' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );

    summary = getSummary();
    expect(summary.timetable).toHaveLength(4);
    expect(summary.timetable[0]).toEqual(existing);
    expect(summary.timetable[1]?.subject).toBe('Chemistry');
    expect(summary.timetable.slice(2).map((entry) => entry.subject)).toEqual([
      'Physics',
      'Chemistry',
    ]);
    expect(summary.timetable[2]?.id).not.toBe(existing.id);
    expect(summary.timetable[2]?.room).toBe('New room');
    expect(new Set(summary.timetable.map((entry) => entry.id)).size).toBe(4);
    expect(summary.templates.map((template) => template.name)).toEqual([
      'Autumn corrections',
      'Autumn corrections (2)',
    ]);
  });

  it('requires the student to choose elective options before importing', async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openImporter(user);
    await previewTemplate(
      user,
      dialog,
      JSON.stringify({
        format: 'studydesk-template',
        version: 1,
        name: 'Elective term',
        kind: 'academic_weekly',
        items: [
          {
            title: 'Elective slot A',
            dayOfWeek: 3,
            startTime: '11:00',
            endTime: '12:00',
            room: 'Hall B',
            notes: 'Pick one',
            isElectiveChoice: true,
            options: ['Chemistry', 'Biology'],
          },
        ],
      }),
    );

    expect(within(dialog).getByText(/Elective slot A · Wed · 11:00–12:00/)).toBeInTheDocument();
    const chemistry = within(dialog).getByRole('checkbox', {
      name: 'Import Chemistry for Elective slot A',
    });
    const biology = within(dialog).getByRole('checkbox', {
      name: 'Import Biology for Elective slot A',
    });
    expect(chemistry).not.toBeChecked();
    expect(biology).not.toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Import 0 items' })).toBeDisabled();

    await user.click(chemistry);
    expect(within(dialog).getByRole('button', { name: 'Import 1 item' })).toBeEnabled();
    await user.click(within(dialog).getByRole('checkbox', { name: /Also save selected/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Import 1 item' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );

    const summary = getSummary();
    expect(summary.timetable).toHaveLength(1);
    expect(summary.timetable[0]).toMatchObject({
      subject: 'Chemistry',
      day: 3,
      room: 'Hall B',
      note: 'Pick one',
    });
    expect(summary.templates[0]?.timetable.map((entry) => entry.subject)).toEqual(['Chemistry']);
  });

  it('routes exam templates to the exam timetable store', async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openImporter(user);
    await previewTemplate(
      user,
      dialog,
      JSON.stringify({
        format: 'studydesk-template',
        version: 1,
        name: 'Midterms',
        kind: 'exam',
        effectiveFrom: '2030-01-01',
        items: [
          {
            title: 'Calculus',
            shortCode: 'MTH101',
            date: '2030-02-03',
            startTime: '09:00',
            endTime: '11:00',
            room: 'Hall 2',
            notes: 'Bring calculator',
          },
        ],
      }),
    );
    expect(within(dialog).getByText(/Exam timetable · 1 item · 1 selected/)).toBeInTheDocument();
    expect(within(dialog).getByText('Effective from 2030-01-01')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Import 1 item' }));
    await waitFor(() => expect(getSummary().exams).toHaveLength(1), { timeout: 5000 });
    const summary = getSummary();
    expect(summary.exams[0]).toMatchObject({
      subject: 'Calculus',
      courseCode: 'MTH101',
      date: '2030-02-03',
      startTime: '09:00',
      endTime: '11:00',
      room: 'Hall 2',
      note: 'Bring calculator',
      validFrom: '2030-01-01',
      validUntil: '2099-12-31',
      completed: false,
    });
    expect(summary.exams[0]?.id).toBeTruthy();
    expect(summary.timetable).toEqual([]);
    expect(summary.calendarEvents).toEqual([]);
    expect(summary.templates).toEqual([]);
  });

  it('persists normalized and inferred exam semesters and groups imported exams by semester', async () => {
    const user = userEvent.setup();
    const view = renderPanel();
    const dialog = await openImporter(user);
    await previewTemplate(
      user,
      dialog,
      JSON.stringify({
        format: 'studydesk-template',
        version: 1,
        name: 'Semester exams',
        kind: 'exam',
        items: [
          {
            title: 'Signals',
            semester: 's5',
            date: '2030-02-10',
            startTime: '09:00',
            endTime: '11:00',
          },
          { title: 'Algorithms S6', date: '2030-02-01', startTime: '09:00', endTime: '11:00' },
          {
            title: 'Databases',
            shortCode: 'DBS201-S6',
            date: '2030-02-05',
            startTime: '09:00',
            endTime: '11:00',
          },
          { title: 'Humanities', date: '2030-02-07', startTime: '09:00', endTime: '11:00' },
        ],
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Import 4 items' }));
    await waitFor(() => expect(getSummary().exams).toHaveLength(4), { timeout: 5000 });

    const summary = getSummary();
    expect(summary.exams.map((exam) => exam.semester)).toEqual(['S5', 'S6', 'S6', 'Unassigned']);
    await waitFor(
      () => {
        const stored = JSON.parse(localStorage.getItem(EXAM_TIMETABLE_KEY) ?? '{}');
        expect(stored.data).toHaveLength(4);
      },
      { timeout: 5000 },
    );

    view.unmount();
    render(
      <AppStoreProvider>
        <ExamTimetablePage />
      </AppStoreProvider>,
    );
    const s6 = screen.getByRole('region', { name: 'Semester S6' });
    expect(
      Array.from(s6.querySelectorAll('.rw.exam-row')).map(
        (row) => row.querySelector('.g1')?.firstChild?.textContent,
      ),
    ).toEqual(['Algorithms S6', 'Databases']);
    expect(screen.getByRole('region', { name: 'Semester S5' })).toHaveTextContent('Signals');
    expect(screen.getByRole('region', { name: 'Semester Unassigned' })).toHaveTextContent(
      'Humanities',
    );
  });

  it('routes event templates to calendar events', async () => {
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openImporter(user);
    await previewTemplate(
      user,
      dialog,
      JSON.stringify({
        format: 'studydesk-template',
        version: 1,
        name: 'Orientation',
        kind: 'event',
        items: [
          {
            title: 'Campus tour',
            date: '2030-01-10',
            startTime: '10:00',
            endTime: '11:00',
            room: 'Auditorium',
            notes: 'Meet at main gate',
          },
        ],
      }),
    );

    await user.click(within(dialog).getByRole('button', { name: 'Import 1 item' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );
    const summary = getSummary();
    expect(summary.calendarEvents).toHaveLength(1);
    expect(summary.calendarEvents[0]).toMatchObject({
      title: 'Campus tour',
      description: 'Meet at main gate',
      location: 'Auditorium',
      startDate: '2030-01-10',
      endDate: '2030-01-10',
      allDay: false,
      startTime: '10:00',
      endTime: '11:00',
    });
    expect(summary.calendarEvents[0]?.createdAt).toEqual(expect.any(String));
    expect(summary.calendarEvents[0]?.updatedAt).toEqual(expect.any(String));
    expect(summary.timetable).toEqual([]);
    expect(summary.exams).toEqual([]);
    expect(summary.templates).toEqual([]);
  });

  it('loads a CSV file through the mapping preview and uses the file name', async () => {
    const csv = 'title,day,start,end,room\nPhysics,Mon,9:00,10:00,B-204';
    const user = userEvent.setup();
    renderPanel();
    const dialog = await openImporter(user);
    const file = new File([csv], 'autumn.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: async () => csv });
    fireEvent.change(screen.getByLabelText('Choose a template file'), {
      target: { files: [file] },
    });

    await waitFor(() =>
      expect(within(dialog).getByRole('checkbox', { name: 'Import Physics' })).toBeInTheDocument(),
    );
    expect(within(dialog).getByText('autumn')).toBeInTheDocument();
    expect(within(dialog).getByText(/Weekly classes · 1 item · 1 selected/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: /Also save selected/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Import 1 item' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );
    const summary = getSummary();
    expect(summary.timetable).toHaveLength(1);
    expect(summary.timetable[0]).toMatchObject({
      subject: 'Physics',
      day: 1,
      startTime: '09:00',
      endTime: '10:00',
      room: 'B-204',
    });
    expect(summary.templates[0]?.name).toBe('autumn');
  });

  it('shows validation errors without changing stores and copies the AI prompt', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    renderPanel();
    const dialog = await openImporter(user);

    await user.click(within(dialog).getByRole('button', { name: 'Copy AI Prompt' }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toContain('studydesk-template');
    expect(await screen.findByText('AI prompt copied')).toBeInTheDocument();

    await previewTemplate(
      user,
      dialog,
      JSON.stringify({
        format: 'studydesk-template',
        version: 1,
        name: 'Broken',
        kind: 'exam',
        items: [
          {
            title: 'Calculus',
            date: '2030-02-30',
            startTime: '09:00',
            endTime: '11:00',
          },
        ],
      }),
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /real local yyyy-MM-dd date/i,
    );
    expect(within(dialog).getByRole('button', { name: 'Import 0 items' })).toBeDisabled();
    const summary = getSummary();
    expect(summary.timetable).toEqual([]);
    expect(summary.exams).toEqual([]);
    expect(summary.calendarEvents).toEqual([]);
    expect(summary.templates).toEqual([]);
  });
});

it('T39 never lets a delayed file replace a newer typed preview', async () => {
  const user = userEvent.setup();
  renderPanel();
  const dialog = await openImporter(user);
  let finish!: (s: string) => void;
  const text = new Promise<string>((resolve) => {
    finish = resolve;
  });
  fireEvent.change(screen.getByLabelText('Choose a template file'), {
    target: { files: [{ size: 1, text: () => text }] },
  });
  await previewTemplate(user, dialog, weeklyJson);
  await act(async () => {
    finish('invalid');
    await text;
  });
  expect(within(dialog).getByRole('button', { name: 'Import 2 items' })).toBeEnabled();
  expect(getSummary().timetable).toHaveLength(0);
});
