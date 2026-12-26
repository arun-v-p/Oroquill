import { isDemo } from '../lib/demo';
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
  lastStorageError,
  storageFailureCount,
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
  unreadable?: boolean;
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

export function isEnvelope(v: unknown): v is Envelope<unknown> {
  if (!isRecord(v) || (!('v' in v) && !('data' in v))) return false;
  if (typeof v.v !== 'number' || !Number.isInteger(v.v) || v.v < 1 || !('data' in v))
    throw new Error('Invalid Oroquill storage envelope.');
  return true;
}

export class UnsupportedEnvelopeVersionError extends Error {
  constructor(readonly version: number) {
    super(`Unsupported Oroquill storage version: ${version}.`);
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
  if (isRecord(fallback)) {
    if (!isRecord(parsed) || (validateItem && !validateItem(parsed)))
      return { value: fallback, dropped: -1 };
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
  snapshot?: { current: string | null | undefined },
): { value: T; dropped: number } {
  const { validateItem, migrations = [] } = opts;
  try {
    const before = storageFailureCount();
    const raw = profileStorage.getItem(key);
    if (storageFailureCount() !== before) return { value: fallback, dropped: -1 };
    if (snapshot) snapshot.current = raw;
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
  const snapshot = useRef<string | null>();
  const readProblem = useRef(false);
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
      snapshot,
    );
    readProblem.current = dropped !== 0;
    if (dropped > 0) console.warn(`[studydesk] dropped ${dropped} invalid record(s) from "${key}"`);
    return value;
  });
  useEffect(() => {
    if (readProblem.current)
      onErrorRef.current?.(
        new Error('Some saved records could not be loaded. Original data was left untouched.'),
      );
  }, []);
  const stateRef = useRef(state);
  stateRef.current = state;
  const persistentValue = JSON.stringify({ v: SCHEMA_VERSION, data: state });
  inMemoryPersistentValues.set(profileStorageKey, {
    value: persistentValue,
    pending: pendingRef.current,
    unreadable: readProblem.current,
    owner: registryOwner.current,
  });
  const setPersistentState = useCallback<React.Dispatch<React.SetStateAction<T>>>(
    (action) => {
      if (getActiveStorageProfile() !== profileId || restoring(profileId)) return;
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
    const persist = () => {
      if (epoch !== persistenceEpoch(profileId) || restoring(profileId)) return;
      if (isUnsupportedStorageKey(profileStorageKey))
        throw new Error('This record uses a newer Oroquill format. Reload with an updated app.');
      // A different tab can write before its storage event is delivered.
      const before = storageFailureCount();
      const raw = profileStorage.getItem(key);
      if (storageFailureCount() !== before) throw lastStorageError();
      if (raw !== null) {
        const current = hydrate(
          migrate(JSON.parse(raw), migrationsRef.current),
          fallbackRef.current,
          validateRef.current,
        );
        if (current.dropped !== 0) throw new Error('Stored data needs recovery before saving.');
      }
      if (raw !== snapshot.current)
        throw new Error(
          'Stored records changed elsewhere. Your pending changes have not replaced them.',
        );
      const value = JSON.stringify({ v: SCHEMA_VERSION, data: stateRef.current });
      if (!profileStorage.setItem(key, value)) throw lastStorageError();
      pendingRef.current = false;
      snapshot.current = value;
      if (inMemoryPersistentValues.get(profileStorageKey)?.owner === registryOwner.current)
        inMemoryPersistentValues.set(profileStorageKey, {
          value,
          pending: false,
          owner: registryOwner.current,
        });
      announceLocalStorageChange({ key, value, profileId, sourceId: registryOwner.current });
    };
    const unregister = registerFlush((target) => {
      if (target !== profileId || !pendingRef.current) return;
      try {
        persist();
      } catch (error) {
        onErrorRef.current?.(error);
        throw error;
      }
    });
    const id = window.setTimeout(() => {
      if (getActiveStorageProfile() !== profileId) return;
      // Upgrade legacy snapshots without creating empty workspaces on first visit.
      if (
        !pendingRef.current &&
        (readProblem.current || snapshot.current == null || snapshot.current === persistentValue)
      )
        return;
      try {
        persist();
      } catch (error) {
        onErrorRef.current?.(error);
      }
    }, debounceMs);
    return () => {
      unregister();
      window.clearTimeout(id);
    };
  }, [key, profileId, profileStorage, profileStorageKey, state, debounceMs, persistentValue]);

  // Native and same-document events must accept the same data before
  // consuming pending edits. A null storage value means explicit deletion.
  useEffect(() => {
    const receive = (raw: string | null, competingWriter = true) => {
      try {
        const incoming =
          raw === null
            ? { value: fallbackRef.current, dropped: 0 }
            : hydrate(
                migrate(JSON.parse(raw), migrationsRef.current),
                fallbackRef.current,
                validateRef.current,
              );
        if (incoming.dropped < 0 || (incoming.dropped && pendingRef.current)) return;
        if (
          competingWriter &&
          pendingRef.current &&
          raw !== JSON.stringify({ v: SCHEMA_VERSION, data: stateRef.current })
        ) {
          onErrorRef.current?.(
            new Error('Records changed in another tab. Your edits are still unsaved.'),
          );
          return;
        }
        snapshot.current = raw;
        readProblem.current = false;
        pendingRef.current = false;
        stateRef.current = incoming.value;
        setStateInternal(incoming.value);
      } catch (err) {
        if (err instanceof UnsupportedEnvelopeVersionError) blockUnsupportedKey(profileStorageKey);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === profileStorageKey) receive(event.newValue);
    };
    const onLocalChange = (event: Event) => {
      const detail = (event as CustomEvent<LocalStorageChange>).detail;
      if (
        detail?.key === key &&
        detail.profileId === profileId &&
        detail.sourceId !== registryOwner.current
      )
        // Store writers compete. Restore and sync notifications already flush or merge pending edits.
        receive(detail.value, detail.sourceId !== undefined);
    };
    if (!isDemo) window.addEventListener('storage', onStorage);
    window.addEventListener(LOCAL_STORAGE_CHANGE, onLocalChange);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(LOCAL_STORAGE_CHANGE, onLocalChange);
    };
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
