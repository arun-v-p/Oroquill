import type { StudyMaterialFile } from '../../types';

export const MAX_UPLOAD_BYTES = 15_000_000;
export const MAX_ACCOUNT_BYTES = 100_000_000;
export const MAX_LOCAL_BYTES = 50 * 1024 * 1024;
export const LEASE_MS = 60_000;

export function fitsQuota(size: number, used: number, reserved: number) {
  return (
    [size, used, reserved].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    size <= MAX_UPLOAD_BYTES &&
    size + used + reserved <= MAX_ACCOUNT_BYTES
  );
}

// Local identifiers can come from older archives. Only server-facing IDs enter paths.
export type AttachmentSource = {
  localFileId: StudyMaterialFile['id'];
  blobId: StudyMaterialFile['blobId'];
  attachmentId: string;
  generationId: string;
  sha256: string;
  sizeBytes: number;
};
export type Intent = 'upload' | 'delete' | 'restore';
export type Lease = { token: string; until: number };
export type Attachment = AttachmentSource & {
  revision: string;
  deletedAt: number | null;
  retired: string[];
} & (
    | { state: 'synced' | 'tombstoned'; intent: null; lease: null }
    | { state: 'queued' | 'failed'; intent: Intent; lease: null }
    | { state: 'transferring' | 'verifying'; intent: Intent; lease: Lease }
  );

export function uuid(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
}
export function objectPath(profile: string, attachmentId: string, generationId: string) {
  if (![profile, attachmentId, generationId].every(uuid))
    throw new Error('Invalid attachment path');
  return [profile, attachmentId, generationId].join('/');
}
export function revision(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^(0|[1-9][0-9]{0,18})$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}
export function validSource(a: AttachmentSource) {
  return (
    [a.localFileId, a.blobId].every(
      (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 200,
    ) &&
    uuid(a.attachmentId) &&
    uuid(a.generationId) &&
    typeof a.sha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(a.sha256) &&
    fitsQuota(a.sizeBytes, 0, 0)
  );
}
