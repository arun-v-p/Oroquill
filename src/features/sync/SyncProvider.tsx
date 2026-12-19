import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { supabase } from '../../lib/supabase';
import { useAccountProfile } from './AccountProfile';
import { stagingSyncBuild, syncEnabled, syncTarget, type SyncTarget } from './syncGate';
import type { RpcCaller } from './protocolTransport';

type Controls = {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  message: string;
};
const SyncContext = createContext<Controls | null>(null);
export const useRecordSync = () => useContext(SyncContext);

function openJournal(project: string, signal: AbortSignal) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(`studydesk-f18-staging-${project}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('journal');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const close = () => db.close();
      if (signal.aborted) {
        close();
        reject(signal.reason);
        return;
      }
      signal.addEventListener('abort', close, { once: true });
      db.onversionchange = close;
      resolve(db);
    };
  });
}

type StartEngine = (
  target: SyncTarget,
  rpc: RpcCaller,
  signal: AbortSignal,
  report: (message: string) => void,
  subscribe: (refresh: () => void) => void,
) => Promise<void>;

const startEngine: StartEngine = async ({ project, profile }, rpc, signal, report, subscribe) => {
  // Keep the lazy engine imports out of the default build.
  if (!stagingSyncBuild()) return;
  const [{ indexedDBJournalStorage }, { runSync }, { createSyncReconciler }] = await Promise.all([
    import('./syncJournal'),
    import('./syncRunner'),
    import('./syncReconciler'),
  ]);
  signal.throwIfAborted();
  const db = await openJournal(project, signal);
  const storage = indexedDBJournalStorage(db, 'journal');
  const device = await storage.transact(JSON.stringify(['device', profile]), (current) => {
    if (current === undefined) {
      const id = crypto.randomUUID();
      return { result: id, write: id };
    }
    if (typeof current !== 'string') throw new Error('Invalid staging device');
    return { result: current };
  });
  signal.throwIfAborted();
  const engine = createSyncReconciler(storage, profile, device);

  // S4 operates on the isolated S3 replica and explicit S2 outbox only.
  // Never infer mutations or deletes from the v1 workspace.
  await runSync(engine, rpc, signal, report, subscribe);
};

export function SyncProvider({
  children,
  start = startEngine,
}: {
  children: ReactNode;
  start?: StartEngine;
}) {
  const { session, profileId } = useAccountProfile();
  const target = supabase && syncTarget(session, profileId);
  const key = target?.consentKey;
  const [errorKey, setErrorKey] = useState<string>();
  const [message, setMessage] = useState('');
  const [, refresh] = useState(0);
  const enabled = !!target && errorKey !== key && syncEnabled(target);
  const resume = useRef<() => void>();
  const current = useRef(session);
  useLayoutEffect(() => {
    const previous = current.current;
    current.current = session;
    if (
      session &&
      previous?.user.id === session.user.id &&
      previous.access_token !== session.access_token
    )
      resume.current?.();
  }, [session]);

  useLayoutEffect(() => {
    if (!key) return;
    function changed(event: StorageEvent) {
      if (event.key === key || event.key === null) refresh((n) => n + 1);
    }
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [key]);

  useLayoutEffect(() => {
    const client = supabase;
    const active = syncTarget(current.current, profileId);
    if (!client || !enabled || !active || active.consentKey !== key || !syncEnabled(active)) return;
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener(
      'studydesk-clear-sync',
      (event) => {
        if ((event as CustomEvent).detail === profileId) {
          controller.abort();
          refresh((n) => n + 1);
        }
      },
      { signal },
    );
    const report = (text: string) => {
      if (!signal.aborted) setMessage(text);
    };
    function guard() {
      signal.throwIfAborted();
      const session = current.current;
      const checked = syncTarget(session, profileId);
      if (!session || checked?.consentKey !== key || !syncEnabled(checked)) throw { status: 401 };
      return session.access_token;
    }
    const rpc: RpcCaller = async (name, args) => {
      // Pin each call to this profile's token even if the shared client changes sessions.
      const token = guard();
      const response = await client
        .rpc(name, args)
        .setHeader('Authorization', `Bearer ${token}`)
        .abortSignal(signal)
        .retry(false);
      guard();
      return response;
    };
    // Skip React StrictMode's discarded mount before opening storage or starting work.
    void Promise.resolve()
      .then(() => {
        if (signal.aborted) return;
        guard();
        return start(active, rpc, signal, report, (fn) => {
          if (!signal.aborted) resume.current = fn;
        });
      })
      .catch(() => report('Could not start the staging check.'));
    return () => {
      resume.current = undefined;
      controller.abort();
    };
  }, [enabled, key, profileId, start]);

  function setEnabled(value: boolean) {
    if (!key) return;
    try {
      if (value) localStorage.setItem(key, 'enabled');
      else localStorage.removeItem(key);
      setErrorKey(undefined);
      setMessage('');
      refresh((n) => n + 1);
    } catch {
      setErrorKey(key);
    }
  }
  const controls = target
    ? {
        enabled,
        setEnabled,
        message:
          errorKey === key
            ? 'Consent could not be saved. Sync is off for this session.'
            : enabled
              ? message
              : '',
      }
    : null;
  return <SyncContext.Provider value={controls}>{children}</SyncContext.Provider>;
}
