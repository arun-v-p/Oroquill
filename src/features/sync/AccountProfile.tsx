import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { recoverRestore, withRestoreLock } from '../../store/backup';
import {
  flushProfile,
  setActiveStorageProfile,
  type StorageProfileId,
} from '../../lib/safeStorage';
import { supabase } from '../../lib/supabase';

interface AccountProfileValue {
  session: Session | null;
  profileId: StorageProfileId;
}

const AccountProfileContext = createContext<AccountProfileValue | null>(null);

type ProfileState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; session: Session | null };

interface ProfileTransition {
  revision: number;
  session: Session | null;
}

const SUPABASE_AUTH_STORAGE_KEY_PATTERN = /^sb-[a-z0-9-]+-auth-token$/i;

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function configuredSupabaseStorageKey(): string | null {
  const url = import.meta.env.VITE_SUPABASE_URL;
  if (typeof url !== 'string' || !url) return null;
  try {
    const projectRef = new URL(url).hostname.split('.')[0];
    return projectRef ? `sb-${projectRef}-auth-token` : null;
  } catch {
    return null;
  }
}

function isValidCachedSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  const user = candidate.user;
  if (!user || typeof user !== 'object') return false;
  const id = (user as Record<string, unknown>).id;
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 200 &&
    typeof candidate.access_token === 'string' &&
    candidate.access_token.length > 0 &&
    typeof candidate.refresh_token === 'string' &&
    candidate.refresh_token.length > 0 &&
    'expires_at' in candidate
  );
}

function parseCachedSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValidCachedSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readCachedSupabaseSession(): Session | null {
  try {
    const store = window.localStorage;
    const expectedKey = configuredSupabaseStorageKey();
    if (expectedKey) {
      return parseCachedSession(store.getItem(expectedKey));
    }
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (!key || !SUPABASE_AUTH_STORAGE_KEY_PATTERN.test(key)) continue;
      const session = parseCachedSession(store.getItem(key));
      if (session) return session;
    }
    return null;
  } catch {
    return null;
  }
}

export function AccountProfileProvider({ children }: { children: ReactNode }) {
  const [profileState, setProfileState] = useState<ProfileState>({ status: 'loading' });
  const [transition, setTransition] = useState<ProfileTransition | null>(null);
  const revision = useRef(0);
  const selectedProfile = useRef<StorageProfileId | undefined>(undefined);

  useEffect(() => {
    let active = true;
    let authEventReceived = false;
    let pausedForOffline = false;
    let pendingProfile: StorageProfileId | undefined = undefined;
    if (!supabase) {
      setTransition({ revision: ++revision.current, session: null });
      return () => {
        active = false;
      };
    }

    const client = supabase;
    const stopAutoRefresh = () => {
      if (typeof client.auth.stopAutoRefresh === 'function') {
        void client.auth.stopAutoRefresh();
      }
    };
    const startAutoRefresh = () => {
      if (typeof client.auth.startAutoRefresh === 'function') {
        void client.auth.startAutoRefresh();
      }
    };

    const queueProfileChange = (session: Session | null) => {
      const nextProfile = session?.user.id ?? null;
      if (selectedProfile.current !== undefined && selectedProfile.current === nextProfile) {
        pendingProfile = nextProfile;
        setProfileState({ status: 'ready', session });
        return;
      }
      if (selectedProfile.current === undefined && pendingProfile === nextProfile) {
        return;
      }
      const nextRevision = ++revision.current;
      if (selectedProfile.current !== undefined) {
        try {
          flushProfile(selectedProfile.current);
        } catch {
          setProfileState({ status: 'error', message: 'Unable to save pending edits.' });
          return;
        }
      }
      pendingProfile = nextProfile;
      setProfileState({ status: 'loading' });
      setTransition({ revision: nextRevision, session });
    };

    const offlineAtBoot = isOffline();
    if (offlineAtBoot) {
      pausedForOffline = true;
      stopAutoRefresh();
      queueProfileChange(readCachedSupabaseSession());
    }

    const handleOffline = () => {
      pausedForOffline = true;
      stopAutoRefresh();
    };
    const handleOnline = () => {
      if (!pausedForOffline) return;
      pausedForOffline = false;
      startAutoRefresh();
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      authEventReceived = true;
      if (event === 'INITIAL_SESSION' && session === null) {
        const cached = readCachedSupabaseSession();
        if (cached) {
          queueProfileChange(cached);
          return;
        }
        if (isOffline() && selectedProfile.current) return;
      }
      queueProfileChange(session);
    });

    if (!offlineAtBoot) {
      void client.auth
        .getSession()
        .then(({ data: sessionData, error }) => {
          if (!active || authEventReceived) return;
          if (error) throw error;
          const nextSession = sessionData.session ?? readCachedSupabaseSession();
          queueProfileChange(nextSession);
        })
        .catch((error: unknown) => {
          if (!active || authEventReceived) return;
          const cached = readCachedSupabaseSession();
          if (cached) {
            queueProfileChange(cached);
            return;
          }
          setProfileState({
            status: 'error',
            message:
              error instanceof Error
                ? error.message
                : 'Could not verify the current account session.',
          });
        });
    }

    return () => {
      active = false;
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!transition || transition.revision !== revision.current) return;
    const profileId = transition.session?.user.id ?? null;
    let cancelled = false;
    void withRestoreLock(profileId, async () => {
      if (cancelled || transition.revision !== revision.current) return;
      recoverRestore(profileId);
      setActiveStorageProfile(profileId);
      selectedProfile.current = profileId;
      setProfileState({ status: 'ready', session: transition.session });
    }).catch((error: unknown) => {
      setProfileState({
        status: 'error',
        message:
          error instanceof Error ? error.message : 'Could not safely select the local profile.',
      });
    });
    return () => {
      cancelled = true;
    };
  }, [transition]);

  if (profileState.status === 'loading') {
    return (
      <main className="text-muted grid min-h-screen place-items-center p-6 text-sm" role="status">
        Preparing your private Oroquill profile…
      </main>
    );
  }
  if (profileState.status === 'error') {
    return (
      <main className="text-muted mx-auto grid min-h-screen max-w-lg place-content-center gap-3 p-6 text-sm">
        <h1 className="text-fg text-lg font-semibold">
          Your data is locked until sign-in is checked
        </h1>
        <p>{profileState.message}</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          Retry
        </button>
      </main>
    );
  }

  return (
    <AccountProfileContext.Provider
      value={{
        session: profileState.session,
        profileId: profileState.session?.user.id ?? null,
      }}
    >
      {children}
    </AccountProfileContext.Provider>
  );
}

export function useAccountProfile(): AccountProfileValue {
  const profile = useContext(AccountProfileContext);
  if (!profile) throw new Error('useAccountProfile must be used within AccountProfileProvider.');
  return profile;
}
