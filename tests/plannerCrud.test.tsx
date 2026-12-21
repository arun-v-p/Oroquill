import { addDays, addMonths, format } from 'date-fns';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { CalendarPage } from '../src/pages/CalendarPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import { dayKey } from '../src/lib/dates';

function renderCalendar() {
  return render(
    <AppStoreProvider>
      <CalendarPage />
    </AppStoreProvider>,
  );
}

function readStoredPlanner(): Array<{
  id: string;
  date: string;
  title: string;
  description: string;
  category: string;
}> {
  const raw = localStorage.getItem(KEYS.planner);
  if (!raw) return [];
  return (
    JSON.parse(raw) as {
      v: number;
      data: Array<{
        id: string;
        date: string;
        title: string;
        description: string;
        category: string;
      }>;
    }
  ).data;
}

describe('Planner entry CRUD', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('T14 creates a planner entry, updates state, and persists across refresh', async () => {
    const user = userEvent.setup();
    const today = new Date();
    const todayStr = dayKey(today);

    const view = renderCalendar();
    await user.click(screen.getByRole('button', { name: 'Planner entry' }));

    const dialog = screen.getByRole('dialog', { name: 'Add planner entry' });
    expect(within(dialog).getByLabelText('Date')).toHaveValue(todayStr);

    await user.type(within(dialog).getByLabelText('Title'), 'Numerical Methods group');
    await user.selectOptions(within(dialog).getByLabelText('Category'), 'work');
    await user.type(within(dialog).getByLabelText('Description'), 'Room B204 at 5pm');
    await user.click(within(dialog).getByRole('button', { name: 'Add entry' }));

    expect(await screen.findByText('Added to planner')).toBeInTheDocument();
    const plansRegion = screen.getByRole('region', { name: 'Plans' });
    expect(within(plansRegion).getByText('Numerical Methods group')).toBeInTheDocument();
    expect(within(plansRegion).getByText('work · Room B204 at 5pm')).toBeInTheDocument();
    expect(screen.getByText('0 exams · 1 task')).toBeInTheDocument();

    await waitFor(() => {
      expect(readStoredPlanner()).toHaveLength(1);
    });
    expect(readStoredPlanner()[0]).toMatchObject({
      date: todayStr,
      title: 'Numerical Methods group',
      category: 'work',
      description: 'Room B204 at 5pm',
    });

    // Simulate page refresh via unmount + remount from persisted storage.
    view.unmount();
    renderCalendar();

    const refreshedPlans = screen.getByRole('region', { name: 'Plans' });
    expect(within(refreshedPlans).getByText('Numerical Methods group')).toBeInTheDocument();
    expect(within(refreshedPlans).getByText('work · Room B204 at 5pm')).toBeInTheDocument();
  });

  it('validates required title and valid date before creating or editing', async () => {
    const user = userEvent.setup();
    renderCalendar();

    await user.click(screen.getByRole('button', { name: 'Planner entry' }));
    const dialog = screen.getByRole('dialog', { name: 'Add planner entry' });

    await user.type(within(dialog).getByLabelText('Title'), '   ');
    await user.click(within(dialog).getByRole('button', { name: 'Add entry' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('A title is required.');
    expect(readStoredPlanner()).toHaveLength(0);

    await user.clear(within(dialog).getByLabelText('Title'));
    await user.type(within(dialog).getByLabelText('Title'), 'Valid title');
    fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: '2026-02-30' } });
    await user.click(within(dialog).getByRole('button', { name: 'Add entry' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Pick a valid date.');
    expect(readStoredPlanner()).toHaveLength(0);
  });

  it('edits an existing planner entry including moving its date and persists after refresh', async () => {
    const user = userEvent.setup();
    const today = new Date();
    const initialDate = dayKey(today);
    const movedDate = dayKey(addMonths(new Date(today.getFullYear(), today.getMonth(), 15), 1));

    localStorage.setItem(
      KEYS.planner,
      JSON.stringify({
        v: SCHEMA_VERSION,
        data: [
          {
            id: 'plan-1',
            date: initialDate,
            title: 'Draft lab outline',
            description: 'Initial notes',
            category: 'academic',
          },
        ],
      }),
    );

    const view = renderCalendar();
    await user.click(screen.getByRole('button', { name: 'Edit “Draft lab outline”' }));

    const dialog = screen.getByRole('dialog', { name: 'Edit planner entry' });
    const titleInput = within(dialog).getByLabelText('Title');
    await user.clear(titleInput);
    await user.type(titleInput, 'Final lab review');
    fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: movedDate } });
    await user.selectOptions(within(dialog).getByLabelText('Category'), 'personal');
    const descInput = within(dialog).getByLabelText('Description');
    await user.clear(descInput);
    await user.type(descInput, 'Updated room');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Planner entry updated')).toBeInTheDocument();
    const plansRegion = screen.getByRole('region', { name: 'Plans' });
    expect(within(plansRegion).getByText('Final lab review')).toBeInTheDocument();
    expect(within(plansRegion).getByText('personal · Updated room')).toBeInTheDocument();

    await waitFor(() => {
      expect(readStoredPlanner()[0]).toMatchObject({
        id: 'plan-1',
        date: movedDate,
        title: 'Final lab review',
        category: 'personal',
        description: 'Updated room',
      });
    });

    view.unmount();
    renderCalendar();
    expect(screen.queryByText('Draft lab outline')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    const movedDay = new Date(`${movedDate}T12:00:00`);
    await user.click(
      screen.getByRole('gridcell', { name: `${format(movedDay, 'd MMMM yyyy')}, 1 item` }),
    );
    expect(
      within(screen.getByRole('region', { name: 'Plans' })).getByText('Final lab review'),
    ).toBeInTheDocument();
  });

  it('deletes a planner entry with confirmation, supports Undo, and persists deletion', async () => {
    const user = userEvent.setup();
    const todayStr = dayKey(new Date());

    localStorage.setItem(
      KEYS.planner,
      JSON.stringify({
        v: SCHEMA_VERSION,
        data: [
          {
            id: 'plan-del',
            date: todayStr,
            title: 'Evening workout',
            description: '',
            category: 'health',
          },
        ],
      }),
    );

    const view = renderCalendar();
    await user.click(screen.getByRole('button', { name: 'Delete “Evening workout”' }));
    const confirmDialog = screen.getByRole('dialog', { name: 'Delete this planner entry?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }));
    expect(
      within(screen.getByRole('region', { name: 'Plans' })).getByText('Evening workout'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete “Evening workout”' }));
    const confirmAgain = screen.getByRole('dialog', { name: 'Delete this planner entry?' });
    await user.click(within(confirmAgain).getByRole('button', { name: 'Delete' }));

    expect(screen.queryByRole('region', { name: 'Plans' })).not.toBeInTheDocument();
    expect(screen.getByText('Nothing scheduled for this day.')).toBeInTheDocument();

    // Undo restores the entry cleanly.
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(
      within(screen.getByRole('region', { name: 'Plans' })).getByText('Evening workout'),
    ).toBeInTheDocument();

    // Delete again and let it persist.
    await user.click(screen.getByRole('button', { name: 'Delete “Evening workout”' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Delete this planner entry?' })).getByRole(
        'button',
        { name: 'Delete' },
      ),
    );
    await waitFor(() => expect(readStoredPlanner()).toHaveLength(0));

    view.unmount();
    renderCalendar();
    expect(screen.queryByText('Evening workout')).not.toBeInTheDocument();
    expect(screen.getByText('Nothing scheduled for this day.')).toBeInTheDocument();
  });
});

describe('Calendar events', () => {
  const today = dayKey(new Date());
  const tomorrow = dayKey(addDays(new Date(), 1));
  const event = {
    id: 'e',
    title: 'Workshop',
    startDate: today,
    endDate: tomorrow,
    uid: 'source',
    allDay: true,
    category: 'Study',
    description: '',
    location: '',
    createdAt: 'then',
    updatedAt: 'then',
  };
  function setup(record = event) {
    localStorage.setItem(KEYS.calendarEvents, JSON.stringify({ v: 2, data: [record] }));
    renderCalendar();
  }
  const records = () => JSON.parse(localStorage.getItem(KEYS.calendarEvents) ?? '{}').data;
  beforeEach(() => localStorage.clear());
  it('T11 creates an event in Events and leaves Plans alone', async () => {
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: 'Event' }));
    fireEvent.change(screen.getByLabelText('Event title'), { target: { value: 'Workshop' } });
    fireEvent.click(screen.getByText('Save event'));
    expect(screen.getByRole('region', { name: 'Events' })).toHaveTextContent('Workshop');
    await waitFor(() =>
      expect(records()?.[0]).toMatchObject({ startDate: today, endDate: tomorrow, allDay: true }),
    );
    expect(readStoredPlanner()).toEqual([]);
  });
  it('T12 edits a timed event without losing imported identity', async () => {
    setup();
    fireEvent.click(screen.getByLabelText('Edit event Workshop'));
    fireEvent.click(screen.getByLabelText('All day'));
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '12:00' } });
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '11:00' } });
    fireEvent.click(screen.getByText('Save event'));
    expect(screen.getByRole('alert')).toBeVisible();
    fireEvent.change(screen.getByLabelText('End time'), { target: { value: '13:00' } });
    fireEvent.click(screen.getByText('Save event'));
    await waitFor(() =>
      expect(records()[0]).toMatchObject({
        uid: 'source',
        category: 'Study',
        id: 'e',
        allDay: false,
        startTime: '12:00',
        endTime: '13:00',
        createdAt: 'then',
      }),
    );
  });
  it('T13 confirms deletion and restores the event on Undo', () => {
    setup();
    fireEvent.click(screen.getByLabelText('Delete event Workshop'));
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Delete'));
    expect(screen.queryByLabelText('Edit event Workshop')).toBeNull();
    fireEvent.click(screen.getByText('Undo'));
    expect(screen.getByLabelText('Edit event Workshop')).toBeVisible();
  });
  it('T15 filters the Events layer independently of Tasks', () => {
    setup();
    fireEvent.click(screen.getByLabelText('Tasks layer'));
    expect(screen.getByLabelText('Edit event Workshop')).toBeVisible();
    fireEvent.click(screen.getByLabelText('Events layer'));
    expect(screen.queryByLabelText('Edit event Workshop')).toBeNull();
  });
  it('T16 excludes the all-day end', () => {
    setup({ ...event, startDate: dayKey(addDays(new Date(), -1)), endDate: today });
    expect(screen.queryByLabelText('Edit event Workshop')).toBeNull();
  });
  it('T17 resumes class on the exclusive holiday end', () => {
    localStorage.setItem(
      KEYS.timetable,
      JSON.stringify([
        {
          id: 'c',
          subject: 'Algebra',
          day: new Date().getDay(),
          startTime: '09:00',
          endTime: '10:00',
        },
      ]),
    );
    setup({
      ...event,
      category: 'Holiday',
      startDate: dayKey(addDays(new Date(), -1)),
      endDate: today,
    });
    expect(screen.getByRole('region', { name: 'Classes' })).toHaveTextContent('Algebra');
  });
});

it('T16 covers a legacy single-day record but excludes the timed midnight boundary', () => {
  const today = dayKey(new Date());
  const base = {
    startDate: today,
    endDate: today,
    description: '',
    location: '',
    createdAt: 'then',
    updatedAt: 'then',
  };
  localStorage.setItem(
    KEYS.calendarEvents,
    JSON.stringify([
      { ...base, id: 'a', title: 'Legacy', allDay: true },
      {
        ...base,
        id: 'b',
        title: 'Late',
        allDay: false,
        startDate: dayKey(addDays(new Date(), -1)),
        startTime: '22:00',
        endTime: '00:00',
      },
    ]),
  );
  renderCalendar();
  expect(screen.getByLabelText('Edit event Legacy')).toBeVisible();
  expect(screen.queryByLabelText('Edit event Late')).toBeNull();
});
