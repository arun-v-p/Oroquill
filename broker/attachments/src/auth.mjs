import { Fault, origin, requireThat, uuid } from './config.mjs';

export function authClient(publishable, request = fetch) {
  return async (token) => {
    const response = await request(origin + '/auth/v1/user', {
      headers: { apikey: publishable, Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new Fault(503, 'AUTH_UNAVAILABLE');
    return response.json();
  };
}

// Decoded claims are untrusted until the pinned Auth server validates the same token.
export async function authenticate(header, getUser) {
  const match = typeof header === 'string' && /^Bearer ([\w-]+\.([\w-]+)\.[\w-]+)$/.exec(header);
  const denied = () => new Fault(401, 'AUTH_REQUIRED');
  if (!match || header.length > 8192) throw denied();
  let claims;
  try {
    claims = JSON.parse(Buffer.from(match[2], 'base64url').toString());
  } catch {
    throw denied();
  }
  if (
    !uuid(claims?.sub) ||
    claims.iss !== origin + '/auth/v1' ||
    claims.aud !== 'authenticated' ||
    claims.role !== 'authenticated' ||
    claims.is_anonymous !== false ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp * 1000 <= Date.now()
  )
    throw denied();
  const user = await getUser(match[1]);
  requireThat(
    user?.id === claims.sub &&
      user.is_anonymous === false &&
      user.role === 'authenticated' &&
      !user.deleted_at &&
      (!user.banned_until || Date.parse(user.banned_until) <= Date.now()) &&
      claims.exp * 1000 > Date.now(),
    401,
    'AUTH_REQUIRED',
  );
  return claims.sub;
}
