import { applyShellUpdate, watchShell } from '../../lib/serviceWorker';
import { useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Topbar } from './Topbar';
import { SearchPalette } from '../SearchPalette';
import { useStore } from '../../store/AppStore';

export function AppShell() {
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

  // ⌘K / Ctrl+K opens search. The reference shell has no visible search control.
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
        <Topbar
          pathname={pathname}
          navOpen={false}
          onOpenNav={() => undefined}
          onOpenSearch={() => setSearchOpen(true)}
        />

        {offlineWarning && (
          <div role="status" className="sd-notice">
            Offline support could not be verified. Reconnect and reload to retry.
          </div>
        )}
        {updateAvailable && (
          <div role="status" className="sd-notice">
            <span>A StudyDesk update is ready to install.</span>{' '}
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
            <span>{storageError}</span>{' '}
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
