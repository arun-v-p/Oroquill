/**
 * Validated, versioned, cross-tab-synced localStorage state.
 *
 * Fixes four defects in the original `loadFromStorage`:
 *  1. It returned whatever `JSON.parse` produced with no type check. Boot-testing
 *     the deployed bundle showed 9 of 12 malformed payloads white-screen the app
 *     (`TypeError: u.filter is not a function`).
 *  2. No schema version, so any field rename silently corrupts stored data.
 *  3. No `storage` listener, so two open tabs stomp each other.
 *  4. Quota errors were logged to console only — the edit looked saved, then vanished.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  persistenceEpoch,
  registerFlush,
  restoring,
  getActiveStorageProfile,
  getProfileStorageKey,
  storageForProfile,
  storageFailureError,
} from '../lib/safeStorage';
import {
  announceLocalStorageChange,
  LOCAL_STORAGE_CHANGE,
  type LocalStorageChange,
} from '../lib/localChanges';

export const SCHEMA_VERSION = 2;

export type Migration = (data: unknown) => unknown;

interface InMemoryPersistentValue {
  value: string;
  pending: boolean;
  owner: symbol;
}

const inMemoryPersistentValues = new Map<string, InMemoryPersistentValue>();

export function getInMemoryPersistentValue(key: string): InMemoryPersistentValue | null {
  return inMemoryPersistentValues.get(getProfileStorageKey(key)) ?? null;
}

interface Envelope<T> {
  v: number;
  data: T;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isEnvelope = (v: unknown): v is Envelope<unknown> =>
  isRecord(v) && typeof v.v === 'number' && 'data' in v;

export class UnsupportedEnvelopeVersionError extends Error {
  constructor(readonly version: number) {
    super(`Unsupported StudyDesk storage version: ${version}.`);
    this.name = 'UnsupportedEnvelopeVersionError';
  }
}

function migrate(raw: unknown, migrations: Migration[]): unknown {
  if (!isEnvelope(raw)) return migrations.reduce((acc, m) => m(acc), raw);
  if (raw.v > SCHEMA_VERSION) throw new UnsupportedEnvelopeVersionError(raw.v);
  let v = raw.v;
  let data: unknown = raw.data;
  while (v < SCHEMA_VERSION) {
    const step = migrations[v];
    if (!step) break;
    data = step(data);
    v += 1;
  }
  return data;
}

/**
 * Shared migration entry point for stores and backup import. Running the same
 * chain in both places keeps import validation aligned with what boot repairs.
 */
export function migrateStoredValue(raw: unknown, migrations: Migration[] = []): unknown {
  return migrate(raw, migrations);
}

/**
 * Keys whose persisted envelope belongs to a newer application version.
 * They must never be interpreted or rewritten as v2; a reload with a newer
 * build is the only supported way to read them.
 */
const unsupportedKeys = new Set<string>();

function blockUnsupportedKey(key: string): void {
  unsupportedKeys.add(key);
}

export function isUnsupportedStorageKey(key: string): boolean {
  return unsupportedKeys.has(key);
}

interface Hydrated<T> {
  value: T;
  dropped: number;
}

/** Validates an incoming parsed value using the same rules as initial read. */
function hydrate<T>(
  parsed: unknown,
  fallback: T,
  validateItem: ((value: unknown) => boolean) | undefined,
): Hydrated<T> {
  if (Array.isArray(fallback)) {
    if (!Array.isArray(parsed)) return { value: fallback, dropped: -1 };
    if (!validateItem) return { value: parsed as T, dropped: 0 };
    const clean = parsed.filter(validateItem);
    return { value: clean as T, dropped: parsed.length - clean.length };
  }
  if (isRecord(parsed) && isRecord(fallback)) {
    return { value: { ...fallback, ...parsed } as T, dropped: 0 };
  }
  return { value: parsed as T, dropped: 0 };
}

/** Read + validate once. Returns the fallback, and reports what it discarded. */
export function readStorage<T>(
  key: string,
  fallback: T,
  opts: { validateItem?: (v: unknown) => boolean; migrations?: Migration[] } = {},
  profileStorage = storageForProfile(getActiveStorageProfile()),
): { value: T; dropped: number } {
  const { validateItem, migrations = [] } = opts;
  try {
    const raw = profileStorage.getItem(key);
    if (raw == null) return { value: fallback, dropped: 0 };

    const parsed: unknown = migrate(JSON.parse(raw), migrations);
    const result = hydrate(parsed, fallback, validateItem);
    if (result.dropped < 0 && Array.isArray(fallback))
      console.warn(`[studydesk] "${key}" was not an array; reset to empty`);
    return result;
  } catch (err) {
    if (err instanceof UnsupportedEnvelopeVersionError) {
      blockUnsupportedKey(getProfileStorageKey(key));
      console.warn(`[studydesk] "${key}" uses a newer format; leaving it untouched`);
    } else {
      console.error(`[studydesk] could not read "${key}"; using defaults`, err);
    }
    return { value: fallback, dropped: -1 };
  }
}

export interface PersistentOptions<T> {
  key: string;
  fallback: T;
  validateItem?: (value: unknown) => boolean;
  migrations?: Migration[];
  debounceMs?: number;
  onError?: (error: unknown) => void;
}

export function usePersistentState<T>(opts: PersistentOptions<T>) {
  const { key, fallback, validateItem, migrations = [], debounceMs = 150 } = opts;
  const profileId = getActiveStorageProfile();
  const profileStorage = storageForProfile(profileId);
  const profileStorageKey = getProfileStorageKey(key, profileId);

  const pendingRef = useRef(false);
  const registryOwner = useRef(Symbol());
  /**
   * Value received from another hook/tab. The write effect skips echoing it
   * back, so a hydrated consumer cannot overwrite a newer local edit while the
   * other consumer's debounced write is still in flight.
   */
  const skipWriteValueRef = useRef<string | null>(null);
  const onErrorRef = useRef(opts.onError);
  onErrorRef.current = opts.onError;
  const migrationsRef = useRef(migrations);
  migrationsRef.current = migrations;
  const validateRef = useRef(validateItem);
  validateRef.current = validateItem;
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;

  const [state, setStateInternal] = useState<T>(() => {
    const { value, dropped } = readStorage(
      key,
      fallback,
      { validateItem, migrations },
      profileStorage,
    );
    if (dropped > 0) console.warn(`[studydesk] dropped ${dropped} invalid record(s) from "${key}"`);
    return value;
  });
  const stateRef = useRef(state);
  stateRef.current = state;
  const persistentValue = JSON.stringify({ v: SCHEMA_VERSION, data: state });
  inMemoryPersistentValues.set(profileStorageKey, {
    value: persistentValue,
    pending: pendingRef.current,
    owner: registryOwner.current,
  });
  const setPersistentState = useCallback<React.Dispatch<React.SetStateAction<T>>>(
    (action) => {
      if (restoring(profileId)) return;
      const next =
        typeof action === 'function' ? (action as (previous: T) => T)(stateRef.current) : action;
      stateRef.current = next;
      pendingRef.current = true;
      inMemoryPersistentValues.set(profileStorageKey, {
        value: JSON.stringify({ v: SCHEMA_VERSION, data: next }),
        pending: true,
        owner: registryOwner.current,
      });
      setStateInternal(next);
    },
    [profileId, profileStorageKey],
  );

  // Debounced write; surfaces quota failures instead of swallowing them.
  useEffect(() => {
    const epoch = persistenceEpoch(profileId);
    const unregister = registerFlush((target) => {
      if (target !== profileId || !pendingRef.current || epoch !== persistenceEpoch(profileId))
        return;
      const value = JSON.stringify({ v: SCHEMA_VERSION, data: stateRef.current });
      if (isUnsupportedStorageKey(profileStorageKey) || !profileStorage.setItem(key, value))
        throw storageFailureError(profileStorage.reason);
      pendingRef.current = false;
      inMemoryPersistentValues.set(profileStorageKey, {
        value,
        pending: false,
        owner: registryOwner.current,
      });
      announceLocalStorageChange({ key, value, profileId, sourceId: registryOwner.current });
    });
    const id = window.setTimeout(() => {
      if (
        epoch !== persistenceEpoch(profileId) ||
        restoring(profileId) ||
        getActiveStorageProfile() !== profileId
      )
        return;

      if (isUnsupportedStorageKey(profileStorageKey)) {
        onErrorRef.current?.(
          new Error('This record uses a newer StudyDesk format; reload with an updated app.'),
        );
        return;
      }
      const envelope: Envelope<T> = { v: SCHEMA_VERSION, data: state };
      const value = JSON.stringify(envelope);
      if (skipWriteValueRef.current === value) {
        skipWriteValueRef.current = null;
        return;
      }
      skipWriteValueRef.current = null;
      // `storage.setItem` never throws; it reports failure so a quota or blocked
      // context surfaces to the user instead of silently losing the write.
      // A failed write must NOT be announced: other consumers would hydrate to
      // data that was never persisted.
      if (!profileStorage.setItem(key, value)) {
        onErrorRef.current?.(storageFailureError(profileStorage.reason));
        return;
      }
      pendingRef.current = false;
      inMemoryPersistentValues.set(profileStorageKey, {
        value,
        pending: false,
        owner: registryOwner.current,
      });
      announceLocalStorageChange({ key, value, profileId, sourceId: registryOwner.current });
    }, debounceMs);
    return () => {
      unregister();
      window.clearTimeout(id);
    };
  }, [key, profileId, profileStorage, profileStorageKey, state, debounceMs]);

  // Cross-tab sync.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== profileStorageKey) return;
      const current = JSON.stringify({ v: SCHEMA_VERSION, data: stateRef.current });
      if (e.newValue === null) {
        const empty = JSON.stringify({ v: SCHEMA_VERSION, data: fallbackRef.current });
        if (current !== empty) {
          stateRef.current = fallbackRef.current;
          skipWriteValueRef.current = empty;
          setStateInternal(fallbackRef.current);
        }
        return;
      }
      if (e.newValue === current) return;
      try {
        const parsed = migrate(JSON.parse(e.newValue), migrationsRef.current);
        const incoming = hydrate(parsed, fallbackRef.current, validateRef.current);
        if (incoming.dropped > 0)
          console.warn(`[studydesk] dropped ${incoming.dropped} invalid record(s) from "${key}"`);
        stateRef.current = incoming.value;
        skipWriteValueRef.current = JSON.stringify({ v: SCHEMA_VERSION, data: incoming.value });
        setStateInternal(incoming.value);
      } catch (err) {
        if (err instanceof UnsupportedEnvelopeVersionError) {
          blockUnsupportedKey(profileStorageKey);
          console.warn(`[studydesk] "${key}" uses a newer format; leaving it untouched`);
        }
        /* ignore a malformed write from another tab */
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key, profileStorageKey]);

  // Same-document notifications are needed because the native `storage` event
  // fires only in *other* tabs. Cloud sync writes use this path too.
  useEffect(() => {
    const onLocalChange = (event: Event) => {
      const detail = (event as CustomEvent<LocalStorageChange>).detail;
      if (!detail || detail.key !== key || detail.profileId !== profileId) return;
      // A hook must not hydrate from its own write; that creates a write loop.
      if (detail.sourceId === registryOwner.current) return;
      const current = JSON.stringify({ v: SCHEMA_VERSION, data: stateRef.current });
      pendingRef.current = false;
      if (detail.value === current) return;
      if (detail.value === null) {
        const empty = JSON.stringify({ v: SCHEMA_VERSION, data: fallbackRef.current });
        if (current !== empty) {
          stateRef.current = fallbackRef.current;
          skipWriteValueRef.current = empty;
          setStateInternal(fallbackRef.current);
        }
        return;
      }
      try {
        const parsed = migrate(JSON.parse(detail.value), migrationsRef.current);
        const incoming = hydrate(parsed, fallbackRef.current, validateRef.current);
        if (incoming.dropped > 0)
          console.warn(`[studydesk] dropped ${incoming.dropped} invalid record(s) from "${key}"`);
        stateRef.current = incoming.value;
        skipWriteValueRef.current = JSON.stringify({ v: SCHEMA_VERSION, data: incoming.value });
        setStateInternal(incoming.value);
      } catch (err) {
        if (err instanceof UnsupportedEnvelopeVersionError) {
          blockUnsupportedKey(profileStorageKey);
          console.warn(`[studydesk] "${key}" uses a newer format; leaving it untouched`);
        }
        /* Ignore malformed local writes just as we do cross-tab writes. */
      }
    };
    window.addEventListener(LOCAL_STORAGE_CHANGE, onLocalChange);
    return () => window.removeEventListener(LOCAL_STORAGE_CHANGE, onLocalChange);
  }, [key, profileId, profileStorageKey]);

  useEffect(
    () => () => {
      if (inMemoryPersistentValues.get(profileStorageKey)?.owner === registryOwner.current) {
        inMemoryPersistentValues.delete(profileStorageKey);
      }
    },
    [profileStorageKey],
  );

  return [state, setPersistentState] as const;
}

export function useCollection<Item extends { id: string }>(
  opts: Omit<PersistentOptions<Item[]>, 'fallback'> & { fallback?: Item[] },
) {
  const [items, setItems] = usePersistentState<Item[]>({ ...opts, fallback: opts.fallback ?? [] });

  /**
   * Mirror of the latest items, assigned during render so it is always current
   * by the time an event handler runs. `remove` needs the row it deleted in
   * order to offer Undo — and it must NOT capture that inside the setState
   * updater, because updaters are deferred (and double-invoked under
   * StrictMode). That is the same impure-updater defect the audit found in the
   * original Timer.
   */
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const add = useCallback((item: Item) => setItems((prev) => [...prev, item]), [setItems]);

  const update = useCallback(
    (id: string, patch: Partial<Item>) =>
      setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it))),
    [setItems],
  );

  /**
   * Returns the removed item and its index so the caller can offer Undo.
   *
   * Reads from `itemsRef` rather than capturing inside the updater: a setState
   * updater is deferred, so a value assigned in it is still unset when the
   * function returns — and StrictMode double-invokes updaters, which would make
   * the captured value nondeterministic. The updater below stays pure.
   */
  const remove = useCallback(
    (id: string): { item: Item; index: number } | null => {
      const index = itemsRef.current.findIndex((it) => it.id === id);
      if (index < 0) return null;
      const item = itemsRef.current[index]!;
      setItems((prev) => prev.filter((it) => it.id !== id));
      return { item, index };
    },
    [setItems],
  );

  const restore = useCallback(
    (item: Item, index?: number) =>
      setItems((prev) => {
        if (prev.some((it) => it.id === item.id)) return prev;
        const next = [...prev];
        next.splice(index ?? next.length, 0, item);
        return next;
      }),
    [setItems],
  );

  return useMemo(
    () => ({ items, setItems, add, update, remove, restore }),
    [items, setItems, add, update, remove, restore],
  );
}
