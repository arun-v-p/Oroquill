import { StrictMode, type ComponentProps } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { AccountProfileProvider } from '../src/features/sync/AccountProfile';
import { SyncProvider, useRecordSync } from '../src/features/sync/SyncProvider';
import { clearAllData } from '../src/store/backup';
import { ownsSyncKey, syncTarget } from '../src/features/sync/syncGate';
import { setActiveStorageProfile } from '../src/lib/safeStorage';

const mocks = vi.hoisted(() => ({
  auth: null as ((event: string, session: Session | null) => void) | null,
  rpc: vi.fn(),
  create: vi.fn(),
  close: vi.fn(),
  openSyncJournal: vi.fn(),
}));
vi.mock('../src/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: mocks.rpc,
    auth: {
      getSession: () => new Promise(() => {}),
      onAuthStateChange: (cb: typeof mocks.auth) => {
        mocks.auth = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
  },
}));
vi.mock(import('../src/features/sync/syncJournal'), async (original) => {
  const actual = await original();
  return { ...actual, indexedDBJournalStorage: () => actual.memoryJournalStorage() };
});
vi.mock(import('../src/features/sync/syncReconciler'), async (original) => {
  const actual = await original();
  return {
    ...actual,
    createSyncReconciler: (...args: Parameters<typeof actual.createSyncReconciler>) => {
      mocks.create(...args);
      return actual.createSyncReconciler(...args);
    },
  };
});

const project = 'abcdefghijklmnopqrst';
const session = (id: string) =>
  ({
    access_token: 'test-' + id,
    user: { id, is_anonymous: false, email: id + '@example.test' },
  }) as Session;
const change = async (next: Session | null) => {
  await act(async () => mocks.auth!(next ? 'SIGNED_IN' : 'SIGNED_OUT', next));
};
function Switch() {
  const sync = useRecordSync();
  return sync ? (
    <button onClick={() => sync.setEnabled(!sync.enabled)}>
      {sync.enabled ? 'Disable' : 'Enable'}
    </button>
  ) : null;
}
type Start = NonNullable<ComponentProps<typeof SyncProvider>['start']>;
function mount(start?: Start) {
  return render(
    <StrictMode>
      <AccountProfileProvider>
        <SyncProvider start={start}>
          <Switch />
        </SyncProvider>
      </AccountProfileProvider>
    </StrictMode>,
  );
}
const toggle = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('MODE', 'staging');
  vi.stubEnv('VITE_ENABLE_RECORD_SYNC', 'true');
  vi.stubEnv('VITE_RECORD_SYNC_STAGING_REF', project);
  vi.stubEnv('VITE_SUPABASE_URL', `https://${project}.supabase.co`);
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_' + project);
  vi.stubGlobal('fetch', vi.fn());
  mocks.openSyncJournal.mockImplementation(() => {
    const request = { onsuccess: () => {}, result: { close: mocks.close } };
    queueMicrotask(() => request.onsuccess());
    return request;
  });
  vi.stubGlobal('indexedDB', {
    open(name: string, version: number) {
      if (name.startsWith('studydesk-f18-staging-')) return mocks.openSyncJournal(name, version);
      // Materials and recovery snapshots can open independently of sync consent.
      const db = {
        close: vi.fn(),
        transaction() {
          const tx = {
            objectStore: () => ({
              getAllKeys: () => ({ result: [] }),
              get() {
                const read = { result: undefined, onsuccess: () => {} };
                queueMicrotask(() => read.onsuccess());
                return read;
              },
              put: vi.fn(),
            }),
            oncomplete: () => {},
          };
          queueMicrotask(() => queueMicrotask(() => tx.oncomplete()));
          return tx;
        },
      };
      const request = { onsuccess: () => {}, result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setActiveStorageProfile(null);
});

describe('Feature 18 eligibility and lifecycle', () => {
  it.each([undefined, 'false', 'TRUE', '1'])(
    'does no sync work with flag %s even with stored consent',
    async (flag) => {
      setActiveStorageProfile('A');
      localStorage.setItem(syncTarget(session('A'), 'A')!.consentKey, 'enabled');
      vi.stubEnv('VITE_ENABLE_RECORD_SYNC', flag);
      mount();
      await change(session('A'));
      fireEvent(window, new Event('online'));
      expect(screen.queryByRole('button')).toBeNull();
      expect(mocks.openSyncJournal).not.toHaveBeenCalled();
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it.each([
    ['MODE', 'production'],
    ['VITE_RECORD_SYNC_STAGING_REF', ''],
    ['VITE_SUPABASE_URL', 'https://other.supabase.co'],
    ['VITE_SUPABASE_PUBLISHABLE_KEY', ''],
  ])('fails closed for invalid %s', async (name, value) => {
    vi.stubEnv(name, value);
    const start = vi.fn<Start>();
    mount(start);
    await change(session('A'));
    expect(screen.queryByRole('button')).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });
  it('requires a matching active, non-anonymous authenticated profile', () => {
    setActiveStorageProfile('B');
    expect(syncTarget(session('A'), 'A')).toBeNull();
    expect(syncTarget(session('A'), 'B')).toBeNull();
    expect(syncTarget({ ...session('B'), expires_at: 1 }, 'B')).toBeNull();
    const guest = session('B');
    guest.user.is_anonymous = true;
    expect(syncTarget(guest, 'B')).toBeNull();
    expect(syncTarget(null, 'B')).toBeNull();
  });
  it('keeps one instance through token refresh and tears it down on switch, sign-out and opt-out', async () => {
    const events: string[] = [];
    const start = vi.fn<Start>(async ({ profile }, _rpc, signal) => {
      events.push('start ' + profile);
      signal.addEventListener('abort', () => events.push('stop ' + profile));
    });
    mount(start);
    await change(session('A'));
    expect(start).not.toHaveBeenCalled();
    await toggle('Enable');
    await change({ ...session('A'), access_token: 'new-token' });
    expect(events).toEqual(['start A']);
    await change(session('B'));
    expect(events).toEqual(['start A', 'stop A']);
    await toggle('Enable');
    await change(null);
    expect(events).toEqual(['start A', 'stop A', 'start B', 'stop B']);
    await change(session('A'));
    await toggle('Disable');
    await change(null);
    await change(session('A'));
    expect(events.slice(4)).toEqual(['start A', 'stop A']);
    expect(screen.getByRole('button', { name: 'Enable' })).toBeInTheDocument();
    await expect(start.mock.calls[0]![1]('f18_pull_v1', {})).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('stops when another tab revokes consent', async () => {
    const start = vi.fn<Start>(async () => {});
    mount(start);
    await change(session('A'));
    await toggle('Enable');
    const [target, , signal] = start.mock.calls[0]!;
    localStorage.removeItem(target.consentKey);
    fireEvent(window, new StorageEvent('storage', { key: target.consentKey }));
    expect(signal.aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Enable' })).toBeInTheDocument();
  });
  it('starts from Settings only after consent and cancels an outstanding pull before ack', async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const builder = {
      setHeader: vi.fn().mockReturnThis(),
      abortSignal: vi.fn().mockReturnThis(),
      retry: () => pending,
    };
    mocks.rpc.mockReturnValue(builder);
    window.history.replaceState({}, '', '/settings');
    render(<App />);
    await change(session('A'));
    const consent = await screen.findByRole('checkbox', { name: 'Enable staging record sync' });
    expect(consent).not.toBeChecked();
    expect(mocks.openSyncJournal).not.toHaveBeenCalled();
    fireEvent.click(consent);
    await waitFor(() =>
      expect(mocks.rpc).toHaveBeenCalledWith('f18_pull_v1', { p_after: null, p_limit: 100 }),
    );
    expect(mocks.openSyncJournal).toHaveBeenCalledWith(`studydesk-f18-staging-${project}`, 1);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(builder.setHeader).toHaveBeenCalledWith('Authorization', 'Bearer test-A');
    fireEvent.click(consent);
    expect(builder.abortSignal.mock.calls[0]![0].aborted).toBe(true);
    expect(mocks.close).toHaveBeenCalledOnce();
    await act(async () => {
      finish({ data: { head: '0', floor: '0', next: '0', more: false, rows: [] }, error: null });
      window.dispatchEvent(new Event('online'));
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});

it('stops the active engine and revokes only its consent even if journal deletion fails', async () => {
  const start = vi.fn<Start>(async () => {});
  mount(start);
  await change(session('A'));
  await toggle('Enable');
  const [target, , signal] = start.mock.calls[0]!;
  const other = target.consentKey.slice(0, -1) + 'B';
  localStorage.setItem(other, 'enabled');
  await act(async () => {
    const result = await clearAllData();
    expect(result).toMatchObject({ ok: false, syncOk: false });
  });
  expect(signal.aborted).toBe(true);
  expect(localStorage.getItem(target.consentKey)).toBeNull();
  expect(localStorage.getItem(other)).toBe('enabled');
  for (const kind of ['device', 'f18', 'f18-replica-v1']) {
    expect(ownsSyncKey(JSON.stringify([kind, 'A', 'device']), 'A')).toBe(true);
    expect(ownsSyncKey(JSON.stringify([kind, 'B', 'device']), 'A')).toBe(false);
  }
});
