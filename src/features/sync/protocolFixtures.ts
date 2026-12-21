import { parseMutation, parseRevision, type MutationReceipt } from './protocolTypes';

export const highRevision = '9007199254740993';
export const timestamp = '2026-12-19T12:00:00Z';
const note = {
  id: 'note-1',
  title: 'Study',
  content: 'Chapter 1',
  tags: [],
  pinned: false,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const updated = { ...note, content: 'Chapter 2' };
function example(
  op: number,
  base: string,
  payload: typeof note | null,
  outcome: MutationReceipt['outcome'],
  revision: string,
) {
  const op_id = '00000000-0000-4000-8000-' + String(op).padStart(12, '0');
  const request = parseMutation({
    op_id,
    base_revision: base,
    scope: 'notes',
    record_id: note.id,
    deleted: payload === null,
    payload,
  });
  const receipt: MutationReceipt = { op_id, outcome, revision: parseRevision(revision) };
  return { request, receipt };
}
// Ordered vectors for a single owner and identity. Replay occurs after intervening writes.
export const mutationFixtures = {
  insert: example(1, '0', note, 'applied', '1'),
  update: example(2, '1', updated, 'applied', '2'),
  stale: example(3, '1', note, 'conflict', '2'),
  remove: example(4, '2', null, 'applied', '3'),
  replay: example(1, '0', note, 'applied', '1'),
  replayConflict: example(3, '1', note, 'conflict', '2'),
  recreate: example(5, '0', updated, 'deleted', '3'),
};
export const highUpdate = example(6, '9007199254740992', updated, 'applied', highRevision);
export const pullFixture = {
  head: highRevision,
  floor: '0',
  next: highRevision,
  more: false,
  rows: [
    {
      scope: 'notes',
      item_id: note.id,
      revision: '3',
      changed_at: timestamp,
      deleted_at: timestamp,
      payload: null,
    },
    {
      scope: 'notes',
      item_id: 'note-2',
      revision: highRevision,
      changed_at: timestamp,
      deleted_at: null,
      payload: { ...note, id: 'note-2' },
    },
  ],
};
