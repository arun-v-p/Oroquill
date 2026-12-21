import { runSync } from '../src/features/sync/syncRunner';
import { describe, expect, it, vi } from 'vitest';
import { createSyncReconciler } from '../src/features/sync/syncReconciler';
import { memoryJournalStorage, type JournalStorage } from '../src/features/sync/syncJournal';
import { SyncValidationError, type RpcCaller } from '../src/features/sync/protocolTransport';
import { highRevision, mutationFixtures, pullFixture } from '../src/features/sync/protocolFixtures';

const device = '00000000-0000-4000-8000-000000000099';
const open = (storage = memoryJournalStorage()) => createSyncReconciler(storage, 'A', device);
const ok = (data: unknown) => ({ data, error: null });
const tombstone = pullFixture.rows[0]!;
const live = pullFixture.rows[1]!;
const first = { ...pullFixture, next: '3', more: true, rows: [tombstone] };
const last = { ...pullFixture, rows: [live] };
const ack = (cursor: string) => ok({ ack_revision: cursor });

describe('Feature 18 reconciliation', () => {
  it('resnapshots every page when the replica is missing and acknowledges only committed state', async () => {
    const storage = memoryJournalStorage();
    const sync = open(storage);
    await sync.journal.advanceCursor('2');
    const observed: unknown[] = [];
    const rpc = vi.fn<RpcCaller>(async (name, args) => {
      if (name === 'f18_pull_v1') return ok(args.p_after === null ? first : last);
      const reopened = open(storage);
      observed.push([
        (await reopened.journal.inspect()).cursor,
        (await reopened.inspectReplica()).records.map((r) => r.record_id),
      ]);
      return ack(String(args.p_cursor));
    });
    expect(await sync.pullAll(rpc, { limit: 1 })).toEqual({ cursor: highRevision, pages: 2 });
    expect(rpc.mock.calls).toEqual([
      ['f18_pull_v1', { p_after: null, p_limit: 1 }],
      ['f18_ack_v1', { p_device_id: device, p_cursor: '3' }],
      ['f18_pull_v1', { p_after: '3', p_limit: 1 }],
      ['f18_ack_v1', { p_device_id: device, p_cursor: highRevision }],
    ]);
    expect(observed).toEqual([
      ['3', ['note-1']],
      [highRevision, ['note-1', 'note-2']],
    ]);
    expect((await sync.inspectReplica()).records).toMatchObject([
      { deleted: true, revision: '3', payload: null },
      { deleted: false, revision: highRevision, payload: live.payload },
    ]);
  });

  it('stops a repeated page immediately without acknowledging it again', async () => {
    const sync = open();
    const rpc = vi
      .fn<RpcCaller>()
      .mockResolvedValueOnce(ok(first))
      .mockResolvedValueOnce(ack('3'))
      .mockResolvedValue(ok(first));
    await expect(sync.pullAll(rpc, { limit: 1 })).rejects.toBeInstanceOf(SyncValidationError);
    expect(rpc).toHaveBeenCalledTimes(3);
    expect((await sync.journal.inspect()).cursor).toBe('3');
  });

  it('bounds a constantly growing feed and leaves the last committed cursor resumable', async () => {
    const sync = open();
    const rpc = vi.fn<RpcCaller>().mockResolvedValueOnce(ok(first)).mockResolvedValueOnce(ack('3'));
    await expect(sync.pullAll(rpc, { limit: 1, maxPages: 1 })).rejects.toThrow('budget');
    expect((await sync.journal.inspect()).cursor).toBe('3');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('quarantines a malformed payload while applying a valid tombstone', async () => {
    const sync = open();
    const original = {
      ...live,
      item_id: 'note-1',
      revision: '1',
      payload: mutationFixtures.insert.request.payload,
    };
    const rpc = vi
      .fn<RpcCaller>()
      .mockResolvedValueOnce(ok({ ...pullFixture, head: '1', next: '1', rows: [original] }))
      .mockResolvedValueOnce(ack('1'))
      .mockResolvedValueOnce(ok({ ...pullFixture, rows: [tombstone, { ...live, payload: {} }] }))
      .mockResolvedValueOnce(ack(highRevision));
    await sync.pullAll(rpc);
    await sync.pullAll(rpc);
    expect(await sync.inspectReplica()).toMatchObject({
      records: [{ deleted: true, revision: '3' }],
      quarantine: [{ record_id: 'note-2', revision: highRevision }],
      checkpoint: highRevision,
    });
    expect((await sync.journal.inspect()).cursor).toBe(highRevision);
  });

  it('keeps a stale edit recoverable without sending it or reviving a tombstoned identity', async () => {
    const storage = memoryJournalStorage();
    const sync = open(storage);
    const { request } = mutationFixtures.update;
    await sync.journal.enqueue(request);
    const rpc = vi
      .fn<RpcCaller>()
      .mockResolvedValueOnce(ok({ ...first, head: '3', more: false }))
      .mockResolvedValueOnce(ack('3'));
    await sync.pullAll(rpc);
    const attempt = await sync.journal.claim(0, true);
    await sync.reconcileClaim(rpc, request.op_id, attempt!.attempt_count);
    expect(rpc).toHaveBeenCalledTimes(2);
    const resurrection = { ...live, item_id: 'note-1', payload: request.payload };
    rpc.mockResolvedValueOnce(ok({ ...last, rows: [resurrection] }));
    await expect(sync.pullAll(rpc)).rejects.toThrow('resurrect');
    expect(await open(storage).inspectReplica()).toMatchObject({
      records: [{ record_id: 'note-1', deleted: true, payload: null }],
      recovery: [{ reason: 'tombstone', request, revision: '3' }],
    });
    expect(await sync.journal.claim(999999, true)).toBeNull();
    expect((await sync.journal.inspect()).cursor).toBe('3');
  });

  it.each([mutationFixtures.stale, mutationFixtures.recreate])(
    'archives rejected edits and receipts without advancing the pull cursor %#',
    async ({ request, receipt }) => {
      const storage = memoryJournalStorage();
      const sync = open(storage);
      await sync.journal.enqueue(request);
      await sync.journal.claim(0, true);
      const rpc = vi.fn<RpcCaller>().mockResolvedValue(ok(receipt));
      await sync.reconcileClaim(rpc, request.op_id, 1);
      expect(rpc).toHaveBeenCalledWith(
        'f18_apply_v1',
        expect.objectContaining({ p_op_id: request.op_id }),
      );
      expect((await open(storage).inspectReplica()).recovery).toEqual([
        { request, reason: 'receipt', receipt },
      ]);
      expect(await sync.journal.inspect()).toMatchObject({
        cursor: '0',
        operations: [{ status: 'completed' }],
      });
    },
  );

  it.each([1, 2])('never acks failed write %i and safely replays on restart', async (failAt) => {
    const storage = memoryJournalStorage();
    let writes = 0;
    const broken: JournalStorage = {
      transact(key, change) {
        return storage.transact(key, (raw) => {
          const updated = change(raw);
          if (updated.write !== undefined && ++writes === failAt) throw new Error('quota');
          return updated;
        });
      },
    };
    const rpc = vi
      .fn<RpcCaller>()
      .mockResolvedValueOnce(ok(pullFixture))
      .mockResolvedValueOnce(ok(pullFixture))
      .mockResolvedValueOnce(ack(highRevision));
    await expect(open(broken).pullAll(rpc)).rejects.toThrow('quota');
    expect(rpc).toHaveBeenCalledTimes(1);
    const resumed = open(storage);
    expect((await resumed.journal.inspect()).cursor).toBe('0');
    await resumed.pullAll(rpc);
    expect((await resumed.inspectReplica()).records).toHaveLength(2);
    expect((await resumed.journal.inspect()).cursor).toBe(highRevision);
  });

  it('retries a lost ack on an empty reconnect page without erasing data', async () => {
    const sync = open();
    const rpc = vi
      .fn<RpcCaller>()
      .mockResolvedValueOnce(ok(pullFixture))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(ok({ ...pullFixture, rows: [] }))
      .mockResolvedValueOnce(ack(highRevision));
    await expect(sync.pullAll(rpc)).rejects.toThrow('f18_ack_v1');
    await sync.pullAll(rpc);
    expect(rpc.mock.calls[2]).toEqual(['f18_pull_v1', { p_after: highRevision, p_limit: 100 }]);
    expect(rpc.mock.calls[3]).toEqual(rpc.mock.calls[1]);
    expect((await sync.inspectReplica()).records).toHaveLength(2);
  });
});

it('restores inconsistent checkpoints through the floor and retains pending edits', async () => {
  const rows = new Map<string, unknown>();
  const sync = open(memoryJournalStorage(rows));
  const rpc = vi
    .fn<RpcCaller>()
    .mockResolvedValueOnce(ok(pullFixture))
    .mockResolvedValueOnce(ack(highRevision));
  await sync.pullAll(rpc);
  Object.assign(rows.get(JSON.stringify(['f18-replica-v1', 'A', device]))!, { checkpoint: '1' });
  await sync.journal.enqueue(mutationFixtures.update.request);
  rpc
    .mockResolvedValueOnce(ok({ ...first, floor: '4' }))
    .mockResolvedValueOnce(ok({ ...last, floor: '4' }))
    .mockResolvedValueOnce(ack(highRevision));
  await sync.pullAll(rpc, { limit: 1 });
  expect(rpc.mock.calls.slice(2).map((c) => c[1].p_after)).toEqual([null, 'snapshot:3', undefined]);
  expect((await sync.journal.inspect()).operations[0]?.status).toBe('pending');
});
it('refuses mismatched recovery receipts and request bodies before completion', async () => {
  const rows = new Map<string, unknown>();
  const sync = open(memoryJournalStorage(rows));
  const { request, receipt } = mutationFixtures.stale;
  await sync.journal.enqueue(request);
  await sync.journal.claim(0, true);
  const key = JSON.stringify(['f18-replica-v1', 'A', device]);
  for (const entry of [
    { request, receipt: { ...receipt, op_id: device } },
    { request: { ...request, base_revision: '0' }, receipt },
  ]) {
    rows.set(key, {
      records: new Map(),
      checkpoint: '0',
      count: 0,
      quarantine: new Map(),
      recovery: new Map([[request.op_id, { ...entry, reason: 'receipt' }]]),
    });
    await expect(sync.reconcileClaim(vi.fn(), request.op_id, 1)).rejects.toThrow(/recovery/i);
    expect((await sync.journal.inspect()).operations[0]?.status).toBe('in_flight');
  }
});
it('canonicalizes operation IDs and compacts completed entries after reconciliation', async () => {
  const sync = open();
  const op_id = 'ABCDEF01-1234-4567-8901-123456789012';
  await sync.journal.enqueue({ ...mutationFixtures.insert.request, op_id });
  const claim = await sync.journal.claim(0, true);
  expect(claim?.request.op_id).toBe(op_id.toLowerCase());
  const rpc = vi
    .fn<RpcCaller>()
    .mockResolvedValueOnce(ok({ ...mutationFixtures.insert.receipt, op_id }))
    .mockResolvedValueOnce(ok(pullFixture))
    .mockResolvedValueOnce(ack(highRevision));
  await sync.reconcileClaim(rpc, op_id, 1);
  expect(rpc.mock.calls[0]?.[1].p_op_id).toBe(op_id.toLowerCase());
  await sync.pullAll(rpc);
  expect((await sync.journal.inspect()).operations).toHaveLength(0);
  expect((await sync.inspectReplica()).records[0]?.deleted).toBe(true);
});

it('schedules a single retry, resumes auth and cancels timers on abort', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  try {
    const sync = open();
    const { request, receipt } = mutationFixtures.insert;
    await sync.journal.enqueue(request);
    let refresh!: () => void;
    let attempts = 0;
    const rpc: RpcCaller = async (name) => {
      if (name === 'f18_pull_v1')
        return ok(
          attempts === 3 ? pullFixture : { ...pullFixture, head: '0', next: '0', rows: [] },
        );
      if (name === 'f18_ack_v1') return ack(attempts === 3 ? highRevision : '0');
      attempts++;
      if (attempts === 1)
        return { status: 429, retryAfter: '3', error: { message: 'private' }, data: null };
      if (attempts === 2) return { status: 401, error: {}, data: null };
      return ok(receipt);
    };
    await runSync(sync, rpc, controller.signal, vi.fn(), (fn) => {
      refresh = fn;
    });
    expect((await sync.journal.inspect()).operations[0]).toMatchObject({
      last_error: 'rate_limit',
      next_retry_at: Date.now() + 3000,
    });
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect((await sync.journal.inspect()).operations[0]?.last_error).toBe('expired_auth');
    refresh();
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toBe(3);
    expect((await sync.journal.inspect()).operations).toEqual([]);
    controller.abort();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    controller.abort();
    vi.useRealTimers();
  }
});
