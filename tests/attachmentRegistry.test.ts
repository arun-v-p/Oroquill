import { beforeEach, afterEach, vi, it, expect } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { setActiveStorageProfile, suspendPersistence } from '../src/lib/safeStorage';
import { attachmentTarget, setConsent } from '../src/features/attachments/attachmentGate';

import {
  attachmentRegistry,
  openAttachmentStorage,
  type AttachmentStorage,
} from '../src/features/attachments/attachmentRegistry';
import { LEASE_MS } from '../src/features/attachments/attachmentTypes';

const profile = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const project = 'abcdefghijklmnopqrst';
function session(id = profile) {
  return {
    access_token: 'test',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id, is_anonymous: false },
  } as Session;
}
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  vi.stubEnv('MODE', 'staging');
  vi.stubEnv('VITE_ENABLE_ATTACHMENT_SYNC', 'true');
  vi.stubEnv('VITE_ATTACHMENT_STAGING_REF', project);
  vi.stubEnv('VITE_SUPABASE_URL', 'https://' + project + '.supabase.co');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_' + project);
  setActiveStorageProfile(profile);
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setActiveStorageProfile(null);
});

const id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const source = {
  localFileId: 'file-1',
  blobId: 'blob-1',
  attachmentId: id,
  generationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  sha256: 'a'.repeat(64),
  sizeBytes: 25,
};
const receipt = { ...source, revision: '1', deletedAt: null };
function fixture() {
  const rows = new Map<string, unknown>();
  const storage: AttachmentStorage = {
    async transact(key, change) {
      const { result, write } = change(structuredClone(rows.get(key)));
      if (write !== undefined) rows.set(key, structuredClone(write));
      return result;
    },
  };
  function open(user = profile) {
    const target = attachmentTarget(session(user), user)!;
    setConsent(target, session(user), true);
    return attachmentRegistry(storage, target, () => session(user));
  }
  const registry = open();
  async function upload() {
    await registry.queueUpload(source);
    const token = await registry.claim(id);
    await registry.verify(id, token);
    await registry.complete(token, receipt);
  }
  return { open, registry, upload, rows };
}
it('persists four independent IDs across reopen and isolates profiles', async () => {
  const { open, registry } = fixture();
  await registry.queueUpload(source);
  const list = await registry.list();
  list[0]!.blobId = 'changed';
  expect((await open().list())[0]).toMatchObject({ ...source, state: 'queued', revision: '0' });
  setActiveStorageProfile(other);
  expect(await open(other).list()).toEqual([]);
  await expect(registry.list()).rejects.toThrow();
});
it.each([
  { sha256: 'x' },
  { sizeBytes: 15000001 },
  { blobId: '' },
  { generationId: id },
  { attachmentId: '../../abc' },
])('rejects invalid source %j', async (patch) => {
  const { registry } = fixture();
  await expect(registry.queueUpload({ ...source, ...patch })).rejects.toThrow();
  expect(await registry.list()).toEqual([]);
});
it('rejects colliding mappings and stale generations even after same-size replacement', async () => {
  const { registry, upload } = fixture();
  await upload();
  await expect(
    registry.queueUpload({
      ...source,
      attachmentId: crypto.randomUUID(),
      generationId: crypto.randomUUID(),
    }),
  ).rejects.toThrow();
  await expect(registry.queueUpload(source, '1')).rejects.toThrow();
  const next = { ...source, sha256: 'b'.repeat(64), generationId: crypto.randomUUID() };
  await expect(registry.queueUpload(next, '0')).rejects.toThrow();
  await registry.queueUpload(next, '1');
  const token = await registry.claim(id);
  await registry.verify(id, token);
  await expect(registry.complete(token, { ...receipt, revision: '2' })).rejects.toThrow();
  await registry.complete(token, { ...next, revision: '2', deletedAt: null });
  await expect(registry.queueUpload(source, '2')).rejects.toThrow();
});
it('fences concurrent workers, renews and recovers an expired lease', async () => {
  vi.useFakeTimers();
  const { registry, open } = fixture();
  await registry.queueUpload(source);
  const first = await registry.claim(id);
  vi.advanceTimersByTime(LEASE_MS - 1);
  await registry.renew(id, first);
  vi.advanceTimersByTime(1);
  await expect(open().claim(id)).rejects.toThrow();
  vi.advanceTimersByTime(LEASE_MS);
  const second = await open().claim(id);
  await expect(registry.fail(id, first)).rejects.toThrow();
  await registry.fail(id, second);
  expect((await open().list())[0]?.state).toBe('failed');
  await registry.retry(id);
  expect((await registry.list())[0]?.state).toBe('queued');
});
it('requires verification, matching content, and the exact next revision', async () => {
  const { registry } = fixture();
  await registry.queueUpload(source);
  const token = await registry.claim(id);
  await expect(registry.complete(token, receipt)).rejects.toThrow();
  await registry.verify(id, token);
  for (const patch of [
    { sha256: 'b'.repeat(64) },
    { sizeBytes: 26 },
    { revision: '01' },
    { revision: '3' },
    { deletedAt: 10 },
  ])
    await expect(registry.complete(token, { ...receipt, ...patch })).rejects.toThrow();
  await registry.complete(token, receipt);
  await expect(registry.complete(token, receipt)).rejects.toThrow();
});
it('protects a tombstone until an explicit revision-bound restore', async () => {
  const { open, registry, upload } = fixture();
  await upload();
  await registry.request(id, '1', 'delete');
  const token = await registry.claim(id);
  await registry.complete(token, { ...receipt, revision: '2', deletedAt: 123 });
  expect((await open().list())[0]).toMatchObject({ state: 'tombstoned', deletedAt: 123 });
  await expect(
    registry.queueUpload({ ...source, generationId: crypto.randomUUID() }, '2'),
  ).rejects.toThrow();
  await expect(registry.request(id, '1', 'restore')).rejects.toThrow();
  await registry.request(id, '2', 'restore');
  await registry.complete(await registry.claim(id), { ...receipt, revision: '3' });
  expect((await registry.list())[0]).toMatchObject({
    state: 'synced',
    deletedAt: null,
    revision: '3',
  });
});
it('blocks stale writes across restore and consent revocation', async () => {
  const { registry, open } = fixture();
  await registry.queueUpload(source);
  const release = suspendPersistence(profile);
  release();
  await expect(registry.claim(id)).rejects.toThrow();
  const current = open();
  setConsent(attachmentTarget(session(), profile)!, session(), false);
  await expect(current.claim(id)).rejects.toThrow();
  const fresh = open();
  await expect(current.claim(id)).rejects.toThrow();
  expect((await fresh.list())[0]?.state).toBe('queued');
});
it('never resets an unreadable or unsupported registry', async () => {
  const { registry, rows } = fixture();
  await registry.queueUpload(source);
  const key = [...rows.keys()][0]!;
  rows.set(key, { v: 2, key, rows: [] });
  await expect(registry.list()).rejects.toThrow();
  expect(rows.get(key)).toMatchObject({ v: 2 });
});
it('resolves only on IndexedDB commit and surfaces aborted writes', async () => {
  const read = { result: undefined, onsuccess: () => {} };
  const put = vi.fn();
  const tx = {
    objectStore: () => ({ get: () => read, put }),
    onabort: () => {},
    oncomplete: () => {},
  };
  const db = { transaction: () => tx, close: vi.fn() };
  vi.stubGlobal('indexedDB', {
    open: () => {
      const req = { result: db, onsuccess: () => {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  });
  const store = await openAttachmentStorage();
  const done = vi.fn();
  const first = store.transact('key', () => ({ result: 1, write: 'data' })).then(done);
  read.onsuccess();
  await Promise.resolve();
  expect(put).toHaveBeenCalledWith('data', 'key');
  expect(done).not.toHaveBeenCalled();
  tx.oncomplete();
  await first;
  expect(done).toHaveBeenCalledWith(1);
  const failure = store.transact('key', () => ({ result: 2, write: 'data' }));
  read.onsuccess();
  tx.onabort();
  await expect(failure).rejects.toThrow(/aborted/);
  store.close();
  expect(db.close).toHaveBeenCalledOnce();
});
