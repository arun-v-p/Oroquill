import {
  ackArgs,
  applyArgs,
  parseAckResponse,
  parsePullResponse,
  parseReceipt,
  pullArgs,
  type AckRequest,
  type MutationRequest,
  type PullRequest,
} from './protocolTypes';
import { object } from './protocolPayloads';

type RpcName = 'f18_apply_v1' | 'f18_pull_v1' | 'f18_ack_v1';
export type RpcCaller = (
  name: RpcName,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

export class SyncTransportError extends Error {
  constructor(
    readonly rpc: RpcName,
    readonly code?: string,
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
  } catch {
    throw new SyncTransportError(name);
  }
  if (!object(result) || !('error' in result) || !('data' in result))
    throw new SyncValidationError(name, 'response');
  if (result.error !== null) {
    const code = object(result.error) ? result.error.code : undefined;
    throw new SyncTransportError(name, typeof code === 'string' ? code : undefined);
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

export function pullChanges(rpc: RpcCaller, request: PullRequest) {
  return call(rpc, 'f18_pull_v1', request, pullArgs, parsePullResponse);
}

// S1d stores the high-water mark. Each response confirms exactly the submitted prefix.
export function acknowledgeCursor(rpc: RpcCaller, request: AckRequest) {
  return call(rpc, 'f18_ack_v1', request, ackArgs, parseAckResponse);
}
