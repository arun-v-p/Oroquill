import assert from 'node:assert/strict';
const test = globalThis.test ?? (await import('node:test')).test;
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

import { configuration, project, origin, bucket } from '../src/config.mjs';
import { authenticate, authClient } from '../src/auth.mjs';
import { handler } from '../src/server.mjs';
const env = {
  B7_ENVIRONMENT: 'disposable-staging',
  B7_PROJECT_REF: project,
  B7_SUPABASE_URL: origin,
  B7_STORAGE_BUCKET: bucket,
  B7_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + 'x'.repeat(25),
  B7_SUPABASE_SECRET_KEY: 'sb_secret_' + 'y'.repeat(25),
  B7_DATABASE_URL: 'postgres://b7_runtime:synthetic@db.' + project + '.supabase.co:5432/postgres',
};
const reject = (changes) =>
  assert.throws(
    () => configuration({ ...env, ...changes }),
    /^Error: Invalid staging broker configuration$/,
  );
test('T01 requires an explicit staging environment', () =>
  reject({ B7_ENVIRONMENT: 'production' }));
test('T02 pins both project and bucket', () => {
  reject({ B7_PROJECT_REF: 'other' });
  reject({ B7_STORAGE_BUCKET: 'usrs-files' });
  reject({ B7_SUPABASE_URL: origin + '.invalid' });
});
test('T03 requires separate server and publishable keys', () => {
  reject({ B7_SUPABASE_SECRET_KEY: '' });
  reject({ B7_SUPABASE_PUBLISHABLE_KEY: env.B7_SUPABASE_SECRET_KEY });
});
test('T04 rejects admin credentials, wrong hosts and TLS overrides', () => {
  for (const url of [
    env.B7_DATABASE_URL.replace('b7_runtime', 'postgres'),
    env.B7_DATABASE_URL.replace(project, 'other'),
    env.B7_DATABASE_URL + '?sslmode=disable',
  ])
    reject({ B7_DATABASE_URL: url });
  assert.equal(configuration(env).database.ssl.rejectUnauthorized, true);
});
test('T05 binds only to the loopback endpoint', () => {
  reject({ B7_BIND_HOST: '0.0.0.0' });
  reject({ B7_PORT: '80' });
});
const user = { id: owner, role: 'authenticated', is_anonymous: false };
const bearer = (patch = {}) =>
  'Bearer a.' +
  Buffer.from(
    JSON.stringify({
      sub: owner,
      iss: origin + '/auth/v1',
      aud: 'authenticated',
      role: user.role,
      is_anonymous: false,
      exp: Math.floor(Date.now() / 1000) + 300,
      ...patch,
    }),
  ).toString('base64url') +
  '.x';
async function request(headers, db = {}) {
  const res = {
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    once() {},
    writeHead(status) {
      this.status = status;
    },
    end(body) {
      this.body = body;
    },
  };
  await handler({ getUser: async () => user, forOwner: () => db })(
    {
      headers: { host: '127.0.0.1:8787', authorization: bearer(), ...headers },
      method: 'GET',
      url: '/v1/usage',
    },
    res,
  );
  return res;
}
test('T06 denies browser origins and foreign hosts without CORS', async () => {
  for (const headers of [{ host: 'bad.invalid' }, { origin: 'https://bad.invalid' }]) {
    const res = await request(headers);
    assert.equal(res.status, 403);
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  }
});
test('T07 verifies a session through only the pinned Auth endpoint', async () => {
  const verify = authClient('public', async (url, options) => {
    assert.equal(url, origin + '/auth/v1/user');
    assert.equal(options.headers.apikey, 'public');
    assert.equal(options.redirect, 'error');
    return { ok: true, json: async () => user };
  });
  assert.equal(await authenticate(bearer(), verify), owner);
});
test('T08 rejects malformed and expired tokens before remote validation', async () => {
  for (const h of ['', undefined, 'Bearer garbage', bearer({ exp: 1 })])
    await assert.rejects(authenticate(h, assert.fail), /AUTH_REQUIRED/);
});
test('T09 rejects wrong issuers, audiences and privileged claims', async () => {
  for (const p of [{ iss: 'elsewhere' }, { aud: 'other' }, { role: 'service_role' }])
    await assert.rejects(authenticate(bearer(p), assert.fail), /AUTH_REQUIRED/);
});
test('T10 rejects anonymous or disabled users', async () => {
  for (const p of [{ is_anonymous: true }, { banned_until: '2099-01-01' }])
    await assert.rejects(
      authenticate(bearer(), async () => ({ ...user, ...p })),
      /AUTH_REQUIRED/,
    );
});
test('T11 derives ownership only from the matching verified user', async () => {
  await assert.rejects(
    authenticate(bearer(), async () => ({ ...user, id: other })),
    /AUTH_REQUIRED/,
  );
});
test('T12 maps disabled accounts and suppresses privileged errors', async () => {
  const { database } = await import('../src/database.mjs');
  const res = await request(
    {},
    database(
      {
        connect: async () => {
          throw Object.assign(Error('private'), { code: '42501' });
        },
      },
      owner,
    ),
  );
  assert.equal(res.status, 403);
  assert.equal(res.body, '{"code":"ATTACHMENT_ACCESS_DISABLED"}');
  assert.equal(
    (
      await request(
        {},
        {
          usage: async () => {
            throw Error('private');
          },
        },
      )
    ).body,
    '{"code":"TRANSFER_UNAVAILABLE"}',
  );
});
