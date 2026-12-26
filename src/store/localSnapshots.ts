import { isDemo } from '../lib/demo';
import { LOCAL_STORAGE_CHANGE, type LocalStorageChange } from '../lib/localChanges';
import {
  getActiveStorageProfile,
  persistenceEpoch,
  profileGeneration,
  flushProfile,
  storageForProfile,
  storageFailureCount,
  restoring,
} from '../lib/safeStorage';
import { SNAPSHOT_KEYS, validateSnapshot, restoreLocalRecords } from './backup';
import { snapshotTransaction } from './snapshotDb';

export interface LocalSnapshot {
  profile: string;
  created: number;
  records: Record<string, string | null>;
  pinned: boolean;
}
export const LIMIT = 6;
export const UPDATED = 'oroquill:snapshots-updated';
function check(id: string) {
  if (isDemo || getActiveStorageProfile() !== id || restoring(id))
    throw new Error('Workspace unavailable.');
}
function read(id: string) {
  const before = storageFailureCount();
  check(id);
  const store = storageForProfile(id);
  const records = Object.fromEntries(SNAPSHOT_KEYS.map((k) => [k, store.getItem(k)]));
  if (before !== storageFailureCount()) throw new Error('Local records could not be read.');
  return records;
}
function usable(item: LocalSnapshot, id: string) {
  try {
    if (
      item.profile !== id ||
      !Number.isSafeInteger(item.created) ||
      !Number.isFinite(new Date(item.created).getTime()) ||
      typeof item.pinned !== 'boolean'
    )
      return false;
    validateSnapshot(item.records);
    return true;
  } catch {
    return false;
  }
}

export function rotate(history: LocalSnapshot[], next: LocalSnapshot) {
  const latest = history[0];
  if (latest && SNAPSHOT_KEYS.every((k) => latest.records[k] === next.records[k])) {
    if (next.pinned && !latest.pinned) return [{ ...latest, pinned: true }, ...history.slice(1)];
    return history;
  }
  // Keep the baseline and group bursts of edits into one ten-minute interval.
  const coalesce =
    latest &&
    !latest.pinned &&
    !next.pinned &&
    Math.floor(latest.created / 600000) === Math.floor(next.created / 600000);
  return [{ ...next, pinned: next.pinned || !latest }, ...history.slice(coalesce ? 1 : 0)].slice(
    0,
    LIMIT,
  );
}
async function history(id: string, next?: LocalSnapshot, selected?: LocalSnapshot) {
  check(id);
  const result = await snapshotTransaction(id, (raw) => {
    const valid: LocalSnapshot[] = Array.isArray(raw)
      ? raw.filter((row) => usable(row, id)).slice(0, LIMIT)
      : [];
    // A second tab can clear or rotate the selected version while confirmation is open.
    if (
      selected &&
      !valid.some(
        (item) =>
          item.created === selected.created &&
          SNAPSHOT_KEYS.every((key) => item.records[key] === selected.records[key]),
      )
    )
      throw new Error('Snapshot is no longer available.');
    const updated = next ? rotate(valid, next) : valid;
    return { result: updated, write: updated === valid ? undefined : updated };
  });
  if (next) window.dispatchEvent(new Event(UPDATED));
  return result;
}
export function listSnapshots(id: string) {
  return history(id);
}

export async function saveSnapshot(id: string, manual = false) {
  check(id);
  if (manual) flushProfile(id);
  const records = read(id);
  validateSnapshot(records);
  if (Object.values(records).every((value) => value === null)) return false;
  await history(id, { profile: id, created: Date.now(), records, pinned: manual });
  return true;
}

export async function recoverSnapshot(id: string, entry: LocalSnapshot) {
  check(id);
  if (!usable(entry, id)) throw new Error('Invalid snapshot for this account.');
  const generation = profileGeneration();
  flushProfile(id);
  const original = read(id);
  let valid = true;
  try {
    validateSnapshot(original);
  } catch {
    valid = false;
  }
  // Never rotate a damaged workspace into the recovery history.
  await history(
    id,
    valid ? { profile: id, created: Date.now(), records: original, pinned: true } : undefined,
    entry,
  );
  if (generation !== profileGeneration()) throw new Error('Profile changed.');
  await restoreLocalRecords(id, entry.records, original);
}

export function watchSnapshots(id: string, report: (failed: boolean) => void) {
  let timer: number | undefined;
  let active = true;
  const capture = () =>
    void saveSnapshot(id).then(
      () => {
        if (active) report(false);
      },
      () => {
        if (active) report(true);
      },
    );
  const changed = (event: Event) => {
    const detail = (event as CustomEvent<LocalStorageChange>).detail;
    if (detail?.profileId !== id || !SNAPSHOT_KEYS.includes(detail.key)) return;
    const epoch = persistenceEpoch(id);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (active && epoch === persistenceEpoch(id)) capture();
    }, 750);
  };
  capture();
  window.addEventListener(LOCAL_STORAGE_CHANGE, changed);
  return () => {
    active = false;
    window.clearTimeout(timer);
    window.removeEventListener(LOCAL_STORAGE_CHANGE, changed);
  };
}
