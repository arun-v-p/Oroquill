import assert from 'node:assert/strict';
const test = globalThis.test ?? (await import('node:test')).test;
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

import { transaction, database } from '../src/database.mjs';
function fake(fail = '', bad = false) {
  const seen = [],
    released = [];
  let identity = null;
  const client = {
    release: (discard) => released.push(discard),
    async query(q, params) {
      seen.push(q);
      if (q === fail) throw Error('private');
      if (q === 'BEGIN') assert.equal(identity, null);
      if (q === 'ROLLBACK' || q === 'COMMIT') identity = null;
      if (q.includes('set_config')) {
        assert.match(q, /\$1,true/);
        identity = params[0];
        return { rows: [{ role: 'b7_broker', actor: bad ? 'wrong' : identity }] };
      }
      return { rows: [{ value: identity }] };
    },
  };
  return { seen, released, client, connect: async () => client };
}
test('T13 pins all commands to the same checked-out client', async () => {
  const pool = fake();
  await transaction(pool, owner, async (c) => assert.equal(c, pool.client));
  assert.deepEqual(pool.seen.slice(0, 2), ['BEGIN', 'SET LOCAL ROLE b7_broker']);
  assert.equal(pool.seen.at(-1), 'COMMIT');
  assert.deepEqual(pool.released, [false]);
});
test('T14 rolls back a failed operation', async () => {
  const pool = fake();
  await assert.rejects(
    transaction(pool, owner, () => {
      throw Error();
    }),
  );
  assert.equal(pool.seen.at(-1), 'ROLLBACK');
});
test('T15 discards clients after rollback failure', async () => {
  const pool = fake('ROLLBACK');
  await assert.rejects(
    transaction(pool, owner, () => {
      throw Error();
    }),
  );
  assert.deepEqual(pool.released, [true]);
});
test('T16 rejects binding mismatch before broker calls', async () => {
  const pool = fake('', true);
  await assert.rejects(transaction(pool, owner, assert.fail), /binding/);
  assert.deepEqual(pool.released, [true]);
});
test('T17 isolates alternating subjects across pooled transactions', async () => {
  const pool = fake();
  for (const id of [owner, other, owner])
    assert.equal(await database(pool, id).status(owner, other), id);
  assert.ok(pool.seen.every((q) => !q.includes(owner) && !q.includes(other)));
});
test('T18 rejects invalid identities before checkout and sanitizes commit failure', async () => {
  const pool = fake('COMMIT');
  await assert.rejects(transaction(pool, 'bad', assert.fail));
  assert.equal(pool.seen.length, 0);
  await assert.rejects(database(pool, owner).usage(), /DATABASE_UNAVAILABLE/);
  assert.equal(pool.seen.at(-1), 'ROLLBACK');
});
