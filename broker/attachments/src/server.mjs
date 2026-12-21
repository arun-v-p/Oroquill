import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { configuration, Fault, host, port, quota, maxBytes, uuid, requireThat } from './config.mjs';
import { authClient, authenticate } from './auth.mjs';
import { database } from './database.mjs';
import { storageClient } from './storage.mjs';
import { reserve, upload, download, exact, validRevision } from './transfers.mjs';

async function json(req) {
  requireThat(
    req.headers['content-type'] === 'application/json' && !req.headers['content-encoding'],
  );
  let length = 0;
  const parts = [];
  for await (const chunk of req.iterator?.({ destroyOnReturn: false }) ?? req) {
    length += chunk.length;
    requireThat(length <= 4096, 413, 'REQUEST_TOO_LARGE');
    parts.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(parts)));
  } catch {
    throw new Fault(400, 'INVALID_REQUEST');
  }
}
export function handler({ getUser, pool, storage, forOwner = (owner) => database(pool, owner) }) {
  let busy = 0;
  return async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    busy++;
    try {
      const { method, url, headers } = req;
      requireThat(
        headers.host === host + ':' + port && headers.origin === undefined && method !== 'OPTIONS',
        403,
        'FORBIDDEN',
      );
      requireThat(busy <= 4, 429, 'RATE_LIMITED');
      if (method === 'GET' && url === '/v1/health') return send(200, { ok: true });
      const auth = () => authenticate(headers.authorization, getUser);
      const owner = await auth();
      const db = forOwner(owner);
      const ctx = {
        db,
        owner,
        storage,
        signal: controller.signal,
        reauth: async () => {
          controller.signal.throwIfAborted();
          requireThat((await auth()) === owner, 401, 'AUTH_REQUIRED');
        },
      };
      if (method === 'GET' && url === '/v1/usage') {
        const usage = await db.usage();
        const committedBytes = Number(usage.committed),
          reservedBytes = Number(usage.held);
        return send(200, {
          committedBytes,
          reservedBytes,
          availableBytes: quota - committedBytes - reservedBytes,
          accountLimitBytes: quota,
          fileLimitBytes: maxBytes,
        });
      }
      if (method === 'GET' && url === '/v1/attachments') {
        const rows = await db.catalog();
        return send(
          200,
          rows.map((r) => ({
            attachmentId: r.attachment_id,
            generationId: r.generation_id,
            revision: r.revision,
            deletedAt: r.deleted_at === null ? null : new Date(r.deleted_at).getTime(),
            displayName: r.display_name,
            kind: r.kind,
            sizeBytes: Number(r.size_bytes),
            sha256: r.sha256,
          })),
        );
      }
      if (method === 'POST' && url === '/v1/attachments/reservations') {
        const input = await json(req);
        await ctx.reauth();
        const { created, state } = await reserve(db, input);
        return send(created ? 201 : 200, state);
      }
      const match =
        /^\/v1\/attachments\/([a-f0-9-]+)\/(?:generations\/([a-f0-9-]+)(\/content)?|(content|delete|restore))$/.exec(
          url,
        );
      requireThat(match && uuid(match[1]), 404, 'ATTACHMENT_UNAVAILABLE');
      const [, file, gen, content, action] = match;
      if (gen) {
        requireThat(uuid(gen));
        if (method === 'GET' && !content) {
          const status = await db.status(file, gen);
          requireThat(status, 404, 'ATTACHMENT_UNAVAILABLE');
          return send(200, status);
        }
        if (method === 'PUT' && content)
          return send(200, await upload(ctx, file, gen, headers, req));
      }
      if (method === 'GET' && action === 'content') {
        const { bytes, row, mime } = await download(ctx, file);
        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Length': bytes.length,
          'Content-Disposition': 'attachment; filename="attachment.' + row.kind + '"',
          'X-Content-SHA256': row.sha256,
          'X-Revision': row.revision,
        });
        return res.end(bytes);
      }
      if (method === 'POST' && (action === 'delete' || action === 'restore')) {
        const body = await json(req);
        exact(body, ['generationId', 'baseRevision']);
        requireThat(uuid(body.generationId) && validRevision(body.baseRevision));
        await ctx.reauth();
        requireThat(await db.status(file, body.generationId), 404, 'ATTACHMENT_UNAVAILABLE');
        return send(200, await db.change(file, body.generationId, body.baseRevision, action));
      }
      throw new Fault(404, 'ATTACHMENT_UNAVAILABLE');
    } catch (error) {
      if (!res.headersSent && !req.complete) res.setHeader('Connection', 'close');
      if (!res.headersSent && !res.destroyed)
        send(error instanceof Fault ? error.status : 503, {
          code: error instanceof Fault ? error.message : 'TRANSFER_UNAVAILABLE',
        });
    } finally {
      busy--;
    }
  };
}
async function main() {
  const config = configuration(process.env);
  const { Pool } = createRequire(import.meta.url)('pg');
  const pool = new Pool(config.database);
  pool.on('error', () => console.error('Idle database connection failed'));
  const server = createServer(
    { requestTimeout: 90000, headersTimeout: 10000 },
    handler({
      pool,
      storage: storageClient(config.secret),
      getUser: authClient(config.publishable),
    }),
  );
  server.on('error', () => {
    process.exitCode = 1;
    console.error('Broker unavailable');
  });
  server.listen(port, host);
  for (const event of ['SIGTERM', 'SIGINT'])
    process.once(event, () => server.close(() => pool.end()));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error('Broker startup failed. Check staging configuration and dependencies.');
    process.exitCode = 1;
  });
