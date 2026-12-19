import {
  id,
  isScope,
  instant,
  object,
  uuid,
  validRecord,
  type Payloads,
  type Scope,
} from './protocolPayloads';
export type { Scope, Payloads } from './protocolPayloads';
export { isScope } from './protocolPayloads';

export type Revision = string & { readonly __revision: unique symbol };
const maxRevision = '9223372036854775807';
export function parseRevision(value: unknown): Revision {
  if (
    typeof value !== 'string' ||
    value.length > maxRevision.length ||
    !/^(0|[1-9]\d*)$/.test(value) ||
    (value.length === maxRevision.length && value > maxRevision)
  )
    throw new TypeError('Invalid BIGINT revision');
  return value as Revision;
}
export function compareRevisions(left: string, right: string): -1 | 0 | 1 {
  const a = BigInt(parseRevision(left)),
    b = BigInt(parseRevision(right));
  return a === b ? 0 : a < b ? -1 : 1;
}
type RecordBody = { record_id: string } & (
  | { [K in Scope]: { scope: K; deleted: false; payload: Payloads[K] } }[Scope]
  | { scope: Scope; deleted: true; payload: null }
);
export type MutationRequest = RecordBody & { op_id: string; base_revision: Revision };
export interface MutationReceipt {
  op_id: string;
  outcome: 'applied' | 'conflict' | 'deleted';
  revision: Revision;
}
export interface PullRequest {
  cursor: Revision | null;
  limit: number;
}
export type PullRecord = RecordBody & {
  revision: Revision;
  changed_at: string;
  deleted_at: string | null;
};
export interface PullResponse {
  head: Revision;
  floor: Revision;
  next_cursor: Revision;
  has_more: boolean;
  records: PullRecord[];
}
export interface AckRequest {
  device_id: string;
  cursor: Revision;
}
export interface AckResponse {
  ack_revision: Revision;
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new TypeError('Invalid Feature 18 v1 document');
}
function fields(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  check(
    object(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.prototype.hasOwnProperty.call(value, k)),
  );
}
export function parseMutation(value: unknown): MutationRequest {
  fields(value, ['op_id', 'base_revision', 'scope', 'record_id', 'deleted', 'payload']);
  check(
    uuid(value.op_id) && validRecord(value.scope, value.record_id, value.payload, value.deleted),
  );
  const base = parseRevision(value.base_revision);
  if (value.scope === 'focus_sessions' && !value.deleted) check(base === '0');
  const mutation = value as MutationRequest;
  return {
    ...mutation,
    op_id: mutation.op_id.toLowerCase(),
    record_id:
      mutation.scope === 'focus_sessions' ? mutation.record_id.toLowerCase() : mutation.record_id,
  };
}
export function parseReceipt(value: unknown, request?: MutationRequest): MutationReceipt {
  fields(value, ['op_id', 'outcome', 'revision']);
  const revision = parseRevision(value.revision);
  check(
    uuid(value.op_id) &&
      (value.outcome === 'conflict' || value.outcome === 'deleted' || value.outcome === 'applied'),
  );
  if (value.outcome !== 'conflict') check(revision !== '0');
  if (request) {
    check(request.op_id.toLowerCase() === value.op_id.toLowerCase());
    if (value.outcome === 'applied')
      check(
        compareRevisions(revision, request.base_revision) > 0 &&
          (!request.deleted || request.base_revision !== '0'),
      );
  }
  return { op_id: value.op_id.toLowerCase(), outcome: value.outcome, revision };
}
export function parsePullRequest(value: unknown): PullRequest {
  fields(value, ['cursor', 'limit']);
  check(
    typeof value.limit === 'number' &&
      Number.isInteger(value.limit) &&
      value.limit >= 1 &&
      value.limit <= 200,
  );
  return { cursor: value.cursor === null ? null : parseRevision(value.cursor), limit: value.limit };
}
function parseRow(value: unknown): PullRecord {
  fields(value, ['scope', 'item_id', 'revision', 'changed_at', 'deleted_at', 'payload']);
  const deleted = value.deleted_at !== null;
  check(instant(value.changed_at) && (!deleted || value.deleted_at === value.changed_at));
  check(validRecord(value.scope, value.item_id, value.payload, deleted));
  const revision = parseRevision(value.revision);
  check(revision !== '0');
  return {
    scope: value.scope,
    record_id:
      value.scope === 'focus_sessions' ? String(value.item_id).toLowerCase() : value.item_id,
    revision,
    changed_at: value.changed_at,
    deleted_at: value.deleted_at,
    deleted,
    payload: value.payload,
  } as PullRecord;
}
// Decode S0 wire names only here. The cursor follows the last observed row, never a receipt.
export type QuarantinedRow = { scope: string; record_id: string; revision: Revision; raw: unknown };
export function parsePullResponse(
  value: unknown,
  request: PullRequest,
  quarantine?: QuarantinedRow[],
  snapshot = false,
): PullResponse {
  const { cursor, limit } = parsePullRequest(request);
  fields(value, ['head', 'floor', 'next', 'more', 'rows']);
  const head = parseRevision(value.head),
    floor = parseRevision(value.floor),
    next = parseRevision(value.next);
  check(compareRevisions(floor, head) <= 0);
  if (cursor !== null)
    check(
      (snapshot || compareRevisions(cursor, floor) >= 0) && compareRevisions(cursor, head) <= 0,
    );
  check(typeof value.more === 'boolean' && Array.isArray(value.rows) && value.rows.length <= limit);
  const records: PullRecord[] = [];
  const rows = Array.from(value.rows, (raw) => {
    try {
      const row = parseRow(raw);
      records.push(row);
      return row;
    } catch (error) {
      if (
        !quarantine ||
        !object(raw) ||
        !isScope(raw.scope) ||
        !id(raw.item_id) ||
        raw.deleted_at !== null ||
        !instant(raw.changed_at) ||
        !('payload' in raw)
      )
        throw error;
      const rejected = {
        scope: raw.scope,
        record_id: raw.scope === 'focus_sessions' ? raw.item_id.toLowerCase() : raw.item_id,
        revision: parseRevision(raw.revision),
        raw,
      };
      quarantine.push(rejected);
      return rejected;
    }
  });

  let previous = cursor ?? parseRevision('0');
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.scope + ':' + row.record_id;
    check(
      !seen.has(key) &&
        compareRevisions(row.revision, previous) > 0 &&
        compareRevisions(row.revision, head) <= 0,
    );
    seen.add(key);
    previous = row.revision;
  }
  check(next === (rows.length ? previous : head));
  check(value.more ? rows.length === limit && compareRevisions(next, head) < 0 : next === head);
  return { head, floor, next_cursor: next, has_more: value.more, records };
}
export function parseAckRequest(value: unknown): AckRequest {
  fields(value, ['device_id', 'cursor']);
  check(uuid(value.device_id));
  return { device_id: value.device_id.toLowerCase(), cursor: parseRevision(value.cursor) };
}
export function parseAckResponse(value: unknown, request: AckRequest): AckResponse {
  fields(value, ['ack_revision']);
  const ack_revision = parseRevision(value.ack_revision);
  check(ack_revision === parseAckRequest(request).cursor);
  return { ack_revision };
}

// Pure argument builders. No client, session, or network access.
export function applyArgs(request: MutationRequest) {
  const m = parseMutation(request);
  return {
    p_op_id: m.op_id,
    p_scope: m.scope,
    p_item_id: m.record_id,
    p_base_revision: m.base_revision,
    p_action: m.deleted ? ('delete' as const) : ('put' as const),
    p_payload: m.payload,
  };
}
export function pullArgs(request: PullRequest) {
  const { cursor, limit } = parsePullRequest(request);
  return { p_after: cursor, p_limit: limit };
}
export function ackArgs(request: AckRequest) {
  const { device_id, cursor } = parseAckRequest(request);
  return { p_device_id: device_id, p_cursor: cursor };
}
