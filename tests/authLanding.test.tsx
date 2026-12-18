import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Session } from '@supabase/supabase-js';
import App from '../src/App';

const mocks = vi.hoisted(() => ({
  configured: true,
  authCallback: null as ((event: string, session: Session | null) => void) | null,
  session: null as Session | null,
  signInWithPassword: vi.fn(),
  signInWithOAuth: vi.fn(),
  signUp: vi.fn(),
}));

vi.mock('../src/lib/supabase', () => {
  const client = {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: mocks.session }, error: null })),
      onAuthStateChange: vi.fn(
        (callback: ((event: string, session: Session | null) => void) | null) => {
          mocks.authCallback = callback;
          callback?.('INITIAL_SESSION', mocks.session);
          return { data: { subscription: { unsubscribe: vi.fn() } } };
        },
      ),
      signInWithPassword: mocks.signInWithPassword,
      signInWithOAuth: mocks.signInWithOAuth,
      signUp: mocks.signUp,
    },
  };
  return {
    get isSupabaseConfigured() {
      return mocks.configured;
    },
    get supabase() {
      return mocks.configured ? client : null;
    },
  };
});

const authenticatedSession = {
  user: { id: 'auth-test-user', email: 'student@example.test' },
} as unknown as Session;

const STYLE_ID = 'studydesk-auth-theme-test-style';

function readSource(...segments: string[]): string {
  return readFileSync(resolve(process.cwd(), 'src', ...segments), 'utf8');
}

function topLevelRootTokenRules(css: string): string[] {
  const parsed = postcss.parse(css);
  const rules: string[] = [];
  parsed.each((node) => {
    if (node.type !== 'rule' || !node.selector.includes(':root')) return;
    const hasToken = node.nodes.some(
      (child) => child.type === 'decl' && child.prop.startsWith('--'),
    );
    if (hasToken) rules.push(node.toString());
  });
  return rules;
}

function installTokenStylesheet(): void {
  document.getElementById(STYLE_ID)?.remove();
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = [
    ...topLevelRootTokenRules(readSource('theme.css')),
    ...topLevelRootTokenRules(readSource('reference', 'reference.css')),
  ].join('\n');
  document.head.appendChild(style);
}

async function findAuthHeading() {
  return screen.findByRole('heading', { level: 1, name: 'StudyDesk' });
}

beforeEach(() => {
  mocks.configured = true;
  mocks.authCallback = null;
  mocks.session = null;
  mocks.signInWithPassword.mockReset().mockResolvedValue({
    data: { user: authenticatedSession.user, session: authenticatedSession },
    error: null,
  });
  mocks.signInWithOAuth.mockReset().mockResolvedValue({
    data: { provider: 'google', url: 'https://accounts.google.com/o/oauth2/v2/auth' },
    error: null,
  });
  mocks.signUp.mockReset().mockResolvedValue({
    data: { user: null, session: null },
    error: null,
  });
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  document.getElementById(STYLE_ID)?.remove();
  delete document.documentElement.dataset.theme;
});

describe('authentication landing and route protection', () => {
  it('renders the Dark Glass auth gate and signs in with email + password while keeping the destination', async () => {
    window.history.replaceState({}, '', '/notes?filter=course');
    const user = userEvent.setup();
    render(<App />);

    expect(await findAuthHeading()).toBeVisible();
    expect(screen.getByText('Sign in to your local-first academic workspace')).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Sign In' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Create Account' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(
      screen.queryByRole('button', { name: /guest|anonymous|continue without/i }),
    ).not.toBeInTheDocument();

    const email = screen.getByRole('textbox', { name: /email address/i });
    const password = screen.getByLabelText(/^password$/i);
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('autocomplete', 'email');
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('autocomplete', 'current-password');

    await user.click(screen.getByRole('button', { name: /show password/i }));
    expect(password).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: /hide password/i })).toBeVisible();

    await user.type(email, 'reader@example.test');
    await user.type(password, 'correct-horse');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() =>
      expect(mocks.signInWithPassword).toHaveBeenCalledWith({
        email: 'reader@example.test',
        password: 'correct-horse',
      }),
    );
    expect(await screen.findByText(/signed in\. opening your workspace/i)).toBeVisible();

    act(() => {
      mocks.authCallback?.('SIGNED_IN', authenticatedSession);
    });
    expect(await screen.findByRole('heading', { name: /^notes$/i })).toBeVisible();
    expect(window.location.pathname).toBe('/notes');
    expect(window.location.search).toBe('?filter=course');
  });

  it('toggles to Create Account, validates fields, and signs up with the intended redirect', async () => {
    window.history.replaceState({}, '', '/calendar');
    const user = userEvent.setup();
    render(<App />);
    await findAuthHeading();

    const signInTab = screen.getByRole('tab', { name: 'Sign In' });
    const signUpTab = screen.getByRole('tab', { name: 'Create Account' });
    await user.click(signUpTab);
    expect(signUpTab).toHaveAttribute('aria-selected', 'true');
    expect(signInTab).toHaveAttribute('aria-selected', 'false');

    const email = screen.getByRole('textbox', { name: /email address/i });
    const password = screen.getByLabelText(/^password$/i);
    expect(password).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByText('Use at least 6 characters.')).toBeVisible();

    await user.click(screen.getByRole('button', { name: /^create account$/i }));
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(password).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAccessibleDescription('Enter your email address.');
    expect(password).toHaveAccessibleDescription('Enter your password.');
    expect(await screen.findByRole('alert')).toHaveTextContent(/highlighted fields/i);
    expect(mocks.signUp).not.toHaveBeenCalled();

    await user.type(email, 'not-an-email');
    await user.type(password, 'short');
    await user.click(screen.getByRole('button', { name: /^create account$/i }));
    expect(screen.getByLabelText(/^password$/i)).toHaveAccessibleDescription(
      'Password must be at least 6 characters.',
    );
    expect(screen.getByRole('textbox', { name: /email address/i })).toHaveAccessibleDescription(
      'Enter a valid email address.',
    );
    expect(mocks.signUp).not.toHaveBeenCalled();

    await user.clear(email);
    await user.type(email, 'new@example.test');
    await user.clear(password);
    await user.type(password, 'secret123');
    await user.click(screen.getByRole('button', { name: /^create account$/i }));

    await waitFor(() => expect(mocks.signUp).toHaveBeenCalledOnce());
    const request = mocks.signUp.mock.calls[0]?.[0] as {
      email: string;
      password: string;
      options: { emailRedirectTo: string };
    };
    expect(request.email).toBe('new@example.test');
    expect(request.password).toBe('secret123');
    const redirect = new URL(request.options.emailRedirectTo);
    expect(redirect.searchParams.get('next')).toBe('/calendar');
    expect(await screen.findByText(/check your inbox to confirm your email/i)).toBeVisible();
  });

  it('disables the form and announces progress while a sign-in request is in flight', async () => {
    let resolveRequest!: (value: unknown) => void;
    mocks.signInWithPassword.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );
    const user = userEvent.setup();
    render(<App />);
    await findAuthHeading();

    const email = screen.getByRole('textbox', { name: /email address/i });
    const password = screen.getByLabelText(/^password$/i);
    const toggle = screen.getByRole('button', { name: /show password/i });
    const submit = screen.getByRole('button', { name: /^sign in$/i });

    await user.type(email, 'reader@example.test');
    await user.type(password, 'correct-horse');
    await user.click(submit);

    await waitFor(() => expect(submit).toBeDisabled());
    expect(submit).toHaveTextContent(/signing in/i);
    expect(email).toBeDisabled();
    expect(password).toBeDisabled();
    expect(toggle).toBeDisabled();
    expect(screen.getByRole('tab', { name: 'Sign In' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(/signing in/i);

    await act(async () => {
      resolveRequest({
        data: { user: authenticatedSession.user, session: authenticatedSession },
        error: null,
      });
      await Promise.resolve();
    });
    await waitFor(() => expect(submit).not.toBeDisabled());
  });

  it('does not claim success if the auth provider returns no session', async () => {
    mocks.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: null,
    });
    const user = userEvent.setup();
    render(<App />);
    await findAuthHeading();

    await user.type(screen.getByRole('textbox', { name: /email address/i }), 'reader@example.test');
    await user.type(screen.getByLabelText(/^password$/i), 'correct-horse');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(/did not create a session/i);
    expect(screen.queryByText(/signed in\. opening your workspace/i)).not.toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });

  it('starts Google OAuth with the preserved destination and keeps the form locked while redirecting', async () => {
    window.history.replaceState({}, '', '/calendar?view=week');
    let resolveOAuth!: (value: unknown) => void;
    mocks.signInWithOAuth.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOAuth = resolve;
      }),
    );
    const user = userEvent.setup();
    render(<App />);
    await findAuthHeading();

    expect(screen.getByText('or')).toBeVisible();
    const google = screen.getByRole('button', { name: 'Continue with Google' });
    expect(google).toBeEnabled();
    await user.click(google);

    await waitFor(() => expect(mocks.signInWithOAuth).toHaveBeenCalledOnce());
    const request = mocks.signInWithOAuth.mock.calls[0]?.[0] as {
      provider: string;
      options: { redirectTo: string };
    };
    expect(request.provider).toBe('google');
    const redirect = new URL(request.options.redirectTo);
    expect(redirect.origin).toBe(window.location.origin);
    expect(redirect.pathname).toBe(import.meta.env.BASE_URL);
    expect(redirect.searchParams.get('next')).toBe('/calendar?view=week');

    expect(google).toBeDisabled();
    expect(google).toHaveTextContent(/connecting to google/i);
    expect(screen.getByRole('textbox', { name: /email address/i })).toBeDisabled();
    expect(screen.getByLabelText(/^password$/i)).toBeDisabled();
    expect(screen.getByRole('tab', { name: 'Sign In' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(/connecting to google/i);

    await act(async () => {
      resolveOAuth({
        data: { provider: 'google', url: 'https://accounts.google.com/o/oauth2/v2/auth' },
        error: null,
      });
      await Promise.resolve();
    });
  });

  it('reports a Google OAuth startup error and unlocks the form', async () => {
    mocks.signInWithOAuth.mockResolvedValueOnce({
      data: { provider: 'google', url: null },
      error: new Error('Google sign-in is not enabled'),
    });
    const user = userEvent.setup();
    render(<App />);
    await findAuthHeading();

    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Google sign-in is not enabled');
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: /email address/i })).toBeEnabled();
  });

  it('shows a truthful inline warning when Google sign-in is unconfigured', async () => {
    mocks.configured = false;
    const user = userEvent.setup();
    render(<App />);
    await findAuthHeading();

    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));

    expect(screen.getByRole('status')).toHaveTextContent(/supabase is not configured/i);
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('shows an honest inline error when sign-in fails and keeps private routes closed', async () => {
    mocks.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: new Error('Invalid login credentials'),
    });
    const user = userEvent.setup();
    render(<App />);
    await findAuthHeading();

    await user.type(screen.getByRole('textbox', { name: /email address/i }), 'reader@example.test');
    await user.type(screen.getByLabelText(/^password$/i), 'wrong-password');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Invalid login credentials');
    expect(alert).toHaveAttribute('aria-live', 'polite');
    expect(
      screen.queryByRole('heading', { level: 1, name: /stay on track today/i }),
    ).not.toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });

  it('shows a truthful inline warning and never fakes success when Supabase is unconfigured', async () => {
    mocks.configured = false;
    const user = userEvent.setup();
    render(<App />);
    await findAuthHeading();

    const warning = screen.getByRole('status');
    expect(warning).toHaveTextContent(/supabase is not configured/i);
    expect(warning).toHaveAttribute('aria-live', 'polite');

    await user.type(screen.getByRole('textbox', { name: /email address/i }), 'reader@example.test');
    await user.type(screen.getByLabelText(/^password$/i), 'correct-horse');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(/supabase is not configured/i);
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('heading', { level: 1, name: /stay on track today/i }),
    ).not.toBeInTheDocument();
  });

  it('uses semantic --sd-* tokens, --sd-ring focus outlines, and accessible fields in both themes', async () => {
    const referenceCss = readSource('reference', 'reference.css');
    expect(referenceCss).toMatch(/\.auth-page\s*\{[^}]*var\(--sd-bg\)/s);
    expect(referenceCss).toMatch(/\.auth-card\s*\{[^}]*var\(--sd-surface\)/s);
    expect(referenceCss).toMatch(
      /\.auth-page :focus-visible\s*\{[^}]*outline:\s*2px solid var\(--sd-ring\)/s,
    );
    expect(referenceCss).toMatch(
      /\.auth-page \.auth-submit\s*\{[^}]*background:\s*var\(--sd-accent\)[^}]*color:\s*var\(--sd-accent-fg\)/s,
    );
    expect(referenceCss).not.toContain('#c4b5fd');
    expect(referenceCss).not.toContain('#160d2b');

    installTokenStylesheet();
    const root = document.documentElement;
    root.dataset.theme = 'light';
    expect(getComputedStyle(root).getPropertyValue('--sd-accent').trim()).toBe('#3157d5');
    expect(getComputedStyle(root).getPropertyValue('--sd-ring').trim()).toBe('#3157d5');
    expect(getComputedStyle(root).getPropertyValue('--sd-bg').trim()).toBe('#fafaf8');

    root.dataset.theme = 'dark';
    expect(getComputedStyle(root).getPropertyValue('--sd-accent').trim()).toBe('#ffb02e');
    expect(getComputedStyle(root).getPropertyValue('--sd-ring').trim()).toBe('#ffb02e');
    expect(getComputedStyle(root).getPropertyValue('--sd-bg').trim()).toBe('#060607');

    const user = userEvent.setup();
    render(<App />);
    await findAuthHeading();

    expect(screen.getByRole('tablist', { name: /authentication mode/i })).toBeVisible();
    const email = screen.getByRole('textbox', { name: /email address/i });
    const password = screen.getByLabelText(/^password$/i);
    expect(email).toBeRequired();
    expect(password).toBeRequired();
    expect(email).toHaveAccessibleName(/email address/i);
    expect(password).toHaveAccessibleName(/^password$/i);

    const signInTab = screen.getByRole('tab', { name: 'Sign In' });
    signInTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Create Account' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Create Account' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('returns to the landing page when the active Supabase session signs out', async () => {
    mocks.session = authenticatedSession;
    render(<App />);
    expect(
      await screen.findByRole('heading', { level: 1, name: /stay on track today/i }),
    ).toBeVisible();

    act(() => mocks.authCallback?.('SIGNED_OUT', null));

    expect(await findAuthHeading()).toBeVisible();
    expect(
      screen.queryByRole('heading', { level: 1, name: /stay on track today/i }),
    ).not.toBeInTheDocument();
  });
});
