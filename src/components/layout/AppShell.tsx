import { isDemo, workspaceUrl } from '../../lib/demo';
import { applyShellUpdate, watchShell } from '../../lib/serviceWorker';
import { useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Topbar } from './Topbar';
import { SearchPalette } from '../SearchPalette';
import { useAccountProfile } from '../../features/sync/AccountProfile';
import { flushProfile, getProfileStorageKey } from '../../lib/safeStorage';
import { EXAM_TIMETABLE_KEY } from '../../store/examTimetable';
import { KEYS, useStore } from '../../store/AppStore';

// Check names only, without reading another profile's records or showing its identity.
function hasOtherWorkspace(id: string) {
  const keys = [...Object.values(KEYS), EXAM_TIMETABLE_KEY].filter((k) => k !== KEYS.settings);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const physical = localStorage.key(i);
      if (
        physical &&
        keys.some(
          (key) =>
            physical === key ||
            (physical.startsWith('studydesk.profile.') &&
              physical.endsWith('.' + key) &&
              physical !== getProfileStorageKey(key, id)),
        )
      )
        return true;
    }
  } catch {
    // Blocked storage is reported by the store.
  }
  return false;
}

export function AppShell() {
  const { session, profileId } = useAccountProfile();
  const [showProfile, setShowProfile] = useState(
    () => !isDemo && profileId && hasOtherWorkspace(profileId),
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const { pathname } = useLocation();
  const { toast, storageError, dismissStorageError } = useStore();

  const [applying, setApplying] = useState(false);
  const [offlineWarning, setOfflineWarning] = useState(false);
  useEffect(
    () =>
      watchShell(
        () => setUpdateAvailable(true),
        () => setOfflineWarning(true),
      ),
    [],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onApplyUpdate = useCallback(async () => {
    setApplying(true);
    try {
      await applyShellUpdate();
      setUpdateAvailable(false);
    } catch {
      toast({
        message:
          'Update could not finish. Check that your edits are saved and any restore has finished, then retry.',
        tone: 'danger',
      });
    } finally {
      setApplying(false);
    }
  }, [toast]);

  return (
    <div className="app">
      <div className="win">
        <a className="skip-main" href="#main-content">
          Skip to main content
        </a>
        <Topbar pathname={pathname} onOpenSearch={() => setSearchOpen(true)} />

        {isDemo && (
          <div className="sd-notice demo-bar">
            <span>
              <strong>Demo workspace</strong> &middot; Edits last until you refresh or leave.
            </span>
            <button type="button" className="pill d s" onClick={() => window.location.reload()}>
              Reset demo
            </button>
            <a className="pill s" href={workspaceUrl}>
              Exit demo
            </a>
          </div>
        )}
        {showProfile && (
          <div role="status" className="sd-notice">
            <span>
              Viewing {session?.user.email || 'your signed-in profile'} on this browser. Another
              local workspace exists here. If records look missing, check which account you used.
              Workspaces stay separate.
            </span>
            <button type="button" className="pill d s" onClick={() => setShowProfile(false)}>
              Dismiss profile notice
            </button>
          </div>
        )}
        {offlineWarning && (
          <div role="status" className="sd-notice">
            Offline support could not be verified. Reconnect and reload to retry.
          </div>
        )}
        {updateAvailable && (
          <div role="status" className="sd-notice">
            <span>An Oroquill update is ready to install.</span>{' '}
            <button
              type="button"
              className="pill s"
              disabled={applying}
              onClick={() => void onApplyUpdate()}
            >
              Update app
            </button>{' '}
            <button
              type="button"
              className="pill d s"
              disabled={applying}
              onClick={() => setUpdateAvailable(false)}
            >
              Later
            </button>
          </div>
        )}

        {storageError && (
          <div role="alert" className="sd-notice">
            <span>{storageError}</span>
            <button
              type="button"
              className="pill d s"
              onClick={() => {
                try {
                  flushProfile(profileId);
                  dismissStorageError();
                } catch {
                  toast({
                    tone: 'danger',
                    message:
                      'Changes are still unsaved. Keep this tab open and check browser storage.',
                  });
                }
              }}
            >
              Retry saving
            </button>{' '}
            <button type="button" className="pill d s" onClick={dismissStorageError}>
              Dismiss
            </button>
          </div>
        )}

        <main id="main-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
