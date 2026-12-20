import assert from 'node:assert/strict';
const test = globalThis.test ?? (await import('node:test')).test;
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

import { createHash } from 'node:crypto';
import { measure, validate, reserve, upload, download } from '../src/transfers.mjs';
import { maxBytes } from '../src/config.mjs';
import { objectKey } from '../src/storage.mjs';
const file = other,
  gen = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const bytes = Buffer.from('study');
const hash = (b) => createHash('sha256').update(b).digest('hex');
const meta = {
  attachmentId: file,
  generationId: gen,
  baseRevision: '0',
  displayName: 'a.txt',
  kind: 'txt',
  sizeBytes: bytes.length,
  sha256: hash(bytes),
};
const headers = { 'content-type': 'text/plain' };
const receipt = { ...meta, revision: '1', deletedAt: null };
function fixture() {
  let stored = null;
  const events = [];
  const db = {
    status: async () => ({ ...meta, state: 'reserved' }),
    claim: async () => {
      events.push('claim');
      return 'lease';
    },
    startWrite: async () => events.push('start'),
    settleWrite: async () => events.push('settle'),
    finish: async (...args) => {
      assert.deepEqual(args, [file, gen, '0', bytes.length, hash(bytes), 'lease']);
      events.push('finish');
      return receipt;
    },
  };
  const storage = {
    read: async () => {
      events.push('read');
      return stored;
    },
    put: async (key, b) => {
      assert.equal(key, objectKey(owner, file, gen));
      events.push('put');
      stored = [b];
    },
  };
  return {
    ctx: { db, storage, owner, reauth: async () => events.push('auth') },
    events,
    db,
    storage,
  };
}
const run = (ctx) => upload(ctx, file, gen, headers, [bytes]);
test('T19 accepts exactly 15000000 streamed bytes', async () => {
  const b = Buffer.alloc(maxBytes, 65);
  assert.equal(
    (
      await measure([b.subarray(0, 17), b.subarray(17)], {
        ...meta,
        sizeBytes: maxBytes,
        sha256: hash(b),
      })
    ).bytes.length,
    maxBytes,
  );
});
test('T20 rejects one excess byte, including chunked bodies', async () => {
  assert.throws(() => validate({ ...meta, sizeBytes: maxBytes + 1 }), /FILE_TOO_LARGE/);
  await assert.rejects(
    measure([Buffer.alloc(maxBytes), Buffer.of(1)], { ...meta, sizeBytes: maxBytes }),
    /FILE_TOO_LARGE/,
  );
});
test('T21 rejects misleading lengths and truncation', async () => {
  const { ctx, events } = fixture();
  await assert.rejects(
    upload(ctx, file, gen, { ...headers, 'content-length': '4' }, [bytes]),
    /INTEGRITY/,
  );
  await assert.rejects(measure([bytes.subarray(1)], meta), /INTEGRITY/);
  assert.deepEqual(events, []);
});
test('T22 rejects wrong digest before Storage', async () => {
  const { ctx, events } = fixture();
  await assert.rejects(upload(ctx, file, gen, headers, [Buffer.from('wrong')]), /INTEGRITY/);
  assert.deepEqual(events, []);
});
test('T23 rejects disguised content and unsafe request fields', async () => {
  for (const kind of ['docx', 'pdf'])
    await assert.rejects(measure([bytes], { ...meta, kind }), /UNSUPPORTED/);
  for (const patch of [
    { kind: 'exe' },
    { owner },
    { displayName: '../a.txt' },
    { baseRevision: '01' },
    { sha256: 'bad' },
  ])
    assert.throws(() => validate({ ...meta, ...patch }));
});
test('T24 checks supported document markers and UTF-8', async () => {
  const b = Buffer.from('%PDF-1.7\n%%EOF');
  await measure([b], { ...meta, sizeBytes: b.length, sha256: hash(b), kind: 'pdf' });
  await measure([bytes], { ...meta, kind: 'md' });
  const bad = Buffer.of(255);
  await assert.rejects(measure([bad], { ...meta, sizeBytes: 1, sha256: hash(bad) }), /UNSUPPORTED/);
});
test('T25 recovers a committed receipt and rejects changed reservation replays', async () => {
  const { db, ctx, events } = fixture();
  db.status = async () => ({ ...meta, state: 'verified', receipt });
  assert.equal((await reserve(db, meta)).created, false);
  assert.equal(await run(ctx), receipt);
  assert.deepEqual(events, ['auth']);
  await assert.rejects(reserve(db, { ...meta, sizeBytes: 6 }), /GENERATION_CONFLICT/);
});
test('T26 verifies independent readback and reauthorizes before commit', async () => {
  const { ctx, events } = fixture();
  assert.equal(await run(ctx), receipt);
  assert.deepEqual(events, [
    'auth',
    'claim',
    'read',
    'start',
    'put',
    'settle',
    'read',
    'auth',
    'finish',
  ]);
});
test('T27 recovers an existing object without overwriting it', async () => {
  const { ctx, storage, events } = fixture();
  storage.read = async () => [bytes];
  await run(ctx);
  assert.ok(!events.includes('put'));
});
test('T28 never finalizes corrupt readback or ambiguous writes', async () => {
  const { ctx, storage, events } = fixture();
  storage.read = async () => [Buffer.from('wrong')];
  await assert.rejects(run(ctx), /INTEGRITY/);
  storage.read = async () => null;
  storage.put = async () => {
    throw Error('timeout');
  };
  await assert.rejects(run(ctx), /timeout/);
  assert.ok(!events.includes('settle') && !events.includes('finish'));
});
test('T29 rejects concurrent or stale writers', async () => {
  const { ctx, db, events } = fixture();
  db.claim = async () => {
    throw Error('busy');
  };
  await assert.rejects(run(ctx), /busy/);
  assert.deepEqual(events, ['auth']);
  db.claim = async () => 'old';
  db.startWrite = async () => {
    throw Error('stale');
  };
  await assert.rejects(run(ctx), /stale/);
  assert.ok(!events.includes('put'));
});
test('T30 refuses foreign and concurrently deleted downloads', async () => {
  const { ctx, db, storage } = fixture();
  const row = {
    attachment_id: file,
    generation_id: gen,
    revision: '1',
    sha256: meta.sha256,
    size_bytes: '5',
    kind: 'txt',
    download_path: objectKey(owner, file, gen),
  };
  db.catalog = async () => [row];
  storage.read = async () => [bytes];
  assert.deepEqual((await download(ctx, file)).bytes, bytes);
  await assert.rejects(download({ ...ctx, owner: other }, file), /UNAVAILABLE/);
  storage.read = async () => {
    db.catalog = async () => [];
    return [bytes];
  };
  await assert.rejects(download(ctx, file), /CONFLICT/);
});
