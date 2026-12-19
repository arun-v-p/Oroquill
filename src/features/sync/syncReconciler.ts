import { object, validRecord } from './protocolPayloads';
import { acknowledgeCursor, applyMutation, pullChanges, type RpcCaller } from './protocolTransport';
import {
  compareRevisions,
  parseRevision,
  type MutationReceipt,
  type MutationRequest,
  type PullRecord,
  type Revision,
} from './protocolTypes';
import { createSyncJournal, JournalRecoveryError, type JournalStorage } from './syncJournal';

type Recovery = { request: MutationRequest } & (
  { reason: 'tombstone'; revision: Revision } | { reason: 'receipt'; receipt: MutationReceipt }
);

type Replica = {
  records: Map<string, PullRecord>;
  recovery: Map<string, Recovery>;
};

function identity(record: Pick<PullRecord, 'scope' | 'record_id'>) {
  return JSON.stringify([record.scope, record.record_id]);
}

function readReplica(raw: unknown): Replica {
  if (raw === undefined) return { records: new Map(), recovery: new Map() };
  if (!object(raw) || !(raw.records instanceof Map) || !(raw.recovery instanceof Map))
    throw new JournalRecoveryError('Unreadable local replica');
  return { records: raw.records, recovery: raw.recovery };
}

// Never overlay outbox payloads on the authoritative view. Keep terminal identities
// even after a conflicting request has been archived for manual recovery.
function mergePage(replica: Replica, records: PullRecord[], pending: MutationRequest[]) {
  for (const row of records) {
    const key = identity(row);
    const prior = replica.records.get(key);
    if (prior) {
      if (
        !validRecord(prior.scope, prior.record_id, prior.payload, prior.deleted) ||
        identity(prior) !== key
      )
        throw new JournalRecoveryError('Damaged local record');
      if (prior.deleted && !row.deleted)
        throw new JournalRecoveryError('Cannot resurrect a tombstoned identity');
      // A previous attempt may have committed the page before its journal write failed.
      if (compareRevisions(row.revision, parseRevision(prior.revision)) <= 0) continue;
    }
    replica.records.set(key, row);
  }
  for (const request of pending) {
    const prior = replica.records.get(identity(request));
    if (prior?.deleted && !request.deleted && !replica.recovery.has(request.op_id))
      replica.recovery.set(request.op_id, {
        request,
        reason: 'tombstone',
        revision: prior.revision,
      });
  }
}

// Bind both stores to the same profile/device. No subscriptions, background worker or global client.
export function createSyncReconciler(storage: JournalStorage, profile: string, device: string) {
  const journal = createSyncJournal(storage, profile, device);
  const key = JSON.stringify(['f18-replica-v1', profile, device]);
  function inspectReplica() {
    return storage.transact(key, (raw) => {
      const { records, recovery } = readReplica(raw);
      return { result: { records: [...records.values()], recovery: [...recovery.values()] } };
    });
  }

  async function pullAll(rpc: RpcCaller, { limit = 100, maxPages = 1000 } = {}) {
    if (!Number.isSafeInteger(maxPages) || maxPages < 1)
      throw new RangeError('Invalid page budget');
    let { cursor } = await journal.inspect();
    let head = cursor;
    for (let pages = 1; pages <= maxPages; pages++) {
      // S1e rejects the entire page on any invalid domain record, timestamp or cursor.
      const page = await pullChanges(rpc, { cursor, limit });
      const progress = compareRevisions(page.next_cursor, cursor);
      if (
        compareRevisions(page.head, head) < 0 ||
        (page.records.length === 0 ? progress !== 0 : progress <= 0)
      )
        throw new Error('Inconsistent pull progress');
      head = page.head;
      const { operations } = await journal.inspect();
      const pending = operations.filter((op) => op.status !== 'completed').map((op) => op.request);
      await storage.transact(key, (raw) => {
        const replica = readReplica(raw);
        mergePage(replica, page.records, pending);
        return { result: undefined, write: replica };
      });
      await journal.advanceCursor(page.next_cursor);
      cursor = page.next_cursor;
      // Also confirm an empty final page so a lost ack can be retried on reconnect.
      await acknowledgeCursor(rpc, { device_id: device, cursor });
      if (!page.has_more) return { cursor, pages };
    }
    throw new Error('Pull page budget exhausted; resume from the committed cursor');
  }

  // Caller owns S2 claim and retry scheduling. On a transport failure the claim
  // remains available for journal.fail or lease recovery with the same op_id.
  async function reconcileClaim(rpc: RpcCaller, opId: string, attempt: number) {
    const { operations } = await journal.inspect();
    const op = operations.find((item) => item.request.op_id === opId);
    if (op?.status !== 'in_flight' || op.attempt_count !== attempt)
      throw new Error('Stale journal attempt');
    const { request } = op;
    const archived = await storage.transact(key, (raw) => {
      const replica = readReplica(raw);
      const existing = replica.recovery.get(opId);
      if (existing) return { result: existing };
      const prior = replica.records.get(identity(request));
      if (!prior?.deleted) return { result: null };
      const recovery: Recovery = { request, reason: 'tombstone', revision: prior.revision };
      replica.recovery.set(opId, recovery);
      return { result: recovery, write: replica };
    });
    if (archived) {
      await journal.complete(opId, attempt);
      return archived;
    }

    const receipt = await applyMutation(rpc, request);
    if (receipt.outcome !== 'applied') {
      await storage.transact(key, (raw) => {
        const replica = readReplica(raw);
        replica.recovery.set(opId, { request, reason: 'receipt', receipt });
        return { result: undefined, write: replica };
      });
    }
    // The RPC outcome is terminal for this op_id. Only pulls advance the cursor.
    await journal.complete(opId, attempt);
    return { request, reason: 'receipt' as const, receipt };
  }
  return { journal, inspectReplica, pullAll, reconcileClaim };
}
