import { usePomodoro, TIMER_STORAGE_KEY } from '../src/features/timer/usePomodoro';
import { act, render, renderHook, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/layout/AppShell';
import { AppStoreProvider, KEYS, useStore } from '../src/store/AppStore';
import {
  getProfileStorageKey,
  storageForProfile,
  setActiveStorageProfile,
  retryProfileSave,
} from '../src/lib/safeStorage';
import { recoveryBackup, importBackup } from '../src/store/backup';
import { getInMemoryPersistentValue } from '../src/store/usePersistentState';
import { MATERIALS_KEY } from '../src/store/materials';

vi.mock('../src/features/sync/AccountProfile', () => ({
  useAccountProfile: () => ({ profileId: 'student', session: { user: { id: 'student' } } }),
}));

function Edit() {
  const { tasks, newTask } = useStore();
  return <button onClick={() => tasks.add(newTask('Finish lab report'))}>Add record</button>;
}
function workspace() {
  setActiveStorageProfile('student');
  return render(
    <MemoryRouter initialEntries={['/today']}>
      <AppStoreProvider>
        <AppShell />
        <Edit />
      </AppStoreProvider>
    </MemoryRouter>,
  );
}
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setActiveStorageProfile(null);
  retryProfileSave(null);
});

it('keeps failed edits visible and exports a restorable copy without touching storage', async () => {
  const key = getProfileStorageKey(KEYS.tasks, 'student');
  localStorage.setItem(key, JSON.stringify({ v: 2, data: [] }));
  storageForProfile('other').setItem(KEYS.notes, 'private-other');
  const view = workspace();
  expect(screen.getByRole('link', { name: 'Back up workspace' })).toHaveAttribute(
    'href',
    '/settings',
  );
  const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  fireEvent.click(screen.getByText('Add record'));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(/storage is full/i);
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  fireEvent.click(screen.getByText('Retry saving'));
  expect(alert).toHaveTextContent(/still failed/i);
  expect(getInMemoryPersistentValue(KEYS.tasks)?.pending).toBe(true);
  const reads = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('denied', 'SecurityError');
  });
  writes.mockClear();
  const capture = vi.fn((_blob: Blob) => 'blob:recovery');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = capture;
      static revokeObjectURL = vi.fn();
    },
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(screen.getByText('Export recovery copy'));
  expect(click).toHaveBeenCalledOnce();
  expect(writes).not.toHaveBeenCalled();
  expect(reads).not.toHaveBeenCalled();
  expect(alert).toHaveTextContent(/Download requested/);
  expect(getInMemoryPersistentValue(KEYS.tasks)?.pending).toBe(true);
  expect(() => recoveryBackup('other')).toThrow(/profile changed/i);
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(capture.mock.calls[0]![0]);
  });
  expect(text).toContain('Finish lab report');
  expect(text).not.toContain('private-other');
  expect(text).not.toContain(MATERIALS_KEY);
  reads.mockRestore();
  writes.mockRestore();
  expect(localStorage.getItem(key)).not.toContain('Finish lab report');
  fireEvent.click(screen.getByText('Retry saving'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(localStorage.getItem(key)).toContain('Finish lab report');
  view.unmount();
  setActiveStorageProfile('restore-test');
  const file = new File([text], 'recovery.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => text });
  const metadata = JSON.stringify({ v: 1, data: { subjects: [], folders: [], files: [] } });
  storageForProfile('restore-test').setItem(MATERIALS_KEY, metadata);
  const result = await importBackup(file);
  expect(storageForProfile('restore-test').getItem(MATERIALS_KEY)).toBe(metadata);
  expect(result.ok).toBe(true);
  expect(storageForProfile('restore-test').getItem(KEYS.tasks)).toContain('Finish lab report');
});

it('reports a direct storage failure immediately and only for the current profile', () => {
  workspace();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  act(() => {
    storageForProfile('other').setItem(MATERIALS_KEY, '{}');
  });
  expect(screen.queryByRole('alert')).toBeNull();
  act(() => {
    storageForProfile('student').setItem(MATERIALS_KEY, '{}');
  });
  expect(screen.getByRole('alert')).toHaveTextContent(/blocked/);
  fireEvent.click(screen.getByText('Retry saving'));
  expect(screen.getByRole('alert')).toHaveTextContent(/still failed/);
});

it('retries failed timer statistics without losing the session or duplicating it', () => {
  vi.useFakeTimers();
  workspace();
  const hook = renderHook(() => usePomodoro({ durations: { focus: 1 } }));
  const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  act(() => hook.result.current.start());
  act(() => vi.advanceTimersByTime(1100));
  expect(screen.getByRole('alert')).toHaveTextContent(/storage is full/i);
  expect(
    recoveryBackup('student', hook.result.current.recoveryStats).data[TIMER_STORAGE_KEY],
  ).toMatchObject({ completed: 1 });
  writes.mockRestore();
  fireEvent.click(screen.getByText('Retry saving'));
  expect(JSON.parse(storageForProfile('student').getItem(TIMER_STORAGE_KEY)!)).toMatchObject({
    completed: 1,
  });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('does not export unreadable records as empty collections or hide the read warning', () => {
  const key = getProfileStorageKey(KEYS.notes, 'student');
  localStorage.setItem(key, '{');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  workspace();
  expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded/i);
  expect(recoveryBackup('student').data[KEYS.notes]).toBeUndefined();
  fireEvent.click(screen.getByText('Retry saving'));
  expect(screen.getByRole('alert')).toHaveTextContent(/before reloading/);
  expect(localStorage.getItem(key)).toBe('{');
});
