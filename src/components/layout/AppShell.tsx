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

  useEffect(() => {
    const announce = () => setUpdateAvailable(true);
    window.addEventListener('studydesk:update-available', announce);
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistration().then((registration) => {
        if (registration?.waiting && navigator.serviceWorker.controller) announce();
      });
    }
    return () => window.removeEventListener('studydesk:update-available', announce);
  }, []);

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
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const waiting = registration?.waiting;
      if (!waiting) {
        setUpdateAvailable(false);
        return;
      }
      navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
        once: true,
      });
      waiting.postMessage({ type: 'SKIP_WAITING' });
    } catch (error) {
      console.error('[studydesk] could not activate app update', error);
      toast({
        message: 'Could not apply the app update. Reload when online to try again.',
        tone: 'danger',
      });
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

        {updateAvailable && (
          <div role="status" className="sd-notice">
            <span>A StudyDesk update is ready to install.</span>{' '}
            <button type="button" className="pill s" onClick={() => void onApplyUpdate()}>
              Update app
            </button>{' '}
            <button type="button" className="pill d s" onClick={() => setUpdateAvailable(false)}>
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
