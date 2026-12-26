import { fireEvent, act, render, renderHook, screen } from '@testing-library/react';
import type { Session } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountProfileProvider, useAccountProfile } from '../src/features/sync/AccountProfile';
import {
  flushProfile,
  getActiveStorageProfile,
  setActiveStorageProfile,
  storageForProfile,
} from '../src/lib/safeStorage';
import { MATERIALS_KEY, materialBlobs, useMaterials } from '../src/store/materials';
import { usePersistentState } from '../src/store/usePersistentState';

const mocks = vi.hoisted(() => ({
  authCallback: null as ((event: string, session: Session | null) => void) | null,
  resolveGetSession: null as
    ((result: { data: { session: Session | null }; error: null }) => void) | null,
  getSession: vi.fn(),
  stopAutoRefresh: vi.fn(async () => undefined),
  startAutoRefresh: vi.fn(async () => undefined),
}));

vi.mock('../src/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: mocks.getSession.mockImplementation(
        () =>
          new Promise<{ data: { session: Session | null }; error: null }>((resolve) => {
            mocks.resolveGetSession = resolve;
          }),
      ),
      onAuthStateChange: vi.fn((callback: (event: string, session: Session | null) => void) => {
        mocks.authCallback = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      stopAutoRefresh: mocks.stopAutoRefresh,
      startAutoRefresh: mocks.startAutoRefresh,
    },
  },
}));

const CACHED_AUTH_KEY = 'sb-testproject-auth-token';

function setNavigatorOnline(online: boolean): void {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    value: online,
  });
}

afterEach(() => {
  localStorage.clear();
  setNavigatorOnline(true);
  setActiveStorageProfile(null);
  mocks.authCallback = null;
  mocks.resolveGetSession = null;
  mocks.getSession.mockClear();
  mocks.stopAutoRefresh.mockClear();
  mocks.startAutoRefresh.mockClear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const session = (id: string) => ({ user: { id, email: `${id}@example.test` } }) as Session;

function ProfileProbe() {
  const { profileId } = useAccountProfile();
  const storage = storageForProfile(profileId);
  return (
    <output data-testid="profile-data">
      {profileId ?? 'guest'}:{storage.getItem('studydesk.tasks') ?? 'empty'}
    </output>
  );
}

describe('account-local profiles', () => {
  // Prevent a shared browser from rendering account data before auth resolves or leaking it across sign-out and account switches.
  it('keeps guest and account records isolated through sign-out and account switching', async () => {
    storageForProfile(null).setItem('studydesk.tasks', 'guest-data');
    storageForProfile('account-a').setItem('studydesk.tasks', 'account-a-data');
    storageForProfile('account-b').setItem('studydesk.tasks', 'account-b-data');

    render(
      <AccountProfileProvider>
        <ProfileProbe />
      </AccountProfileProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your private Oroquill profile');
    expect(screen.queryByTestId('profile-data')).not.toBeInTheDocument();

    await act(async () => {
      mocks.resolveGetSession?.({ data: { session: session('account-a') }, error: null });
      await Promise.resolve();
    });
    expect(await screen.findByText('account-a:account-a-data')).toBeInTheDocument();

    act(() => mocks.authCallback?.('SIGNED_OUT', null));
    expect(await screen.findByText('guest:guest-data')).toBeInTheDocument();

    act(() => mocks.authCallback?.('SIGNED_IN', session('account-b')));
    expect(await screen.findByText('account-b:account-b-data')).toBeInTheDocument();

    act(() => mocks.authCallback?.('SIGNED_IN', session('account-a')));
    expect(await screen.findByText('account-a:account-a-data')).toBeInTheDocument();
    expect(getActiveStorageProfile()).toBe('account-a');
  });

  // Prevent a debounced edit started under one account from being written into the next active account.
  it('persists pending edits to the profile that created them', () => {
    vi.useFakeTimers();
    setActiveStorageProfile('account-a');
    const { result } = renderHook(() =>
      usePersistentState({
        key: 'studydesk.tasks',
        fallback: [] as Array<{ id: string }>,
        debounceMs: 300,
      }),
    );

    act(() => result.current[1]([{ id: 'a-only' }]));
    setActiveStorageProfile('account-b');
    act(() => vi.advanceTimersByTime(300));

    expect(storageForProfile('account-a').getItem('studydesk.tasks')).toContain('a-only');
    expect(storageForProfile('account-b').getItem('studydesk.tasks')).toBeNull();
  });

  // Prevent an attachment upload that finishes after an account switch from writing its metadata or blob into the new account.
  it('keeps in-flight material writes within their starting profile', async () => {
    setActiveStorageProfile('account-a');
    for (const profileId of ['account-a', 'account-b']) {
      storageForProfile(profileId).setItem(
        MATERIALS_KEY,
        JSON.stringify({
          v: 1,
          data: {
            subjects: [{ id: 'subject-a', name: 'A', createdAt: 'now', updatedAt: 'now' }],
            folders: [],
            files: [],
          },
        }),
      );
    }

    let finishPut!: () => void;
    const accountABlob = {
      put: vi.fn(
        (id: string) =>
          new Promise<IDBValidKey>((resolve) => {
            finishPut = () => resolve(id);
          }),
      ),
      get: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
      listIds: vi.fn(async () => []),
      replaceAll: vi.fn(async () => undefined),
    };
    const accountBBlob = {
      put: vi.fn(async (id: string) => id),
      get: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
      listIds: vi.fn(async () => []),
      replaceAll: vi.fn(async () => undefined),
    };
    const profileBlobs = vi
      .spyOn(materialBlobs, 'forProfile')
      .mockImplementation((profileId) => (profileId === 'account-a' ? accountABlob : accountBBlob));

    const { result } = renderHook(() => useMaterials());
    let addPromise!: ReturnType<typeof result.current.addFile>;
    await act(async () => {
      addPromise = result.current.addFile(
        new File(['attachment'], 'notes.txt', { type: 'text/plain' }),
        'subject-a',
        null,
      );
      await Promise.resolve();
    });
    expect(accountABlob.put).toHaveBeenCalledOnce();

    setActiveStorageProfile('account-b');
    await act(async () => {
      finishPut();
      await addPromise;
    });

    const accountAMetadata = JSON.parse(storageForProfile('account-a').getItem(MATERIALS_KEY)!);
    expect(accountAMetadata.data.files).toHaveLength(1);
    expect(storageForProfile('account-b').getItem(MATERIALS_KEY)).toContain('"files":[]');
    expect(accountBBlob.put).not.toHaveBeenCalled();
    expect(profileBlobs).toHaveBeenCalledWith('account-a');
  });

  // Prevent offline startup from hanging on Supabase retries or logging out a cached user when INITIAL_SESSION emits null.
  it('restores the cached local profile immediately when offline and reconciles when back online', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://testproject.supabase.co');
    setNavigatorOnline(false);
    storageForProfile(null).setItem('studydesk.tasks', 'guest-data');
    storageForProfile('account-offline').setItem('studydesk.tasks', 'offline-tasks');
    const cachedSession = {
      access_token: 'cached-access-token',
      refresh_token: 'cached-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) - 3600,
      user: { id: 'account-offline', email: 'offline@example.test' },
    } as Session;
    localStorage.setItem(CACHED_AUTH_KEY, JSON.stringify(cachedSession));

    render(
      <AccountProfileProvider>
        <ProfileProbe />
      </AccountProfileProvider>,
    );

    expect(await screen.findByText('account-offline:offline-tasks')).toBeInTheDocument();
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.stopAutoRefresh).toHaveBeenCalledOnce();
    expect(getActiveStorageProfile()).toBe('account-offline');

    // Supabase emits INITIAL_SESSION(null) after offline retry exhaustion; keep the cached profile active.
    act(() => mocks.authCallback?.('INITIAL_SESSION', null));
    expect(screen.getByText('account-offline:offline-tasks')).toBeInTheDocument();

    // Coming back online resumes auto-refresh and accepts a refreshed token silently.
    act(() => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(mocks.startAutoRefresh).toHaveBeenCalledOnce();

    act(() =>
      mocks.authCallback?.('TOKEN_REFRESHED', {
        ...cachedSession,
        access_token: 'fresh-access-token',
      }),
    );
    expect(screen.getByText('account-offline:offline-tasks')).toBeInTheDocument();

    // Explicit sign-out (or server-confirmed invalidation) still signs out normally.
    act(() => mocks.authCallback?.('SIGNED_OUT', null));
    expect(await screen.findByText('guest:guest-data')).toBeInTheDocument();
  });

  // Protect cached users on flaky/unreachable connections where navigator.onLine stays true.
  it('keeps the cached session when INITIAL_SESSION emits null while unreachable', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://testproject.supabase.co');
    setNavigatorOnline(true);
    storageForProfile(null).setItem('studydesk.tasks', 'guest-data');
    storageForProfile('account-flaky').setItem('studydesk.tasks', 'flaky-tasks');
    const cachedSession = {
      access_token: 'cached-access-token',
      refresh_token: 'cached-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) - 60,
      user: { id: 'account-flaky', email: 'flaky@example.test' },
    } as Session;
    localStorage.setItem(CACHED_AUTH_KEY, JSON.stringify(cachedSession));

    render(
      <AccountProfileProvider>
        <ProfileProbe />
      </AccountProfileProvider>,
    );

    act(() => mocks.authCallback?.('INITIAL_SESSION', null));
    expect(await screen.findByText('account-flaky:flaky-tasks')).toBeInTheDocument();

    act(() => mocks.authCallback?.('SIGNED_OUT', null));
    expect(await screen.findByText('guest:guest-data')).toBeInTheDocument();
  });

  it('opens signed out immediately when offline with no cached session', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://testproject.supabase.co');
    setNavigatorOnline(false);
    storageForProfile(null).setItem('studydesk.tasks', 'guest-data');

    render(
      <AccountProfileProvider>
        <ProfileProbe />
      </AccountProfileProvider>,
    );

    expect(await screen.findByText('guest:guest-data')).toBeInTheDocument();
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.stopAutoRefresh).toHaveBeenCalledOnce();
  });
});

describe('profile transition regressions', () => {
  it('never opens an unrelated cached project when offline without a configured URL', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    setNavigatorOnline(false);
    localStorage.setItem(
      CACHED_AUTH_KEY,
      JSON.stringify({
        ...session('unrelated'),
        access_token: 'other-access',
        refresh_token: 'other-refresh',
        expires_at: 123,
      }),
    );
    render(
      <AccountProfileProvider>
        <ProfileProbe />
      </AccountProfileProvider>,
    );
    expect(await screen.findByText('guest:empty')).toBeInTheDocument();
    expect(getActiveStorageProfile()).toBeNull();
  });

  it('uses refreshed credentials during a duplicate offline profile restore', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://testproject.supabase.co');
    setNavigatorOnline(false);
    localStorage.setItem(
      CACHED_AUTH_KEY,
      JSON.stringify({
        ...session('a'),
        access_token: 'cached',
        refresh_token: 'refresh',
        expires_at: 123,
      }),
    );
    function SessionProbe() {
      return <output>{useAccountProfile().session?.user.email}</output>;
    }
    render(
      <AccountProfileProvider>
        <SessionProbe />
      </AccountProfileProvider>,
    );
    act(() =>
      mocks.authCallback?.('INITIAL_SESSION', {
        ...session('a'),
        user: { ...session('a').user, email: 'updated@example.test' },
      }),
    );
    expect(await screen.findByText('updated@example.test')).toBeInTheDocument();
    expect(getActiveStorageProfile()).toBe('a');
  });

  it('ignores a superseded switch and a late initial auth event', async () => {
    render(
      <AccountProfileProvider>
        <ProfileProbe />
      </AccountProfileProvider>,
    );
    act(() => mocks.authCallback?.('SIGNED_IN', session('a')));
    await screen.findByText('a:empty');
    await act(async () => {
      mocks.authCallback?.('SIGNED_IN', session('b'));
      mocks.authCallback?.('SIGNED_IN', session('a'));
      mocks.authCallback?.('INITIAL_SESSION', session('b'));
    });
    expect(screen.getByText('a:empty')).toBeInTheDocument();
    expect(getActiveStorageProfile()).toBe('a');
  });

  it('locks the previous editor on a failed switch and retries only its own writes', async () => {
    const key = 'studydesk.examTimetable';
    const other = JSON.stringify({ v: 2, data: ['private-b'] });
    storageForProfile('b').setItem(key, other);
    function Editor() {
      const [items, setItems] = usePersistentState({
        key,
        fallback: [] as string[],
        debounceMs: 60000,
      });
      return <button onClick={() => setItems(['private-a'])}>{items[0] ?? 'edit'}</button>;
    }
    render(
      <AccountProfileProvider>
        <Editor />
      </AccountProfileProvider>,
    );
    act(() => mocks.authCallback?.('SIGNED_IN', session('a')));
    fireEvent.click(await screen.findByText('edit'));
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    act(() => mocks.authCallback?.('SIGNED_IN', session('b')));
    expect(screen.getByText(/previous profile are unsaved/)).toBeInTheDocument();
    expect(screen.queryByText(/private-/)).toBeNull();
    expect(storageForProfile('b').getItem(key)).toBe(other);
    spy.mockRestore();
    fireEvent.click(screen.getByText('Retry saving'));
    await screen.findByText('private-b');
    expect(storageForProfile('a').getItem(key)).toContain('private-a');
    expect(storageForProfile('b').getItem(key)).toBe(other);
    act(() => mocks.authCallback?.('SIGNED_IN', session('a')));
    await screen.findByText('private-a');
  });

  it('does not replace records written before a storage event arrives', () => {
    vi.useFakeTimers();
    setActiveStorageProfile('a');
    const key = 'studydesk.timetable';
    const onError = vi.fn();
    const hook = renderHook(() => usePersistentState({ key, fallback: [] as string[], onError }));
    const newer = JSON.stringify({ v: 2, data: ['newer'] });
    storageForProfile('a').setItem(key, newer);
    act(() => vi.advanceTimersByTime(200));
    expect(storageForProfile('a').getItem(key)).toBe(newer);
    act(() => hook.result.current[1](['pending']));
    act(() => vi.advanceTimersByTime(200));
    expect(onError).toHaveBeenCalled();
    expect(() => flushProfile('a')).toThrow(/changed elsewhere/);
    expect(storageForProfile('a').getItem(key)).toBe(newer);
    hook.unmount();
  });
});
