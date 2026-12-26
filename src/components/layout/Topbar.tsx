import { isDemo } from '../../lib/demo';
import { flushProfile } from '../../lib/safeStorage';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { useMenuFocus } from '../../hooks/useMenuFocus';

import { supabase } from '../../lib/supabase';
import { useAccountProfile } from '../../features/sync/AccountProfile';
import { useStore } from '../../store/AppStore';
import { SafeLink } from '../../reference/Reference';
import { isSpaceActive, NAV_SPACES } from './nav';

import { DaylineMark, DaylineRuler } from './Dayline';

function profileName(email?: string): string {
  return email?.split('@')[0] || 'Account';
}

export function Topbar({ pathname, onOpenSearch }: { pathname: string; onOpenSearch: () => void }) {
  const { session } = useAccountProfile();
  const { settings, toast } = useStore();
  const {
    menuOpen,
    setMenuOpen,
    accountMenuId,
    containerRef,
    menuRef,
    triggerRef,
    handleMenuKeyDown,
    closeMenuAndRestoreFocus,
  } = useMenuFocus();
  const [busy, setBusy] = useState(false);
  const signOut = async (scope: 'local' | 'global') => {
    if (busy) return;
    if (!supabase) {
      toast({
        message: 'Sign-out is unavailable because Supabase is not configured.',
        tone: 'warning',
      });
      return;
    }
    setBusy(true);
    try {
      try {
        flushProfile(session?.user.id ?? null);
      } catch {
        throw new Error(
          'Sign-out paused. Changes are unsaved. Keep this tab open, check browser storage and retry.',
        );
      }
      const { error } = await supabase.auth.signOut({ scope });
      if (error) throw error;
      closeMenuAndRestoreFocus();
    } catch (error) {
      toast({
        message: error instanceof Error ? error.message : 'Could not sign out.',
        tone: 'danger',
      });
    } finally {
      setBusy(false);
    }
  };

  const displayName =
    settings.displayName.trim() ||
    (session?.user.user_metadata?.full_name as string | undefined) ||
    profileName(session?.user.email);

  return (
    <header className="masthead">
      <SafeLink className="wordmark" to="/today">
        <DaylineMark />
        Oroquill
      </SafeLink>
      <nav className="dayline-nav" aria-label="Main">
        {NAV_SPACES.map((space) => {
          const active = isSpaceActive(space, pathname);
          return (
            <SafeLink key={space.path} to={space.path} aria-current={active ? 'page' : undefined}>
              <space.icon aria-hidden="true" size={20} strokeWidth={1.7} />
              {space.label}
            </SafeLink>
          );
        })}
      </nav>

      <div className="masthead-tools">
        <button
          type="button"
          className="open-search"
          aria-label="Search Oroquill"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+k Meta+k"
          onClick={onOpenSearch}
        >
          <Search size={18} aria-hidden="true" />
          <span>Search</span>
          <kbd aria-hidden="true">
            {/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl '}K
          </kbd>
        </button>
        {!isDemo && (
          <div className="account" ref={containerRef}>
            <button
              ref={triggerRef}
              onKeyDown={handleMenuKeyDown}
              type="button"
              aria-label={`Account: ${displayName}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? accountMenuId : undefined}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span aria-hidden="true">{Array.from(displayName)[0]?.toLocaleUpperCase()}</span>
            </button>
            {menuOpen && (
              <section className="me-popover" aria-label="Account menu">
                <strong>{displayName}</strong>
                <p id={accountMenuId + '-description'}>
                  {session?.user.email ?? 'Signed in on this device'}
                </p>
                <div
                  id={accountMenuId}
                  ref={menuRef}
                  onKeyDown={handleMenuKeyDown}
                  role="menu"
                  aria-label="Account menu"
                  tabIndex={-1}
                  aria-describedby={accountMenuId + '-description'}
                >
                  <div role="presentation">
                    <SafeLink
                      role="menuitem"
                      tabIndex={-1}
                      to="/privacy"
                      onClick={() => setMenuOpen(false)}
                    >
                      Privacy Policy
                    </SafeLink>
                    <SafeLink
                      role="menuitem"
                      tabIndex={-1}
                      to="/terms"
                      onClick={() => setMenuOpen(false)}
                    >
                      Terms of Service
                    </SafeLink>
                  </div>
                  <AccountAction
                    busy={busy}
                    onClick={() => void signOut('local')}
                    label="Log out"
                  />
                  <AccountAction
                    busy={busy}
                    onClick={() => void signOut('global')}
                    label="Log out of all devices"
                  />
                </div>
              </section>
            )}
          </div>
        )}
      </div>
      {pathname.replace(/\/$/, '') === '/today' ? (
        <div className="dayline-seam" aria-hidden="true" />
      ) : (
        <DaylineRuler />
      )}
    </header>
  );
}

function AccountAction({
  label,
  onClick,
  busy,
}: {
  label: string;
  onClick: () => void;
  busy: boolean;
}) {
  return (
    <button type="button" role="menuitem" tabIndex={-1} aria-disabled={busy} onClick={onClick}>
      {label}
    </button>
  );
}
