import { AppShell } from '../src/components/layout/AppShell';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Topbar } from '../src/components/layout/Topbar';
import { AccountMenu } from '../src/features/sync/AccountMenu';
import { AccountProfileProvider } from '../src/features/sync/AccountProfile';
import { registerFlush, setActiveStorageProfile } from '../src/lib/safeStorage';
import { AppStoreProvider } from '../src/store/AppStore';

const UNCONFIGURED_MESSAGE = 'Sign-out is unavailable because Supabase is not configured.';

const mocks = vi.hoisted(() => {
  const session = {
    user: {
      id: 'popover-user',
      email: 'popover@example.com',
      user_metadata: { full_name: 'Popover User' },
    },
  };
  const signOut = vi.fn(async (_options: { scope: 'local' | 'global' }) => ({
    data: { user: null },
    error: null,
  }));
  const makeSupabase = () => ({
    auth: {
      getSession: vi.fn(async () => ({ data: { session }, error: null })),
      onAuthStateChange: vi.fn(
        (callback: (event: string, nextSession: typeof session | null) => void) => {
          callback('INITIAL_SESSION', session);
          return { data: { subscription: { unsubscribe: vi.fn() } } };
        },
      ),
      signOut,
    },
  });
  return { session, signOut, makeSupabase, current: makeSupabase() as unknown };
});

vi.mock('../src/lib/supabase', () => ({
  get supabase() {
    return mocks.current;
  },
  isSupabaseConfigured: true,
}));

function renderTopbar() {
  return render(
    <MemoryRouter initialEntries={['/today']}>
      <AccountProfileProvider>
        <AppStoreProvider>
          <Topbar pathname="/today" onOpenSearch={() => undefined} />
        </AppStoreProvider>
      </AccountProfileProvider>
    </MemoryRouter>,
  );
}

function renderAccountMenu() {
  return render(
    <MemoryRouter>
      <AccountProfileProvider>
        <AccountMenu />
      </AccountProfileProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.current = mocks.makeSupabase();
  mocks.signOut.mockClear();
  setActiveStorageProfile(null);
});

describe('B4 T13 T14 T15 T18 T22 account popover keyboard behavior', () => {
  it('opens the Topbar menu with Enter and Space, moves focus, and returns focus on Escape', async () => {
    const user = userEvent.setup();
    renderTopbar();
    const trigger = await screen.findByRole('button', { name: /^Account:/ });

    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    trigger.focus();
    await user.keyboard('{Enter}');

    const menu = await screen.findByRole('menu', { name: 'Account menu' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(within(menu).getByRole('menuitem', { name: 'Privacy Policy' })).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    expect(within(menu).getByRole('menuitem', { name: 'Terms of Service' })).toHaveFocus();

    await user.keyboard('{End}');
    expect(within(menu).getByRole('menuitem', { name: 'Log out of all devices' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: 'Account menu' })).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();

    await user.keyboard(' ');
    const reopened = await screen.findByRole('menu', { name: 'Account menu' });
    expect(within(reopened).getByRole('menuitem', { name: 'Privacy Policy' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
  });

  it('opens the AccountMenu popover with Enter and Space, moves focus, and returns focus on Escape', async () => {
    const user = userEvent.setup();
    renderAccountMenu();
    const trigger = await screen.findByRole('button', {
      name: 'Account: popover@example.com',
    });

    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    trigger.focus();
    await user.keyboard('{Enter}');

    const menu = await screen.findByRole('menu', { name: 'Account menu' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(within(menu).getByRole('menuitem', { name: 'Log out' })).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    expect(within(menu).getByRole('menuitem', { name: 'Log out of all devices' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: 'Account menu' })).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();

    await user.keyboard(' ');
    const reopened = await screen.findByRole('menu', { name: 'Account menu' });
    expect(within(reopened).getByRole('menuitem', { name: 'Log out' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
  });

  it('returns focus to the Topbar trigger after a successful sign-out closes the menu', async () => {
    const user = userEvent.setup();
    renderTopbar();
    const trigger = await screen.findByRole('button', { name: /^Account:/ });

    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));

    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' }));
    await waitFor(() =>
      expect(screen.queryByRole('menu', { name: 'Account menu' })).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('returns focus to the AccountMenu trigger after a successful sign-out closes the menu', async () => {
    const user = userEvent.setup();
    renderAccountMenu();
    const trigger = await screen.findByRole('button', {
      name: 'Account: popover@example.com',
    });

    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));

    await waitFor(() => expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' }));
    await waitFor(() =>
      expect(screen.queryByRole('menu', { name: 'Account menu' })).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });
});

describe('B4 T23 T44 unconfigured sign-out feedback', () => {
  it('reports a warning from the Topbar instead of silently succeeding', async () => {
    mocks.current = null;
    const user = userEvent.setup();
    renderTopbar();
    const trigger = await screen.findByRole('button', { name: /^Account:/ });

    await user.click(trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));

    expect(await screen.findByText(UNCONFIGURED_MESSAGE)).toBeInTheDocument();
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it('reports an alert in AccountMenu when Supabase becomes unavailable before sign-out', async () => {
    const user = userEvent.setup();
    renderAccountMenu();
    const trigger = await screen.findByRole('button', {
      name: 'Account: popover@example.com',
    });

    await user.click(trigger);
    mocks.current = null;
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(UNCONFIGURED_MESSAGE);
    expect(screen.getByRole('menu', { name: 'Account menu' })).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(mocks.signOut).not.toHaveBeenCalled();
  });
});

describe.each([
  ['top', renderTopbar],
  ['standalone', renderAccountMenu],
] as const)('B4 %s', (_, mount) => {
  it('T13 T14 T15 T24 opens at either end, wraps and describes the account outside menu items', async () => {
    const user = userEvent.setup();
    mount();
    const trigger = await screen.findByRole('button', { name: /^Account:/ });
    expect(trigger).not.toHaveAttribute('aria-controls');
    trigger.focus();
    await user.keyboard('{ArrowUp}');
    const menu = screen.getByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(menu).toHaveAccessibleDescription(/popover@example.com/);
    expect(menu.querySelector('p')).toBeNull();
    expect(items.every((i) => i.tabIndex === -1)).toBe(true);
    expect(items[items.length - 1]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(items[0]).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(items[items.length - 1]).toHaveFocus();
    await user.keyboard('{Home}');
    expect(items[0]).toHaveFocus();
    await user.keyboard('{Escape}{ArrowDown}');
    expect(screen.getAllByRole('menuitem')[0]).toHaveFocus();
  });
  it.each([false, true])('T16 T17 leaves the menu on Tab (shift %s)', async (shift) => {
    const user = userEvent.setup();
    mount();
    const trigger = await screen.findByRole('button', { name: /^Account:/ });
    await user.click(trigger);
    await user.tab({ shift });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).not.toHaveFocus();
  });
  it('T19 closes on external focus and pointer without grabbing focus', async () => {
    const user = userEvent.setup();
    mount();
    render(<button>Outside</button>);
    const trigger = await screen.findByRole('button', { name: /^Account:/ });
    const outside = screen.getByText('Outside');
    await user.click(trigger);
    outside.focus();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await user.click(trigger);
    await user.click(outside);
    expect(outside).toHaveFocus();
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('T21 T22 T23 keeps focus during pending global logout and rejection', async () => {
    let reject!: (reason: Error) => void;
    mocks.signOut.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole('button', { name: /^Account:/ }));
    await user.keyboard('{End}{Enter}{Enter}');
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'global' });
    const item = screen.getByRole('menuitem', { name: 'Log out of all devices' });
    expect(item).toHaveFocus();
    expect(item).toHaveAttribute('aria-disabled', 'true');
    reject(new Error('Sign-out rejected'));
    expect(await screen.findByText('Sign-out rejected')).toBeVisible();
    expect(item).toHaveFocus();
    expect(item).toHaveAttribute('aria-disabled', 'false');
  });
});

it('stops local sign-out before auth when pending edits cannot be saved', async () => {
  const user = userEvent.setup();
  renderTopbar();
  await user.click(await screen.findByRole('button', { name: /^Account:/ }));
  const unregister = registerFlush(() => {
    throw new Error('full');
  });
  try {
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(await screen.findByText(/Sign-out paused/)).toBeInTheDocument();
  } finally {
    unregister();
  }
});

it('identifies the current workspace without disclosing another account or its data', async () => {
  localStorage.setItem(
    'studydesk.profile.hidden-user.studydesk.timetable',
    JSON.stringify({ v: 2, data: ['secret-record'] }),
  );
  render(
    <MemoryRouter>
      <AccountProfileProvider>
        <AppStoreProvider>
          <AppShell />
        </AppStoreProvider>
      </AccountProfileProvider>
    </MemoryRouter>,
  );
  const notice = await screen.findByText(/Another local workspace/);
  expect(notice).toHaveTextContent('popover@example.com');
  expect(document.body).not.toHaveTextContent(/hidden-user|secret-record/);
});
