import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';

const cloudSyncConstructor = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({
  session: { user: { id: 'cloud-sync-guard-user', email: 'student@example.test' } },
}));

vi.mock('../src/features/sync/cloudSync', () => ({ CloudSync: cloudSyncConstructor }));

vi.mock('../src/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: auth.session }, error: null })),
      onAuthStateChange: vi.fn((callback) => {
        callback('INITIAL_SESSION', auth.session);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signOut: vi.fn(async () => ({ error: null })),
    },
  },
}));

describe('cloud record sync stays dormant in v1', () => {
  beforeEach(() => {
    cloudSyncConstructor.mockClear();
    localStorage.clear();
    window.history.replaceState({}, '', '/settings');
  });

  it('does not construct cloud sync and states the local-first ZIP backup policy', async () => {
    render(<App />);

    expect(
      await screen.findByText(/StudyDesk v1 stores this profile locally in this browser/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Cloud record sync is disabled in v1/i)).toBeInTheDocument();
    expect(screen.getByText(/manual ZIP export\/import/i)).toBeInTheDocument();
    expect(screen.getByText('Cloud record sync disabled in v1')).toBeInTheDocument();
    expect(screen.queryByText(/^Synced$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Syncing$/i)).not.toBeInTheDocument();
    expect(cloudSyncConstructor).not.toHaveBeenCalled();
  });
});
