import { describe, expect, it, vi } from 'vitest';
import {
  acknowledgeCursor,
  applyMutation,
  pullChanges,
  SyncTransportError,
  SyncValidationError,
  type RpcCaller,
} from '../src/features/sync/protocolTransport';
import {
  highRevision,
  highUpdate,
  mutationFixtures,
  pullFixture,
} from '../src/features/sync/protocolFixtures';
import { parseRevision } from '../src/features/sync/protocolTypes';

const ok = (data: unknown) => ({ data, error: null });
const reply = (data: unknown) => vi.fn<RpcCaller>().mockResolvedValue(ok(data));
const device = '00000000-0000-4000-8000-000000000099';
const ack = { device_id: device, cursor: parseRevision(highRevision) };
const initial = { cursor: null, limit: 1 };
const tombstone = pullFixture.rows[0]!;
const live = pullFixture.rows[1]!;

describe('Feature 18 transport', () => {
  it('sends exact mutation arguments and preserves high revisions', async () => {
    const rpc = reply(highUpdate.receipt);
    const { request } = highUpdate;
    await expect(applyMutation(rpc, request)).resolves.toEqual(highUpdate.receipt);
    expect(rpc).toHaveBeenCalledWith('f18_apply_v1', {
      p_op_id: request.op_id,
      p_scope: 'notes',
      p_item_id: 'note-1',
      p_base_revision: '9007199254740992',
      p_action: 'put',
      p_payload: request.payload,
    });
  });

  it('round-trips deletes, conflicts, replays and terminal identities without retries', async () => {
    const rpc = vi.fn<RpcCaller>();
    for (const { request, receipt } of Object.values(mutationFixtures)) {
      rpc.mockResolvedValueOnce(ok(receipt));
      await expect(applyMutation(rpc, request)).resolves.toEqual(receipt);
    }
    expect(rpc).toHaveBeenCalledTimes(Object.keys(mutationFixtures).length);
    expect(rpc).toHaveBeenCalledWith('f18_apply_v1', {
      p_op_id: mutationFixtures.remove.request.op_id,
      p_scope: 'notes',
      p_item_id: 'note-1',
      p_base_revision: '2',
      p_action: 'delete',
      p_payload: null,
    });
  });

  it('uses the delivered cursor across tombstone and live pages', async () => {
    const rpc = vi
      .fn<RpcCaller>()
      .mockResolvedValueOnce(ok({ ...pullFixture, next: '3', more: true, rows: [tombstone] }))
      .mockResolvedValueOnce(ok({ ...pullFixture, rows: [live] }));
    const first = await pullChanges(rpc, initial);
    expect(first).toEqual({
      head: highRevision,
      floor: '0',
      next_cursor: '3',
      has_more: true,
      records: [
        {
          scope: 'notes',
          record_id: 'note-1',
          revision: '3',
          deleted: true,
          changed_at: tombstone.changed_at,
          deleted_at: tombstone.deleted_at,
          payload: null,
        },
      ],
    });
    const last = await pullChanges(rpc, { cursor: first.next_cursor, limit: 1 });
    expect(last).toEqual({
      head: highRevision,
      floor: '0',
      next_cursor: highRevision,
      has_more: false,
      records: [
        {
          scope: 'notes',
          record_id: 'note-2',
          revision: highRevision,
          deleted: false,
          changed_at: live.changed_at,
          deleted_at: null,
          payload: live.payload,
        },
      ],
    });
    expect(rpc.mock.calls).toEqual([
      ['f18_pull_v1', { p_after: null, p_limit: 1 }],
      ['f18_pull_v1', { p_after: '3', p_limit: 1 }],
    ]);
  });

  it('confirms the exact acknowledged decimal cursor', async () => {
    const rpc = reply({ ack_revision: highRevision });
    await expect(acknowledgeCursor(rpc, ack)).resolves.toEqual({ ack_revision: highRevision });
    expect(rpc).toHaveBeenCalledWith('f18_ack_v1', { p_device_id: device, p_cursor: highRevision });
  });

  it('rejects invalid requests before invoking the caller', async () => {
    const rpc = vi.fn<RpcCaller>();
    const invalid = { name: 'SyncValidationError', phase: 'request' };
    await expect(
      applyMutation(rpc, { ...highUpdate.request, record_id: '' }),
    ).rejects.toMatchObject(invalid);
    await expect(pullChanges(rpc, { cursor: null, limit: 201 })).rejects.toMatchObject(invalid);
    await expect(acknowledgeCursor(rpc, { ...ack, device_id: '' })).rejects.toMatchObject(invalid);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    { ...highUpdate.receipt, revision: '01' },
    { ...highUpdate.receipt, revision: highUpdate.request.base_revision },
    { ...highUpdate.receipt, op_id: device },
    { outcome: 'conflict', revision: '0' },
  ])('rejects invalid or unrelated receipts %#', async (data) => {
    await expect(applyMutation(reply(data), highUpdate.request)).rejects.toMatchObject({
      name: 'SyncValidationError',
      phase: 'response',
      rpc: 'f18_apply_v1',
    });
  });

  it.each([
    { next: '3' },
    { more: true },
    { head: '9223372036854775808' },
    { rows: [tombstone, { ...live, scope: 'unknown' }] },
    { rows: [tombstone, { ...live, payload: { id: 'note-2' } }] },
    { rows: [{ ...tombstone, payload: live.payload }, live] },
    { rows: [live, tombstone] },
  ])('rejects malformed pages and records %#', async (overrides) => {
    await expect(
      pullChanges(reply({ ...pullFixture, ...overrides }), { cursor: null, limit: 2 }),
    ).rejects.toBeInstanceOf(SyncValidationError);
  });

  it.each(['9007199254740992', '9007199254740994', 9007199254740992, '1.5'])(
    'rejects mismatched or malformed acknowledgments %s',
    async (value) => {
      await expect(acknowledgeCursor(reply({ ack_revision: value }), ack)).rejects.toBeInstanceOf(
        SyncValidationError,
      );
    },
  );

  it('distinguishes caller failures and RPC errors from invalid responses', async () => {
    const rpc = vi
      .fn<RpcCaller>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: pullFixture, error: { code: '42501' } });
    await expect(pullChanges(rpc, initial)).rejects.toBeInstanceOf(SyncTransportError);
    await expect(pullChanges(rpc, initial)).rejects.toMatchObject({
      name: 'SyncTransportError',
      rpc: 'f18_pull_v1',
      code: '42501',
    });
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
