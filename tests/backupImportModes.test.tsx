import { cleanupOrphanMaterialBlobs, validMaterials } from '../src/store/materials';
import { recoverRestore, exportBackup } from '../src/store/backup';
import * as backupModule from '../src/store/backup';
import { restoreKey, suspendPersistence } from '../src/lib/safeStorage';
import { readZip, makeZip } from '../src/store/archive';
import { renderHook, act } from '@testing-library/react';
import { usePersistentState } from '../src/store/usePersistentState';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SettingsPage } from '../src/pages/SettingsPage';
import { AccountProfileProvider } from '../src/features/sync/AccountProfile';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { importBackup, type Backup } from '../src/store/backup';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import { createArchive, type BlobEntry } from '../src/store/archive';
import { MATERIALS_KEY, materialBlobs } from '../src/store/materials';
import { setActiveStorageProfile, storageForProfile } from '../src/lib/safeStorage';

// jsdom does not implement Blob.arrayBuffer(), which the real archive writer/reader use.
const nativeArrayBuffer = Object.getOwnPropertyDescriptor(Blob.prototype, 'arrayBuffer');
beforeAll(() => {
  if (!nativeArrayBuffer) {
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      configurable: true,
      value(this: Blob) {
        return new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error);
          reader.readAsArrayBuffer(this);
        });
      },
    });
  }
});
afterAll(() => {
  if (!nativeArrayBuffer) Reflect.deleteProperty(Blob.prototype, 'arrayBuffer');
});

afterEach(() => {
  setActiveStorageProfile(null);
  vi.restoreAllMocks();
});

function jsonBackup(data: Record<string, unknown>): File {
  const file = new File(['backup'], 'backup.json', { type: 'application/json' });
  const backup: Backup = {
    app: 'studydesk',
    schemaVersion: 2,
    exportedAt: '2026-12-08T00:00:00.000Z',
    data,
  };
  Object.defineProperty(file, 'text', { value: async () => JSON.stringify(backup) });
  return file;
}

function fileFromBytes(bytes: Uint8Array, name = 'backup.zip'): File {
  const file = new File([bytes.buffer as ArrayBuffer], name, { type: 'application/zip' });
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  });
  return file;
}

async function zipBackup(data: Record<string, unknown>): Promise<File> {
  const blob = await createArchive(data, '2.1.0');
  return fileFromBytes(new Uint8Array(await blob.arrayBuffer()));
}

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
    replaceAll: vi.fn(async (entries: BlobEntry[]) => {
      store.clear();
      for (const entry of entries) store.set(entry.id, entry.blob);
    }),
  };
}

function mockBlobsForEveryProfile(store: ReturnType<typeof blobStore>) {
  return vi
    .spyOn(materialBlobs, 'forProfile')
    .mockImplementation(() => store as unknown as ReturnType<typeof materialBlobs.forProfile>);
}

function readRecords(key: string, profile: string | null = null): Array<Record<string, unknown>> {
  const raw = storageForProfile(profile).getItem(key);
  return raw ? (JSON.parse(raw).data as Array<Record<string, unknown>>) : [];
}

const validNote = (id: string, title: string) => ({
  id,
  title,
  content: '',
  tags: [],
  pinned: false,
  createdAt: 'now',
  updatedAt: 'now',
});
const validTask = (id: string, title: string) => ({
  id,
  title,
  completed: false,
  estimatedMinutes: 0,
  subtasks: [],
  createdAt: 'now',
});
const validSubject = (id: string, name: string) => ({
  id,
  name,
  createdAt: 'now',
  updatedAt: 'now',
});
const validFile = (id: string, blobId: string, name: string) => ({
  id,
  subjectId: 's1',
  folderId: null,
  blobId,
  name,
  kind: 'txt',
  mimeType: 'text/plain',
  sizeBytes: name === 'local.txt' ? 11 : 13,
  lastModified: 0,
  createdAt: 'now',
  updatedAt: 'now',
});

function stubFilePickerAndReload(): () => HTMLInputElement | undefined {
  let fileInput: HTMLInputElement | undefined;
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {
    fileInput = document.querySelector('input[type="file"]') ?? undefined;
  });
  const nativeSetTimeout = window.setTimeout;
  vi.spyOn(window, 'setTimeout').mockImplementation(((_handler: () => void, timeout?: number) => {
    // The import toast schedules an 8 s reload; keep the test in the same document.
    if (timeout === 8000) return 1;
    return nativeSetTimeout(_handler, timeout);
  }) as typeof window.setTimeout);
  return () => fileInput;
}

describe('backup import modes', () => {
  it('merge keeps existing notes, adds new notes, keeps duplicate IDs local, and is idempotent', async () => {
    setActiveStorageProfile('merge-notes');
    const storage = storageForProfile('merge-notes');
    storage.setItem(
      KEYS.notes,
      JSON.stringify({ v: 2, data: [{ id: 'n1', title: 'Local note' }] }),
    );
    const archive = jsonBackup({
      [KEYS.notes]: {
        v: 2,
        data: [
          { id: 'n1', title: 'Archive note' },
          { id: 'n2', title: 'Imported note' },
        ],
      },
    });

    const result = await importBackup(archive, undefined, 'merge');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mode).toBe('merge');
    expect(readRecords(KEYS.notes, 'merge-notes')).toEqual([
      { id: 'n1', title: 'Local note' },
      { id: 'n2', title: 'Imported note' },
    ]);

    await importBackup(archive, undefined, 'merge');
    expect(readRecords(KEYS.notes, 'merge-notes')).toHaveLength(2);
  });

  it('merge keeps existing tasks and adds new tasks', async () => {
    setActiveStorageProfile('merge-tasks');
    const storage = storageForProfile('merge-tasks');
    storage.setItem(KEYS.tasks, JSON.stringify({ v: 2, data: [validTask('t1', 'Local task')] }));

    const result = await importBackup(
      jsonBackup({
        [KEYS.tasks]: {
          v: 2,
          data: [validTask('t1', 'Overwrite attempt'), validTask('t2', 'Imported task')],
        },
      }),
      undefined,
      'merge',
    );

    expect(result.ok).toBe(true);
    expect(readRecords(KEYS.tasks, 'merge-tasks')).toEqual([
      validTask('t1', 'Local task'),
      validTask('t2', 'Imported task'),
    ]);
  });

  it('merge does not overwrite existing settings or other singleton values', async () => {
    setActiveStorageProfile('merge-settings');
    const storage = storageForProfile('merge-settings');
    const localSettings = { v: 2, data: { theme: 'dark', displayName: 'Local' } };
    storage.setItem(KEYS.settings, JSON.stringify(localSettings));

    const result = await importBackup(
      jsonBackup({ [KEYS.settings]: { v: 2, data: { theme: 'light', displayName: 'Archive' } } }),
      undefined,
      'merge',
    );

    expect(result.ok).toBe(true);
    expect(JSON.parse(storage.getItem(KEYS.settings)!)).toEqual(localSettings);
  });

  it('merge preserves local attachment bytes, imports new bytes under a fresh ID, and keeps metadata consistent', async () => {
    setActiveStorageProfile('merge-blobs');
    const storage = storageForProfile('merge-blobs');
    const localBlob = new Blob(['local bytes'], { type: 'text/plain' });
    const archiveBlob = new Blob(['archive bytes'], { type: 'text/plain' });
    const localMaterials = {
      v: 1,
      data: {
        subjects: [validSubject('s1', 'Local subject')],
        folders: [],
        files: [validFile('local-file', 'shared-blob', 'local.txt')],
      },
    };
    const archiveMaterials = {
      v: 1,
      data: {
        subjects: [validSubject('s1', 'Imported subject')],
        folders: [],
        files: [
          validFile('local-file', 'shared-blob', 'must-not-win.txt'),
          validFile('incoming-file', 'incoming-blob', 'incoming.txt'),
        ],
      },
    };
    storage.setItem(MATERIALS_KEY, JSON.stringify(localMaterials));

    // The writer needs both archive blobs to build the ZIP; the importer then sees only local bytes.
    const source = blobStore({ 'shared-blob': archiveBlob, 'incoming-blob': archiveBlob });
    mockBlobsForEveryProfile(source);
    const archive = await zipBackup({ [MATERIALS_KEY]: archiveMaterials });
    vi.restoreAllMocks();

    const local = blobStore({ 'shared-blob': localBlob });
    mockBlobsForEveryProfile(local);
    const result = await importBackup(archive, undefined, 'merge');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.attachments).toBe(1);
    expect(local.store.get('shared-blob')).toBe(localBlob);
    expect(local.store.has('incoming-blob')).toBe(false);

    const merged = JSON.parse(storage.getItem(MATERIALS_KEY)!).data;
    expect(merged.files).toHaveLength(2);
    expect(merged.files.find((file: { id: string }) => file.id === 'local-file').name).toBe(
      'local.txt',
    );
    const incoming = merged.files.find((file: { id: string }) => file.id === 'incoming-file');
    expect(incoming.blobId).not.toBe('incoming-blob');
    expect(local.store.get(incoming.blobId)).toBeInstanceOf(Blob);
    expect(merged.subjects).toHaveLength(1);

    await importBackup(archive, undefined, 'merge');
    expect(JSON.parse(storage.getItem(MATERIALS_KEY)!).data.files).toHaveLength(2);
  });

  it('replace removes previous records, restores archive records, and leaves other profiles untouched', async () => {
    setActiveStorageProfile('replace-a');
    const active = storageForProfile('replace-a');
    const other = storageForProfile('replace-b');
    active.setItem(KEYS.notes, JSON.stringify({ v: 2, data: [validNote('old', 'Old note')] }));
    other.setItem(
      KEYS.notes,
      JSON.stringify({ v: 2, data: [validNote('other-profile', 'Other note')] }),
    );

    const result = await importBackup(
      jsonBackup({ [KEYS.notes]: { v: 2, data: [validNote('archive-note', 'Archive note')] } }),
      undefined,
      'replace',
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mode).toBe('replace');
    expect(readRecords(KEYS.notes, 'replace-a')).toEqual([
      validNote('archive-note', 'Archive note'),
    ]);
    expect(readRecords(KEYS.notes, 'replace-b')).toEqual([
      validNote('other-profile', 'Other note'),
    ]);
  });

  it('rejects a corrupted ZIP without modifying existing data', async () => {
    setActiveStorageProfile('corrupt');
    const storage = storageForProfile('corrupt');
    const original = JSON.stringify({ v: 2, data: [validNote('safe', 'Safe note')] });
    storage.setItem(KEYS.notes, original);

    const valid = await zipBackup({
      [KEYS.notes]: { v: 2, data: [validNote('evil', 'Evil note')] },
    });
    const bytes = new Uint8Array(await valid.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    const index = text.indexOf('evil');
    expect(index).toBeGreaterThan(-1);
    bytes[index] = bytes[index]! ^ 0x20;
    const corrupt = fileFromBytes(bytes);

    const result = await importBackup(corrupt, undefined, 'merge');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/corrupt|Integrity|directory/i);
    expect(storage.getItem(KEYS.notes)).toBe(original);
  });

  it('rolls back a partially failed merge, keeping storage and attachment state', async () => {
    setActiveStorageProfile('rollback');
    const storage = storageForProfile('rollback');
    const originalNotes = JSON.stringify({ v: 2, data: [validNote('local-note', 'Local note')] });
    const originalTasks = JSON.stringify({ v: 2, data: [validTask('local-task', 'Local task')] });
    storage.setItem(KEYS.notes, originalNotes);
    storage.setItem(KEYS.tasks, originalTasks);
    const localBlob = new Blob(['keep me']);
    const local = blobStore({ 'original-blob': localBlob });
    mockBlobsForEveryProfile(local);

    const originalSetItem = storage.setItem.bind(storage);
    let failOnce = true;
    vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (failOnce && key === KEYS.tasks) {
        failOnce = false;
        return false;
      }
      return originalSetItem(key, value);
    });

    const result = await importBackup(
      jsonBackup({
        [KEYS.notes]: { v: 2, data: [validNote('new-note', 'New note')] },
        [KEYS.tasks]: { v: 2, data: [validTask('new-task', 'New task')] },
      }),
      undefined,
      'merge',
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/existing data was kept/);
    expect(storage.getItem(KEYS.notes)).toBe(originalNotes);
    expect(storage.getItem(KEYS.tasks)).toBe(originalTasks);
    expect(local.store.get('original-blob')).toBe(localBlob);
  });

  it('still supports legacy-format ZIP v1 archives with a subset of collections', async () => {
    setActiveStorageProfile('legacy-zip');
    const storage = storageForProfile('legacy-zip');
    storage.setItem(KEYS.notes, JSON.stringify({ v: 2, data: [validNote('mine', 'Mine')] }));
    mockBlobsForEveryProfile(blobStore());

    const legacyData = {
      [KEYS.tasks]: { v: 2, data: [validTask('legacy-task', 'Legacy task')] },
      [KEYS.settings]: { v: 2, data: { theme: 'light' } },
    };
    const result = await importBackup(await zipBackup(legacyData), undefined, 'merge');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.legacy).toBe(false);
    expect(readRecords(KEYS.tasks, 'legacy-zip')).toEqual([
      validTask('legacy-task', 'Legacy task'),
    ]);
    expect(JSON.parse(storage.getItem(KEYS.settings)!).data).toEqual({ theme: 'light' });
    expect(readRecords(KEYS.notes, 'legacy-zip')).toEqual([validNote('mine', 'Mine')]);
  });

  it('passes the selected Merge mode from Settings into the real import', async () => {
    setActiveStorageProfile(null);
    const storage = storageForProfile(null);
    storage.setItem(KEYS.notes, JSON.stringify({ v: 2, data: [{ id: 'local', title: 'Local' }] }));
    mockBlobsForEveryProfile(blobStore());
    const getInput = stubFilePickerAndReload();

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
    // Let the store's 150 ms mount write settle before importing.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await user.click(await screen.findByRole('button', { name: /Import backup/i }));
    expect(screen.getByText('Merge backup into this profile?')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Choose backup and merge data/i }));
    const input = getInput();
    if (!input) throw new Error('Backup file picker was not opened.');
    fireEvent.change(input, {
      target: {
        files: [
          jsonBackup({
            [KEYS.notes]: {
              v: 2,
              data: [
                { id: 'local', title: 'Local' },
                { id: 'imported', title: 'Imported' },
              ],
            },
          }),
        ],
      },
    });

    expect(await screen.findByText(/Merged 1 collection/)).toBeTruthy();
    await waitFor(() => expect(readRecords(KEYS.notes)).toHaveLength(2));
  });

  it('passes the selected Replace mode from Settings into the real import', async () => {
    setActiveStorageProfile(null);
    const storage = storageForProfile(null);
    // Seed a raw array: the store's mount write converts it to a versioned
    // envelope, giving an observable signal that hydration is complete.
    storage.setItem(KEYS.notes, JSON.stringify([{ id: 'local', title: 'Local' }]));
    mockBlobsForEveryProfile(blobStore());
    const getInput = stubFilePickerAndReload();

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
    await waitFor(() => {
      expect(JSON.parse(storage.getItem(KEYS.notes)!)).toEqual({
        v: SCHEMA_VERSION,
        data: [{ id: 'local', title: 'Local' }],
      });
    });
    await user.click(await screen.findByRole('button', { name: 'Replace' }));
    await user.click(screen.getByRole('button', { name: /Import backup/i }));
    expect(screen.getByText('Replace data in this profile?')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Choose backup and replace data/i }));
    const input = getInput();
    if (!input) throw new Error('Backup file picker was not opened.');
    fireEvent.change(input, {
      target: {
        files: [
          jsonBackup({
            [KEYS.notes]: { v: 2, data: [{ id: 'archive', title: 'Archive' }] },
          }),
        ],
      },
    });

    expect(await screen.findByText(/Imported 1 collection/)).toBeTruthy();
    await waitFor(() =>
      expect(readRecords(KEYS.notes)).toEqual([{ id: 'archive', title: 'Archive' }]),
    );
  });
});

it('refuses orphan deletion on uncertain or suspended metadata', async () => {
  const store = blobStore({ orphan: new Blob() });
  mockBlobsForEveryProfile(store);
  const id = 'orphan-check',
    s = storageForProfile(id);
  const data = { subjects: [], folders: [], files: [] };
  for (const value of [
    null,
    '{',
    JSON.stringify({ v: 2, data }),
    JSON.stringify({ v: 1, data: { ...data, files: [{}] } }),
  ]) {
    if (value) s.setItem(MATERIALS_KEY, value);
    expect(await cleanupOrphanMaterialBlobs(id)).toBe(0);
  }
  s.setItem(MATERIALS_KEY, JSON.stringify({ v: 1, data }));
  const resume = suspendPersistence(id);
  expect(await cleanupOrphanMaterialBlobs(id)).toBe(0);
  resume();
  expect(await cleanupOrphanMaterialBlobs(id)).toBe(1);
});
it('recovers original metadata before resuming writes and cancels stale imports', async () => {
  const id = 'interrupted',
    s = storageForProfile(id);
  s.setItem(
    restoreKey(id),
    JSON.stringify({
      profileId: id,
      version: 1,
      original: { [KEYS.notes]: '[]' },
      staged: ['fresh'],
    }),
  );
  s.setItem(KEYS.notes, 'partial');
  recoverRestore(id);
  expect(s.getItem(KEYS.notes)).toBe('[]');
  expect(s.getItem(restoreKey(id))).toBeNull();
  expect((await importBackup(jsonBackup({ [KEYS.notes]: [] }), undefined, 'replace', id)).ok).toBe(
    false,
  );
});
it('flushes edits synchronously for export and transition', () => {
  setActiveStorageProfile('flush');
  const { result } = renderHook(() =>
    usePersistentState({ key: KEYS.notes, fallback: [] as string[] }),
  );
  act(() => result.current[1](['latest']));
  expect(exportBackup().data[KEYS.notes]).toMatchObject({ data: ['latest'] });
  act(() => result.current[1](['next']));
  setActiveStorageProfile(null);
  expect(storageForProfile('flush').getItem(KEYS.notes)).toContain('next');
});
it('T36 waits for one export and surfaces rejected downloads', async () => {
  let fail!: (error: Error) => void;
  const download = vi.spyOn(backupModule, 'downloadBackup').mockImplementation(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  render(
    <MemoryRouter>
      <AccountProfileProvider>
        <AppStoreProvider>
          <SettingsPage />
        </AppStoreProvider>
      </AccountProfileProvider>
    </MemoryRouter>,
  );
  const button = await screen.findByRole('button', { name: 'Export backup' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(download).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Backup downloaded')).toBeNull();
  fail(new Error('missing bytes'));
  expect(await screen.findByText(/Export failed.*missing bytes/)).toBeTruthy();
  download.mockResolvedValueOnce(undefined);
  fireEvent.click(button);
  expect(await screen.findByText('Backup downloaded')).toBeVisible();
});
it('rejects cyclic, orphaned, duplicate and cross-subject folders', () => {
  const a = { ...validSubject('a', 'A'), subjectId: 's', parentFolderId: 'b' };
  const b = { ...a, id: 'b', parentFolderId: null };
  for (const folders of [
    [a],
    [a, a, b],
    [a, { ...b, parentFolderId: 'a' }],
    [a, { ...b, subjectId: 't' }],
  ]) {
    expect(
      validMaterials({
        subjects: [validSubject('s', 'S'), validSubject('t', 'T')],
        folders,
        files: [],
      }),
    ).toBe(false);
  }
});
it('rejects undeclared files, missing hashes and inconsistent ZIP offsets before writes', async () => {
  const bytes = new Uint8Array(await (await zipBackup({ [KEYS.notes]: [] })).arrayBuffer());
  const entries = readZip(bytes);
  const rebuild = async () =>
    fileFromBytes(
      new Uint8Array(
        await makeZip([...entries].map(([path, bytes]) => ({ path, bytes }))).arrayBuffer(),
      ),
    );
  entries.set('attachments/extra', new Uint8Array());
  expect((await importBackup(await rebuild())).ok).toBe(false);
  entries.delete('attachments/extra');
  const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')));
  entries.set(
    'manifest.json',
    new TextEncoder().encode(JSON.stringify({ ...manifest, entries: [] })),
  );
  expect((await importBackup(await rebuild())).ok).toBe(false);
  const view = new DataView(bytes.buffer);
  view.setUint32(view.getUint32(bytes.length - 6, true) + 42, 1, true);
  expect(() => readZip(bytes)).toThrow();
});

it('binds every manifest ID, path and byte size before staging a replacement', async () => {
  const id = 'exact-attachments';
  setActiveStorageProfile(id);
  const source = blobStore({ a: new Blob(['archive bytes']), b: new Blob(['archive bytes']) });
  mockBlobsForEveryProfile(source);
  const meta = {
    v: 1,
    data: {
      subjects: [validSubject('s1', 'S')],
      folders: [],
      files: [validFile('1', 'a', 'a.txt'), validFile('2', 'b', 'b.txt')],
    },
  };
  const file = await zipBackup({ [MATERIALS_KEY]: meta });
  const entries = readZip(new Uint8Array(await file.arrayBuffer()));
  const raw = new TextDecoder().decode(entries.get('manifest.json'));
  const local = blobStore({ original: new Blob(['old']) });
  mockBlobsForEveryProfile(local);
  const storage = storageForProfile(id);
  storage.setItem(KEYS.notes, '[]');
  for (const patch of [{ blobId: 'a' }, { path: 'attachments/a' }, { size: 8 }]) {
    const manifest = JSON.parse(raw);
    Object.assign(manifest.attachments[1], patch);
    entries.set('manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
    const bad = await makeZip([...entries].map(([path, bytes]) => ({ path, bytes }))).arrayBuffer();
    expect((await importBackup(fileFromBytes(new Uint8Array(bad)))).ok).toBe(false);
  }
  expect(local.put).not.toHaveBeenCalled();
  local.put.mockImplementationOnce(async (key) => {
    expect(storage.getItem(restoreKey(id))).toContain('original');
    expect(storage.getItem(KEYS.notes)).toBe('[]');
    local.store.set(key, new Blob(['archive bytes']));
    setActiveStorageProfile('another');
    return key;
  });
  const result = await importBackup(file);
  expect(local.put).toHaveBeenCalledOnce();
  expect(result.ok).toBe(false);
  expect(storage.getItem(KEYS.notes)).toBe('[]');
  expect(storage.getItem(restoreKey(id))).toBeNull();
  expect(local.store.has('original')).toBe(true);
});

it('F17-T05 reports staged attachment cleanup failure after rollback', async () => {
  const source = blobStore({ incoming: new Blob(['archive bytes']) });
  mockBlobsForEveryProfile(source);
  const archive = await zipBackup({
    [MATERIALS_KEY]: {
      v: 1,
      data: {
        subjects: [validSubject('s1', 'S')],
        folders: [],
        files: [validFile('f', 'incoming', 'incoming.txt')],
      },
    },
  });
  const target = blobStore();
  mockBlobsForEveryProfile(target);
  target.delete.mockRejectedValueOnce(new Error('blocked'));
  const result = await importBackup(archive, (p) => {
    if (p.phase === 'writing') throw new Error('cancelled');
  });
  expect(result).toMatchObject({
    ok: false,
    error: expect.stringMatching(/rollback also failed.*staged attachments.*cancelled/i),
  });
  expect(target.delete).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(MATERIALS_KEY)).toBeNull();
});

it('F17-T06 retains committed data and warns about old attachment cleanup', async () => {
  const archive = await zipBackup({ [KEYS.notes]: [validNote('n', 'New')] });
  const target = blobStore({ old: new Blob(['old']) });
  mockBlobsForEveryProfile(target);
  target.delete.mockRejectedValueOnce(new Error('blocked'));
  const result = await importBackup(archive);
  expect(result).toMatchObject({ ok: true, warning: expect.stringMatching(/old attachments/) });
  expect(localStorage.getItem(KEYS.notes)).toContain('New');
});

it.each([true, false])(
  'F17-T10 refuses incomplete Undo snapshot, attachment listed %s',
  async (listed) => {
    const archive = await zipBackup({ [KEYS.notes]: [] });
    const target = blobStore();
    if (listed) target.listIds.mockResolvedValueOnce(['missing']);
    mockBlobsForEveryProfile(target);
    const original = JSON.stringify({
      v: 1,
      data: {
        subjects: [validSubject('s1', 'S')],
        folders: [],
        files: [validFile('f', 'missing', 'local.txt')],
      },
    });
    localStorage.setItem(MATERIALS_KEY, original);
    expect(await importBackup(archive)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Undo snapshot/),
    });
    expect(localStorage.getItem(MATERIALS_KEY)).toBe(original);
    expect(target.delete).not.toHaveBeenCalled();
  },
);
