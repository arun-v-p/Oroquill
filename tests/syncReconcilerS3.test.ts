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
  it('pulls every page from the persisted cursor and acknowledges only committed state', async () => {
    const storage = memoryJournalStorage();
    const sync = open(storage);
    await sync.journal.advanceCursor('2');
    const observed: unknown[] = [];
    const rpc = vi.fn<RpcCaller>(async (name, args) => {
      if (name === 'f18_pull_v1') return ok(args.p_after === '2' ? first : last);
      const reopened = open(storage);
      observed.push([
        (await reopened.journal.inspect()).cursor,
        (await reopened.inspectReplica()).records.map((r) => r.record_id),
      ]);
      return ack(String(args.p_cursor));
    });
    expect(await sync.pullAll(rpc, { limit: 1 })).toEqual({ cursor: highRevision, pages: 2 });
    expect(rpc.mock.calls).toEqual([
      ['f18_pull_v1', { p_after: '2', p_limit: 1 }],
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

  it('rejects a malformed later row before applying even a valid tombstone', async () => {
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
      .mockResolvedValueOnce(ok({ ...pullFixture, rows: [tombstone, { ...live, payload: {} }] }));
    await sync.pullAll(rpc);
    await expect(sync.pullAll(rpc)).rejects.toBeInstanceOf(SyncValidationError);
    expect((await sync.inspectReplica()).records).toMatchObject([
      { deleted: false, revision: '1' },
    ]);
    expect((await sync.journal.inspect()).cursor).toBe('1');
    expect(rpc).toHaveBeenCalledTimes(3);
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
