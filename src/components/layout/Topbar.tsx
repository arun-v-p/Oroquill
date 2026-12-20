import { useEffect, useState } from 'react';
import { useMenuFocus } from '../../hooks/useMenuFocus';

import { supabase } from '../../lib/supabase';
import { useAccountProfile } from '../../features/sync/AccountProfile';
import { useStore } from '../../store/AppStore';
import { IB, Icon, SafeLink } from '../../reference/Reference';
import { isSpaceActive, NAV_SPACES } from './nav';

/** The reference shell has a single horizontal rail; each section renders its
 *  own pill sub-navigation immediately below the header. */
function profileName(email?: string): string {
  return email?.split('@')[0] || 'Account';
}

export function Topbar({
  pathname,
}: {
  pathname: string;
  navOpen: boolean;
  onOpenNav: () => void;
  onOpenSearch: () => void;
}) {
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
  useEffect(() => {
    const link = document.querySelector<HTMLElement>('.top nav a.on');
    const rail = link?.parentElement;
    if (link && rail && rail.scrollWidth > rail.clientWidth) rail.scrollLeft = link.offsetLeft;
  }, [pathname]);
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
    <>
      <header className="top">
        <b className="logo" aria-hidden="true" />
        <nav aria-label="Main">
          {NAV_SPACES.map((space) => {
            const active = isSpaceActive(space, pathname);
            return (
              <SafeLink
                key={space.path}
                to={space.path}
                onFocus={(event) =>
                  event.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
                }

                className={active ? 'on' : undefined}
                aria-current={active ? 'page' : undefined}
              >
                {space.label}
              </SafeLink>
            );
          })}
        </nav>
        <IB
          label="Invite — community invitations are not available yet"
          title="Community invitations are not available yet"
          disabled
        >
          <Icon name="invite" />
        </IB>
        <IB
          label="Notifications — notifications are not available yet"
          title="Notifications are not available yet"
          disabled
        >
          <Icon name="bell" />
        </IB>
        <div className="me" ref={containerRef}>
          <i aria-hidden="true" />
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
            <span className="me-name">{displayName}</span>
            <Icon name="chevron" />
          </button>
          {menuOpen && (
            <section className="me-popover" aria-label="Account menu">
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
                <div role="presentation" style={{ display: 'grid', gap: 4, marginBottom: 8 }}>
                  <SafeLink
                    role="menuitem"
                    tabIndex={-1}
                    to="/privacy"
                    style={{ color: 'var(--sd-muted)', fontSize: 12 }}
                    onClick={() => setMenuOpen(false)}
                  >
                    Privacy Policy
                  </SafeLink>
                  <SafeLink
                    role="menuitem"
                    tabIndex={-1}
                    to="/terms"
                    style={{ color: 'var(--sd-muted)', fontSize: 12 }}
                    onClick={() => setMenuOpen(false)}
                  >
                    Terms of Service
                  </SafeLink>
                </div>
                <PillAction busy={busy} onClick={() => void signOut('local')} label="Log out" />
                <PillAction
                  busy={busy}
                  onClick={() => void signOut('global')}
                  label="Log out of all devices"
                />
              </div>
            </section>
          )}
        </div>
      </header>
    </>
  );
}

function PillAction({
  label,
  onClick,
  busy,
}: {
  label: string;
  onClick: () => void;
  busy: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="pill d s"
      aria-disabled={busy}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
