import type { Session } from '@supabase/supabase-js';
import { getActiveStorageProfile } from '../../lib/safeStorage';

function publicKey(key: unknown, project: string) {
  if (typeof key !== 'string') return false;
  if (/^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(key)) return true;
  // Legacy anon keys only. This checks configuration, never authorizes a caller.
  const parts = key.split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const claims = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return claims.role === 'anon' && claims.ref === project;
  } catch {
    return false;
  }
}

export function stagingSyncBuild() {
  return import.meta.env.MODE === 'staging' && import.meta.env.VITE_ENABLE_RECORD_SYNC === 'true';
}

// Pin the separately approved staging project. A feature flag alone can never
// enable a normal production build. The server still enforces the account allowlist.
export function syncTarget(session: Session | null, profile: string | null) {
  const project = import.meta.env.VITE_RECORD_SYNC_STAGING_REF;
  if (
    !stagingSyncBuild() ||
    typeof project !== 'string' ||
    !/^[a-z0-9]{20}$/.test(project) ||
    import.meta.env.VITE_SUPABASE_URL !== `https://${project}.supabase.co` ||
    !publicKey(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, project) ||
    !profile ||
    profile !== getActiveStorageProfile() ||
    !session?.access_token?.trim() ||
    (session.expires_at !== undefined && session.expires_at <= Date.now() / 1000) ||
    session.user.id !== profile ||
    session.user.is_anonymous !== false
  )
    return null;
  return {
    project,
    profile,
    consentKey: `studydesk.sync.f18.v1.${project}.${encodeURIComponent(profile)}`,
  };
}

export type SyncTarget = NonNullable<ReturnType<typeof syncTarget>>;

export function syncEnabled(target: SyncTarget | null) {
  if (!target || getActiveStorageProfile() !== target.profile) return false;
  try {
    return localStorage.getItem(target.consentKey) === 'enabled';
  } catch {
    return false;
  }
}

export function ownsSyncKey(key: IDBValidKey, profile: string) {
  if (typeof key !== 'string') return false;
  try {
    const parts = JSON.parse(key);
    return (
      Array.isArray(parts) &&
      parts[1] === profile &&
      ['device', 'f18', 'f18-replica-v1'].includes(parts[0])
    );
  } catch {
    return false;
  }
}
function clearJournal(project: string, profile: string) {
  return new Promise<boolean>((resolve) => {
    const request = indexedDB.open('studydesk-f18-staging-' + project);
    let missing = false;
    request.onupgradeneeded = () => {
      missing = true;
      request.transaction?.abort();
    };
    request.onerror = () => resolve(missing);
    request.onblocked = () => resolve(false);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('journal', 'readwrite');
        tx.oncomplete = () => resolve(true);
        tx.onabort = () => resolve(false);
        const cursor = tx.objectStore('journal').openKeyCursor();
        cursor.onsuccess = () => {
          const entry = cursor.result;
          if (!entry) return;
          if (ownsSyncKey(entry.key, profile)) tx.objectStore('journal').delete(entry.key);
          entry.continue();
        };
      } catch {
        resolve(false);
      } finally {
        db.close();
      }
    };
  });
}
export async function clearSyncProfile(profile: string) {
  window.dispatchEvent(new CustomEvent('studydesk-clear-sync', { detail: profile }));
  const projects = new Set<string>();
  let ok = true;
  const configured = import.meta.env.VITE_RECORD_SYNC_STAGING_REF;
  if (typeof configured === 'string' && /^[a-z0-9]{20}$/.test(configured)) projects.add(configured);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const match = /^studydesk[.]sync[.]f18[.]v1[.]([a-z0-9]{20})[.](.+)$/.exec(
        localStorage.key(i) ?? '',
      );
      if (match && match[2] === encodeURIComponent(profile)) projects.add(match[1]!);
    }
  } catch {
    ok = false;
  }
  for (const project of projects) {
    try {
      localStorage.removeItem(
        'studydesk.sync.f18.v1.' + project + '.' + encodeURIComponent(profile),
      );
    } catch {
      ok = false;
    }
  }
  for (const project of projects) {
    try {
      if (!(await clearJournal(project, profile))) ok = false;
    } catch {
      ok = false;
    }
  }
  return ok;
}
