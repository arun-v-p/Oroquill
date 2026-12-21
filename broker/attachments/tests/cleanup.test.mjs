import assert from 'node:assert/strict';
const test = globalThis.test ?? (await import('node:test')).test;
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

import { cleanup } from '../src/cleanup.mjs';
import { objectKey, storageClient } from '../src/storage.mjs';
const file = other,
  gen = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const key = objectKey(owner, file, gen);
function fixture() {
  const events = [];
  let exists = true;
  const storage = {
    read: async () => {
      events.push('read');
      return exists ? { cancel: async () => {} } : null;
    },
    remove: async () => {
      events.push('remove');
      exists = false;
    },
  };
  const db = {
    freeze: async () => {
      events.push('freeze');
      return key;
    },
    removed: async () => events.push('release'),
  };
  return { ctx: { owner, storage, db }, events, db, storage };
}
test('T31 releases quota only after a committed freeze and confirmed absence', async () => {
  const { ctx, events } = fixture();
  await cleanup(ctx, file, gen);
  assert.deepEqual(events, ['freeze', 'read', 'remove', 'read', 'release']);
});
test('T32 rejects active claims and foreign paths', async () => {
  const { ctx, db, events } = fixture();
  db.freeze = async () => {
    throw Error('busy');
  };
  await assert.rejects(cleanup(ctx, file, gen), /busy/);
  db.freeze = async () => objectKey(other, file, gen);
  await assert.rejects(cleanup(ctx, file, gen), /CONFLICT/);
  assert.deepEqual(events, []);
});
test('T33 retains quota when physical removal fails', async () => {
  const { ctx, storage, events } = fixture();
  storage.remove = async () => {
    throw Error('timeout');
  };
  await assert.rejects(cleanup(ctx, file, gen), /timeout/);
  assert.ok(!events.includes('release'));
});
test('T34 retains quota if a supposedly deleted object is still present', async () => {
  const { ctx, storage, events } = fixture();
  storage.remove = async () => {};
  await assert.rejects(cleanup(ctx, file, gen), /UNCONFIRMED/);
  assert.ok(!events.includes('release'));
});
test('T35 retries a failed database confirmation without another physical deletion', async () => {
  const { ctx, db, events } = fixture();
  const confirm = db.removed;
  db.removed = async () => {
    throw Error('commit');
  };
  await assert.rejects(cleanup(ctx, file, gen));
  db.removed = confirm;
  await cleanup(ctx, file, gen);
  assert.equal(events.filter((e) => e === 'remove').length, 1);
  assert.equal(events.at(-1), 'release');
});
test('T36 only an explicit object absence counts, never auth or bucket errors', async () => {
  const missing = { code: 'NoSuchKey', message: 'Object not found' };
  const read = (status, body) =>
    storageClient('fake', async () => ({ status, json: async () => body })).read(key);
  for (const status of [400, 404]) {
    assert.equal(await read(status, missing), null);
    assert.equal(await read(status, { code: 'NoSuchKey' }), null);
    for (const body of [
      null,
      { message: 'Object not found' },
      { code: 'NoSuchBucket' },
      { code: 'AccessDenied' },
      { code: 'NoSuchKey', message: 'Bucket not found' },
    ]) {
      await assert.rejects(read(status, body), /STORAGE_UNAVAILABLE/);
    }
  }
  for (const [status, body] of [
    [403, { code: 'AccessDenied' }],
    [503, { code: 'Timeout' }],
    [401, missing],
    [403, missing],
    [500, missing],
  ]) {
    await assert.rejects(read(status, body), /STORAGE_UNAVAILABLE/);
  }
  const storage = storageClient('fake', async () => ({
    status: 400,
    json: async () => JSON.parse('invalid'),
  }));
  await assert.rejects(storage.read(key), /STORAGE_UNAVAILABLE/);
  await assert.rejects(storage.read('../bad'));
});
