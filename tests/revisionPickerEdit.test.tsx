import { MemoryRouter, useLocation } from 'react-router-dom';
import { MATERIALS_KEY } from '../src/store/materials';
import { dayKey } from '../src/lib/dates';
import { addDays } from 'date-fns';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { RevisionPage } from '../src/pages/RevisionPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { RevisionDateTimePicker } from '../src/features/revision/RevisionDateTimePicker';

function renderRevision() {
  return render(
    <AppStoreProvider>
      <RevisionPage />
    </AppStoreProvider>,
  );
}

async function createPlan(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Plan' }));
  await user.type(screen.getByLabelText('Revision plan title'), 'Physics Final');
  fireEvent.change(screen.getByLabelText('Revision exam at'), {
    target: { value: '2030-12-20T09:00' },
  });
  fireEvent.change(screen.getByLabelText('Revision session date'), {
    target: { value: '2030-12-10' },
  });
  fireEvent.change(screen.getByLabelText('Revision session time'), {
    target: { value: '10:00' },
  });
  await user.click(screen.getByRole('button', { name: 'Create plan' }));
  await screen.findByRole('region', { name: 'Physics Final' });
}

describe('Revision plan editing and multiple sessions', () => {
  beforeEach(() => localStorage.clear());

  it('T05 edits plan title and exam date/time while keeping sessions', async () => {
    const user = userEvent.setup();
    renderRevision();
    await createPlan(user);

    const planRegion = screen.getByRole('region', { name: 'Physics Final' });
    expect(planRegion).toHaveTextContent('Exam 20 Dec, 09:00');
    await user.click(within(planRegion).getByRole('button', { name: 'Edit' }));
    const editor = screen.getByRole('dialog', { name: 'Edit plan Physics Final' });
    const title = within(editor).getByLabelText('Edit plan title');
    await user.clear(title);
    await user.type(title, 'Physics Finals Retake');
    fireEvent.change(within(editor).getByLabelText('Edit exam date and time'), {
      target: { value: '2030-12-22T14:30' },
    });
    await user.click(within(editor).getByRole('button', { name: 'Save plan' }));

    const renamed = await screen.findByRole('region', { name: 'Physics Finals Retake' });
    expect(renamed).toHaveTextContent('Exam 22 Dec, 14:30');
    expect(within(renamed).getByText('10:00 · 45m')).toBeInTheDocument();

    await user.click(within(renamed).getByRole('button', { name: 'Edit' }));
    const invalidEditor = screen.getByRole('dialog', {
      name: 'Edit plan Physics Finals Retake',
    });
    await user.clear(within(invalidEditor).getByLabelText('Edit plan title'));
    await user.click(within(invalidEditor).getByRole('button', { name: 'Save plan' }));
    expect(within(invalidEditor).getByRole('alert')).toHaveTextContent('Plan title is required.');
  });

  it('adds multiple sessions on the same and different days within a plan', async () => {
    const user = userEvent.setup();
    renderRevision();
    await createPlan(user);
    const planRegion = screen.getByRole('region', { name: 'Physics Final' });

    await user.click(within(planRegion).getByRole('button', { name: '+ Add session' }));
    const addForm = within(planRegion).getByRole('group', {
      name: 'Add session to Physics Final',
    });
    fireEvent.change(within(addForm).getByLabelText('New session date'), {
      target: { value: '2030-12-11' },
    });
    fireEvent.change(within(addForm).getByLabelText('New session time'), {
      target: { value: '11:30' },
    });
    fireEvent.change(within(addForm).getByLabelText('New session minutes'), {
      target: { value: '60' },
    });
    await user.click(within(addForm).getByRole('button', { name: 'Save session' }));
    expect(await within(planRegion).findByText('11:30 · 60m')).toBeInTheDocument();

    await user.click(within(planRegion).getByRole('button', { name: '+ Add session' }));
    const secondForm = within(planRegion).getByRole('group', {
      name: 'Add session to Physics Final',
    });
    fireEvent.change(within(secondForm).getByLabelText('New session date'), {
      target: { value: '2030-12-11' },
    });
    fireEvent.change(within(secondForm).getByLabelText('New session time'), {
      target: { value: '15:00' },
    });
    await user.click(within(secondForm).getByRole('button', { name: 'Save session' }));
    expect(await within(planRegion).findByText('15:00 · 45m')).toBeInTheDocument();
    expect(within(planRegion).getByText('10:00 · 45m')).toBeInTheDocument();
    expect(planRegion.querySelectorAll('.rw')).toHaveLength(3);
  });

  it('rejects an invalid additional session date without closing the form', async () => {
    const user = userEvent.setup();
    renderRevision();
    await createPlan(user);
    const planRegion = screen.getByRole('region', { name: 'Physics Final' });
    await user.click(within(planRegion).getByRole('button', { name: '+ Add session' }));
    const form = within(planRegion).getByRole('group', {
      name: 'Add session to Physics Final',
    });
    fireEvent.change(within(form).getByLabelText('New session date'), {
      target: { value: '2030-12-20' },
    });
    await user.click(within(form).getByRole('button', { name: 'Save session' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Could not add session');
    expect(form).toBeInTheDocument();
  });

  it('warns non-blockingly about overlapping sessions and badges conflicting rows', async () => {
    const user = userEvent.setup();
    renderRevision();
    await createPlan(user);
    const planRegion = screen.getByRole('region', { name: 'Physics Final' });

    await user.click(within(planRegion).getByRole('button', { name: '+ Add session' }));
    const form = within(planRegion).getByRole('group', {
      name: 'Add session to Physics Final',
    });
    fireEvent.change(within(form).getByLabelText('New session date'), {
      target: { value: '2030-12-10' },
    });
    fireEvent.change(within(form).getByLabelText('New session time'), {
      target: { value: '10:15' },
    });
    fireEvent.change(within(form).getByLabelText('New session minutes'), {
      target: { value: '45' },
    });
    expect(
      within(form).getByText("Overlaps with 'Physics Final' (10:00–10:45)"),
    ).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Save session' }));
    expect(await within(planRegion).findByText('10:15 · 45m')).toBeInTheDocument();
    expect(within(planRegion).getAllByText('Overlap')).toHaveLength(2);

    await user.click(within(planRegion).getAllByRole('button', { name: 'Reschedule' })[1]!);
    const reschedule = screen.getByRole('dialog', { name: 'Reschedule revision session' });
    fireEvent.change(within(reschedule).getByLabelText('Reschedule time'), {
      target: { value: '10:30' },
    });
    expect(
      within(reschedule).getByText("Overlaps with 'Physics Final' (10:00–10:45)"),
    ).toBeInTheDocument();
    await user.click(within(reschedule).getByRole('button', { name: 'Save session' }));
    expect(await within(planRegion).findByText('10:30 · 45m')).toBeInTheDocument();
    expect(
      screen.queryByRole('dialog', { name: 'Reschedule revision session' }),
    ).not.toBeInTheDocument();
  });

  it('T09 cancels, confirms and deletes a plan with its sessions from persisted state', async () => {
    const user = userEvent.setup();
    renderRevision();
    await createPlan(user);

    const planRegion = screen.getByRole('region', { name: 'Physics Final' });
    await user.click(within(planRegion).getByRole('button', { name: 'Edit' }));
    const editor = screen.getByRole('dialog', { name: 'Edit plan Physics Final' });
    await user.click(within(editor).getByRole('button', { name: 'Delete plan' }));

    const confirm = screen.getByRole('dialog', {
      name: "Delete plan 'Physics Final' and its sessions?",
    });
    expect(confirm).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(planRegion).toBeInTheDocument();
    await user.click(within(editor).getByRole('button', { name: 'Delete plan' }));
    await user.click(
      within(screen.getByRole('dialog', { name: /Delete plan '/ })).getByRole('button', {
        name: 'Delete plan',
      }),
    );

    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Physics Final' })).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole('dialog', { name: 'Edit plan Physics Final' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('No revision plans yet.')).toBeInTheDocument();
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(KEYS.revisionPlans) ?? '{}');
      expect(stored.data).toEqual([]);
    });
  });
});

describe('Revision custom date/time picker', () => {
  beforeEach(() => localStorage.clear());

  it('shows Clear, Today, and OK and commits the selected day/time on OK', async () => {
    const user = userEvent.setup();
    renderRevision();
    await createPlan(user);
    await user.click(screen.getByRole('button', { name: 'Reschedule' }));
    const rescheduleDialog = screen.getByRole('dialog', {
      name: 'Reschedule revision session',
    });
    await user.click(
      within(rescheduleDialog).getByRole('button', { name: 'Open Reschedule picker' }),
    );
    const picker = screen.getByRole('dialog', { name: 'Reschedule date and time picker' });
    expect(within(picker).getByRole('button', { name: 'Clear' })).toBeInTheDocument();
    expect(within(picker).getByRole('button', { name: 'Today' })).toBeInTheDocument();
    expect(within(picker).getByRole('button', { name: 'OK' })).toBeInTheDocument();

    await user.click(within(picker).getByRole('button', { name: 'Select 15 December 2030' }));
    fireEvent.change(within(picker).getByLabelText('Reschedule picker time'), {
      target: { value: '16:45' },
    });
    await user.click(within(picker).getByRole('button', { name: 'OK' }));

    expect(
      screen.queryByRole('dialog', { name: 'Reschedule date and time picker' }),
    ).not.toBeInTheDocument();
    expect(within(rescheduleDialog).getByLabelText('Reschedule date')).toHaveValue('2030-12-15');
    expect(within(rescheduleDialog).getByLabelText('Reschedule time')).toHaveValue('16:45');
    await user.click(within(rescheduleDialog).getByRole('button', { name: 'Save session' }));
    expect(screen.getByText(/Sun 15 Dec/)).toBeInTheDocument();
    expect(screen.getByText(/16:45 · 45m/)).toBeInTheDocument();
  });

  it('commits only when OK is pressed and supports Clear and Today', async () => {
    const user = userEvent.setup();
    const changes: Array<{ date: string; time: string }> = [];
    render(
      <RevisionDateTimePicker
        labelPrefix="Test"
        date="2030-12-10"
        time="09:00"
        onChange={(next) => changes.push(next)}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Open Test picker' }));
    const picker = screen.getByRole('dialog', { name: 'Test date and time picker' });
    await user.click(within(picker).getByRole('button', { name: 'Select 12 December 2030' }));
    expect(changes).toHaveLength(0);
    await user.click(within(picker).getByRole('button', { name: 'OK' }));
    expect(changes[changes.length - 1]).toEqual({ date: '2030-12-12', time: '09:00' });
    expect(
      screen.queryByRole('dialog', { name: 'Test date and time picker' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open Test picker' }));
    const reopened = screen.getByRole('dialog', { name: 'Test date and time picker' });
    await user.click(within(reopened).getByRole('button', { name: 'Clear' }));
    expect(changes[changes.length - 1]).toEqual({ date: '', time: '' });
    await user.click(within(reopened).getByRole('button', { name: 'Today' }));
    expect(changes[changes.length - 1]?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('uses non-native picker buttons from the plan creation form too', async () => {
    const user = userEvent.setup();
    renderRevision();
    await user.click(screen.getByRole('button', { name: 'Plan' }));
    await user.click(screen.getByRole('button', { name: 'Open Revision session picker' }));
    const picker = screen.getByRole('dialog', {
      name: 'Revision session date and time picker',
    });
    expect(within(picker).getByRole('button', { name: 'OK' })).toBeInTheDocument();
    await user.click(within(picker).getByRole('button', { name: 'Today' }));
    await user.click(within(picker).getByRole('button', { name: 'OK' }));
    expect(
      screen.queryByRole('dialog', { name: 'Revision session date and time picker' }),
    ).not.toBeInTheDocument();
  });
});

describe('B3 scheduling', () => {
  beforeEach(() => localStorage.clear());
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  function begin(exam = '2030-12-20') {
    renderRevision();
    click('Plan');
    change('Revision plan title', 'Study');
    change('Revision exam at', exam + 'T10:00');
  }
  function subjects() {
    localStorage.setItem(
      MATERIALS_KEY,
      JSON.stringify({
        v: 1,
        data: {
          subjects: ['Math', 'Art'].map((name) => ({
            name,
            id: name,
            createdAt: 'now',
            updatedAt: 'now',
          })),
          files: [],
          folders: [],
        },
      }),
    );
  }
  it('T01 T05 T06 persists manual plans and refuses an exam before a session', async () => {
    const view = renderRevision();
    await createPlan(userEvent.setup());
    await waitFor(() =>
      expect(localStorage.getItem(KEYS.revisionPlans)).toContain('Physics Final'),
    );
    view.unmount();
    renderRevision();
    click('Edit');
    change('Edit exam date and time', '2030-12-09T10:00');
    click('Save plan');
    expect(screen.getByRole('alert')).toHaveTextContent(/Move sessions/);
  });
  it.each([
    ['2000-01-01', '10:00'],
    ['2030-12-20', '09:00'],
    ['2030-12-19', '21:30'],
    ['2030-12-19', ''],
  ])('T02 rejects %s %s', (date, time) => {
    begin();
    change('Revision session date', date);
    change('Revision session time', time);
    click('Create plan');
    expect(screen.getByRole('alert')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Study' })).toBeNull();
  });
  it('T03 saves generated sessions with subject associations', async () => {
    subjects();
    begin();
    fireEvent.click(screen.getByLabelText('Math'));
    fireEvent.click(screen.getByLabelText('Art'));
    click('Create plan');
    await waitFor(() =>
      expect(localStorage.getItem(KEYS.revisionPlans)).toContain('"subjectId":"Art"'),
    );
    expect(
      JSON.parse(localStorage.getItem(KEYS.revisionPlans)!).data[0].sessions.map(
        (s: { subjectId: string }) => s.subjectId,
      ),
    ).toEqual(['Math', 'Art']);
  });
  it('routes generated subject branches to their exact materials target', () => {
    subjects();
    function Destination() {
      const location = useLocation();
      return (
        <output>
          {location.pathname} {location.state?.searchTarget?.kind}{' '}
          {location.state?.searchTarget?.id}
        </output>
      );
    }
    render(
      <MemoryRouter>
        <AppStoreProvider>
          <RevisionPage />
          <Destination />
        </AppStoreProvider>
      </MemoryRouter>,
    );
    click('Plan');
    change('Revision plan title', 'Reading');
    change('Revision exam at', '2030-12-20T10:00');
    fireEvent.click(screen.getByLabelText('Math'));
    click('Create plan');
    fireEvent.click(screen.getByRole('link', { name: 'Math' }));
    expect(screen.getByText('/materials subject Math')).toBeVisible();
  });
  it('T04 refuses partial automatic schedules', () => {
    subjects();
    begin(dayKey(addDays(new Date(), 1)));
    fireEvent.click(screen.getByLabelText('Math'));
    fireEvent.click(screen.getByLabelText('Art'));
    click('Create plan');
    expect(screen.getByRole('alert')).toHaveTextContent(/separate study day/);
    expect(screen.queryByRole('region', { name: 'Study' })).toBeNull();
  });
  it('T07 T08 reopens sessions and undoes deletion without replacing a newer plan title', async () => {
    renderRevision();
    await createPlan(userEvent.setup());
    click('Complete');
    click('Undo');
    expect(screen.getByText('Scheduled')).toBeVisible();
    click('Delete Physics Final session');
    click('Edit');
    change('Edit plan title', 'Changed');
    click('Save plan');
    click('Undo');
    expect(screen.getByRole('region', { name: 'Changed' })).toHaveTextContent('10:00');
  });
});

it('B4 T34 T40 moves by week, cancels the draft and restores focus on OK or Escape', async () => {
  const user = userEvent.setup();
  const values: string[] = [];
  render(
    <RevisionDateTimePicker
      labelPrefix="Test"
      date="2030-12-10"
      time="09:00"
      onChange={({ date }) => values.push(date)}
    />,
  );
  const trigger = screen.getByRole('button', { name: 'Open Test picker' });
  await user.click(trigger);
  expect(screen.getByRole('button', { name: 'Select 10 December 2030' })).toHaveFocus();
  await user.keyboard('{ArrowDown} ');
  expect(screen.getByRole('button', { name: 'Select 17 December 2030' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await user.keyboard('{Escape}');
  expect(trigger).toHaveFocus();
  expect(values).toHaveLength(0);
  await user.click(trigger);
  await user.keyboard('{ArrowRight} ');
  await user.click(screen.getByRole('button', { name: 'OK' }));
  expect(values).toEqual(['2030-12-11']);
  expect(trigger).toHaveFocus();
});
