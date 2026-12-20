import { consentVersion, type AttachmentTarget } from './attachmentGate';
import {
  LEASE_MS,
  revision,
  uuid,
  validSource,
  type Attachment,
  type AttachmentSource,
} from './attachmentTypes';
import type { Session } from '@supabase/supabase-js';

type Change<T> = (raw: unknown) => { result: T; write?: unknown };
export interface AttachmentStorage {
  transact<T>(key: string, change: Change<T>): Promise<T>;
}

// One read-modify-write transaction per profile. Never resolve on request success.
export async function openAttachmentStorage(): Promise<AttachmentStorage & { close(): void }> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('studydesk-attachments-v1', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('registry');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  db.onversionchange = () => db.close();
  return {
    close: () => db.close(),
    transact<T>(key: string, change: Change<T>) {
      return new Promise<T>((resolve, reject) => {
        const tx = db.transaction('registry', 'readwrite');
        const store = tx.objectStore('registry');
        const read = store.get(key);
        let result: T;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error ?? new Error('Attachment transaction aborted'));
        read.onsuccess = () => {
          try {
            const next = change(read.result);
            result = next.result;
            if (next.write !== undefined) store.put(next.write, key);
          } catch (error) {
            tx.abort();
            reject(error);
          }
        };
      });
    },
  };
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid or stale attachment transition');
}
const timestamp = (n: number) => Number.isSafeInteger(n) && n >= 0;
function validate(rows: Attachment[]) {
  check(Array.isArray(rows));
  const ids = new Set<string>();
  const files = new Set<string>(),
    blobs = new Set<string>();
  for (const a of rows) {
    check(a && validSource(a) && revision(a.revision) && Array.isArray(a.retired));
    for (const id of [a.attachmentId, a.generationId, ...a.retired]) {
      check(uuid(id) && !ids.has(id));
      ids.add(id);
    }
    if (a.state !== 'tombstoned') {
      check(!files.has(a.localFileId) && !blobs.has(a.blobId));
      files.add(a.localFileId);
      blobs.add(a.blobId);
    }
    const deleted = a.deletedAt !== null;
    if (a.deletedAt !== null) check(timestamp(a.deletedAt));
    if (a.intent === null) {
      check(
        a.state === (deleted ? 'tombstoned' : 'synced') && a.lease === null && a.revision !== '0',
      );
    } else {
      check(
        ['upload', 'delete', 'restore'].includes(a.intent) && deleted === (a.intent === 'restore'),
      );
      if (a.intent !== 'upload') check(a.revision !== '0');
      if (a.state === 'queued' || a.state === 'failed') check(a.lease === null);
      else {
        check(a.state === 'transferring' || (a.state === 'verifying' && a.intent === 'upload'));
        check(uuid(a.lease?.token) && timestamp(a.lease.until));
      }
    }
  }
}
export type Receipt = Pick<
  Attachment,
  'attachmentId' | 'generationId' | 'sha256' | 'sizeBytes' | 'revision' | 'deletedAt'
>;
export function attachmentRegistry(
  storage: AttachmentStorage,
  target: AttachmentTarget,
  session: () => Session | null,
) {
  const key = JSON.stringify([target.project, target.profile]);
  // A revoked worker stays stale even if the account opts back in.
  const consent = consentVersion(target, session());
  function access<T>(work: (rows: Attachment[]) => T, write = true) {
    return storage.transact(key, (raw) => {
      check(consent && consent === consentVersion(target, session()));
      const data =
        raw === undefined
          ? { v: 1, key, rows: [] }
          : (raw as { v: number; key: string; rows: Attachment[] });
      check(data && data.v === 1 && data.key === key);
      validate(data.rows);
      const result = work(data.rows);
      validate(data.rows);
      return { result: structuredClone(result), write: write ? data : undefined };
    });
  }
  function update<T>(id: string, work: (a: Attachment) => T) {
    return access((rows) => {
      const a = rows.find((row) => row.attachmentId === id);
      check(a);
      return work(a);
    });
  }
  function leased(a: Attachment, token: string) {
    check(a.lease && a.lease.token === token && a.lease.until > Date.now());
  }
  return {
    list: () => access((rows) => rows, false),
    // Explicit intent only. A missing file on disk is never a cloud delete.
    queueUpload(input: AttachmentSource, base = '0') {
      const { localFileId, blobId, attachmentId, generationId, sha256, sizeBytes } = input;
      const source = { localFileId, blobId, attachmentId, generationId, sha256, sizeBytes };
      return access((rows) => {
        check(validSource(source));
        const prior = rows.find((a) => a.attachmentId === attachmentId);
        if (prior) {
          check(
            prior.state === 'synced' &&
              prior.localFileId === localFileId &&
              prior.revision === base,
          );
          prior.retired.push(prior.generationId);
          Object.assign(prior, source, { state: 'queued', intent: 'upload' });
        } else {
          check(base === '0');
          rows.push({
            ...source,
            revision: base,
            state: 'queued',
            intent: 'upload',
            lease: null,
            deletedAt: null,
            retired: [],
          });
        }
      });
    },
    request(id: string, base: string, intent: 'delete' | 'restore') {
      return update(id, (a) => {
        check(a.revision === base && a.state === (intent === 'delete' ? 'synced' : 'tombstoned'));
        Object.assign(a, { state: 'queued', intent });
      });
    },
    claim(id: string) {
      return update(id, (a) => {
        const now = Date.now();
        check(a.state === 'queued' || (a.lease && a.lease.until <= now));
        const lease = { token: crypto.randomUUID(), until: now + LEASE_MS };
        Object.assign(a, { state: 'transferring', lease });
        return lease.token;
      });
    },
    renew(id: string, token: string) {
      return update(id, (a) => {
        leased(a, token);
        check(a.lease);
        a.lease.until = Date.now() + LEASE_MS;
      });
    },
    verify(id: string, token: string) {
      return update(id, (a) => {
        leased(a, token);
        check(a.state === 'transferring' && a.intent === 'upload');
        Object.assign(a, { state: 'verifying' });
      });
    },
    fail(id: string, token: string) {
      return update(id, (a) => {
        leased(a, token);
        Object.assign(a, { state: 'failed', lease: null });
      });
    },
    retry(id: string) {
      return update(id, (a) => {
        check(a.state === 'failed');
        Object.assign(a, { state: 'queued' });
      });
    },
    complete(token: string, receipt: Receipt) {
      const r = structuredClone(receipt);
      return update(r.attachmentId, (a) => {
        leased(a, token);
        check(a.state === (a.intent === 'upload' ? 'verifying' : 'transferring'));
        check(
          r.generationId === a.generationId && r.sha256 === a.sha256 && r.sizeBytes === a.sizeBytes,
        );
        check(revision(r.revision) && BigInt(r.revision) === BigInt(a.revision) + 1n);
        check(
          a.intent === 'delete'
            ? r.deletedAt !== null && timestamp(r.deletedAt)
            : r.deletedAt === null,
        );
        Object.assign(a, {
          state: r.deletedAt === null ? 'synced' : 'tombstoned',
          intent: null,
          lease: null,
          revision: r.revision,
          deletedAt: r.deletedAt,
        });
      });
    },
  };
}
