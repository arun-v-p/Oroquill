import {
  ackArgs,
  applyArgs,
  parseAckResponse,
  parsePullResponse,
  parseReceipt,
  pullArgs,
  type AckRequest,
  type MutationRequest,
  type QuarantinedRow,
  type PullRequest,
} from './protocolTypes';
import type { RetryReason } from './syncJournal';
import { object } from './protocolPayloads';

type RpcName = 'f18_apply_v1' | 'f18_pull_v1' | 'f18_ack_v1';
export type RpcCaller = (
  name: RpcName,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown; status?: number; retryAfter?: string }>;

export class SyncTransportError extends Error {
  constructor(
    readonly rpc: RpcName,
    readonly code?: string,
    readonly reason: RetryReason = 'network',
  ) {
    super(`RPC failed for ${rpc}`);
    this.name = 'SyncTransportError';
  }
}

export class SyncValidationError extends Error {
  constructor(
    readonly rpc: RpcName,
    readonly phase: 'request' | 'response',
  ) {
    super(`Invalid ${phase} for ${rpc}`);
    this.name = 'SyncValidationError';
  }
}

function transportFailure(name: RpcName, error: unknown, status?: number, hint?: string) {
  const detail = object(error) ? error : {};
  const code =
    typeof detail.code === 'string' && /^(?:[A-Z0-9]{5}|PGRST[0-9]{3})$/.test(detail.code)
      ? detail.code
      : undefined;
  const http = status ?? detail.status;
  const raw = hint ?? detail.retryAfter;
  const retryAfter =
    typeof raw === 'string' &&
    (/^\d{1,10}$/.test(raw) ||
      /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d\d:\d\d:\d\d GMT$/.test(raw))
      ? raw
      : undefined;
  const reason: RetryReason =
    typeof http === 'number' && Number.isInteger(http) && http >= 400 && http <= 599
      ? { status: http, retryAfter }
      : code === '42501'
        ? 'permission'
        : code === 'PGRST301'
          ? 'expired_auth'
          : code?.startsWith('22')
            ? 'validation'
            : 'network';
  return new SyncTransportError(name, code, reason);
}
export function retryReason(error: unknown): RetryReason {
  if (!navigator.onLine) return 'offline';
  return error instanceof SyncTransportError
    ? error.reason
    : error instanceof SyncValidationError
      ? 'validation'
      : 'network';
}
async function call<Request extends object, Response>(
  rpc: RpcCaller,
  name: RpcName,
  request: Request,
  encode: (request: Request) => Record<string, unknown>,
  decode: (data: unknown, request: Request) => Response,
): Promise<Response> {
  let args: Record<string, unknown>;
  try {
    args = encode(request);
  } catch {
    throw new SyncValidationError(name, 'request');
  }

  // Capture correlation fields before awaiting an injected caller.
  const sent = { ...request };
  let result;
  try {
    result = await rpc(name, args);
  } catch (error) {
    throw transportFailure(name, error);
  }
  if (!object(result) || !('error' in result) || !('data' in result))
    throw new SyncValidationError(name, 'response');
  if (result.error !== null) {
    throw transportFailure(name, result.error, result.status, result.retryAfter);
  }
  try {
    return decode(result.data, sent);
  } catch {
    throw new SyncValidationError(name, 'response');
  }
}

export function applyMutation(rpc: RpcCaller, request: MutationRequest) {
  return call(rpc, 'f18_apply_v1', request, applyArgs, parseReceipt);
}

export async function pullReplicaPage(rpc: RpcCaller, request: PullRequest, snapshot: boolean) {
  const quarantine: QuarantinedRow[] = [];
  const page = await call(
    rpc,
    'f18_pull_v1',
    request,
    (r) => {
      const args = pullArgs(r);
      return snapshot && args.p_after !== null
        ? { ...args, p_after: 'snapshot:' + args.p_after }
        : args;
    },
    (value, sent) => parsePullResponse(value, sent, quarantine, snapshot),
  );
  return { ...page, quarantine };
}
export function pullChanges(rpc: RpcCaller, request: PullRequest) {
  return call(rpc, 'f18_pull_v1', request, pullArgs, parsePullResponse);
}

// S1d stores the high-water mark. Each response confirms exactly the submitted prefix.
export function acknowledgeCursor(rpc: RpcCaller, request: AckRequest) {
  return call(rpc, 'f18_ack_v1', request, ackArgs, parseAckResponse);
}
