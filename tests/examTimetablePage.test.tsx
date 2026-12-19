import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppStoreProvider } from '../src/store/AppStore';
import { ExamTimetablePage } from '../src/pages/ExamTimetablePage';

function renderPage() {
  return render(
    <AppStoreProvider>
      <ExamTimetablePage />
    </AppStoreProvider>,
  );
}

async function openAddForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Add exam' }));
}

async function submitAdd(user: ReturnType<typeof userEvent.setup>) {
  const buttons = screen.getAllByRole('button', { name: 'Add exam' });
  await user.click(buttons[buttons.length - 1]!);
}

async function fillForm(
  user: ReturnType<typeof userEvent.setup>,
  values: { subject: string; courseCode?: string; semester?: string; date?: string },
) {
  await user.type(screen.getByRole('textbox', { name: 'Subject' }), values.subject);
  if (values.courseCode)
    await user.type(screen.getByRole('textbox', { name: 'Course code' }), values.courseCode);
  if (values.semester)
    await user.type(screen.getByRole('textbox', { name: 'Semester' }), values.semester);
  if (values.date)
    fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: values.date } });
}

describe('Exam Timetable page', () => {
  it('rejects an empty exam date before adding, then accepts a valid date', async () => {
    const user = userEvent.setup();
    renderPage();

    await openAddForm(user);
    await fillForm(user, { subject: 'Linear Algebra' });
    await submitAdd(user);

    expect(await screen.findByRole('alert')).toHaveTextContent('Pick a valid exam date.');
    expect(screen.queryByText('Linear Algebra')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '2030-01-02' } });
    await submitAdd(user);
    expect(await screen.findByText('Linear Algebra')).toBeInTheDocument();
  });

  it('restores a deleted exam from the Undo toast', async () => {
    const user = userEvent.setup();
    renderPage();

    await openAddForm(user);
    await fillForm(user, { subject: 'Linear Algebra', date: '2030-01-02' });
    await submitAdd(user);
    await screen.findByText('Linear Algebra');

    await user.click(screen.getByRole('button', { name: 'Delete Linear Algebra' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this exam?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(screen.queryByText('Linear Algebra')).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Linear Algebra')).toBeInTheDocument();
  });

  it('allows status changes and editing through the row controls', async () => {
    const user = userEvent.setup();
    renderPage();

    await openAddForm(user);
    await fillForm(user, {
      subject: 'Physics II',
      courseCode: 'PHY202',
      semester: 'IV',
      date: '2030-02-03',
    });
    await submitAdd(user);
    const group = screen.getByRole('region', { name: 'Semester S4' });
    expect(await within(group).findByText(/PHY202/)).toBeInTheDocument();
    expect(screen.getByText('IV')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mark Physics II completed' }));
    expect(screen.getByText('Completed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit Physics II' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit exam' });
    const courseCode = within(dialog).getByRole('textbox', { name: 'Course code' });
    await user.clear(courseCode);
    await user.type(courseCode, 'PHY203');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(group).findByText(/PHY203/)).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });

  it('sorts exams by date in either direction', async () => {
    const user = userEvent.setup();
    renderPage();

    const add = async (subject: string, date: string) => {
      await openAddForm(user);
      await fillForm(user, { subject, date });
      await submitAdd(user);
      await screen.findByText(subject);
    };
    await add('Later exam', '2030-10-20');
    await add('Earlier exam', '2030-10-10');

    const order = () =>
      Array.from(document.querySelectorAll('.rw .g1'))
        .map((row) => row.firstChild?.textContent ?? '')
        .filter((title) => title.endsWith('exam'));
    expect(order()[0]).toBe('Earlier exam');
    await user.click(screen.getByRole('button', { name: 'Sort by Date' }));
    expect(order()[0]).toBe('Later exam');
  });
});
