import { describe, expect, it } from 'vitest';
import { highRevision, highUpdate, mutationFixtures } from '../src/features/sync/protocolFixtures';
import {
  createSyncJournal,
  memoryJournalStorage,
  retrySchedule,
  JournalRecoveryError,
  type JournalStorage,
} from '../src/features/sync/syncJournal';

const device = '00000000-0000-4000-8000-000000000099';
const insert = mutationFixtures.insert.request;
const remove = mutationFixtures.remove.request;
const id = insert.op_id;
function setup() {
  const rows = new Map<string, unknown>();
  const open = (profile = 'A', deviceId = device) =>
    createSyncJournal(memoryJournalStorage(rows), profile, deviceId);
  return { rows, open, journal: open() };
}

describe('Feature 18 durable journal', () => {
  it('restores pending requests and tombstones from the persisted snapshot', async () => {
    const { journal, rows } = setup();
    await journal.enqueue(highUpdate.request);
    await journal.enqueue(remove);
    const snapshot = structuredClone(rows);
    const reopened = createSyncJournal(memoryJournalStorage(snapshot), 'A', device);
    const state = await reopened.inspect();
    expect(state.operations.map((op) => op.request)).toEqual([highUpdate.request, remove]);
    expect(state.operations[0]).toMatchObject({
      attempt_count: 0,
      status: 'pending',
      next_retry_at: null,
      last_error: null,
    });
    state.operations[0]!.request.record_id = 'changed outside storage';
    await expect(reopened.enqueue(highUpdate.request)).rejects.toThrow('already journaled');
    expect((await reopened.inspect()).operations[0]!.request).toEqual(highUpdate.request);
  });

  it('serializes claims, recovers expired leases and fences late completions', async () => {
    const { journal, open } = setup();
    await journal.enqueue(insert);
    const claims = await Promise.all([journal.claim(0, true), open().claim(0, true)]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(claims[0]).toMatchObject({ status: 'in_flight', attempt_count: 1, request: insert });
    expect(await open().claim(59999, true)).toBeNull();
    expect(await open().claim(60000, true)).toMatchObject({ request: insert, attempt_count: 2 });
    await expect(journal.complete(id, 1)).rejects.toThrow('Stale');
    await open().complete(id, 2);
    expect(await journal.claim(999999, true)).toBeNull();
    expect((await open().inspect()).operations[0]?.status).toBe('completed');
  });

  it('persists exponential waits with deterministic jitter, cap and Retry-After', async () => {
    const { journal, open } = setup();
    await journal.enqueue(insert);
    await journal.claim(0, true);
    await journal.fail(id, 1, 'network', 0, 0.5);
    expect((await open().inspect()).operations[0]).toMatchObject({
      status: 'retrying',
      attempt_count: 1,
      next_retry_at: 1125,
      last_error: 'network',
    });
    expect(await open().claim(1124, true)).toBeNull();
    await open().claim(1125, true);
    await journal.fail(id, 2, { status: 503 }, 1125, 1);
    expect(await journal.claim(3624, true)).toBeNull();
    expect(await journal.claim(3625, true)).toMatchObject({ attempt_count: 3 });
    await journal.fail(id, 3, { status: 429, retryAfter: '60' }, 3625);
    expect(await open().claim(63624, true)).toBeNull();
    expect(await open().claim(63625, true)).toMatchObject({ attempt_count: 4 });
    expect(retrySchedule('network', 50, 0, 1).next_retry_at).toBe(300000);
    expect(
      retrySchedule({ status: 429, retryAfter: 'Thu, 01 Jan 1970 00:01:00 GMT' }, 1, 500)
        .next_retry_at,
    ).toBe(60000);
    expect(retrySchedule({ status: 429, retryAfter: 'bad' }, 1, 500).next_retry_at).toBe(1500);
  });

  it('pauses offline and waits for explicit session refresh after 401', async () => {
    const { journal, open } = setup();
    await journal.enqueue(insert);
    expect(await journal.claim(0, false)).toBeNull();
    await journal.claim(1, true);
    await journal.fail(id, 1, 'offline', 2);
    expect(await open().claim(3, false)).toBeNull();
    expect(await open().claim(4, true)).toMatchObject({ attempt_count: 2 });
    await journal.fail(id, 2, { status: 401 }, 5);
    expect((await open().inspect()).operations[0]?.last_error).toBe('expired_auth');
    expect(await open().claim(999999, true)).toBeNull();
    await open().sessionRefreshed();
    expect(await journal.claim(1000000, true)).toMatchObject({ attempt_count: 3 });
  });

  it.each([403, 422])('requires manual retry after HTTP %i', async (status) => {
    const { journal, open } = setup();
    await journal.enqueue(insert);
    await journal.claim(0, true);
    await journal.fail(id, 1, { status }, 1);
    await open().sessionRefreshed();
    expect(await open().claim(999999, true)).toBeNull();
    expect((await journal.inspect()).operations[0]).toMatchObject({
      status: 'blocked',
      next_retry_at: null,
    });
    await open().retryBlocked(id);
    expect(await journal.claim(1000000, true)).toMatchObject({ request: insert, attempt_count: 2 });
  });

  it('persists exact cursors across handles and refuses stale or malformed updates', async () => {
    const { journal, open } = setup();
    const stale = open();
    await journal.advanceCursor(highRevision);
    await stale.advanceCursor(highRevision);
    await expect(stale.advanceCursor('9007199254740992')).rejects.toThrow('regression');
    await expect(stale.advanceCursor('01')).rejects.toThrow();
    expect((await open().inspect()).cursor).toBe(highRevision);
  });

  it('isolates the same operation ID across profiles and devices', async () => {
    const { journal, open } = setup();
    await journal.enqueue(insert);
    await journal.advanceCursor(highRevision);
    for (const other of [open('B'), open('A', remove.op_id)]) {
      expect(await other.inspect()).toEqual({ operations: [], damaged: [], cursor: '0' });
      await other.enqueue(insert);
      await other.claim(1, true);
      await other.complete(id, 1);
    }
    expect((await journal.inspect()).operations[0]?.status).toBe('pending');
  });

  it('reports and preserves damaged entries while healthy operations continue', async () => {
    const { journal, open, rows } = setup();
    await journal.enqueue(insert);
    await journal.enqueue(remove);
    const snapshot = () => [...rows.values()][0] as { entries: Record<string, unknown> };
    const damaged = { request: insert, status: 'corrupt', attempt_count: -1 };
    snapshot().entries[id] = damaged;
    expect(await open().inspect()).toMatchObject({
      damaged: [id],
      operations: [{ request: remove }],
    });
    await expect(open().enqueue(insert)).rejects.toThrow('already journaled');
    expect(await open().claim(100, true)).toMatchObject({ request: remove });
    await journal.complete(remove.op_id, 1);
    await journal.advanceCursor('3');
    expect(snapshot().entries[id]).toEqual(damaged);
    expect((await open().inspect()).damaged).toEqual([id]);
  });

  it('fails closed on damaged snapshots and propagates storage failures', async () => {
    const { journal, rows } = setup();
    await journal.enqueue(insert);
    const key = [...rows.keys()][0]!;
    const snapshot = rows.get(key) as Record<string, unknown>;
    snapshot.cursor = 'not a cursor';
    await expect(journal.enqueue(remove)).rejects.toBeInstanceOf(JournalRecoveryError);
    expect(rows.get(key)).toBe(snapshot);
    const broken: JournalStorage = {
      transact: async () => {
        throw new Error('read failed');
      },
    };
    await expect(createSyncJournal(broken, 'A', device).inspect()).rejects.toThrow('read failed');
  });
});
