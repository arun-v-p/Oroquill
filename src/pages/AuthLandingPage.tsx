import { demoUrl } from '../lib/demo';
import { DaylineMark } from '../components/layout/Dayline';
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAccountProfile } from '../features/sync/AccountProfile';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

type AuthMode = 'signin' | 'signup';
type FeedbackKind = 'error' | 'warning' | 'success' | 'loading';
type Feedback = { kind: FeedbackKind; message: string } | null;
type FieldErrors = { email?: string; password?: string };

const UNCONFIGURED_MESSAGE =
  'Sign-in and account creation are unavailable because Supabase is not configured for this deployment.';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.63h6.46a5.52 5.52 0 0 1-2.4 3.62v3.01h3.88c2.27-2.09 3.58-5.17 3.58-8.81Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.94-2.92l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.11A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.27A7.2 7.2 0 0 1 4.91 12c0-.79.14-1.55.38-2.27V6.62H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4.01-3.11Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4.01 3.11C6.23 6.88 8.88 4.77 12 4.77Z"
      />
    </svg>
  );
}

function containsControlCharacters(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 0x20 || code === 0x7f;
  });
}

function safeDestination(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    containsControlCharacters(value)
  ) {
    return null;
  }
  return value;
}

function destinationFromState(state: unknown): string | null {
  if (!state || typeof state !== 'object' || !('from' in state)) return null;
  return safeDestination(state.from);
}

function validateEmail(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return 'Enter your email address.';
  if (!EMAIL_PATTERN.test(trimmed)) return 'Enter a valid email address.';
  return undefined;
}

function validatePassword(value: string, mode: AuthMode): string | undefined {
  if (!value) return 'Enter your password.';
  if (mode === 'signup' && value.length < 6) return 'Password must be at least 6 characters.';
  return undefined;
}

export function AuthLandingPage() {
  const { session } = useAccountProfile();
  const location = useLocation();
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const signInTabRef = useRef<HTMLButtonElement>(null);
  const signUpTabRef = useRef<HTMLButtonElement>(null);

  const queryDestination = safeDestination(new URLSearchParams(location.search).get('next'));
  const destination = destinationFromState(location.state) ?? queryDestination ?? '/today';

  if (session) return <Navigate to={destination} replace />;

  const callbackUrl = () => {
    const url = new URL(import.meta.env.BASE_URL, window.location.origin);
    url.searchParams.set('next', destination);
    return url.toString();
  };

  const switchMode = (next: AuthMode) => {
    if (busy || next === mode) return;
    setMode(next);
    setPassword('');
    setShowPassword(false);
    setFieldErrors({});
    setFeedback(null);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (busy) return;
    let next: AuthMode | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      next = mode === 'signin' ? 'signup' : 'signin';
    } else if (event.key === 'Home') {
      next = 'signin';
    } else if (event.key === 'End') {
      next = 'signup';
    }
    if (!next) return;
    event.preventDefault();
    if (next !== mode) switchMode(next);
    (next === 'signin' ? signInTabRef : signUpTabRef).current?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const errors: FieldErrors = {};
    const emailError = validateEmail(email);
    const passwordError = validatePassword(password, mode);
    if (emailError) errors.email = emailError;
    if (passwordError) errors.password = passwordError;

    if (errors.email || errors.password) {
      setFieldErrors(errors);
      setFeedback({ kind: 'error', message: 'Check the highlighted fields and try again.' });
      (errors.email ? emailRef : passwordRef).current?.focus();
      return;
    }

    setFieldErrors({});
    const client = supabase;
    if (!isSupabaseConfigured || !client) {
      setFeedback({ kind: 'warning', message: UNCONFIGURED_MESSAGE });
      return;
    }

    const trimmedEmail = email.trim();
    setBusy(true);
    setFeedback({
      kind: 'loading',
      message: mode === 'signin' ? 'Signing in…' : 'Creating your account…',
    });

    try {
      if (mode === 'signin') {
        const { data, error } = await client.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) throw error;
        setFeedback(
          data.session
            ? { kind: 'success', message: 'Signed in. Opening your workspace…' }
            : {
                kind: 'warning',
                message:
                  'Sign-in did not create a session. Confirm your email address or try again.',
              },
        );
      } else {
        const { data, error } = await client.auth.signUp({
          email: trimmedEmail,
          password,
          options: { emailRedirectTo: callbackUrl() },
        });
        if (error) throw error;
        setFeedback({
          kind: 'success',
          message: data.session
            ? 'Account created. Opening your workspace…'
            : 'Account created. Check your inbox to confirm your email, then sign in.',
        });
      }
    } catch (error) {
      setFeedback({
        kind: 'error',
        message:
          error instanceof Error && error.message
            ? error.message
            : mode === 'signin'
              ? 'Could not sign in. Please try again.'
              : 'Could not create your account. Please try again.',
      });
    } finally {
      setBusy(false);
    }
  };

  const signInWithGoogle = async () => {
    if (busy) return;

    setFieldErrors({});
    const client = supabase;
    if (!isSupabaseConfigured || !client) {
      setFeedback({ kind: 'warning', message: UNCONFIGURED_MESSAGE });
      return;
    }

    setBusy(true);
    setGoogleBusy(true);
    setFeedback({ kind: 'loading', message: 'Connecting to Google…' });

    try {
      const { error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: callbackUrl() },
      });
      if (error) throw error;
    } catch (error) {
      setFeedback({
        kind: 'error',
        message:
          error instanceof Error && error.message
            ? error.message
            : 'Could not start Google sign-in. Please try again.',
      });
      setBusy(false);
      setGoogleBusy(false);
    }
  };

  const banner: Feedback =
    feedback ?? (!isSupabaseConfigured ? { kind: 'warning', message: UNCONFIGURED_MESSAGE } : null);
  const bannerRole = banner?.kind === 'error' ? 'alert' : 'status';
  const emailBusy = busy && !googleBusy;
  const submitLabel = emailBusy
    ? mode === 'signin'
      ? 'Signing in…'
      : 'Creating account…'
    : mode === 'signin'
      ? 'Sign In'
      : 'Create Account';

  return (
    <main className="auth-page">
      <header className="auth-header">
        <DaylineMark />
        <h1 id="auth-title" className="auth-title">
          Oroquill
        </h1>
        <p className="auth-subtitle">
          {mode === 'signin'
            ? 'Sign in to your local-first academic workspace'
            : 'Create your local-first academic workspace'}
        </p>
        <a className="pill d demo-entry" href={demoUrl}>
          Explore demo <span aria-hidden="true">&rarr;</span>
        </a>
        <svg className="auth-landscape" viewBox="0 0 560 160" fill="none" aria-hidden="true">
          <circle cx="395" cy="44" r="23" fill="var(--sd-marker)" />
          {Array.from({ length: 18 }, (_, i) => (
            <path
              key={i}
              stroke="currentColor"
              strokeWidth=".95"
              d={`M0 ${82 + 4 * i} C90 ${66 + 5 * i} 114 ${8 + 7 * i} 210 ${49 + 5 * i} S328 ${135 - 2 * i} 408 ${95 + 2 * i} S508 ${43 + 5 * i} 560 ${55 + 5 * i}`}
            />
          ))}
        </svg>
      </header>

      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
          <button
            ref={signInTabRef}
            type="button"
            role="tab"
            id="auth-tab-signin"
            aria-selected={mode === 'signin'}
            aria-controls="auth-panel"
            tabIndex={mode === 'signin' ? 0 : -1}
            className={mode === 'signin' ? 'on' : undefined}
            disabled={busy}
            onClick={() => switchMode('signin')}
            onKeyDown={handleTabKeyDown}
          >
            Sign In
          </button>
          <button
            ref={signUpTabRef}
            type="button"
            role="tab"
            id="auth-tab-signup"
            aria-selected={mode === 'signup'}
            aria-controls="auth-panel"
            tabIndex={mode === 'signup' ? 0 : -1}
            className={mode === 'signup' ? 'on' : undefined}
            disabled={busy}
            onClick={() => switchMode('signup')}
            onKeyDown={handleTabKeyDown}
          >
            Create Account
          </button>
        </div>

        <div
          role="tabpanel"
          id="auth-panel"
          aria-labelledby={mode === 'signin' ? 'auth-tab-signin' : 'auth-tab-signup'}
        >
          <form
            className="auth-form"
            noValidate
            aria-busy={busy}
            onSubmit={(event) => void submit(event)}
          >
            <div className="auth-field">
              <label className="auth-label" htmlFor="auth-email">
                Email address
              </label>
              <input
                ref={emailRef}
                id="auth-email"
                name="email"
                className="auth-input"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="you@example.com"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (fieldErrors.email) {
                    setFieldErrors((current) => ({ ...current, email: undefined }));
                  }
                  if (feedback?.kind === 'error' || feedback?.kind === 'success') {
                    setFeedback(null);
                  }
                }}
                required
                disabled={busy}
                aria-invalid={fieldErrors.email ? true : undefined}
                aria-describedby={fieldErrors.email ? 'auth-email-error' : undefined}
              />
              {fieldErrors.email && (
                <p id="auth-email-error" className="auth-field-error">
                  {fieldErrors.email}
                </p>
              )}
            </div>

            <div className="auth-field">
              <label className="auth-label" htmlFor="auth-password">
                Password
              </label>
              <div className="auth-password-wrap">
                <input
                  ref={passwordRef}
                  id="auth-password"
                  name="password"
                  className="auth-input auth-input--password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  placeholder={mode === 'signin' ? 'Enter your password' : 'At least 6 characters'}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (fieldErrors.password) {
                      setFieldErrors((current) => ({ ...current, password: undefined }));
                    }
                    if (feedback?.kind === 'error' || feedback?.kind === 'success') {
                      setFeedback(null);
                    }
                  }}
                  required
                  disabled={busy}
                  aria-invalid={fieldErrors.password ? true : undefined}
                  aria-describedby={fieldErrors.password ? 'auth-password-error' : undefined}
                />
                <button
                  type="button"
                  className="auth-password-toggle"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  aria-controls="auth-password"
                  disabled={busy}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </button>
              </div>
              {fieldErrors.password && (
                <p id="auth-password-error" className="auth-field-error">
                  {fieldErrors.password}
                </p>
              )}
              {mode === 'signup' && !fieldErrors.password && (
                <p className="auth-help">Use at least 6 characters.</p>
              )}
            </div>

            <button
              type="submit"
              className="btn btn--primary auth-submit"
              disabled={busy}
              aria-busy={emailBusy}
            >
              {emailBusy && <LoaderCircle className="auth-spinner" aria-hidden="true" />}
              {submitLabel}
            </button>
          </form>
        </div>

        <div className="auth-divider">
          <span>or</span>
        </div>

        <button
          type="button"
          className="auth-google"
          disabled={busy}
          aria-busy={googleBusy}
          onClick={() => void signInWithGoogle()}
        >
          {googleBusy ? (
            <LoaderCircle className="auth-spinner" aria-hidden="true" />
          ) : (
            <GoogleMark />
          )}
          {googleBusy ? 'Connecting to Google…' : 'Continue with Google'}
        </button>

        <div className="auth-banner-region" aria-live="polite" aria-atomic="true">
          {banner && (
            <p
              className={`auth-banner auth-banner--${banner.kind}`}
              role={bannerRole}
              aria-live="polite"
            >
              {banner.message}
            </p>
          )}
        </div>

        <p className="auth-privacy">
          By continuing, you agree to our <Link to="/terms">Terms of Service</Link> and{' '}
          <Link to="/privacy">Privacy Policy</Link>.
        </p>
      </section>
    </main>
  );
}
