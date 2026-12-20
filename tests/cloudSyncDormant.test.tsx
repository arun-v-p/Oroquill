import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';

const cloudSyncConstructor = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({
  rpc: vi.fn(),
  session: {
    access_token: 'test-token',
    user: { is_anonymous: false, id: 'cloud-sync-guard-user', email: 'student@example.test' },
  },
}));

vi.mock('../src/features/sync/cloudSync', () => ({ CloudSync: cloudSyncConstructor }));

vi.mock('../src/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: auth.rpc,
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
    vi.clearAllMocks();
    vi.stubEnv('MODE', 'production');
    localStorage.clear();
    window.history.replaceState({}, '', '/settings');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('B6 T06 explains local records and ZIP transfers in Terms', async () => {
    window.history.replaceState({}, '', '/terms');
    render(<App />);
    const terms = await screen.findByRole('article');
    expect(terms).toHaveTextContent(/cloud record sync is disabled in StudyDesk v1/i);
    expect(terms).toHaveTextContent(/records are stored in this browser/i);
    expect(terms).toHaveTextContent(
      /manually export a complete ZIP backup and import it on another device/i,
    );
  });

  it('B6 T05 explains browser profiles and manual transfers on the Privacy Policy route', async () => {
    window.history.replaceState({}, '', '/privacy');
    render(<App />);
    const policy = await screen.findByRole('article');
    expect(policy).toHaveTextContent(/locally in this browser/i);
    expect(policy).toHaveTextContent(/each signed-in account has a separate profile/i);
    expect(policy).toHaveTextContent(/cloud record sync is disabled in v1/i);
    expect(policy).toHaveTextContent(/manual ZIP export\/import in Settings/i);
    expect(policy).not.toHaveTextContent(
      /optional (?:cloud )?(?:record )?sync|sync\w* (?:is optional|automatically|after setup)|automatic (?:cloud )?sync|enable cloud sync|once initialized/i,
    );
    expect(cloudSyncConstructor).not.toHaveBeenCalled();
  });

  it('B6 T01 T02 T03 T04 does not construct cloud sync and states the local-first ZIP backup policy', async () => {
    render(<App />);

    expect(
      await screen.findByText(/StudyDesk v1 stores this profile locally in this browser/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Cloud record sync is disabled in v1/i)).toBeInTheDocument();
    expect(screen.getByText(/manual ZIP export\/import/i)).toBeInTheDocument();
    expect(screen.getByText('Cloud record sync disabled in v1')).toBeInTheDocument();
    expect(auth.rpc).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', {
        name: /upload this device|resume upload|restore and merge|resume restore/i,
      }),
    ).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /staging record sync/i })).toBeNull();
    expect(screen.queryByText(/^Synced$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Syncing$/i)).not.toBeInTheDocument();
    expect(cloudSyncConstructor).not.toHaveBeenCalled();
  });
  it.each(['production', 'staging'])(
    'B6 T14 T15 respects the %s boundary with a valid flag and session',
    async (mode) => {
      const ref = 'abcdefghijklmnopqrst';
      vi.stubEnv('MODE', mode);
      vi.stubEnv('VITE_ENABLE_RECORD_SYNC', 'true');
      vi.stubEnv('VITE_RECORD_SYNC_STAGING_REF', ref);
      vi.stubEnv('VITE_SUPABASE_URL', 'https://' + ref + '.supabase.co');
      vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_' + ref);
      // Prior staging consent must never unlock production or another profile.
      const profile = mode === 'production' ? auth.session.user.id : 'other-user';
      localStorage.setItem('studydesk.sync.f18.v1.' + ref + '.' + profile, 'enabled');
      render(<App />);
      await screen.findByText(/manual ZIP export\/import/i);
      const consent = screen.queryByRole('checkbox', { name: /enable staging record sync/i });
      if (mode === 'production') {
        expect(consent).toBeNull();
        expect(screen.getByText('Cloud record sync disabled in v1')).toBeInTheDocument();
      } else {
        expect(consent).toBeInTheDocument();
        expect(consent).not.toBeChecked();
        expect(screen.getByText(/workspace and attachments stay separate/i)).toBeInTheDocument();
      }
      expect(auth.rpc).not.toHaveBeenCalled();
      expect(cloudSyncConstructor).not.toHaveBeenCalled();
    },
  );
});

describe('B6 v1 documentation', () => {
  it('T11 distinguishes cross-tab updates from manual ZIP backups', () => {
    const row = readFileSync('README.md', 'utf8')
      .split('\n')
      .find((line) => line.includes('**Local-first**'));
    expect(row).toMatch(/tabs in the same browser.*manual ZIP backups/i);
    expect(row).not.toMatch(/JSON|cloud sync/i);
  });
  it('T12 explains what sign-in does without promising automatic transfers', () => {
    const text = readFileSync('MIGRATION.md', 'utf8').replace(/\s+/g, ' ');
    expect(text).toContain('Cloud record sync is disabled in v1');
    expect(text).toMatch(
      /Signing in on another device does not transfer your records or attachments/,
    );
    expect(text).toMatch(/manual ZIP backups/i);
    expect(text).not.toMatch(/sync across devices|cloud sync includes|cloud sync is limited/i);
  });
  it('T13 marks historical sync assumptions before the original analysis', () => {
    for (const path of [
      'architecture/architecture-baseline.md',
      'architecture/usrs-specification.md',
      'development/credentials-inventory.md',
    ]) {
      const note = readFileSync('docs/' + path, 'utf8').split(/\r?\n\r?\n/)[1];
      expect(note).toMatch(/StudyDesk v1 status \(\d{4}-\d{2}-\d{2}\)/);
      expect(note).toContain('Cloud record sync is disabled in v1');
      expect(note).toContain('isolated staging tests');
    }
  });
});
