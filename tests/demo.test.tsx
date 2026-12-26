import { vi, expect, it, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.hoisted(() => {
  window.history.replaceState({}, '', '/Oroquill/?demo');
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fixture.supabase.co');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_fixture');
});
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    throw new Error('Demo initialized Supabase');
  },
}));
import App from '../src/App';
import { seedDemo } from '../src/store/demoSeed';
import { KEYS } from '../src/store/AppStore';
import { storage, flushProfile } from '../src/lib/safeStorage';
import { materialBlobs, MATERIALS_KEY } from '../src/store/materials';
import { EXAM_TIMETABLE_KEY } from '../src/store/examTimetable';
import {
  isValidRevisionPlan,
  isValidExamTimetableEntry,
  isValidCalendarEvent,
} from '../src/store/validators';

afterEach(() => {
  vi.restoreAllMocks();
});
const records = (key: string) => JSON.parse(storage.getItem(key)!).data;

it('opens Today without auth, isolates edits and ignores personal storage events', async () => {
  const user = userEvent.setup();
  const personal = 'studydesk.profile.private.studydesk.tasks';
  localStorage.setItem(personal, 'private');
  localStorage.setItem(KEYS.tasks, 'guest');
  const read = vi.spyOn(Storage.prototype, 'getItem');
  const write = vi.spyOn(Storage.prototype, 'setItem');
  seedDemo();
  render(<App basename="/Oroquill/" />);
  expect(await screen.findByText('Demo workspace')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Reset demo' })).toBeVisible();
  expect(screen.getByText('Upcoming exams')).toBeVisible();
  expect(screen.queryByText(/Sign in to/)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Task' }));
  const input = screen.getByRole('textbox', { name: 'New task' });
  fireEvent.change(input, { target: { value: 'Demo scratch task' } });
  await user.type(input, '{Enter}');
  act(() => flushProfile(null));
  expect(storage.getItem(KEYS.tasks)).toContain('Demo scratch task');
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: KEYS.tasks, newValue: '[]' }));
  });
  expect(screen.getByText('Demo scratch task')).toBeVisible();
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(localStorage.getItem(personal)).toBe('private');
  expect(localStorage.getItem(KEYS.tasks)).toBe('guest');
}, 15000);

it.each(['2032-02-29', '2040-12-31'])('seeds linked records relative to %s', async (date) => {
  seedDemo(new Date(date + 'T12:00:00'));
  expect(records(KEYS.deadlines).some((d: { dueDate: string }) => d.dueDate === date)).toBe(true);
  const exams = records(EXAM_TIMETABLE_KEY);
  expect(exams).toHaveLength(3);
  expect(exams.every(isValidExamTimetableEntry)).toBe(true);
  expect(exams[0].date > date).toBe(true);
  expect(records(KEYS.examNotes)[0].examId).toBe(exams[0].id);
  const plan = records(KEYS.revisionPlans)[0];
  expect(isValidRevisionPlan(plan)).toBe(true);
  expect(plan.examAt).toBe(exams[0].date + 'T09:30');
  expect(isValidCalendarEvent(records(KEYS.calendarEvents)[0])).toBe(true);
  const file = records(MATERIALS_KEY).files[0];
  expect(plan.materialIds).toContain(file.id);
  expect((await materialBlobs.get(file.blobId))?.size).toBe(file.sizeBytes);
  expect(localStorage.length).toBe(0);
});
