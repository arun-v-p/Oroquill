import contracts from '../staging/feature18/contract-fixtures.json';
import { validRecord } from '../src/features/sync/protocolPayloads';
import { describe, it, expect } from 'vitest';
import {
  parseRevision,
  compareRevisions,
  parseMutation,
  parseReceipt,
  parsePullRequest,
  parsePullResponse,
  parseAckRequest,
  parseAckResponse,
  applyArgs,
  pullArgs,
  ackArgs,
  isScope,
  type MutationReceipt,
  type MutationRequest,
} from '../src/features/sync/protocolTypes';
import {
  mutationFixtures as fixtures,
  highRevision,
  highUpdate,
  pullFixture,
  timestamp,
} from '../src/features/sync/protocolFixtures';

const insert = fixtures.insert.request;
const request = parsePullRequest({ cursor: null, limit: 2 });

describe('S1a decimal revisions', () => {
  it.each([
    0,
    1,
    Number.MAX_SAFE_INTEGER + 1,
    -1,
    1.1,
    1n,
    null,
    undefined,
    '',
    ' ',
    ' 1',
    '01',
    '-1',
    '+1',
    '1.0',
    '1e3',
    '9223372036854775808',
  ])('rejects %s', (value) => {
    expect(() => parseRevision(value)).toThrow();
  });
  it('preserves the signed BIGINT range without rounding', () => {
    expect(parseRevision('0')).toBe('0');
    expect(compareRevisions('9', '10')).toBe(-1);
    expect(compareRevisions(highRevision, '9007199254740992')).toBe(1);
    expect(compareRevisions('9223372036854775807', '9223372036854775807')).toBe(0);
    expect(parseReceipt(highUpdate.receipt, highUpdate.request).revision).toBe(highRevision);
  });
});

describe('f18_apply_v1', () => {
  it('checks a one-record history including replays after deletion', () => {
    let head = 0n;
    let deleted = false;
    const receipts = new Map<string, { request: MutationRequest; receipt: MutationReceipt }>();
    for (const { request, receipt } of Object.values(fixtures)) {
      const mutation = parseMutation(JSON.parse(JSON.stringify(request)));
      const saved = receipts.get(mutation.op_id);
      if (saved) {
        expect(mutation).toEqual(saved.request);
        expect(parseReceipt(receipt, mutation)).toEqual(saved.receipt);
        continue;
      }
      const outcome = deleted
        ? 'deleted'
        : mutation.base_revision !== String(head)
          ? 'conflict'
          : 'applied';
      if (outcome === 'applied') {
        head++;
        deleted = mutation.deleted;
      }
      expect(parseReceipt(receipt, mutation)).toEqual({
        op_id: mutation.op_id,
        outcome,
        revision: String(head),
      });
      receipts.set(mutation.op_id, { request: mutation, receipt });
    }
    expect(head).toBe(3n);
    expect(receipts.size).toBe(5);
  });
  it('maps client requests to exact S0 parameters', () => {
    expect(applyArgs(insert)).toEqual({
      p_op_id: insert.op_id,
      p_scope: 'notes',
      p_item_id: 'note-1',
      p_base_revision: '0',
      p_action: 'put',
      p_payload: insert.payload,
    });
    expect(applyArgs(fixtures.remove.request)).toMatchObject({
      p_action: 'delete',
      p_payload: null,
    });
    expect(parseReceipt({ ...fixtures.stale.receipt, revision: '0' }).revision).toBe('0');
  });
  it('rejects bad identities, authority fields, malformed payloads and invalid receipts', () => {
    for (const patch of [
      { op_id: 'x' },
      { record_id: ' ' },
      { record_id: 'other' },
      { base_revision: 1 },
      { deleted: true },
      { payload: null },
      { payload: { id: 'note-1' } },
      { scope: 'unknown' },
      { user_id: 'x' },
      { p_updated_at: timestamp },
      { deleted_at: timestamp },
    ]) {
      expect(() => parseMutation({ ...insert, ...patch })).toThrow();
    }
    for (const patch of [
      { revision: '0' },
      { revision: 1 },
      { outcome: 'replayed' },
      { op_id: fixtures.update.request.op_id },
      { payload: null },
    ]) {
      expect(() => parseReceipt({ ...fixtures.insert.receipt, ...patch }, insert)).toThrow();
    }
  });
  it('accepts only the split scopes and portable fields', () => {
    for (const scope of [
      'tasks',
      'deadlines',
      'timetable',
      'notes',
      'planner',
      'revision_plans',
      'calendar_events',
      'semester_templates',
      'study_resources',
      'exam_timetable',
      'exam_notes',
      'material_subjects',
      'material_folders',
      'material_files',
      'preference',
      'calendar_breaks',
      'focus_sessions',
    ])
      expect(isScope(scope)).toBe(true);
    for (const scope of ['settings', 'materials_metadata', 'timer', 'constructor', '__proto__'])
      expect(isScope(scope)).toBe(false);
    const dates = { createdAt: timestamp, updatedAt: timestamp };
    const valid = [
      { scope: 'material_subjects', record_id: 's', payload: { id: 's', name: 'Math', ...dates } },
      {
        scope: 'material_folders',
        record_id: 'f',
        payload: { id: 'f', name: 'Labs', subjectId: 's', parentFolderId: null, ...dates },
      },
      {
        scope: 'material_files',
        record_id: 'a',
        payload: {
          id: 'a',
          subjectId: 's',
          folderId: 'f',
          name: 'x.pdf',
          kind: 'pdf',
          mimeType: 'application/pdf',
          sizeBytes: 5,
          lastModified: 1,
          ...dates,
        },
      },
      { scope: 'preference', record_id: 'theme', payload: { value: 'dark' } },
      {
        scope: 'calendar_breaks',
        record_id: 'b',
        payload: { id: 'b', title: 'Break', startDate: '2026-12-01', endDate: '2026-12-02' },
      },
      {
        scope: 'focus_sessions',
        record_id: insert.op_id,
        payload: { completedAt: timestamp, localDay: '2026-12-19', focusSeconds: 60 },
      },
      {
        scope: 'exam_notes',
        record_id: 'n',
        payload: { id: 'n', examId: null, text: 'Read', ...dates },
      },
    ];
    for (const item of valid) {
      const mutation = { ...insert, ...item };
      expect(parseMutation(mutation)).toEqual(mutation);
      expect(() =>
        parseMutation({ ...mutation, payload: { ...item.payload, blobId: 'private' } }),
      ).toThrow();
    }
    for (const bad of [
      { scope: 'preference', record_id: 'sync', payload: { value: true } },
      { scope: 'preference', record_id: 'theme', payload: { value: 0 } },
      { ...valid[5], base_revision: '1' },
      { ...valid[4], payload: { ...valid[4]!.payload, startDate: '2026-12-03' } },
    ])
      expect(() => parseMutation({ ...insert, ...bad })).toThrow();
  });
});

describe('f18_pull_v1 and f18_ack_v1', () => {
  it('decodes a paged tombstone, high revision and empty terminal page', () => {
    const first = parsePullResponse(
      { ...pullFixture, rows: pullFixture.rows.slice(0, 1), next: '3', more: true },
      { cursor: null, limit: 1 },
    );
    expect(first.records[0]).toMatchObject({ record_id: 'note-1', deleted: true, payload: null });
    expect(first.has_more).toBe(true);
    const next = { cursor: first.next_cursor, limit: 200 };
    expect(pullArgs(next)).toEqual({ p_after: '3', p_limit: 200 });
    const last = parsePullResponse({ ...pullFixture, rows: pullFixture.rows.slice(1) }, next);
    expect(last.records[0]).toMatchObject({ deleted: false, revision: highRevision });
    expect(
      parsePullResponse({ ...pullFixture, rows: [] }, { ...next, cursor: last.next_cursor })
        .next_cursor,
    ).toBe(highRevision);
  });
  it('rejects malformed pages, regressions and invalid limits', () => {
    for (const limit of [0, 201, 1.2, '1'])
      expect(() => parsePullRequest({ cursor: null, limit })).toThrow();
    const [a, b] = pullFixture.rows;
    for (const patch of [
      { head: 1 },
      { floor: '9223372036854775807' },
      { next: '2' },
      { more: true },
      { rows: [b, a] },
      { rows: [a, a] },
      { rows: [{ ...a, payload: insert.payload }, b] },
      { rows: [a, { ...b, changed_at: 'invalid' }] },
    ])
      expect(() => parsePullResponse({ ...pullFixture, ...patch }, request)).toThrow();
    expect(() =>
      parsePullResponse({ ...pullFixture, floor: '2' }, { ...request, cursor: parseRevision('1') }),
    ).toThrow();
    expect(() =>
      parsePullResponse(pullFixture, { ...request, cursor: parseRevision('3') }),
    ).toThrow();
  });
  it('binds acknowledgments to the requested cursor', () => {
    const ack = parseAckRequest({ device_id: insert.op_id, cursor: highRevision });
    expect(ackArgs(ack)).toEqual({ p_device_id: insert.op_id, p_cursor: highRevision });
    expect(parseAckResponse({ ack_revision: highRevision }, ack).ack_revision).toBe(highRevision);
    expect(() => parseAckResponse({ ack_revision: '0' }, ack)).toThrow();
    expect(() => parseAckRequest({ ...ack, device_id: 'x' })).toThrow();
    expect(() => parseAckRequest({ ...ack, cursor: 0 })).toThrow();
  });
});

it.each(contracts)(
  'validates shared staging fixtures for $scope',
  ({ scope, key, payload, invalid }) => {
    expect(validRecord(scope, key, payload, false)).toBe(true);
    expect(validRecord(scope, key, { ...payload, ...invalid }, false)).toBe(false);
    expect(validRecord(scope, ' ', payload, false)).toBe(false);
  },
);
it('rejects invalid URL hosts, ports and impossible dates', () => {
  const resource = contracts.find((row) => row.scope === 'study_resources')!.payload;
  for (const url of [
    'https://user@host',
    'http://host:65536',
    'https://bad host',
    'https://999.0.0.1',
    'http://-host',
    'https://x/a b',
  ]) {
    expect(validRecord('study_resources', 'a', { ...resource, url }, false)).toBe(false);
  }
  for (const createdAt of ['0000-02-01T10:00:00Z', '2025-02-29T10:00:00Z']) {
    expect(validRecord('study_resources', 'a', { ...resource, createdAt }, false)).toBe(false);
  }
});
