import { bucket, origin, uuid, requireThat, Fault } from './config.mjs';

export function objectKey(owner, file, generation) {
  requireThat([owner, file, generation].every(uuid) && file !== generation);
  return [owner, file, generation].join('/');
}

export function storageClient(secret, request = fetch) {
  const base = origin + '/storage/v1/object/';
  async function send(path, method = 'GET', body, headers = {}, signal) {
    return request(base + path, {
      method,
      body,
      headers: { apikey: secret, ...headers },
      redirect: 'error',
      cache: 'no-store',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(60000)])
        : AbortSignal.timeout(60000),
    });
  }
  function validate(key) {
    const parts = key.split('/');
    requireThat(parts.length === 3 && objectKey(...parts) === key);
  }
  const unavailable = () => new Fault(503, 'STORAGE_UNAVAILABLE');
  return {
    async read(key, signal) {
      validate(key);
      const response = await send(
        'authenticated/' + bucket + '/' + key,
        'GET',
        undefined,
        {},
        signal,
      );
      if (response.status === 400 || response.status === 404) {
        // Absence can release quota. Never infer it from a status or message alone.
        const error = await response.json().catch(() => null);
        if (
          error?.code === 'NoSuchKey' &&
          (error.message === undefined || error.message === 'Object not found')
        )
          return null;
      }
      if (response.status !== 200 || !response.body) throw unavailable();
      return response.body;
    },
    async put(key, bytes, mime, signal) {
      validate(key);
      const response = await send(
        bucket + '/' + key,
        'POST',
        bytes,
        { 'content-type': mime, 'x-upsert': 'false', 'cache-control': 'no-store' },
        signal,
      );
      if (!response.ok) throw unavailable();
      await response.body?.cancel();
    },
    async remove(key) {
      validate(key);
      const response = await send(bucket, 'DELETE', JSON.stringify({ prefixes: [key] }), {
        'content-type': 'application/json',
      });
      if (!response.ok) throw unavailable();
      await response.body?.cancel();
    },
  };
}
