import { useEffect, useState } from 'react';
import {
  listSnapshots,
  saveSnapshot,
  recoverSnapshot,
  UPDATED,
  LIMIT,
  type LocalSnapshot,
} from '../../store/localSnapshots';

type Protection = 'checking' | 'available' | 'granted' | 'declined' | 'unsupported' | 'error';
const messages: Record<Protection, string> = {
  checking: 'Checking browser storage protection...',
  available: 'Ask the browser to protect this site from automatic storage eviction.',
  granted: 'Persistent storage is enabled for this site. You can still clear site data.',
  declined: 'The browser declined persistent storage. Keep a separate ZIP backup.',
  unsupported: 'This browser does not offer a persistence request. Keep a separate ZIP backup.',
  error: 'Unable to check or request storage protection. Keep a separate ZIP backup.',
};
export async function protection(request = false): Promise<Protection> {
  try {
    const manager: Partial<StorageManager> | undefined = navigator.storage;
    if (request && manager?.persist) return (await manager.persist()) ? 'granted' : 'declined';
    if (await manager?.persisted?.()) return 'granted';
    return manager?.persist ? 'available' : 'unsupported';
  } catch {
    return 'error';
  }
}

export function RecoverySettings({ id }: { id: string }) {
  const [state, setState] = useState<Protection>('checking');
  const [entries, setEntries] = useState<LocalSnapshot[]>([]);
  const [selected, setSelected] = useState<LocalSnapshot>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    let revision = 0;
    void protection().then((value) => {
      if (active) setState(value);
    });
    const refresh = () => {
      const current = ++revision;
      void listSnapshots(id)
        .then((items) => {
          if (active && current === revision) {
            setEntries(items);
            setUnavailable(false);
          }
        })
        .catch(() => {
          if (active && current === revision) setUnavailable(true);
        });
    };
    refresh();
    window.addEventListener(UPDATED, refresh);
    return () => {
      active = false;
      window.removeEventListener(UPDATED, refresh);
    };
  }, [id]);
  async function run(entry?: LocalSnapshot) {
    setBusy(true);
    setMessage('');
    try {
      if (entry) {
        await recoverSnapshot(id, entry);
        setMessage('Local records restored. Study Materials and attachments were left unchanged.');
      } else {
        const saved = await saveSnapshot(id, true);
        setMessage(
          saved
            ? 'Snapshot saved. Identical records reuse the latest copy.'
            : 'There are no saved records to snapshot yet.',
        );
      }
      setSelected(undefined);
    } catch {
      setMessage(
        entry
          ? 'Restore failed. Check storage access, free space and record versions before retrying.'
          : 'Snapshot failed. Check storage access and export a recovery copy if records are damaged.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="local-recovery">
      <h3>Browser storage protection</h3>
      <p>{messages[state]}</p>
      {['available', 'declined', 'error'].includes(state) && (
        <button
          type="button"
          className="pill s"
          onClick={() => {
            setState('checking');
            void protection(true).then(setState);
          }}
        >
          Request persistent storage
        </button>
      )}
      <h3>Local recovery snapshots</h3>
      <p>
        Up to {LIMIT} recent versions of this profile on this browser. Edits within ten minutes are
        grouped. Snapshots exclude Study Materials and attachments and disappear if you clear site
        data.
      </p>
      {unavailable ? (
        <p role="status">Snapshot history unavailable. Export a ZIP to protect your records.</p>
      ) : (
        <>
          <button className="pill s" type="button" disabled={busy} onClick={() => void run()}>
            Save snapshot now
          </button>
          {entries.length === 0 && (
            <p>No snapshots yet. Your first saved records will start the history.</p>
          )}
          {entries.map((entry, index) => (
            <div className="snapshot-row" key={entry.created + '-' + index}>
              <time dateTime={new Date(entry.created).toISOString()}>
                {new Date(entry.created).toLocaleString()}
              </time>
              <button
                type="button"
                className="pill s"
                disabled={busy}
                onClick={() => {
                  setSelected(entry);
                  setMessage('');
                }}
              >
                Restore snapshot
              </button>
            </div>
          ))}
        </>
      )}
      {selected && (
        <div className="dw">
          <p>
            Replace records, settings and timer totals with the snapshot from{' '}
            {new Date(selected.created).toLocaleString()}? Export a ZIP first. Damaged records
            cannot be saved as a new snapshot.
          </p>
          <button
            type="button"
            className="pill d s"
            disabled={busy}
            onClick={() => void run(selected)}
          >
            Confirm restore
          </button>{' '}
          <button
            type="button"
            className="pill s"
            disabled={busy}
            onClick={() => setSelected(undefined)}
          >
            Cancel
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
