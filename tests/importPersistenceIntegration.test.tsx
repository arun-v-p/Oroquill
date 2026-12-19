import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderHook, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppStoreProvider, KEYS, useStore } from '../src/store/AppStore';
import { AccountProfileProvider } from '../src/features/sync/AccountProfile';
import { SettingsPage } from '../src/pages/SettingsPage';
import { importBackup, type Backup } from '../src/store/backup';
import { SCHEMA_VERSION, usePersistentState } from '../src/store/usePersistentState';
import { setActiveStorageProfile, storageForProfile } from '../src/lib/safeStorage';
import { materialBlobs } from '../src/store/materials';

afterEach(() => {
  setActiveStorageProfile(null);
  vi.restoreAllMocks();
});

function note(id: string, title: string) {
  return { id, title, content: '', tags: [], pinned: false, createdAt: 'now', updatedAt: 'now' };
}

function NotesProbe() {
  const { notes, newNote } = useStore();
  return (
    <div>
      <output data-testid="notes">{notes.items.map((item) => item.title).join('|')}</output>
      <button
        type="button"
        onClick={() => notes.add(newNote({ title: 'After replace', content: '' }))}
      >
        Add after replace
      </button>
    </div>
  );
}

function backupFile(data: Record<string, unknown>): File {
  const file = new File(['backup'], 'backup.json', { type: 'application/json' });
  const backup: Backup = {
    app: 'studydesk',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: '2026-12-08T00:00:00.000Z',
    data,
  };
  Object.defineProperty(file, 'text', { value: async () => JSON.stringify(backup) });
  return file;
}

function stubReload() {
  const nativeSetTimeout = window.setTimeout;
  vi.spyOn(window, 'setTimeout').mockImplementation(((_handler: () => void, timeout?: number) => {
    if (timeout === 8000) return 1;
    return nativeSetTimeout(_handler, timeout);
  }) as typeof window.setTimeout);
  let input: HTMLInputElement | undefined;
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {
    input = document.querySelector('input[type="file"]') ?? undefined;
  });
  return () => input;
}

function renderSettings() {
  return render(
    <MemoryRouter>
      <AccountProfileProvider>
        <AppStoreProvider>
          <NotesProbe />
          <SettingsPage />
        </AppStoreProvider>
      </AccountProfileProvider>
    </MemoryRouter>,
  );
}

function seedAndHydrate() {
  const storage = storageForProfile(null);
  storage.setItem(KEYS.notes, JSON.stringify([note('local', 'Local')]));
  vi.spyOn(materialBlobs, 'forProfile').mockImplementation(
    () =>
      ({
        put: vi.fn(async (id: string) => id),
        get: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined),
        listIds: vi.fn(async () => []),
        replaceAll: vi.fn(async () => undefined),
      }) as unknown as ReturnType<typeof materialBlobs.forProfile>,
  );
  return storage;
}

async function waitForHydrated(storage: ReturnType<typeof storageForProfile>) {
  await waitFor(() => {
    expect(JSON.parse(storage.getItem(KEYS.notes)!)).toEqual({
      v: SCHEMA_VERSION,
      data: [note('local', 'Local')],
    });
  });
}

describe('import persistence integration', () => {
  it('replaces mounted store state and keeps a subsequent edit', async () => {
    setActiveStorageProfile(null);
    const storage = seedAndHydrate();
    stubReload();
    const user = userEvent.setup();
    renderSettings();
    await waitForHydrated(storage);

    await user.click(await screen.findByRole('button', { name: 'Replace' }));
    await user.click(screen.getByRole('button', { name: /Import backup/i }));
    await user.click(screen.getByRole('button', { name: /Choose backup and replace data/i }));
    const input = screen.getByRole('button', { name: 'Add after replace' });
    expect(input).toBeTruthy();
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    if (!fileInput) throw new Error('Backup file picker was not opened.');
    fireEvent.change(fileInput, {
      target: { files: [backupFile({ [KEYS.notes]: [note('archive', 'From archive')] })] },
    });

    expect(await screen.findByText('From archive')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('notes')).toHaveTextContent('From archive'));
    await user.click(screen.getByRole('button', { name: 'Add after replace' }));
    await waitFor(() => {
      const data = JSON.parse(storage.getItem(KEYS.notes)!).data as Array<{ title: string }>;
      expect(data.map((item) => item.title).sort()).toEqual(['After replace', 'From archive']);
    });
  });

  it('undo restores the prior state in storage and in the mounted store', async () => {
    setActiveStorageProfile(null);
    const storage = seedAndHydrate();
    stubReload();
    const user = userEvent.setup();
    renderSettings();
    await waitForHydrated(storage);

    await user.click(await screen.findByRole('button', { name: 'Replace' }));
    await user.click(screen.getByRole('button', { name: /Import backup/i }));
    await user.click(screen.getByRole('button', { name: /Choose backup and replace data/i }));
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    if (!fileInput) throw new Error('Backup file picker was not opened.');
    fireEvent.change(fileInput, {
      target: { files: [backupFile({ [KEYS.notes]: [note('archive', 'From archive')] })] },
    });

    const undo = await screen.findByRole('button', { name: 'Undo import' });
    await user.click(undo);
    expect(await screen.findByText('Local')).toBeInTheDocument();
    await waitFor(() => {
      expect(JSON.parse(storage.getItem(KEYS.notes)!).data).toEqual([note('local', 'Local')]);
    });
  });

  it('rolls back a failed replace and refreshes the mounted store', async () => {
    setActiveStorageProfile(null);
    const storage = seedAndHydrate();
    render(
      <AppStoreProvider>
        <NotesProbe />
      </AppStoreProvider>,
    );
    await waitForHydrated(storage);

    const nativeSetItem = Storage.prototype.setItem;
    let failOnce = true;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (failOnce && key === KEYS.notes) {
        failOnce = false;
        throw new DOMException('quota', 'QuotaExceededError');
      }
      return nativeSetItem.call(this, key, value);
    });

    const result = await importBackup(
      backupFile({ [KEYS.notes]: [note('archive', 'From archive')] }),
      undefined,
      'replace',
    );

    expect(result.ok).toBe(false);
    await waitFor(() => {
      expect(JSON.parse(storage.getItem(KEYS.notes)!).data).toEqual([note('local', 'Local')]);
    });
    expect(screen.getByTestId('notes')).toHaveTextContent('Local');
  });

  it('does not enter a self-triggered persistence loop', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    const { result } = renderHook(() =>
      usePersistentState<string[]>({ key: 'studydesk.loop', fallback: [], debounceMs: 0 }),
    );
    act(() => result.current[1](['once']));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const afterFirstWrite = spy.mock.calls.filter(([key]) => key === 'studydesk.loop').length;
    expect(afterFirstWrite).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(spy.mock.calls.filter(([key]) => key === 'studydesk.loop').length).toBe(1);
    vi.useRealTimers();
  });

  it('still notifies an independent consumer of the same key', async () => {
    vi.useFakeTimers();
    try {
      const first = renderHook(() =>
        usePersistentState<string[]>({ key: 'studydesk.shared', fallback: [], debounceMs: 0 }),
      );
      const second = renderHook(() =>
        usePersistentState<string[]>({ key: 'studydesk.shared', fallback: [], debounceMs: 0 }),
      );
      // Let both mount writes and their notifications settle before updating.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      act(() => first.result.current[1](['shared value']));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(second.result.current[0]).toEqual(['shared value']);
    } finally {
      vi.useRealTimers();
    }
  });
});
