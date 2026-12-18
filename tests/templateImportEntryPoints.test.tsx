import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { CalendarPage } from '../src/pages/CalendarPage';
import { ExamTimetablePage } from '../src/pages/ExamTimetablePage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';

function renderWithStore(page: ReactNode) {
  return render(<AppStoreProvider>{page}</AppStoreProvider>);
}

async function openTemplateModal(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Import Template (JSON / CSV)' }));
  return screen.findByRole('dialog', { name: 'Import template' });
}

describe('Template import entry points', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('opens the importer on Exams defaulted to the exam kind', async () => {
    const user = userEvent.setup();
    renderWithStore(<ExamTimetablePage />);
    const dialog = await openTemplateModal(user);

    expect(within(dialog).getByRole('combobox', { name: 'Template kind (CSV)' })).toHaveValue(
      'exam',
    );
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Template JSON or CSV' }), {
      target: {
        value: 'title,date,startTime,endTime\nAlgebra,2030-02-03,09:00,11:00',
      },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Preview items' }));
    expect(within(dialog).getByText(/Exam timetable · 1 item · 1 selected/)).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: 'Import Algebra' })).toBeChecked();

    await user.click(within(dialog).getByRole('button', { name: 'Import 1 item' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText('Algebra')).toBeInTheDocument();
    await waitFor(() => {
      const storedExams = JSON.parse(localStorage.getItem('studydesk.examTimetable') ?? '{}');
      expect(storedExams.data).toHaveLength(1);
      expect(storedExams.data[0]).toMatchObject({ subject: 'Algebra', date: '2030-02-03' });
    });
  });

  it('opens the importer on Calendar defaulted to events while keeping ICS import', async () => {
    const user = userEvent.setup();
    renderWithStore(<CalendarPage />);

    expect(screen.getByRole('button', { name: 'Import college calendar' })).toBeInTheDocument();
    const dialog = await openTemplateModal(user);
    expect(within(dialog).getByRole('combobox', { name: 'Template kind (CSV)' })).toHaveValue(
      'event',
    );

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Template JSON or CSV' }), {
      target: {
        value: 'title,date,startTime,endTime\nOrientation,2030-01-10,10:00,11:00',
      },
    });
    await user.click(within(dialog).getByRole('button', { name: 'Preview items' }));
    expect(within(dialog).getByText(/Dated events · 1 item · 1 selected/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Import 1 item' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );
    await waitFor(() => {
      const storedEvents = JSON.parse(localStorage.getItem(KEYS.calendarEvents) ?? '{}');
      expect(storedEvents.data).toHaveLength(1);
      expect(storedEvents.data[0]).toMatchObject({
        title: 'Orientation',
        startDate: '2030-01-10',
        endDate: '2030-01-10',
        allDay: false,
      });
    });
  });

  it('previews the holiday preset and skips duplicates on a second import', async () => {
    const user = userEvent.setup();
    renderWithStore(<CalendarPage />);
    let dialog = await openTemplateModal(user);
    await user.click(within(dialog).getByRole('button', { name: 'Add Holidays' }));

    expect(
      within(dialog).getByText('India / Kerala public holidays 2026–2027'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Dated events · 34 items · 34 selected/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Import 34 items' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import template' })).not.toBeInTheDocument(),
    );
    await waitFor(() => {
      const storedEvents = JSON.parse(localStorage.getItem(KEYS.calendarEvents) ?? '{}');
      expect(storedEvents.data).toHaveLength(34);
      expect(storedEvents.data[0]).toMatchObject({
        title: 'New Year’s Day',
        startDate: '2026-01-01',
        allDay: false,
      });
    });

    dialog = await openTemplateModal(user);
    await user.click(within(dialog).getByRole('button', { name: 'Add Holidays' }));
    expect(
      within(dialog).getByText(/34 items · 0 selected · 34 possible duplicates skipped by default/),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Import 0 items' })).toBeDisabled();
  });
});
