import { X509Certificate } from 'node:crypto';
export const project = 'eapalexyelnxehpdseqz';
export const origin = 'https://' + project + '.supabase.co';
export const bucket = 'studydesk-private-attachments';
export const host = '127.0.0.1',
  port = 8787;
export const maxBytes = 15_000_000,
  quota = 100_000_000;
export const uuid = (v) =>
  typeof v === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
export class Fault extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}
export function requireThat(ok, status = 400, code = 'INVALID_REQUEST') {
  if (!ok) throw new Fault(status, code);
}
export function configuration(env) {
  try {
    const url = new URL(env.B7_DATABASE_URL);
    const direct =
      url.hostname === 'db.' + project + '.supabase.co' && url.username === 'b7_runtime';
    const pooled =
      /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname) &&
      url.username === 'b7_runtime.' + project;
    if (
      env.B7_ENVIRONMENT !== 'disposable-staging' ||
      env.B7_PROJECT_REF !== project ||
      env.B7_SUPABASE_URL !== origin ||
      env.B7_STORAGE_BUCKET !== bucket ||
      (env.B7_BIND_HOST ?? host) !== host ||
      (env.B7_PORT ?? String(port)) !== String(port) ||
      !/^sb_publishable_[\w-]{20,}$/.test(env.B7_SUPABASE_PUBLISHABLE_KEY) ||
      !/^sb_secret_[\w-]{20,}$/.test(env.B7_SUPABASE_SECRET_KEY) ||
      !['postgresql:', 'postgres:'].includes(url.protocol) ||
      (!direct && !pooled) ||
      url.port !== '5432' ||
      url.pathname !== '/postgres' ||
      url.search ||
      url.hash ||
      !decodeURIComponent(url.password).trim()
    )
      throw Error();
    const ca = env.B7_DATABASE_CA?.replaceAll('\\n', '\n');
    if (ca && !new X509Certificate(ca).ca) throw Error();
    // Never pass a URL with driver-controlled SSL overrides to pg.
    return {
      publishable: env.B7_SUPABASE_PUBLISHABLE_KEY,
      secret: env.B7_SUPABASE_SECRET_KEY,
      database: {
        host: url.hostname,
        port: 5432,
        user: url.username,
        password: decodeURIComponent(url.password),
        database: 'postgres',
        ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
        max: 4,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 20000,
        options: '-c statement_timeout=10000 -c lock_timeout=4000',
      },
    };
  } catch {
    throw new Error('Invalid staging broker configuration');
  }
}
