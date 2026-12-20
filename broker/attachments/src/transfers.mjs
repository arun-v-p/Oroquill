import { createHash } from 'node:crypto';
import { maxBytes, uuid, requireThat, Fault } from './config.mjs';
import { objectKey } from './storage.mjs';

const types = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const fields = [
  'attachmentId',
  'generationId',
  'baseRevision',
  'displayName',
  'kind',
  'sizeBytes',
  'sha256',
];
export function exact(input, names) {
  requireThat(
    input &&
      typeof input === 'object' &&
      !Array.isArray(input) &&
      Object.keys(input).length === names.length &&
      names.every((n) => Object.hasOwn(input, n)),
  );
}
export function validRevision(n) {
  return (
    typeof n === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(n) && BigInt(n) < 9223372036854775807n
  );
}
export function validate(input) {
  exact(input, fields);
  const { attachmentId, generationId, baseRevision, displayName, kind, sizeBytes, sha256 } = input;
  requireThat(
    uuid(attachmentId) &&
      uuid(generationId) &&
      attachmentId !== generationId &&
      validRevision(baseRevision),
  );
  requireThat(typeof kind === 'string' && Object.hasOwn(types, kind), 415, 'UNSUPPORTED_FILE_TYPE');
  requireThat(
    typeof displayName === 'string' &&
      displayName.trim() === displayName &&
      displayName.length <= 255 &&
      displayName.length > kind.length + 1 &&
      !/[\\/\p{Cc}\p{Cs}]/u.test(displayName) &&
      displayName.toLowerCase().endsWith('.' + kind),
  );
  requireThat(
    typeof sha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(sha256) &&
      Number.isSafeInteger(sizeBytes) &&
      sizeBytes >= 0,
  );
  requireThat(sizeBytes <= maxBytes, 413, 'FILE_TOO_LARGE');
}
function checkContent(bytes, kind) {
  let valid = false;
  if (kind === 'pdf')
    valid = bytes.subarray(0, 5).toString() === '%PDF-' && bytes.subarray(-1024).includes('%%EOF');
  else if (kind === 'docx') {
    // Inspect the bounded central directory only. Never inflate untrusted documents.
    const end = bytes.lastIndexOf(Buffer.from([80, 75, 5, 6]));
    if (end >= 0 && end + 22 <= bytes.length && bytes.readUInt32LE(0) === 0x04034b50) {
      let offset = bytes.readUInt32LE(end + 16);
      const names = new Set();
      const count = bytes.readUInt16LE(end + 10);
      for (let i = 0; i < count && i < 4096 && offset + 46 <= end; i++) {
        if (bytes.readUInt32LE(offset) !== 0x02014b50) break;
        const len = bytes.readUInt16LE(offset + 28);
        names.add(bytes.toString('utf8', offset + 46, offset + 46 + len));
        offset += 46 + len + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
      }
      valid =
        offset === end &&
        names.size === count &&
        names.has('word/document.xml') &&
        names.has('[Content_Types].xml');
    }
  } else {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      valid = !bytes.includes(0);
    } catch {
      valid = false;
    }
  }
  requireThat(valid, 415, 'UNSUPPORTED_FILE_TYPE');
}

export async function measure(stream, meta, signal) {
  const { sizeBytes, sha256, kind } = meta;
  requireThat(
    Number.isSafeInteger(sizeBytes) && sizeBytes >= 0 && sizeBytes <= maxBytes,
    413,
    'FILE_TOO_LARGE',
  );
  const hash = createHash('sha256'),
    bytes = Buffer.alloc(sizeBytes);
  let n = 0;
  for await (const chunk of stream.iterator?.({ destroyOnReturn: false }) ?? stream) {
    signal?.throwIfAborted();
    requireThat(Buffer.isBuffer(chunk) || chunk instanceof Uint8Array);
    requireThat(n + chunk.byteLength <= sizeBytes, 413, 'FILE_TOO_LARGE');
    bytes.set(chunk, n);
    hash.update(chunk);
    n += chunk.byteLength;
  }
  signal?.throwIfAborted();
  const digest = hash.digest('hex');
  requireThat(n === sizeBytes && digest === sha256, 422, 'INTEGRITY_MISMATCH');
  checkContent(bytes, kind);
  return { bytes, digest };
}

export async function reserve(db, input) {
  validate(input);
  const args = fields.map((k) => input[k]);
  let state = await db.status(input.attachmentId, input.generationId);
  const created = !state;
  if (!state) {
    await db.reserve(...args);
    state = await db.status(input.attachmentId, input.generationId);
  }
  requireThat(state && fields.every((k) => input[k] === state[k]), 409, 'GENERATION_CONFLICT');
  requireThat(state.state === 'reserved' || state.state === 'verified', 410, 'RESERVATION_EXPIRED');
  return { created, state };
}
export async function upload(ctx, file, generation, headers, stream) {
  const { db, storage, owner, reauth, signal } = ctx;
  const key = objectKey(owner, file, generation);
  const meta = await db.status(file, generation);
  requireThat(meta, 404, 'ATTACHMENT_UNAVAILABLE');
  requireThat(meta.state === 'reserved' || meta.state === 'verified', 410, 'RESERVATION_EXPIRED');
  const mime = types[meta.kind];
  requireThat(
    mime && headers['content-type'] === mime && !headers['content-encoding'],
    415,
    'UNSUPPORTED_FILE_TYPE',
  );
  const length = headers['content-length'];
  if (length !== undefined) {
    requireThat(Number(length) <= maxBytes, 413, 'FILE_TOO_LARGE');
    requireThat(length === String(meta.sizeBytes), 422, 'INTEGRITY_MISMATCH');
  }
  const { bytes } = await measure(stream, meta, signal);
  await reauth();
  if (meta.receipt) return meta.receipt;
  const token = await db.claim(generation);
  const timeout = new AbortController();
  const active = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
  let renewing = false;
  const timer = setInterval(async () => {
    if (renewing) return;
    renewing = true;
    try {
      await db.renew(generation, token);
    } catch {
      timeout.abort();
    } finally {
      renewing = false;
    }
  }, 20000);
  try {
    let remote = await storage.read(key, active);
    if (remote === null) {
      active.throwIfAborted();
      await db.startWrite(generation, token);
      // A transport error can mean the write is still running. Keep the fence on
      // ambiguous failure. Only an acknowledged write can clear it automatically.
      await storage.put(key, bytes, mime, active);
      await db.settleWrite(generation, token);
      remote = await storage.read(key, active);
    }
    if (!remote) throw new Fault(503, 'STORAGE_UNAVAILABLE');
    const checked = await measure(remote, meta, active);
    await reauth();
    active.throwIfAborted();
    return await db.finish(
      file,
      generation,
      meta.baseRevision,
      checked.bytes.length,
      checked.digest,
      token,
    );
  } finally {
    clearInterval(timer);
  }
}
export async function download(ctx, file) {
  const { owner, db, storage, signal } = ctx;
  const row = (await db.catalog()).find((r) => r.attachment_id === file);
  requireThat(
    row?.download_path && row.download_path === objectKey(owner, file, row.generation_id),
    404,
    'ATTACHMENT_UNAVAILABLE',
  );
  const remote = await storage.read(row.download_path, signal);
  requireThat(remote, 503, 'STORAGE_UNAVAILABLE');
  const { bytes } = await measure(
    remote,
    { sizeBytes: Number(row.size_bytes), kind: row.kind, sha256: row.sha256 },
    signal,
  );
  await ctx.reauth();
  requireThat(
    (await db.catalog()).some(
      (r) =>
        r.attachment_id === file &&
        r.download_path === row.download_path &&
        r.revision === row.revision,
    ),
    409,
    'REVISION_CONFLICT',
  );
  return { bytes, row, mime: types[row.kind] };
}
