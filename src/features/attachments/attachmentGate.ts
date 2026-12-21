import type { Session } from '@supabase/supabase-js';
import {
  getActiveStorageProfile,
  profileGeneration,
  persistenceEpoch,
  restoring,
} from '../../lib/safeStorage';
import { uuid } from './attachmentTypes';

// Eligibility is local only. The server must independently authorize every operation.
export function attachmentTarget(session: Session | null, profile: string | null) {
  const project = import.meta.env.VITE_ATTACHMENT_STAGING_REF;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (
    import.meta.env.MODE !== 'staging' ||
    import.meta.env.VITE_ENABLE_ATTACHMENT_SYNC !== 'true' ||
    typeof project !== 'string' ||
    !/^[a-z0-9]{20}$/.test(project) ||
    import.meta.env.VITE_SUPABASE_URL !== 'https://' + project + '.supabase.co' ||
    typeof key !== 'string' ||
    !/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(key) ||
    !uuid(profile) ||
    session?.user.id !== profile ||
    session.user.is_anonymous !== false ||
    !session.access_token?.trim() ||
    !Number.isSafeInteger(session.expires_at) ||
    (session.expires_at ?? 0) * 1000 <= Date.now() ||
    getActiveStorageProfile() !== profile ||
    restoring(profile)
  )
    return null;
  return {
    project: project as string,
    profile,
    generation: profileGeneration(),
    epoch: persistenceEpoch(profile),
  };
}
export type AttachmentTarget = NonNullable<ReturnType<typeof attachmentTarget>>;
export function attachmentConsentKey(target: AttachmentTarget) {
  return 'studydesk.sync.attachments.v1.' + target.project + '.' + target.profile;
}
function current(target: AttachmentTarget, session: Session | null) {
  const next = attachmentTarget(session, target.profile);
  return (
    next?.project === target.project &&
    next?.generation === target.generation &&
    next?.epoch === target.epoch
  );
}
const denied = new Set<string>();
export function consentVersion(target: AttachmentTarget | null, session: Session | null) {
  if (!target) return null;
  const key = attachmentConsentKey(target);
  try {
    if (denied.has(key) || !current(target, session)) return null;
    const value = localStorage.getItem(key);
    return uuid(value) ? value : null;
  } catch {
    return null;
  }
}
export function enabled(target: AttachmentTarget | null, session: Session | null) {
  return consentVersion(target, session) !== null;
}
export function setConsent(target: AttachmentTarget, session: Session | null, value: boolean) {
  const key = attachmentConsentKey(target);
  if (!value) denied.add(key);
  try {
    if (value) {
      if (!current(target, session)) return false;
      if (!enabled(target, session)) localStorage.setItem(key, crypto.randomUUID());
      denied.delete(key);
    } else localStorage.removeItem(key);
    return true;
  } catch {
    denied.add(key);
    return false;
  }
}
