import { act, fireEvent, waitFor } from '@testing-library/react';
import { vi, beforeEach } from 'vitest';
import { TimetablePage } from '../src/pages/TimetablePage';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SemesterTemplatesPanel } from '../src/features/semester/SemesterTemplatesPanel';
import { AppStoreProvider, KEYS, useStore } from '../src/store/AppStore';

const semesterClass = {
  id: 'class-1',
  day: 1,
  startTime: '09:00',
  endTime: '10:00',
  subject: 'Physics',
  room: 'B-204',
  note: '',
};

function StoreSummary() {
  const { timetable, semesterTemplates } = useStore();
  return (
    <>
      <SemesterTemplatesPanel />
      <output data-testid="summary">
        {JSON.stringify({ timetable: timetable.items, templates: semesterTemplates.items })}
      </output>
      <button
        type="button"
        onClick={() => timetable.update(timetable.items[0]!.id, { subject: 'Edited in semester' })}
      >
        Edit semester class
      </button>
    </>
  );
}

describe('semester template UI', () => {
  it('saves a named snapshot, selectively starts a semester, and leaves the template unchanged', async () => {
    localStorage.setItem(KEYS.timetable, JSON.stringify([semesterClass]));
    const user = userEvent.setup();
    render(
      <AppStoreProvider>
        <StoreSummary />
      </AppStoreProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Save current' }));
    const saveDialog = screen.getByRole('dialog', { name: 'Save semester template' });
    await user.type(within(saveDialog).getByRole('textbox', { name: /Template name/ }), 'Autumn');
    await user.click(within(saveDialog).getByRole('button', { name: 'Save template' }));
    expect(await screen.findByRole('heading', { name: 'Autumn' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const preview = screen.getByRole('dialog', { name: 'Preview Autumn' });
    await user.click(within(preview).getByRole('checkbox', { name: 'Include Physics, 09:00' }));
    expect(within(preview).getByRole('button', { name: 'Add selected classes' })).toBeDisabled();
    await user.click(within(preview).getByRole('radio', { name: /replace current timetable/i }));
    expect(within(preview).getByRole('button', { name: 'Start new semester' })).toBeDisabled();
    await user.click(within(preview).getByRole('checkbox', { name: 'Include Physics, 09:00' }));
    await user.click(within(preview).getByRole('button', { name: 'Start new semester' }));
    await user.click(screen.getByRole('button', { name: 'Replace timetable' }));
    expect(await screen.findByRole('heading', { name: 'Autumn' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit semester class' }));
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    const unchanged = screen.getByRole('dialog', { name: 'Preview Autumn' });
    expect(within(unchanged).getByText(/Physics · Mon 09:00/)).toBeInTheDocument();

    const summary = JSON.parse(screen.getByTestId('summary').textContent ?? '{}') as {
      timetable: { subject: string }[];
      templates: { name: string; timetable: { subject: string }[] }[];
    };
    expect(summary.timetable[0]?.subject).toBe('Edited in semester');
    expect(summary.templates[0]?.timetable[0]?.subject).toBe('Physics');
  });

  it('rejects duplicate template names before saving', async () => {
    localStorage.setItem(KEYS.timetable, JSON.stringify([semesterClass]));
    localStorage.setItem(
      KEYS.semesterTemplates,
      JSON.stringify([
        {
          id: 'template-1',
          name: 'Autumn',
          timetable: [(({ id: _id, ...entry }) => entry)(semesterClass)],
          createdAt: '2026-10-01T00:00:00.000Z',
          updatedAt: '2026-10-01T00:00:00.000Z',
        },
      ]),
    );
    const user = userEvent.setup();
    render(
      <AppStoreProvider>
        <SemesterTemplatesPanel />
      </AppStoreProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Save current' }));
    const dialog = screen.getByRole('dialog', { name: 'Save semester template' });
    await user.type(within(dialog).getByRole('textbox', { name: /Template name/ }), ' autumn ');
    await user.click(within(dialog).getByRole('button', { name: 'Save template' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/already exists/i);
  });
});

describe('B3 timetable interactions', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      KEYS.timetable,
      JSON.stringify([
        { ...semesterClass, day: 6 },
        { ...semesterClass, id: 'lab', subject: 'Lab', day: 6 },
        { ...semesterClass, id: 'art', subject: 'Art', day: 0 },
      ]),
    );
  });
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const mount = () =>
    render(
      <AppStoreProvider>
        <TimetablePage theme="dark" />
      </AppStoreProvider>,
    );
  it('B4 T33 / T10 T11 T12 visibly lays out weekend overlap lanes and retains all rows on toggles', () => {
    mount();
    expect(screen.getByRole('region', { name: 'Weekly schedule' })).toHaveAttribute(
      'tabindex',
      '0',
    );
    const blocks = () => Array.from(document.querySelectorAll<HTMLElement>('.timetable-block'));
    expect(blocks()).toHaveLength(3);
    expect(blocks()[0]).toBeVisible();
    expect(blocks()[0]!.style.width).toContain('50%');
    expect(blocks()[1]!.style.left).not.toBe(blocks()[0]!.style.left);
    expect(blocks()[2]).toHaveTextContent('Art');
    expect(blocks()[0]).toHaveAttribute('data-overlap', 'true');
    click('Sun');
    expect(screen.getByRole('button', { name: 'Sun' })).toHaveAttribute('aria-pressed', 'true');
    expect(blocks()[2]?.closest('.timetable-daycol')).toHaveAttribute('data-visible', 'true');
    expect(blocks()[0]?.closest('.timetable-daycol')).toHaveAttribute('data-visible', 'false');
    click('Timeline');
    expect(screen.getByLabelText('Delete Lab')).toBeVisible();
    click('Grid');
    expect(blocks()).toHaveLength(3);
  });
  it('T13 T14 T15 validates both forms, edits class fields and persists Undo', async () => {
    const view = mount();
    click('Class');
    click('Add class');
    expect(screen.getByRole('alert')).toHaveTextContent('Subject');
    change('Subject', 'History');
    change('Class start time', '11:00');
    change('Class end time', '11:00');
    click('Add class');
    expect(screen.getByRole('alert')).toHaveTextContent('End time');
    change('Class end time', '12:00');
    change('Class room', 'Hall');
    change('Class note', 'Note');
    click('Add class');
    fireEvent.click(screen.getByRole('button', { name: /History.*Hall/ }));
    expect(screen.getByLabelText('Edit class note')).toHaveValue('Note');
    change('Edit class day', '0');
    change('Edit class note', 'Project');
    change('Edit class room', 'Lab 4');
    change('Edit class end', '10:00');
    click('Save changes');
    expect(screen.getByRole('alert')).toHaveTextContent('End time');
    change('Edit class end', '12:30');
    click('Save changes');
    click('Timeline');
    click('Delete History');
    click('Undo');
    await waitFor(() => expect(localStorage.getItem(KEYS.timetable)).toContain('Project'));
    view.unmount();
    mount();
    fireEvent.click(screen.getByRole('button', { name: /History.*Lab 4/ }));
    expect(screen.getByLabelText('Edit class day')).toHaveValue('0');
  });
  it('T16 refreshes the now-line and day', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2027, 1, 6, 10));
      mount();
      const top = () => screen.getByLabelText('Current time').style.top;
      expect(top()).toBe('120px');
      act(() => {
        vi.advanceTimersByTime(60000);
      });
      expect(top()).toBe('121px');
      vi.setSystemTime(new Date(2027, 1, 7, 10));
      act(() => {
        vi.advanceTimersByTime(60000);
      });
      expect(screen.getByText('2027-02-07')).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });
  it('B4 T36 / T40 T41 T42 defaults to append, requires confirmation and preserves later edits during Undo', () => {
    localStorage.setItem(
      KEYS.semesterTemplates,
      JSON.stringify([
        {
          id: 'term',
          name: 'Autumn',
          createdAt: 'now',
          updatedAt: 'now',
          timetable: [
            { ...semesterClass, subject: 'Biology' },
            { ...semesterClass, subject: 'Literature' },
          ],
        },
      ]),
    );
    render(
      <AppStoreProvider>
        <StoreSummary />
      </AppStoreProvider>,
    );
    for (const action of ['Update snapshot', 'Delete template Autumn']) {
      click(action);
      expect(screen.getByRole('dialog')).toBeVisible();
      click('Cancel');
    }
    click('Preview');
    expect(screen.getByRole('group', { name: 'Apply as' })).toBeVisible();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Close dialog' })).toHaveFocus();
    expect(screen.getByRole('radio', { name: /Add selected/ })).toBeChecked();
    fireEvent.click(screen.getByLabelText('Include Biology, 09:00'));
    click('Add selected classes');
    const classes = () => JSON.parse(screen.getByTestId('summary').textContent!).timetable;
    expect(classes()).toHaveLength(4);
    expect(classes()[3].subject).toBe('Literature');
    click('Edit semester class');
    click('Undo');
    expect(classes()).toHaveLength(3);
    expect(classes()[0].subject).toBe('Edited in semester');
  });
});
