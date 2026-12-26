import { watchSnapshots } from '../../store/localSnapshots';
import { isDemo, workspaceUrl } from '../../lib/demo';
import { applyShellUpdate, watchShell } from '../../lib/serviceWorker';
import { useCallback, useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { Topbar } from './Topbar';
import { SearchPalette } from '../SearchPalette';
import { useAccountProfile } from '../../features/sync/AccountProfile';
import { getInMemoryPersistentValue } from '../../store/usePersistentState';
import { downloadRecovery } from '../../store/backup';
import { useTimer } from '../../features/timer/TimerProvider';
import { retryProfileSave, getProfileStorageKey } from '../../lib/safeStorage';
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
  const { toast, storageError } = useStore();
  const [snapshotFailed, setSnapshotFailed] = useState(false);
  useEffect(() => {
    if (!isDemo && profileId) return watchSnapshots(profileId, setSnapshotFailed);
  }, [profileId]);
  const [showBackup, setShowBackup] = useState(true);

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

        {snapshotFailed && (
          <aside className="backup-reminder" role="status">
            Automatic snapshot unavailable.{' '}
            <Link to="/settings">Review recovery and export a backup</Link>
          </aside>
        )}
        {!isDemo && storageError && <StorageWarning message={storageError} />}
        {!isDemo && !snapshotFailed && !storageError && showBackup && pathname === '/today' && (
          <aside className="backup-reminder" aria-label="Backup reminder">
            <span>
              This workspace uses browser storage. Keep a separate ZIP copy before clearing site
              data or changing devices.
            </span>
            <Link to="/settings">Back up workspace</Link>
            <button
              type="button"
              aria-label="Remind me about backups later"
              onClick={() => setShowBackup(false)}
            >
              Later
            </button>
          </aside>
        )}

        <main id="main-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}

function StorageWarning({ message }: { message: string }) {
  const { profileId } = useAccountProfile();
  const timer = useTimer();
  const { toast, dismissStorageError } = useStore();
  const [feedback, setFeedback] = useState('');
  function retry() {
    try {
      retryProfileSave(profileId);
      if (
        [...Object.values(KEYS), EXAM_TIMETABLE_KEY].some(
          (key) => getInMemoryPersistentValue(key)?.unreadable,
        )
      ) {
        setFeedback(
          'Some records could not be loaded. Export a recovery copy before reloading to check them.',
        );
        return;
      }
      dismissStorageError();
      toast({
        tone: 'success',
        message: 'Storage is available. Recheck any failed uploads and export a ZIP in Settings.',
      });
    } catch {
      setFeedback('Saving still failed. Keep this tab open and export a recovery copy.');
    }
  }
  function recover() {
    try {
      downloadRecovery(profileId, timer?.timer.recoveryStats);
      setFeedback(
        'Download requested. Check your Downloads folder. Browser saving still needs attention.',
      );
    } catch (error) {
      setFeedback(
        'Recovery export failed. ' +
          (error instanceof Error ? error.message : 'Check your browser download settings.'),
      );
    }
  }
  return (
    <div role="alert" className="sd-notice storage-warning">
      <span>
        <strong>Storage warning.</strong> {message} Changes may be unsaved. Keep this tab open.
        Export a recovery JSON now to keep the records in this tab, including pending edits. Study
        Materials and attachments are excluded.
        {feedback && <span className="storage-feedback">{feedback}</span>}
      </span>
      <button className="pill s" type="button" onClick={recover}>
        Export recovery copy
      </button>
      <button className="pill d s" type="button" onClick={retry}>
        Retry saving
      </button>
    </div>
  );
}
