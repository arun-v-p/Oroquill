import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { clearAllFeedback, SettingsPage } from '../src/pages/SettingsPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { AccountProfileProvider } from '../src/features/sync/AccountProfile';
import { clearAllData } from '../src/store/backup';
import { setActiveStorageProfile, storageForProfile } from '../src/lib/safeStorage';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';

beforeEach(() => {
  localStorage.clear();
  setActiveStorageProfile(null);
});

afterEach(() => {
  setActiveStorageProfile(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type FakeDeleteRequest = {
  error?: unknown;
  onsuccess?: () => void;
  onerror?: () => void;
  onblocked?: () => void;
};

function stubIndexedDb(outcome: 'success' | 'blocked' | 'error'): FakeDeleteRequest {
  const request: FakeDeleteRequest = {};
  vi.stubGlobal('indexedDB', {
    deleteDatabase: () => {
      // Handlers are attached synchronously by deleteMaterialDatabase; settle
      // on the next microtask so the test exercises the real callback path.
      queueMicrotask(() => {
        if (outcome === 'success') request.onsuccess?.();
        else if (outcome === 'blocked') request.onblocked?.();
        else request.onerror?.();
      });
      return request;
    },
  });
  return request;
}

function seedNote() {
  localStorage.setItem(
    KEYS.notes,
    JSON.stringify({ v: SCHEMA_VERSION, data: [{ id: 'keep', title: 'Keep' }] }),
  );
}

describe('clearAllData reporting', () => {
  it('reports a local-record failure when removeItem throws and leaves data on disk', async () => {
    seedNote();
    stubIndexedDb('success');
    const nativeRemoveItem = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === KEYS.notes) throw new DOMException('blocked', 'SecurityError');
      return nativeRemoveItem.call(this, key);
    });

    const result = await clearAllData();

    expect(result).toEqual({ ok: false, storageOk: false, attachmentsOk: true });
    // Direct localStorage, not the SafeStorage fallback: the record survived.
    expect(localStorage.getItem(KEYS.notes)).not.toBeNull();
  });

  it('does not claim success when a full-storage probe skips persistent deletion', async () => {
    seedNote();
    stubIndexedDb('success');
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      // DomStorage probes with setItem before removing; a full store makes the
      // probe fail even though a real removeItem would have succeeded.
      if (key === '__studydesk_probe__') throw new DOMException('quota', 'QuotaExceededError');
      return nativeSetItem.call(this, key, value);
    });

    const result = await clearAllData();

    expect(result).toEqual({ ok: false, storageOk: false, attachmentsOk: true });
    expect(localStorage.getItem(KEYS.notes)).not.toBeNull();
  });

  it('treats missing IndexedDB as successful when there is no attachment database', async () => {
    seedNote();
    vi.stubGlobal('indexedDB', undefined);

    const result = await clearAllData();

    expect(result).toEqual({ ok: true, storageOk: true, attachmentsOk: true });
    expect(localStorage.getItem(KEYS.notes)).toBeNull();
  });

  it('reports an IndexedDB deletion blocked by another tab', async () => {
    seedNote();
    stubIndexedDb('blocked');

    const result = await clearAllData();

    expect(result).toEqual({ ok: false, storageOk: true, attachmentsOk: false });
    expect(localStorage.getItem(KEYS.notes)).toBeNull();
  });

  it('reports a guest sync-key removal failure for a signed-in profile', async () => {
    setActiveStorageProfile('user-1');
    const profileStorage = storageForProfile('user-1');
    profileStorage.setItem(
      KEYS.notes,
      JSON.stringify({ v: SCHEMA_VERSION, data: [{ id: 'keep', title: 'Keep' }] }),
    );
    const syncKey = 'studydesk.sync.shadow.user-1';
    localStorage.setItem(syncKey, JSON.stringify({ v: SCHEMA_VERSION, data: {} }));
    stubIndexedDb('success');
    const nativeRemoveItem = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === syncKey) throw new DOMException('blocked', 'SecurityError');
      return nativeRemoveItem.call(this, key);
    });

    const result = await clearAllData();

    expect(result).toEqual({ ok: false, storageOk: false, attachmentsOk: true });
    expect(localStorage.getItem(syncKey)).not.toBeNull();
    expect(profileStorage.getItem(KEYS.notes)).toBeNull();
  });
});

describe('Settings clear feedback', () => {
  it('distinguishes local-record, attachment, and combined failures', () => {
    expect(clearAllFeedback({ ok: true, storageOk: true, attachmentsOk: true })).toEqual({
      message: 'All local data cleared — reloading',
      tone: 'info',
    });
    expect(clearAllFeedback({ ok: false, storageOk: false, attachmentsOk: true }).message).toMatch(
      /local records could not be removed from browser storage/i,
    );
    expect(clearAllFeedback({ ok: false, storageOk: true, attachmentsOk: false }).message).toMatch(
      /attachment storage could not be removed/i,
    );
    expect(clearAllFeedback({ ok: false, storageOk: false, attachmentsOk: false }).message).toMatch(
      /local records and attachment storage could not be removed/i,
    );
  });

  async function renderSettings() {
    const nativeSetTimeout = window.setTimeout;
    vi.spyOn(window, 'setTimeout').mockImplementation(((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ) => {
      // Clear-all schedules a reload; keep the test document alive.
      if (timeout === 700) return 1;
      return nativeSetTimeout(handler, timeout, ...args);
    }) as typeof window.setTimeout);
    render(
      <MemoryRouter>
        <AccountProfileProvider>
          <AppStoreProvider>
            <SettingsPage />
          </AppStoreProvider>
        </AccountProfileProvider>
      </MemoryRouter>,
    );
    // Let the mounted stores finish their first debounced write.
    await new Promise((resolve) => nativeSetTimeout(resolve, 200));
    const user = userEvent.setup();
    // The record summary (and Clear all data) lives in the collapsible Preferences panel.
    await user.click(screen.getByRole('button', { name: 'Preferences' }));
    return user;
  }

  it('shows the local-storage message when records survive the clear', async () => {
    const user = await renderSettings();
    seedNote();
    stubIndexedDb('success');
    const nativeRemoveItem = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (
      this: Storage,
      key: string,
    ) {
      if (key === KEYS.notes) throw new DOMException('blocked', 'SecurityError');
      return nativeRemoveItem.call(this, key);
    });

    await user.click(await screen.findByRole('button', { name: /Clear all data/i }));
    await user.click(screen.getByRole('button', { name: /Delete everything/i }));

    expect(
      await screen.findByText(/local records could not be removed from browser storage/i),
    ).toBeTruthy();
    expect(localStorage.getItem(KEYS.notes)).not.toBeNull();
  });

  it('shows the attachment message when only IndexedDB deletion fails', async () => {
    const user = await renderSettings();
    seedNote();
    stubIndexedDb('blocked');

    await user.click(await screen.findByRole('button', { name: /Clear all data/i }));
    await user.click(screen.getByRole('button', { name: /Delete everything/i }));

    expect(await screen.findByText(/attachment storage could not be removed/i)).toBeTruthy();
    expect(localStorage.getItem(KEYS.notes)).toBeNull();
  });
});
