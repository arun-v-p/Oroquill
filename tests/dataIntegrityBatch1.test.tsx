import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_STORAGE_CHANGE, type LocalStorageChange } from '../src/lib/localChanges';
import { storageFailureError, flushProfile, restoreKey } from '../src/lib/safeStorage';
import { format } from 'date-fns';
import { TIMER_STORAGE_KEY, usePomodoro } from '../src/features/timer/usePomodoro';
import { restoreSnapshot, importGuestProfileIntoActive } from '../src/store/backup';
import { isValidSettings } from '../src/store/validators';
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
    expect(
      storageFailureError(new DOMException('unrelated message', 'QuotaExceededError')).name,
    ).toBe('QuotaExceededError');
    expect(
      storageFailureError(new DOMException('Browser storage is full.', 'SecurityError')).name,
    ).toBe('StorageWriteError');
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

describe('B1 persistence boundaries', () => {
  it('F06-T01 skips announcements when timer persistence fails', () => {
    const listener = vi.fn();
    window.addEventListener(LOCAL_STORAGE_CHANGE, listener);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    renderHook(() => usePomodoro());
    window.removeEventListener(LOCAL_STORAGE_CHANGE, listener);
    expect(listener).not.toHaveBeenCalled();
  });

  it('F06-T02 consumes the scheduled write on synchronous flush', () => {
    vi.useFakeTimers();
    const key = 'studydesk.once';
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    const listener = vi.fn();
    window.addEventListener(LOCAL_STORAGE_CHANGE, listener);
    const { result } = renderHook(() => usePersistentState<string[]>({ key, fallback: [] }));
    act(() => result.current[1](['one']));
    flushProfile(null);
    act(() => vi.advanceTimersByTime(500));
    window.removeEventListener(LOCAL_STORAGE_CHANGE, listener);
    expect(writes.mock.calls.filter(([k]) => k === key)).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it.each(['{', '{}', '[1,"ok"]', 'null'])(
    'F06-T03 preserves malformed or partially readable data %s',
    (raw) => {
      vi.useFakeTimers();
      const key = 'studydesk.invalid';
      localStorage.setItem(key, raw);
      renderHook(() =>
        usePersistentState({ key, fallback: [], validateItem: (v) => typeof v === 'string' }),
      );
      act(() => vi.advanceTimersByTime(500));
      expect(localStorage.getItem(key)).toBe(raw);
    },
  );
  it('F06-T03 preserves data after a transient read error', () => {
    vi.useFakeTimers();
    const key = 'studydesk.read';
    localStorage.setItem(key, '[1]');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    renderHook(() => usePersistentState({ key, fallback: [] }));
    act(() => vi.advanceTimersByTime(500));
    expect(localStorage.getItem(key)).toBe('[1]');
  });

  it.each([null, [], { theme: 4 }, { calendarBreaks: [null] }])(
    'F06-T04 rejects invalid settings %j',
    (value) => {
      vi.useFakeTimers();
      const key = KEYS.settings;
      const raw = JSON.stringify({ v: 2, data: value });
      localStorage.setItem(key, raw);
      const { result } = renderHook(() =>
        usePersistentState({ key, fallback: { theme: 'system' }, validateItem: isValidSettings }),
      );
      expect(result.current[0]).toEqual({ theme: 'system' });
      act(() => vi.advanceTimersByTime(500));
      expect(localStorage.getItem(key)).toBe(raw);
    },
  );
  it('F06-T05 keeps a pending edit through malformed notifications', () => {
    const key = 'studydesk.pending';
    const { result } = renderHook(() => usePersistentState<string[]>({ key, fallback: [] }));
    act(() => result.current[1](['pending']));
    act(() => announce({ key, profileId: null, value: '{' }));
    act(() => window.dispatchEvent(new StorageEvent('storage', { key, newValue: '{}' })));
    flushProfile(null);
    expect(JSON.parse(localStorage.getItem(key)!).data).toEqual(['pending']);
  });
  it.each(['local', 'native', 'before-event'])('F06-T06 protects future data on %s', (route) => {
    vi.useFakeTimers();
    const key = 'studydesk.future.' + route;
    const { result } = renderHook(() => usePersistentState<string[]>({ key, fallback: [] }));
    act(() => result.current[1](['edit']));
    const value = JSON.stringify({ v: 99, data: [] });
    localStorage.setItem(key, value);
    if (route === 'local') act(() => announce({ key, profileId: null, value }));
    if (route === 'native')
      act(() => window.dispatchEvent(new StorageEvent('storage', { key, newValue: value })));
    expect(() => flushProfile(null)).toThrow(/newer|unsupported/i);
    act(() => vi.advanceTimersByTime(500));
    expect(localStorage.getItem(key)).toBe(value);
  });
  it.each([{ v: -1, data: [] }, { v: 1.5, data: [] }, { v: 2 }, { data: [] }])(
    'F06-T07 rejects malformed envelope %j',
    (value) => {
      vi.useFakeTimers();
      const key = 'studydesk.broken';
      localStorage.setItem(key, JSON.stringify(value));
      renderHook(() => usePersistentState({ key, fallback: [] }));
      act(() => vi.advanceTimersByTime(500));
      expect(localStorage.getItem(key)).toBe(JSON.stringify(value));
    },
  );
  it.each([
    ['QuotaExceededError', 'QuotaExceededError'],
    ['NS_ERROR_DOM_QUOTA_REACHED', 'QuotaExceededError'],
    ['SecurityError', 'StorageWriteError'],
  ])('F06-T08 surfaces %s in both write paths', (name, expected) => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const key = 'studydesk.failure';
    const { result } = renderHook(() =>
      usePersistentState<string[]>({ key, fallback: [], onError }),
    );
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('test', name);
    });
    act(() => result.current[1](['edit']));
    act(() => vi.advanceTimersByTime(500));
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: expected }));
    expect(() => flushProfile(null)).toThrow(expect.objectContaining({ name: expected }));
  });

  it.each([false, true])('F06-T09 round trips timer statistics, wrapped %s', async (wrapped) => {
    const data = { day: format(new Date(), 'yyyy-MM-dd'), completed: 2, focusSeconds: 321 };
    expect(
      (await importBackup(backupFile({ [TIMER_STORAGE_KEY]: wrapped ? { v: 2, data } : data }))).ok,
    ).toBe(true);
    const { result } = renderHook(() => usePomodoro());
    expect(result.current).toMatchObject({ sessionsToday: 2, focusSecondsToday: 321 });
    expect(JSON.parse(localStorage.getItem(TIMER_STORAGE_KEY)!)).toEqual(data);
  });
  it('F06-T09 leaves timer data intact after a transient read failure', () => {
    const raw = JSON.stringify({
      day: format(new Date(), 'yyyy-MM-dd'),
      completed: 4,
      focusSeconds: 500,
    });
    localStorage.setItem(TIMER_STORAGE_KEY, raw);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    renderHook(() => usePomodoro());
    expect(localStorage.getItem(TIMER_STORAGE_KEY)).toBe(raw);
  });
  it('F06-T09 preserves future timer statistics', () => {
    const raw = JSON.stringify({ v: 7, data: {} });
    localStorage.setItem(TIMER_STORAGE_KEY, raw);
    renderHook(() => usePomodoro());
    expect(localStorage.getItem(TIMER_STORAGE_KEY)).toBe(raw);
  });
});

describe('B1 import boundaries', () => {
  it.each([
    [KEYS.notes, [{ ...note('n', 'ok'), tags: [1] }]],
    [KEYS.tasks, [{ id: 'a', title: 'A', completed: false, dueDate: 'invalid' }]],
    [KEYS.timetable, [{ id: 't', subject: 'S', day: 1.5, startTime: '09:00', endTime: '10:00' }]],
    [KEYS.deadlines, [{ id: 'd', title: 'D', dueDate: '2026-01-01', completed: 1 }]],
    [KEYS.planner, [{ id: 'p', title: 'P', date: '2026-01-01', description: 3 }]],
    [KEYS.settings, { weekStartsOn: 7 }],
    [TIMER_STORAGE_KEY, { day: '2026-02-30', completed: 2 }],
  ] as const)('F17-T01/T02 rejects bad %s before writes', async (key, data) => {
    const store = storageForProfile(null);
    const write = vi.spyOn(store, 'setItem');
    expect((await importBackup(backupFile({ [key]: { v: 2, data } }))).ok).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });
  it('F17-T02 validates guest data before copying', async () => {
    localStorage.setItem(KEYS.tasks, JSON.stringify({ v: 2, data: [{ title: 'missing id' }] }));
    setActiveStorageProfile('invalid-guest');
    const write = vi.spyOn(storageForProfile('invalid-guest'), 'setItem');
    await expect(importGuestProfileIntoActive()).rejects.toThrow(/invalid record/);
    expect(write).not.toHaveBeenCalled();
  });
  it.each(['merge', 'replace'] as const)(
    'F17-T03 protects future destinations during %s',
    async (mode) => {
      const future = JSON.stringify({ v: 99, data: [] });
      localStorage.setItem(KEYS.notes, future);
      const result = await importBackup(backupFile({ [KEYS.notes]: [] }), undefined, mode);
      expect(result.ok).toBe(false);
      expect(localStorage.getItem(KEYS.notes)).toBe(future);
    },
  );
  it('F17-T04 reports a denied IndexedDB getter', async () => {
    vi.stubGlobal('indexedDB', undefined);
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    expect(await clearAllData()).toMatchObject({ ok: false, attachmentsOk: false });
  });
  it('F17-T07 never claims rollback when a completion callback throws', async () => {
    const result = await importBackup(backupFile({ [KEYS.notes]: [note('new', 'New')] }), (p) => {
      if (p.phase === 'complete') throw new Error('progress');
    });
    expect(result).toMatchObject({ ok: true, warning: expect.stringMatching(/progress/) });
    expect(localStorage.getItem(KEYS.notes)).toContain('New');
  });
  it.each([false, true])(
    'F17-T08 withholds Undo notifications on marker failure, recovery failure %s',
    async (failRecovery) => {
      const store = storageForProfile(null);
      const raw = JSON.stringify([note('keep', 'Keep')]);
      store.setItem(KEYS.notes, raw);
      const remove = store.removeItem.bind(store);
      let attempts = 0;
      vi.spyOn(store, 'removeItem').mockImplementation((key) =>
        key === restoreKey(null) && (++attempts === 1 || failRecovery) ? false : remove(key),
      );
      const listener = vi.fn();
      window.addEventListener(LOCAL_STORAGE_CHANGE, listener);
      await expect(restoreSnapshot({ [KEYS.notes]: '[]' })).rejects.toThrow(
        failRecovery ? /complete undo.*Recovery also failed/ : /complete undo/,
      );
      window.removeEventListener(LOCAL_STORAGE_CHANGE, listener);
      expect(listener).not.toHaveBeenCalled();
      expect(store.getItem(KEYS.notes)).toBe(raw);
      expect(Boolean(store.getItem(restoreKey(null)))).toBe(failRecovery);
    },
  );
});
