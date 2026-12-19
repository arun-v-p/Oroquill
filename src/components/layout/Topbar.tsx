import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { NavLink } from 'react-router-dom';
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

const MENU_ITEMS = '[role="menuitem"]:not([disabled])';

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
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const accountMenuId = useId();
  const containerRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>(MENU_ITEMS)?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target))
        setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const { key } = event;
    if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(MENU_ITEMS) ?? []);
    if (items.length === 0) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next = 0;
    if (key === 'End') next = items.length - 1;
    else if (key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
    else if (key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1;
    items[next]?.focus();
  };

  const closeMenuAndRestoreFocus = () => {
    setMenuOpen(false);
    triggerRef.current?.focus();
  };

  const signOut = async (scope: 'local' | 'global') => {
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
              <NavLink
                key={space.path}
                to={space.path}
                end={space.end}
                className={active ? 'on' : undefined}
                aria-current={active ? 'page' : undefined}
              >
                {space.label}
              </NavLink>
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
        <span className="me" ref={containerRef}>
          <i aria-hidden="true" />
          <button
            ref={triggerRef}
            type="button"
            aria-label={`Account: ${displayName}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={accountMenuId}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="me-name">{displayName}</span>
            <Icon name="chevron" />
          </button>
          {menuOpen && (
            <section className="me-popover" aria-label="Account menu">
              <div
                id={accountMenuId}
                ref={menuRef}
                role="menu"
                aria-label="Account menu"
                tabIndex={-1}
                onKeyDown={handleMenuKeyDown}
              >
                <p>{session?.user.email ?? 'Signed in on this device'}</p>
                <div role="presentation" style={{ display: 'grid', gap: 4, marginBottom: 8 }}>
                  <SafeLink
                    role="menuitem"
                    to="/privacy"
                    style={{ color: 'var(--sd-muted)', fontSize: 12 }}
                    onClick={() => setMenuOpen(false)}
                  >
                    Privacy Policy
                  </SafeLink>
                  <SafeLink
                    role="menuitem"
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
        </span>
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
    <button type="button" role="menuitem" className="pill d s" disabled={busy} onClick={onClick}>
      {label}
    </button>
  );
}
