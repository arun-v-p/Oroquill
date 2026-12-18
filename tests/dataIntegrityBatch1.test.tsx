import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_STORAGE_CHANGE, type LocalStorageChange } from '../src/lib/localChanges';
import { storageFailureError } from '../src/lib/safeStorage';
import { SCHEMA_VERSION, usePersistentState } from '../src/store/usePersistentState';
import {
  getProfileStorageKey,
  setActiveStorageProfile,
  storageForProfile,
} from '../src/lib/safeStorage';
import { KEYS } from '../src/store/AppStore';
import { importBackup, clearAllData, type Backup } from '../src/store/backup';
import { MATERIALS_KEY, materialBlobs, useMaterials } from '../src/store/materials';
import { isValidNote } from '../src/store/validators';

afterEach(() => {
  setActiveStorageProfile(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const note = (id: string, title: string) => ({
  id,
  title,
  content: '',
  tags: [],
  pinned: false,
  createdAt: 'now',
  updatedAt: 'now',
});

function backupFile(data: Record<string, unknown>): File {
  const file = new File(['backup'], 'backup.json', { type: 'application/json' });
  const backup: Backup = {
    app: 'studydesk',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: '2026-12-09T00:00:00.000Z',
    data,
  };
  Object.defineProperty(file, 'text', { value: async () => JSON.stringify(backup) });
  return file;
}

function announce(change: LocalStorageChange) {
  window.dispatchEvent(new CustomEvent(LOCAL_STORAGE_CHANGE, { detail: change }));
}

describe('F-06 persistence integrity', () => {
  it('does not announce a change when the underlying write fails', async () => {
    vi.useFakeTimers();
    const listener = vi.fn();
    window.addEventListener(LOCAL_STORAGE_CHANGE, listener);
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key.endsWith('studydesk.noannounce'))
        throw new DOMException('quota', 'QuotaExceededError');
      return nativeSetItem.call(this, key, value);
    });
    const { result } = renderHook(() =>
      usePersistentState<string[]>({ key: 'studydesk.noannounce', fallback: [], debounceMs: 0 }),
    );
    act(() => result.current[1](['never persisted']));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const relevant = listener.mock.calls.filter(
      ([event]) =>
        (event as CustomEvent<LocalStorageChange>).detail?.key === 'studydesk.noannounce',
    );
    expect(relevant).toHaveLength(0);
    window.removeEventListener(LOCAL_STORAGE_CHANGE, listener);
  });

  it('validates records from same-document and cross-tab events', () => {
    const { result } = renderHook(() =>
      usePersistentState<Array<{ id: string; title: string }>>({
        key: 'studydesk.incoming',
        fallback: [],
        validateItem: isValidNote,
      }),
    );
    const mixed = [note('good', 'Good'), { id: 'bad', title: 42 }, note('good2', 'Good 2')];
    act(() =>
      announce({
        key: 'studydesk.incoming',
        value: JSON.stringify({ v: SCHEMA_VERSION, data: mixed }),
        profileId: null,
      }),
    );
    expect(result.current[0].map((item) => item.id)).toEqual(['good', 'good2']);

    const byTab = new StorageEvent('storage', {
      key: getProfileStorageKey('studydesk.incoming'),
      newValue: JSON.stringify({ v: SCHEMA_VERSION, data: [mixed[1], note('tab', 'From tab')] }),
    });
    act(() => window.dispatchEvent(byTab));
    expect(result.current[0].map((item) => item.id)).toEqual(['tab']);
  });

  it('leaves a newer envelope untouched and un-rewritten', async () => {
    vi.useFakeTimers();
    const key = 'studydesk.future';
    const future = JSON.stringify({ v: SCHEMA_VERSION + 1, data: [{ id: 'future' }] });
    localStorage.setItem(key, future);
    const { result } = renderHook(() =>
      usePersistentState<unknown[]>({ key, fallback: [], debounceMs: 0 }),
    );
    expect(result.current[0]).toEqual([]);
    act(() => result.current[1](['local edit']));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(localStorage.getItem(key)).toBe(future);
  });

  it('preserves the quota distinction in reported errors', () => {
    expect(storageFailureError('Browser storage is full.').name).toBe('QuotaExceededError');
    expect(storageFailureError('Browser storage is blocked in this context.').name).toBe(
      'StorageWriteError',
    );
  });
});

describe('F-17 backup/restore integrity', () => {
  it('rejects a backup containing malformed records', async () => {
    setActiveStorageProfile('malformed');
    const storage = storageForProfile('malformed');
    storage.setItem(
      KEYS.notes,
      JSON.stringify({ v: SCHEMA_VERSION, data: [note('kept', 'Kept')] }),
    );
    const result = await importBackup(
      backupFile({ [KEYS.notes]: { v: SCHEMA_VERSION, data: [{ id: 'bad' }] } }),
      undefined,
      'replace',
    );
    expect(result.ok).toBe(false);
    expect(JSON.parse(storage.getItem(KEYS.notes)!).data).toEqual([note('kept', 'Kept')]);
  });

  it('reports incomplete IndexedDB deletion during clear-all', async () => {
    setActiveStorageProfile(null);
    const request: {
      error?: unknown;
      onsuccess?: () => void;
      onerror?: () => void;
      onblocked?: () => void;
    } = {};
    vi.stubGlobal('indexedDB', { deleteDatabase: () => request });
    const pending = clearAllData();
    request.onerror?.();
    const result = await pending;
    expect(result).toMatchObject({ ok: false, storageOk: true, attachmentsOk: false });
  });

  it('reports rollback failure explicitly instead of claiming success', async () => {
    setActiveStorageProfile('rollback-fail');
    const storage = storageForProfile('rollback-fail');
    const original = JSON.stringify({ v: SCHEMA_VERSION, data: [note('kept', 'Kept')] });
    storage.setItem(KEYS.notes, original);
    const nativeSetItem = Storage.prototype.setItem;
    let notesWrites = 0;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key.endsWith(KEYS.notes)) {
        notesWrites += 1;
        if (notesWrites <= 2) throw new DOMException('quota', 'QuotaExceededError');
      }
      return nativeSetItem.call(this, key, value);
    });
    const result = await importBackup(
      backupFile({ [KEYS.notes]: { v: SCHEMA_VERSION, data: [note('imported', 'Imported')] } }),
      undefined,
      'replace',
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/rollback also failed/i);
  });
});

describe('Batch 1 attachment transaction integrity', () => {
  it('does not announce a metadata change when the metadata write fails', () => {
    setActiveStorageProfile(null);
    const listener = vi.fn();
    window.addEventListener(LOCAL_STORAGE_CHANGE, listener);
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
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key.endsWith(MATERIALS_KEY)) throw new DOMException('quota', 'QuotaExceededError');
      return nativeSetItem.call(this, key, value);
    });

    const { result } = renderHook(() => useMaterials());
    expect(() => result.current.addSubject('Unsaved')).toThrow(/could not be saved/i);

    const relevant = listener.mock.calls.filter(
      ([event]) => (event as CustomEvent<LocalStorageChange>).detail?.key === MATERIALS_KEY,
    );
    expect(relevant).toHaveLength(0);
    window.removeEventListener(LOCAL_STORAGE_CHANGE, listener);
  });

  it('rejects when a blob request succeeds but its transaction aborts', async () => {
    const close = vi.fn();
    const abortError = new DOMException('transaction aborted', 'AbortError');
    const request = {
      result: 'blob-id',
      error: null as DOMException | null,
      onsuccess: null as (() => void) | null,
      onerror: null as (() => void) | null,
    };
    const transaction = {
      error: abortError,
      oncomplete: null as (() => void) | null,
      onabort: null as (() => void) | null,
      onerror: null as (() => void) | null,
      objectStore: () => ({ put: () => request }),
    };
    const database = {
      close,
      transaction: () => transaction,
    };
    const openRequest = {
      result: database,
      error: null as DOMException | null,
      onupgradeneeded: null as (() => void) | null,
      onsuccess: null as (() => void) | null,
      onerror: null as (() => void) | null,
    };
    vi.stubGlobal('indexedDB', { open: () => openRequest });

    const pending = materialBlobs.put('blob-id', new Blob(['attachment']));
    openRequest.onsuccess?.();
    await Promise.resolve();
    request.onsuccess?.();
    transaction.onabort?.();

    await expect(pending).rejects.toBe(abortError);
    expect(close).toHaveBeenCalledOnce();

    // A later transaction error must not settle the operation or close again.
    transaction.onerror?.();
    expect(close).toHaveBeenCalledOnce();
  });
});
