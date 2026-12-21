import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from '../src/pages/SettingsPage';
import { AccountProfileProvider } from '../src/features/sync/AccountProfile';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { importGuestProfileIntoActive } from '../src/store/backup';
import { MATERIALS_KEY, materialBlobs } from '../src/store/materials';
import {
  getActiveStorageProfile,
  setActiveStorageProfile,
  storageForProfile,
} from '../src/lib/safeStorage';

const mocks = vi.hoisted(() => ({
  authCallback: null as ((event: string, session: Session | null) => void) | null,
  resolveGetSession: null as
    ((result: { data: { session: Session | null }; error: null }) => void) | null,
}));

vi.mock('../src/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: vi.fn(
        () =>
          new Promise<{ data: { session: Session | null }; error: null }>((resolve) => {
            mocks.resolveGetSession = resolve;
          }),
      ),
      onAuthStateChange: vi.fn((callback: (event: string, session: Session | null) => void) => {
        mocks.authCallback = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
    },
  },
}));

afterEach(() => {
  setActiveStorageProfile(null);
  mocks.authCallback = null;
  mocks.resolveGetSession = null;
  vi.restoreAllMocks();
});

const session = (id: string) => ({ user: { id, email: `${id}@example.test` } }) as Session;

function blobStore(initial: Record<string, Blob> = {}) {
  const store = new Map<string, Blob>(Object.entries(initial));
  return {
    store,
    put: vi.fn(async (id: string, blob: Blob) => {
      store.set(id, blob);
      return id;
    }),
    get: vi.fn(async (id: string) => store.get(id)),
    delete: vi.fn(async (id: string) => {
      store.delete(id);
      return undefined as undefined;
    }),
    listIds: vi.fn(async () => [...store.keys()]),
    replaceAll: vi.fn(async (entries: Array<{ id: string; blob: Blob }>) => {
      store.clear();
      for (const entry of entries) store.set(entry.id, entry.blob);
    }),
  };
}

type Store = ReturnType<typeof blobStore>;
function mockBlobs(stores: Record<string, Store>) {
  return vi
    .spyOn(materialBlobs, 'forProfile')
    .mockImplementation(
      (profileId) =>
        (stores[profileId === null ? 'guest' : profileId] ?? blobStore()) as unknown as ReturnType<
          typeof materialBlobs.forProfile
        >,
    );
}

const subject = { id: 'subject-1', name: 'Math', createdAt: 'now', updatedAt: 'now' };
function materialFile(id: string, blobId: string, name: string) {
  return {
    id,
    subjectId: 'subject-1',
    folderId: null,
    blobId,
    name,
    kind: 'txt',
    mimeType: 'text/plain',
    sizeBytes: name === 'guest.txt' ? 11 : name === 'account.txt' ? 13 : 5,
    lastModified: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

function records(key: string, profileId: string | null): Array<Record<string, unknown>> {
  const raw = storageForProfile(profileId).getItem(key);
  return raw ? (JSON.parse(raw).data as Array<Record<string, unknown>>) : [];
}

async function renderSettingsAs(profileId = 'account-a') {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <AccountProfileProvider>
        <AppStoreProvider>
          <SettingsPage />
        </AppStoreProvider>
      </AccountProfileProvider>
    </MemoryRouter>,
  );
  await act(async () => {
    mocks.resolveGetSession?.({ data: { session: session(profileId) }, error: null });
    await Promise.resolve();
  });
  await waitFor(() => expect(getActiveStorageProfile()).toBe(profileId));
  await screen.findByRole('heading', { name: 'Settings' });
  // Let the store's 150 ms mount write settle before any import interaction.
  await new Promise((resolve) => setTimeout(resolve, 200));
  return user;
}

describe('guest-to-account data continuity', () => {
  it('does not offer an import option when there is no recoverable guest data', async () => {
    mockBlobs({});
    await renderSettingsAs();
    expect(screen.queryByRole('button', { name: /Import guest data/i })).not.toBeInTheDocument();
  });

  it('detects recoverable guest data and renders the action for a signed-in user', async () => {
    storageForProfile(null).setItem(
      KEYS.notes,
      JSON.stringify({ v: 2, data: [{ id: 'guest-note', title: 'Guest note' }] }),
    );
    mockBlobs({});
    await renderSettingsAs();
    expect(screen.getByText(/1 recoverable guest record\(s\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import guest data' })).toBeInTheDocument();
  });

  it('requires explicit confirmation before importing and merges records, settings and attachments', async () => {
    const guestNote = { id: 'shared', title: 'Guest shared' };
    const guestOnlyNote = { id: 'guest-only', title: 'Guest only' };
    storageForProfile(null).setItem(
      KEYS.notes,
      JSON.stringify({ v: 2, data: [guestNote, guestOnlyNote] }),
    );
    storageForProfile(null).setItem(
      KEYS.tasks,
      JSON.stringify({ v: 2, data: [{ id: 'guest-task', completed: false, title: 'Guest task' }] }),
    );
    storageForProfile(null).setItem(
      MATERIALS_KEY,
      JSON.stringify({
        v: 1,
        data: {
          subjects: [subject],
          folders: [],
          files: [materialFile('guest-file', 'guest-blob', 'guest.txt')],
        },
      }),
    );
    const accountSettings = JSON.stringify({
      v: 2,
      data: { theme: 'dark', displayName: 'Account' },
    });
    storageForProfile('account-a').setItem(
      KEYS.notes,
      JSON.stringify({ v: 2, data: [{ id: 'shared', title: 'Account shared' }] }),
    );
    storageForProfile('account-a').setItem(KEYS.settings, accountSettings);
    storageForProfile('account-a').setItem(
      MATERIALS_KEY,
      JSON.stringify({
        v: 1,
        data: {
          subjects: [subject],
          folders: [],
          files: [materialFile('account-file', 'account-blob', 'account.txt')],
        },
      }),
    );
    const guestBlobs = blobStore({ 'guest-blob': new Blob(['guest bytes']) });
    const accountBlobs = blobStore({ 'account-blob': new Blob(['account bytes']) });
    const guestStorageBefore = storageForProfile(null).getItem(KEYS.notes);
    const blobsForProfile = mockBlobs({ guest: guestBlobs, 'account-a': accountBlobs });

    const user = await renderSettingsAs();
    await user.click(screen.getByRole('button', { name: 'Import guest data' }));
    expect(screen.getByText('Merge guest data into this account?')).toBeInTheDocument();
    // No write happened before the explicit confirmation.
    expect(records(KEYS.notes, 'account-a')).toEqual([{ id: 'shared', title: 'Account shared' }]);
    expect(JSON.parse(storageForProfile('account-a').getItem(KEYS.settings)!).data).toMatchObject({
      theme: 'dark',
      displayName: 'Account',
    });

    await user.click(screen.getByRole('button', { name: 'Merge guest data' }));
    expect(await screen.findByText(/Imported \d+ guest record\(s\)/)).toBeInTheDocument();

    expect(records(KEYS.notes, 'account-a')).toEqual([
      { id: 'shared', title: 'Account shared' },
      guestOnlyNote,
    ]);
    expect(records(KEYS.tasks, 'account-a')).toEqual([
      { id: 'guest-task', completed: false, title: 'Guest task' },
    ]);
    expect(JSON.parse(storageForProfile('account-a').getItem(KEYS.settings)!).data).toMatchObject({
      theme: 'dark',
      displayName: 'Account',
    });

    const files = JSON.parse(storageForProfile('account-a').getItem(MATERIALS_KEY)!).data
      .files as Array<{ id: string; blobId: string }>;
    expect(files).toHaveLength(2);
    const imported = files.find((file) => file.id === 'guest-file')!;
    expect(imported.blobId).not.toBe('guest-blob');
    expect(accountBlobs.store.has('account-blob')).toBe(true);
    expect(accountBlobs.store.get(imported.blobId)).toBeInstanceOf(Blob);
    for (const file of files) expect(accountBlobs.store.has(file.blobId)).toBe(true);

    // Guest data is untouched after success, and its attachment store was read-only.
    expect(storageForProfile(null).getItem(KEYS.notes)).toBe(guestStorageBefore);
    expect(guestBlobs.store.has('guest-blob')).toBe(true);
    expect(guestBlobs.put).not.toHaveBeenCalled();
    expect(guestBlobs.delete).not.toHaveBeenCalled();
    expect(blobsForProfile).toHaveBeenCalledWith(null);
    expect(blobsForProfile).toHaveBeenCalledWith('account-a');
  });

  it('shows loading progress while the import is running', async () => {
    storageForProfile(null).setItem(
      MATERIALS_KEY,
      JSON.stringify({
        v: 1,
        data: { subjects: [subject], folders: [], files: [materialFile('f', 'b', 'f.txt')] },
      }),
    );
    const guestBlobs = blobStore({ b: new Blob(['bytes']) });
    let releaseGet!: (blob: Blob | undefined) => void;
    guestBlobs.get = vi.fn(
      () => new Promise<Blob | undefined>((resolve) => (releaseGet = resolve)),
    ) as typeof guestBlobs.get;
    mockBlobs({ guest: guestBlobs, 'account-a': blobStore() });

    const user = await renderSettingsAs();
    await user.click(screen.getByRole('button', { name: 'Import guest data' }));
    await user.click(screen.getByRole('button', { name: 'Merge guest data' }));
    expect(
      (await screen.findAllByText(/Reading guest data|Importing guest data/)).length,
    ).toBeGreaterThan(0);

    await act(async () => {
      releaseGet(new Blob(['bytes']));
      await Promise.resolve();
    });
    expect(await screen.findByText(/Imported \d+ guest record\(s\)/)).toBeInTheDocument();
  });

  it('rolls back account-side changes when a write fails, leaving guest data intact', async () => {
    setActiveStorageProfile('account-a');
    const accountStorage = storageForProfile('account-a');
    const originalNotes = JSON.stringify({ v: 2, data: [{ id: 'account-note', title: 'Keep' }] });
    accountStorage.setItem(KEYS.notes, originalNotes);
    storageForProfile(null).setItem(
      KEYS.notes,
      JSON.stringify({ v: 2, data: [{ id: 'guest-note', title: 'Guest' }] }),
    );
    storageForProfile(null).setItem(
      KEYS.tasks,
      JSON.stringify({ v: 2, data: [{ id: 'guest-task', completed: false, title: 'Task' }] }),
    );
    const accountBlobs = blobStore({ 'account-blob': new Blob(['keep']) });
    mockBlobs({ guest: blobStore(), 'account-a': accountBlobs });

    const originalSetItem = accountStorage.setItem.bind(accountStorage);
    let failOnce = true;
    vi.spyOn(accountStorage, 'setItem').mockImplementation((key, value) => {
      if (failOnce && key === KEYS.tasks) {
        failOnce = false;
        return false;
      }
      return originalSetItem(key, value);
    });

    await expect(importGuestProfileIntoActive('account-a')).rejects.toThrow(/restored/);
    expect(accountStorage.getItem(KEYS.notes)).toBe(originalNotes);
    expect(storageForProfile(null).getItem(KEYS.notes)).toContain('guest-note');
    expect(accountBlobs.store.has('account-blob')).toBe(true);
  });

  it('is idempotent: repeated imports do not create duplicate records', async () => {
    setActiveStorageProfile('account-a');
    storageForProfile(null).setItem(
      KEYS.notes,
      JSON.stringify({ v: 2, data: [{ id: 'guest-note', title: 'Guest' }] }),
    );
    storageForProfile(null).setItem(
      KEYS.tasks,
      JSON.stringify({
        v: 2,
        data: [
          { id: 'dup', title: 'Task', completed: false },
          { id: 'dup', title: 'Task', completed: false },
        ],
      }),
    );
    mockBlobs({ guest: blobStore(), 'account-a': blobStore() });

    const first = await importGuestProfileIntoActive('account-a');
    const second = await importGuestProfileIntoActive('account-a');

    expect(first.records).toBeGreaterThan(0);
    expect(second.records).toBe(0);
    expect(records(KEYS.notes, 'account-a')).toHaveLength(1);
    expect(records(KEYS.tasks, 'account-a')).toHaveLength(1);
  });

  it('cannot write to a different profile if the account changes during the import', async () => {
    setActiveStorageProfile('account-a');
    const accountStorage = storageForProfile('account-a');
    const otherStorage = storageForProfile('account-b');
    storageForProfile(null).setItem(
      MATERIALS_KEY,
      JSON.stringify({
        v: 1,
        data: { subjects: [subject], folders: [], files: [materialFile('f', 'b', 'f.txt')] },
      }),
    );
    storageForProfile(null).setItem(
      KEYS.notes,
      JSON.stringify({ v: 2, data: [{ id: 'guest-note', title: 'Guest' }] }),
    );
    const guestBlobs = blobStore({ b: new Blob(['bytes']) });
    let releaseGet!: (blob: Blob | undefined) => void;
    guestBlobs.get = vi.fn(
      () => new Promise<Blob | undefined>((resolve) => (releaseGet = resolve)),
    ) as typeof guestBlobs.get;
    const accountBlobs = blobStore();
    const otherBlobs = blobStore();
    mockBlobs({ guest: guestBlobs, 'account-a': accountBlobs, 'account-b': otherBlobs });

    const pending = importGuestProfileIntoActive('account-a');
    await Promise.resolve();
    setActiveStorageProfile('account-b');
    await act(async () => {
      releaseGet(new Blob(['bytes']));
      await pending.catch(() => undefined);
    });

    await expect(pending).rejects.toThrow(/account changed/);
    expect(accountStorage.getItem(KEYS.notes)).toBeNull();
    expect(otherStorage.getItem(KEYS.notes)).toBeNull();
    expect(accountBlobs.store.size).toBe(0);
    expect(otherBlobs.store.size).toBe(0);
  });
});

it('F17-T09 tracks copied blobs before checking for an account switch', async () => {
  setActiveStorageProfile('account-a');
  storageForProfile(null).setItem(
    MATERIALS_KEY,
    JSON.stringify({
      v: 1,
      data: { subjects: [subject], folders: [], files: [materialFile('f', 'b', 'f.txt')] },
    }),
  );
  const target = blobStore();
  const put = target.put.getMockImplementation()!;
  target.put.mockImplementationOnce(async (id, blob) => {
    await put(id, blob);
    setActiveStorageProfile('account-b');
    return id;
  });
  mockBlobs({ guest: blobStore({ b: new Blob(['bytes']) }), 'account-a': target });
  await expect(importGuestProfileIntoActive()).rejects.toThrow(/account changed/);
  expect(target.delete).toHaveBeenCalledTimes(1);
  expect(target.store.size).toBe(0);
  expect(storageForProfile('account-a').getItem(MATERIALS_KEY)).toBeNull();
});
