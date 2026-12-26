import { isDemo } from '../lib/demo';
/**
 * Storage access that never throws.
 *
 * `localStorage` is NOT guaranteed to be usable. Accessing it throws a
 * SecurityError when:
 *   - the page is in a sandboxed iframe without `allow-same-origin`
 *   - third-party cookies/site data are blocked
 *   - the document is opened from a `file://` or `null` origin in some browsers
 * and `setItem` throws QuotaExceededError when storage is full or disabled
 * (Safari private mode historically threw on every write).
 *
 * The original build wrapped `getItem`/`setItem` in try/catch, which stopped the
 * throw but silently lost the write. This module keeps the app fully functional
 * by falling back to an in-memory Map, and reports the degraded state so the UI
 * can warn the user that changes will not survive a reload.
 */

export interface SafeStorage {
  /** True when writes reach real localStorage and will survive a reload. */
  readonly persistent: boolean;
  /** Why persistence is unavailable, when it is not. */
  readonly reason: string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): boolean;
  /** False when the key could not be removed from persistent storage. */
  removeItem(key: string): boolean;
  key(index: number): string | null;
  readonly length: number;
  /** Total bytes stored across studydesk keys — used by the storage meter. */
  bytesUsed(prefix?: string): number;
}

export type StorageProfileId = string | null;

const PROFILE_PREFIX = 'studydesk.profile.';

function isProfileDataKey(key: string): boolean {
  return key.startsWith('studydesk.') && !key.startsWith('studydesk.sync.');
}

function physicalKey(profileId: StorageProfileId, key: string): string {
  return profileId !== null && isProfileDataKey(key)
    ? `${PROFILE_PREFIX}${encodeURIComponent(profileId)}.${key}`
    : key;
}

const restores = new Set<StorageProfileId>();
const epochs = new Map<StorageProfileId, number>();
export const persistenceEpoch = (id: StorageProfileId) => epochs.get(id) ?? 0;
export const restoreKey = (id: StorageProfileId) => 'sd-restore:' + JSON.stringify(id);
export function restoring(id: StorageProfileId) {
  return restores.has(id) || backend.getItem(restoreKey(id)) !== null;
}
export function suspendPersistence(id: StorageProfileId) {
  if (restoring(id)) throw new Error('A restore is already in progress.');
  restores.add(id);
  epochs.set(id, persistenceEpoch(id) + 1);
  return () => {
    restores.delete(id);
  };
}
const flushers = new Set<(profile: StorageProfileId) => void>();
export function registerFlush(fn: (profile: StorageProfileId) => void) {
  flushers.add(fn);
  return () => {
    flushers.delete(fn);
  };
}
// Retain the outgoing writers for retry after auth unmounts the private UI.
export function captureProfileFlush(id: StorageProfileId) {
  const writers = [...flushers];
  return () => {
    if (restoring(id)) throw new Error('Restore in progress.');
    for (const flush of writers) flush(id);
  };
}

export function flushProfile(id: StorageProfileId) {
  if (restoring(id)) throw new Error('Restore in progress.');
  for (const flush of flushers) flush(id);
}
let generation = 0;
export const profileGeneration = () => generation;
let activeProfileId: StorageProfileId = null;

export function getActiveStorageProfile(): StorageProfileId {
  return activeProfileId;
}

export function setActiveStorageProfile(profileId: StorageProfileId): void {
  if (profileId !== null && (profileId.length === 0 || profileId.length > 200)) {
    throw new Error('The active Oroquill profile ID is invalid.');
  }
  if (activeProfileId !== profileId) {
    if (!restoring(activeProfileId)) flushProfile(activeProfileId);
    generation++;
    activeProfileId = profileId;
  }
}

export function getProfileStorageKey(
  key: string,
  profileId: StorageProfileId = activeProfileId,
): string {
  return physicalKey(profileId, key);
}

// Direct writers (for example materials and timer stats) bypass the React store.
type FailureListener = (error: Error) => void;
const failureListeners = new Set<FailureListener>();
export function watchStorageFailures(listener: FailureListener) {
  failureListeners.add(listener);
  return () => {
    failureListeners.delete(listener);
  };
}

export function reportStorageFailure(id: StorageProfileId, error: Error) {
  if (!isDemo && id === getActiveStorageProfile()) {
    for (const listener of failureListeners) listener(error);
  }
}

class ProfileStorage implements SafeStorage {
  constructor(
    private readonly backend: SafeStorage,
    private readonly getProfileId: () => StorageProfileId,
  ) {}

  get persistent(): boolean {
    return this.backend.persistent;
  }

  get reason(): string | null {
    return this.backend.reason;
  }

  getItem(key: string): string | null {
    return this.backend.getItem(physicalKey(this.getProfileId(), key));
  }

  setItem(key: string, value: string): boolean {
    if (this.getProfileId === getActiveStorageProfile && restoring(this.getProfileId()))
      return false;
    const id = this.getProfileId();
    const saved = this.backend.setItem(physicalKey(id, key), value);
    if (!saved) reportStorageFailure(id, lastStorageError());
    return saved;
  }

  removeItem(key: string): boolean {
    const id = this.getProfileId();
    const removed = this.backend.removeItem(physicalKey(id, key));
    if (!removed) reportStorageFailure(id, lastStorageError());
    return removed;
  }

  private visibleKeys(): Array<{ logical: string; physical: string }> {
    const profileId = this.getProfileId();
    const ownPrefix =
      profileId === null ? null : `${PROFILE_PREFIX}${encodeURIComponent(profileId)}.`;
    const visible: Array<{ logical: string; physical: string }> = [];
    for (let index = 0; index < this.backend.length; index += 1) {
      const physical = this.backend.key(index);
      if (!physical) continue;
      if (ownPrefix && physical.startsWith(ownPrefix)) {
        const logical = physical.slice(ownPrefix.length);
        if (isProfileDataKey(logical)) visible.push({ logical, physical });
      } else if (
        profileId === null &&
        !physical.startsWith(PROFILE_PREFIX) &&
        isProfileDataKey(physical)
      ) {
        visible.push({ logical: physical, physical });
      }
    }
    return visible;
  }

  key(index: number): string | null {
    return this.visibleKeys()[index]?.logical ?? null;
  }

  get length(): number {
    return this.visibleKeys().length;
  }

  bytesUsed(prefix = 'studydesk'): number {
    let total = 0;
    for (const { logical, physical } of this.visibleKeys()) {
      if (prefix && !logical.startsWith(prefix)) continue;
      total += logical.length + (this.backend.getItem(physical) ?? '').length;
    }
    return total;
  }
}

class MemoryStorage implements SafeStorage {
  private readonly map = new Map<string, string>();

  constructor(readonly reason: string) {}

  get persistent(): false {
    return false;
  }

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }

  setItem(key: string, value: string): boolean {
    this.map.set(key, value);
    return true;
  }

  removeItem(key: string): boolean {
    this.map.delete(key);
    return true;
  }

  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }

  get length(): number {
    return this.map.size;
  }

  bytesUsed(prefix = ''): number {
    let total = 0;
    for (const [k, v] of this.map) {
      if (!prefix || k.startsWith(prefix)) total += k.length + v.length;
    }
    return total;
  }
}

// A sticky degradation warning protects cleanup. Explicit restores also
// need to distinguish a fresh read failure from a prior quota warning.
let failures = 0;
export function storageFailureCount() {
  return failures;
}
class DomStorage implements SafeStorage {
  failure?: Error;
  private degraded: string | null = null;
  private fallback: MemoryStorage | null = null;

  get persistent(): boolean {
    return this.degraded == null;
  }

  get reason(): string | null {
    return this.degraded;
  }

  private get store(): Storage | null {
    try {
      // Touching the property itself can throw in a sandboxed frame.
      const s = window.localStorage;
      const probe = '__studydesk_probe__';
      s.setItem(probe, '1');
      s.removeItem(probe);
      return s;
    } catch (err) {
      failures++;
      this.failure = storageFailureError(err);
      this.degraded = this.failure.message;
      return null;
    }
  }

  verifyAccess() {
    if (!this.store) throw lastStorageError();
    this.degraded = null;
    this.failure = undefined;
    this.fallback = null;
  }

  private memory(): MemoryStorage {
    if (!this.fallback) this.fallback = new MemoryStorage(this.degraded ?? 'unavailable');
    return this.fallback;
  }

  getItem(key: string): string | null {
    try {
      // Full storage can still be read. A write probe here can hide real data.
      return window.localStorage.getItem(key);
    } catch (err) {
      failures++;
      this.failure = storageFailureError(err);
      this.degraded = this.failure.message;
      return this.memory().getItem(key);
    }
  }

  /** Returns false when the write could not be persisted (quota or blocked). */
  setItem(key: string, value: string): boolean {
    const s = this.store;
    if (!s) {
      this.memory().setItem(key, value);
      return false;
    }
    try {
      s.setItem(key, value);
      return true;
    } catch (err) {
      failures++;
      this.failure = storageFailureError(err);
      this.degraded = this.failure.message;
      console.error(`[studydesk] could not persist "${key}"`, err);
      // Keep the app working for this session even though the write was lost.
      this.memory().setItem(key, value);
      return false;
    }
  }

  removeItem(key: string): boolean {
    this.memory().removeItem(key);
    // `this.store` probes with setItem; a quota/blocked probe means the real
    // delete was skipped, so report it instead of claiming success.
    const s = this.store;
    if (!s) return false;
    try {
      s.removeItem(key);
      return true;
    } catch (err) {
      failures++;
      this.failure = storageFailureError(err);
      this.degraded = this.failure.message;
      return false;
    }
  }

  key(index: number): string | null {
    const s = this.store;
    return s ? s.key(index) : this.memory().key(index);
  }

  get length(): number {
    const s = this.store;
    return s ? s.length : this.memory().length;
  }

  bytesUsed(prefix = 'studydesk'): number {
    let total = 0;
    try {
      const s = this.store;
      if (s) {
        for (let i = 0; i < s.length; i++) {
          const k = s.key(i);
          if (!k || (prefix && !k.startsWith(prefix))) continue;
          total += k.length + (s.getItem(k) ?? '').length;
        }
        return total;
      }
    } catch {
      /* fall through to memory */
    }
    return this.memory().bytesUsed(prefix);
  }
}

export function storageFailureError(cause: unknown): Error {
  const name = cause instanceof DOMException ? cause.name : '';
  const quota = name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
  const error = new Error(
    quota
      ? 'Browser storage is full.'
      : name === 'SecurityError'
        ? 'Browser storage is blocked in this context.'
        : 'Browser storage is unavailable.',
  );
  Object.assign(error, { cause });
  error.name = quota ? 'QuotaExceededError' : 'StorageWriteError';
  return error;
}

const backend = isDemo ? new MemoryStorage('Temporary demo workspace') : new DomStorage();

export function retryProfileSave(id: StorageProfileId) {
  if (id !== getActiveStorageProfile()) throw new Error('Profile changed.');
  const before = storageFailureCount();
  flushProfile(id);
  if (storageFailureCount() !== before) throw lastStorageError();
  if (backend instanceof DomStorage) backend.verifyAccess();
}

export function lastStorageError(): Error {
  return (backend instanceof DomStorage && backend.failure) || storageFailureError(null);
}

const fixedProfileStores = new Map<string, SafeStorage>();

/** Storage for a specific profile, useful for safe cross-profile transfers. */
export function storageForProfile(profileId: StorageProfileId): SafeStorage {
  const cacheKey = profileId === null ? 'guest' : `user:${profileId}`;
  let scoped = fixedProfileStores.get(cacheKey);
  if (!scoped) {
    scoped = new ProfileStorage(backend, () => profileId);
    fixedProfileStores.set(cacheKey, scoped);
  }
  return scoped;
}

/** The app-facing storage view follows the profile selected by the auth gate. */
export const storage: SafeStorage = new ProfileStorage(backend, getActiveStorageProfile);
