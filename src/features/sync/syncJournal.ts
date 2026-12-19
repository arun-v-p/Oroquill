import { object, uuid } from './protocolPayloads';
import {
  compareRevisions,
  parseMutation,
  parseRevision,
  type MutationRequest,
  type Revision,
} from './protocolTypes';

// The callback runs synchronously inside one read/write transaction. Resolve only on commit.
// A missing key is undefined. A failed read must reject, never masquerade as an empty profile.
type Change<T> = (current: unknown) => { result: T; write?: unknown };
export interface JournalStorage {
  transact<T>(key: string, change: Change<T>): Promise<T>;
}

export function memoryJournalStorage(rows = new Map<string, unknown>()): JournalStorage {
  return {
    async transact(key, change) {
      const { result, write } = change(structuredClone(rows.get(key)));
      if (write !== undefined) rows.set(key, structuredClone(write));
      return result;
    },
  };
}

// The caller supplies an open DB and an out-of-line-key object store. No global DB access.
export function indexedDBJournalStorage(db: IDBDatabase, storeName: string): JournalStorage {
  return {
    transact<T>(key: string, change: Change<T>) {
      return new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const read = store.get(key);
        let result: T;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error ?? new Error('Journal transaction aborted'));
        read.onsuccess = () => {
          try {
            const changed = change(read.result);
            result = changed.result;
            if (changed.write !== undefined) store.put(changed.write, key);
          } catch (error) {
            tx.abort();
            reject(error);
          }
        };
      });
    },
  };
}

type Failure =
  'offline' | 'network' | 'expired_auth' | 'permission' | 'validation' | 'server' | 'rate_limit';
export type RetryReason =
  Exclude<Failure, 'server' | 'rate_limit'> | { status: number; retryAfter?: string };
type Schedule = {
  status: 'pending' | 'in_flight' | 'retrying' | 'blocked' | 'completed';
  next_retry_at: number | null;
  last_error: Failure | null;
};
export type JournalEntry = Schedule & {
  request: MutationRequest;
  attempt_count: number;
  lease_until: number | null;
  reconciledRevision?: Revision;
};

function natural(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

function classify(reason: RetryReason): Failure {
  if (typeof reason === 'string') return reason;
  if (reason.status === 429) return 'rate_limit';
  if (reason.status === 401) return 'expired_auth';
  if (reason.status === 403) return 'permission';
  if (reason.status >= 500 && reason.status < 600) return 'server';
  return 'validation';
}

// All timestamps are epoch milliseconds. Retry-After uses seconds or an HTTP date.
export function retrySchedule(
  reason: RetryReason,
  attempt: number,
  now: number,
  jitter = 0,
): Schedule {
  if (!natural(now) || !natural(attempt) || !attempt || !(jitter >= 0 && jitter <= 1))
    throw new RangeError('Invalid retry parameters');
  const last_error = classify(reason);
  if (last_error === 'permission' || last_error === 'validation')
    return { status: 'blocked', last_error, next_retry_at: null };
  if (last_error === 'offline' || last_error === 'expired_auth')
    return { status: 'retrying', last_error, next_retry_at: null };

  const delay = Math.min(
    300_000,
    Math.round(1000 * 2 ** Math.min(attempt - 1, 9) * (1 + jitter / 4)),
  );
  let next = now + delay;
  if (typeof reason === 'object' && reason.status === 429 && reason.retryAfter) {
    const value = reason.retryAfter.trim();
    const deadline = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
    if (!Number.isNaN(deadline)) next = Math.max(next, deadline);
  }
  return { status: 'retrying', last_error, next_retry_at: Math.min(next, Number.MAX_SAFE_INTEGER) };
}

const pending = {
  status: 'pending',
  last_error: null,
  next_retry_at: null,
  lease_until: null,
} as const;

function validEntry(id: string, raw: unknown): raw is JournalEntry {
  if (!object(raw) || !natural(raw.attempt_count)) return false;
  try {
    if (raw.reconciledRevision !== undefined) parseRevision(raw.reconciledRevision);
    if (parseMutation(raw.request).op_id !== id) return false;
  } catch {
    return false;
  }
  const { status, last_error, next_retry_at, lease_until } = raw;
  if (status !== 'pending' && !raw.attempt_count) return false;
  if (status === 'in_flight')
    return natural(lease_until) && last_error === null && next_retry_at === null;
  if (lease_until !== null) return false;
  if (status === 'pending' || status === 'completed')
    return last_error === null && next_retry_at === null;
  if (status === 'blocked')
    return (last_error === 'permission' || last_error === 'validation') && next_retry_at === null;
  if (status !== 'retrying') return false;
  if (last_error === 'offline' || last_error === 'expired_auth') return next_retry_at === null;
  return (
    (last_error === 'network' || last_error === 'server' || last_error === 'rate_limit') &&
    natural(next_retry_at)
  );
}

type Snapshot = {
  version: 1;
  profile: string;
  device: string;
  cursor: Revision;
  entries: Record<string, unknown>;
};
export class JournalRecoveryError extends Error {}

export function createSyncJournal(storage: JournalStorage, profile: string, device: string) {
  if (!profile.trim() || !uuid(device)) throw new TypeError('Invalid journal identity');
  device = device.toLowerCase();
  const key = JSON.stringify(['f18', profile, device]);
  function access<T>(change: (state: Snapshot) => T, write = true) {
    return storage.transact(key, (raw) => {
      let state: Snapshot;
      if (raw === undefined) {
        state = { version: 1, profile, device, cursor: parseRevision('0'), entries: {} };
      } else {
        if (
          !object(raw) ||
          raw.version !== 1 ||
          raw.profile !== profile ||
          raw.device !== device ||
          !object(raw.entries)
        )
          throw new JournalRecoveryError('Unreadable journal. Original data retained.');
        try {
          state = {
            version: 1,
            profile,
            device,
            cursor: parseRevision(raw.cursor),
            entries: raw.entries,
          };
        } catch {
          throw new JournalRecoveryError('Unreadable cursor. Original data retained.');
        }
      }
      return { result: change(state), write: write ? state : undefined };
    });
  }

  function entry(state: Snapshot, id: string) {
    const value = state.entries[id];
    if (!validEntry(id, value)) throw new JournalRecoveryError('Missing or damaged operation');
    return value;
  }
  function settle(id: string, attempt: number, schedule: Schedule, revision?: Revision) {
    return access((state) => {
      const op = entry(state, id);
      if (op.status !== 'in_flight' || op.attempt_count !== attempt)
        throw new Error('Stale journal attempt');
      if (revision !== undefined) op.reconciledRevision = parseRevision(revision);
      Object.assign(op, schedule, { lease_until: null });
    });
  }

  return {
    // Keep invalid entries in place, including across unrelated writes. Never auto-replay them.
    inspect() {
      return access((state) => {
        const operations: JournalEntry[] = [];
        const damaged: string[] = [];
        for (const [id, raw] of Object.entries(state.entries)) {
          if (validEntry(id, raw)) operations.push(raw);
          else damaged.push(id);
        }
        return { cursor: state.cursor, operations, damaged };
      }, false);
    },
    async enqueue(request: MutationRequest) {
      const copy = structuredClone(parseMutation(request));
      return access((state) => {
        if (Object.prototype.hasOwnProperty.call(state.entries, copy.op_id))
          throw new Error('Operation ID already journaled');
        state.entries[copy.op_id] = { request: copy, ...pending, attempt_count: 0 };
      });
    },
    checkpoint(cursor: Revision, expected: Revision, completed: string[]) {
      return access((state) => {
        if (state.cursor !== expected) throw new JournalRecoveryError('Concurrent cursor change');
        state.cursor = parseRevision(cursor);
        for (const id of completed) {
          const op = state.entries[id];
          if (
            validEntry(id, op) &&
            op.status === 'completed' &&
            op.reconciledRevision !== undefined &&
            compareRevisions(cursor, op.reconciledRevision) >= 0
          )
            delete state.entries[id];
        }
      });
    },
    advanceCursor(cursor: string) {
      return access((state) => {
        const next = parseRevision(cursor);
        if (compareRevisions(next, state.cursor) < 0) throw new RangeError('Cursor regression');
        state.cursor = next;
      });
    },
    // An expired lease replays the same op_id. Attempt numbers fence late responses.
    claim(now: number, online: boolean) {
      return access((state) => {
        if (!natural(now) || !natural(now + 60_000)) throw new RangeError('Invalid claim time');
        if (!online) return null;
        for (const [id, op] of Object.entries(state.entries)) {
          if (!validEntry(id, op)) continue;
          const due =
            op.status === 'pending' ||
            (op.status === 'in_flight' && op.lease_until !== null && op.lease_until <= now) ||
            (op.status === 'retrying' &&
              (op.last_error === 'offline' ||
                (op.next_retry_at !== null && op.next_retry_at <= now)));
          if (!due) continue;
          if (!natural(op.attempt_count + 1))
            throw new JournalRecoveryError('Attempt counter exhausted');
          op.attempt_count++;
          Object.assign(op, pending, { status: 'in_flight', lease_until: now + 60_000 });
          return op;
        }
        return null;
      });
    },
    complete(id: string, attempt: number, revision?: Revision) {
      return settle(
        id.toLowerCase(),
        attempt,
        { status: 'completed', next_retry_at: null, last_error: null },
        revision,
      );
    },
    async fail(id: string, attempt: number, reason: RetryReason, now: number, jitter = 0) {
      return settle(id, attempt, retrySchedule(reason, attempt, now, jitter));
    },
    sessionRefreshed() {
      return access((state) => {
        for (const [id, op] of Object.entries(state.entries))
          if (validEntry(id, op) && op.last_error === 'expired_auth') Object.assign(op, pending);
      });
    },
    retryBlocked(id: string) {
      return access((state) => {
        const op = entry(state, id);
        if (op.status !== 'blocked') throw new Error('Operation is not blocked');
        Object.assign(op, pending);
      });
    },
  };
}
