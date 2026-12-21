import { instant, object, validRecord } from './protocolPayloads';
import {
  acknowledgeCursor,
  applyMutation,
  pullReplicaPage,
  SyncTransportError,
  type RpcCaller,
} from './protocolTransport';
import {
  compareRevisions,
  parseMutation,
  parseReceipt,
  type QuarantinedRow,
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
  checkpoint: Revision;
  count: number;
  quarantine: Map<string, QuarantinedRow>;
  records: Map<string, PullRecord>;
  recovery: Map<string, Recovery>;
};

function identity(record: Pick<PullRecord, 'scope' | 'record_id'>) {
  return JSON.stringify([record.scope, record.record_id]);
}

function emptyReplica(): Replica {
  return {
    checkpoint: parseRevision('0'),
    count: 0,
    records: new Map(),
    recovery: new Map(),
    quarantine: new Map(),
  };
}
function recoveries(raw: unknown): Map<string, Recovery> {
  if (raw === undefined || (object(raw) && raw.recovery === undefined)) return new Map();
  if (!object(raw) || !(raw.recovery instanceof Map))
    throw new JournalRecoveryError('Unreadable recovery archive');
  for (const [id, item] of raw.recovery) {
    try {
      const request = parseMutation(item.request);
      if (request.op_id !== id) throw new Error();
      if (item.reason === 'receipt') {
        if (parseReceipt(item.receipt, request).outcome === 'applied') throw new Error();
      } else if (item.reason !== 'tombstone' || parseRevision(item.revision) === '0')
        throw new Error();
    } catch {
      throw new JournalRecoveryError('Invalid recovery entry');
    }
  }
  return raw.recovery;
}
function readReplica(raw: unknown): Replica {
  if (raw === undefined) return emptyReplica();
  const recovery = recoveries(raw);
  if (
    !object(raw) ||
    !(raw.records instanceof Map) ||
    !(raw.quarantine instanceof Map) ||
    raw.count !== raw.records.size + raw.quarantine.size
  )
    throw new JournalRecoveryError('Unreadable local replica');
  const checkpoint = parseRevision(raw.checkpoint);
  for (const [key, row] of raw.records) {
    if (
      !row ||
      identity(row) !== key ||
      !instant(row.changed_at) ||
      row.deleted_at !== (row.deleted ? row.changed_at : null) ||
      !validRecord(row.scope, row.record_id, row.payload, row.deleted) ||
      row.revision === '0' ||
      compareRevisions(row.revision, checkpoint) > 0
    )
      throw new JournalRecoveryError('Damaged replica');
  }
  for (const row of raw.quarantine.values())
    if (compareRevisions(row.revision, checkpoint) > 0)
      throw new JournalRecoveryError('Damaged quarantine');
  return {
    checkpoint,
    count: raw.count as number,
    records: raw.records,
    recovery,
    quarantine: raw.quarantine,
  };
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
  device = device.toLowerCase();
  const journal = createSyncJournal(storage, profile, device);
  const key = JSON.stringify(['f18-replica-v1', profile, device]);
  function inspectReplica() {
    return storage.transact(key, (raw) => {
      const { records, recovery, quarantine, checkpoint } = readReplica(raw);
      return {
        result: {
          checkpoint,
          quarantine: [...quarantine.values()],
          records: [...records.values()],
          recovery: [...recovery.values()],
        },
      };
    });
  }

  async function pullAll(
    rpc: RpcCaller,
    { limit = 100, maxPages = 1000, fullSnapshot = false } = {},
  ) {
    if (!Number.isSafeInteger(maxPages) || maxPages < 1)
      throw new RangeError('Invalid page budget');
    const initial = await journal.inspect();
    let cursor = initial.cursor;
    const completed = initial.operations
      .filter((op) => op.status === 'completed')
      .map((op) => op.request.op_id);
    let reset =
      fullSnapshot ||
      (await storage.transact(key, (raw) => {
        try {
          return { result: raw === undefined || readReplica(raw).checkpoint !== cursor };
        } catch {
          return { result: true };
        }
      }));
    let head = reset ? parseRevision('0') : cursor;
    let belowFloor = false;
    let restarted = false;
    for (let pages = 1; pages <= maxPages; pages++) {
      let page;
      try {
        page = await pullReplicaPage(rpc, { cursor: reset ? null : cursor, limit }, belowFloor);
      } catch (error) {
        if (!reset && !restarted && error instanceof SyncTransportError && error.code === '22023') {
          restarted = true;
          reset = true;
          head = parseRevision('0');
          pages--;
          continue;
        }
        throw error;
      }
      if (
        compareRevisions(page.head, head) < 0 ||
        (!reset && !page.records.length && !page.quarantine.length && page.next_cursor !== cursor)
      )
        throw new Error('Inconsistent pull progress');
      head = page.head;
      const { operations } = await journal.inspect();
      const pending = operations.filter((op) => op.status !== 'completed').map((op) => op.request);
      await storage.transact(key, (raw) => {
        const replica = reset ? { ...emptyReplica(), recovery: recoveries(raw) } : readReplica(raw);
        if (!reset && replica.checkpoint !== cursor)
          throw new JournalRecoveryError('Replica changed during pull');
        for (const row of page.quarantine) {
          const k = JSON.stringify([row.scope, row.record_id]);
          if (!replica.records.get(k)?.deleted) replica.records.delete(k);
          replica.quarantine.set(k, row);
        }
        for (const row of page.records) replica.quarantine.delete(identity(row));
        mergePage(replica, page.records, pending);
        replica.count = replica.records.size + replica.quarantine.size;
        replica.checkpoint = page.next_cursor;
        return { result: undefined, write: replica };
      });
      await journal.checkpoint(page.next_cursor, cursor, page.has_more ? [] : completed);
      cursor = page.next_cursor;
      reset = false;
      belowFloor = compareRevisions(cursor, page.floor) < 0;
      if (!belowFloor) await acknowledgeCursor(rpc, { device_id: device, cursor });
      if (!page.has_more) return { cursor, pages };
    }
    throw new Error('Pull page budget exhausted; resume from the committed cursor');
  }

  // Caller owns S2 claim and retry scheduling. On a transport failure the claim
  // remains available for journal.fail or lease recovery with the same op_id.
  async function reconcileClaim(rpc: RpcCaller, opId: string, attempt: number) {
    opId = opId.toLowerCase();
    const { operations } = await journal.inspect();
    const op = operations.find((item) => item.request.op_id === opId);
    if (op?.status !== 'in_flight' || op.attempt_count !== attempt)
      throw new Error('Stale journal attempt');
    const { request } = op;
    const archived = await storage.transact(key, (raw) => {
      const replica = readReplica(raw);
      const existing = replica.recovery.get(opId);
      if (existing) {
        if (JSON.stringify(existing.request) !== JSON.stringify(request))
          throw new JournalRecoveryError('Recovery request mismatch');
        if (existing.reason === 'tombstone') {
          const prior = replica.records.get(identity(request));
          if (!prior?.deleted || prior.revision !== existing.revision)
            throw new JournalRecoveryError('Unverified recovery tombstone');
        }
        return { result: existing };
      }
      const prior = replica.records.get(identity(request));
      if (!prior?.deleted) return { result: null };
      const recovery: Recovery = { request, reason: 'tombstone', revision: prior.revision };
      replica.recovery.set(opId, recovery);
      return { result: recovery, write: replica };
    });
    if (archived) {
      await journal.complete(
        opId,
        attempt,
        archived.reason === 'receipt' ? archived.receipt.revision : archived.revision,
      );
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
    await journal.complete(opId, attempt, receipt.revision);
    return { request, reason: 'receipt' as const, receipt };
  }
  return { journal, inspectReplica, pullAll, reconcileClaim };
}
