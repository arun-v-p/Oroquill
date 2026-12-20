// Opt-in, persistent disposable fixtures. Never imported by unit tests.
import { randomUUID, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { host, port, project, maxBytes, quota, origin, uuid } from '../src/config.mjs';

async function acceptance(env) {
  if (
    env.B7_ACCEPTANCE !== 'create-disposable-fixtures' ||
    env.B7_ENVIRONMENT !== 'disposable-staging' ||
    env.B7_PROJECT_REF !== project
  )
    throw Error();
  const a = env.B7_TOKEN_A,
    b = env.B7_TOKEN_B;
  function subject(token) {
    const c = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    if (c.iss !== origin + '/auth/v1' || !uuid(c.sub) || c.is_anonymous !== false) throw Error();
    return c.sub;
  }
  if (subject(a) === subject(b)) throw Error();
  async function call(token, path, body) {
    const raw = Buffer.isBuffer(body);
    const headers = { Authorization: 'Bearer ' + token };
    if (body) headers['Content-Type'] = raw ? 'text/plain' : 'application/json';
    const response = await fetch('http://' + host + ':' + port + '/v1/' + path, {
      method: !body ? 'GET' : raw ? 'PUT' : 'POST',
      headers,
      body: raw ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
      redirect: 'error',
    });
    const data =
      response.ok && response.headers.get('content-type') === 'text/plain'
        ? Buffer.from(await response.arrayBuffer())
        : await response.json();
    return { status: response.status, data };
  }
  async function expect(code, ...args) {
    const { status, data } = await call(...args);
    assert.equal(status, code);
    return data;
  }
  const reserve = 'attachments/reservations';
  for (const token of [a, b]) {
    assert.equal((await expect(200, token, 'usage')).availableBytes, quota);
    assert.equal((await expect(200, token, 'attachments')).length, 0);
  }
  const bytes = Buffer.alloc(maxBytes, 97);
  const digest = createHash('sha256').update(bytes).digest('hex');
  function fixture() {
    const attachmentId = randomUUID(),
      generationId = randomUUID();
    console.info('Fixture', attachmentId, generationId);
    return {
      attachmentId,
      generationId,
      baseRevision: '0',
      displayName: 'probe.txt',
      kind: 'txt',
      sizeBytes: maxBytes,
      sha256: digest,
    };
  }
  const input = fixture(),
    file = 'attachments/' + input.attachmentId;
  const generation = file + '/generations/' + input.generationId,
    put = generation + '/content';
  await expect(413, a, reserve, { ...input, sizeBytes: maxBytes + 1 });
  await expect(201, a, reserve, input);
  await expect(404, b, generation);
  await expect(413, a, put, Buffer.alloc(maxBytes + 1));
  await expect(422, a, put, Buffer.alloc(maxBytes, 98));
  const receipt = await expect(200, a, put, bytes);
  assert.equal(receipt.sha256, digest);
  assert.deepEqual((await expect(200, a, generation)).receipt, receipt);
  assert.deepEqual(await expect(200, a, put, bytes), receipt);
  await expect(404, b, file + '/content');
  assert.ok(bytes.equals(await expect(200, a, file + '/content')));
  const change = { generationId: input.generationId, baseRevision: receipt.revision };
  await expect(404, b, file + '/delete', change);
  const deleted = await expect(200, a, file + '/delete', change);
  await expect(404, a, file + '/content');
  const restored = await expect(200, a, file + '/restore', {
    ...change,
    baseRevision: deleted.revision,
  });
  assert.ok(bytes.equals(await expect(200, a, file + '/content')));
  await expect(200, a, file + '/delete', { ...change, baseRevision: restored.revision });
  for (let i = 0; i < 4; i++) await expect(201, a, reserve, fixture());
  const race = await Promise.all([call(a, reserve, fixture()), call(a, reserve, fixture())]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  assert.equal(race.find((r) => r.status === 409).data.code, 'ACCOUNT_QUOTA_EXCEEDED');
  assert.equal((await expect(200, a, 'usage')).availableBytes, quota - 6 * maxBytes);
  assert.equal((await expect(200, b, 'usage')).availableBytes, quota);
  console.info(
    'Broker probes passed. Retained fixtures require separate physical cleanup verification.',
  );
}
acceptance(process.env).catch(() => {
  process.exitCode = 1;
  console.error('Acceptance refused or failed. Review fixture IDs and held quota before retrying.');
});
