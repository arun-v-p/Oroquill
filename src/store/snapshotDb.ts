import { isDemo } from '../lib/demo';
import { getActiveStorageProfile, persistenceEpoch, profileGeneration } from '../lib/safeStorage';

const name = (id: string) => 'oroquill-recovery-v1.' + encodeURIComponent(id);
const table = 'snapshots';

// Serialize rotations across tabs. A failed transaction leaves the previous ring intact.
export function snapshotTransaction<T>(
  id: string,
  update: (raw: unknown) => { result: T; write?: unknown },
): Promise<T> {
  const generation = profileGeneration(),
    epoch = persistenceEpoch(id);
  return new Promise((resolve, reject) => {
    const current = () =>
      !isDemo &&
      id === getActiveStorageProfile() &&
      generation === profileGeneration() &&
      epoch === persistenceEpoch(id);
    if (!current()) throw new Error('Workspace changed.');
    const request = indexedDB.open(name(id), 1);
    request.onupgradeneeded = () => request.result.createObjectStore(table);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (!current()) throw new Error('Workspace changed.');
        const tx = db.transaction(table, 'readwrite');
        const store = tx.objectStore(table);
        const read = store.get('history');
        let result: T;
        tx.onabort = () => reject(tx.error ?? new Error('Snapshot cancelled.'));
        tx.oncomplete = () =>
          current() ? resolve(result) : reject(new Error('Workspace changed.'));
        read.onsuccess = () => {
          try {
            if (!current()) throw new Error('Workspace changed.');
            const next = update(read.result);
            result = next.result;
            if (next.write !== undefined) store.put(next.write, 'history');
          } catch (error) {
            reject(error);
            tx.abort();
          }
        };
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export async function deleteSnapshots(id: string): Promise<boolean> {
  try {
    if (isDemo || !window.indexedDB) return true;
    return await new Promise<boolean>((resolve) => {
      const request = indexedDB.deleteDatabase(name(id));
      request.onsuccess = () => resolve(true);
      request.onerror = request.onblocked = () => resolve(false);
    });
  } catch {
    return false;
  }
}
