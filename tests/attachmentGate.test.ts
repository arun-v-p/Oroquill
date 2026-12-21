import { beforeEach, afterEach, vi, it, expect } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { setActiveStorageProfile, suspendPersistence } from '../src/lib/safeStorage';
import { attachmentTarget, setConsent, enabled } from '../src/features/attachments/attachmentGate';

import { MAX_MATERIAL_SIZE_BYTES } from '../src/store/materials';
import {
  MAX_UPLOAD_BYTES,
  MAX_ACCOUNT_BYTES,
  MAX_LOCAL_BYTES,
  fitsQuota,
  objectPath,
} from '../src/features/attachments/attachmentTypes';

const profile = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const other = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const project = 'abcdefghijklmnopqrst';
function session(id = profile) {
  return {
    access_token: 'test',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id, is_anonymous: false },
  } as Session;
}
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  vi.stubEnv('MODE', 'staging');
  vi.stubEnv('VITE_ENABLE_ATTACHMENT_SYNC', 'true');
  vi.stubEnv('VITE_ATTACHMENT_STAGING_REF', project);
  vi.stubEnv('VITE_SUPABASE_URL', 'https://' + project + '.supabase.co');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_' + project);
  setActiveStorageProfile(profile);
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setActiveStorageProfile(null);
});

it('uses decimal cloud limits without shrinking the local material limit', () => {
  expect([MAX_UPLOAD_BYTES, MAX_ACCOUNT_BYTES, MAX_LOCAL_BYTES]).toEqual([
    15000000, 100000000, 52428800,
  ]);
  expect(MAX_LOCAL_BYTES).toBe(MAX_MATERIAL_SIZE_BYTES);
  expect(fitsQuota(15000000, 80000000, 5000000)).toBe(true);
  expect(fitsQuota(15000001, 0, 0)).toBe(false);
  expect(fitsQuota(15000000, 80000000, 5000001)).toBe(false);
  for (const n of [-1, NaN, Infinity, 1.5]) expect(fitsQuota(1, n, 0)).toBe(false);
});
it('accepts only opaque path segments', () => {
  const id = crypto.randomUUID();
  expect(objectPath(profile, other, id)).toBe([profile, other, id].join('/'));
  for (const bad of ['../abc', 'x/y', 'private.pdf', profile.toUpperCase()])
    expect(() => objectPath(profile, bad, id)).toThrow();
});
it.each([
  ['MODE', 'production'],
  ['VITE_ENABLE_ATTACHMENT_SYNC', undefined],
  ['VITE_ENABLE_ATTACHMENT_SYNC', 'TRUE'],
  ['VITE_ATTACHMENT_STAGING_REF', ''],
  ['VITE_SUPABASE_URL', 'https://wrong.supabase.co'],
  ['VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_secret_rejected'],
])('fails closed for %s=%s', (name, value) => {
  vi.stubEnv(name!, value);
  expect(attachmentTarget(session(), profile)).toBeNull();
});
it('rejects guest, anonymous, stale and mismatched sessions', () => {
  const anonymous = session();
  anonymous.user.is_anonymous = true;
  for (const s of [
    null,
    anonymous,
    session(other),
    { ...session(), expires_at: 1 },
    { ...session(), access_token: '' },
  ])
    expect(attachmentTarget(s, profile)).toBeNull();
  expect(attachmentTarget(session(), null)).toBeNull();
});
it('does not inherit record consent and revokes independently', () => {
  const key = 'studydesk.sync.f18.v1.' + project + '.' + profile;
  localStorage.setItem(key, 'enabled');
  const t = attachmentTarget(session(), profile)!;
  expect(enabled(t, session())).toBe(false);
  expect(setConsent(t, session(), true)).toBe(true);
  expect(enabled(t, session())).toBe(true);
  setActiveStorageProfile(other);
  expect(enabled(attachmentTarget(session(other), other), session(other))).toBe(false);
  setActiveStorageProfile(profile);
  expect(enabled(t, session())).toBe(false);
  expect(setConsent(t, session(), false)).toBe(true);
  expect(localStorage.getItem(key)).toBe('enabled');
});
it('invalidates pre-restore targets', () => {
  const t = attachmentTarget(session(), profile)!;
  setConsent(t, session(), true);
  const resume = suspendPersistence(profile);
  try {
    expect(enabled(t, session())).toBe(false);
  } finally {
    resume();
  }
  expect(enabled(t, session())).toBe(false);
});
it('fails closed when revocation cannot persist', () => {
  const t = attachmentTarget(session(), profile)!;
  setConsent(t, session(), true);
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
    throw Error('blocked');
  });
  expect(setConsent(t, session(), false)).toBe(false);
  expect(enabled(t, session())).toBe(false);
});
