import { deleteSnapshots } from './snapshotDb';
/**
 * Export / import.
 *
 * The original had no way to get data out. localStorage is per-origin and
 * per-browser: clearing site data, switching browser, or moving the site to a
 * custom domain loses everything permanently and silently.
 */
import { clearSyncProfile } from '../features/sync/syncGate';
import { KEYS } from './AppStore';
import {
  getInMemoryPersistentValue,
  isEnvelope,
  migrateStoredValue,
  SCHEMA_VERSION,
  UnsupportedEnvelopeVersionError,
  type Migration,
} from './usePersistentState';
import {
  storageFailureCount,
  flushProfile,
  profileGeneration,
  restoreKey,
  suspendPersistence,
  getActiveStorageProfile,
  storageForProfile,
  type StorageProfileId,
} from '../lib/safeStorage';
import { EXAM_TIMETABLE_KEY } from './examTimetable';
import { validMaterials, deleteMaterialDatabase, MATERIALS_KEY, materialBlobs } from './materials';
import { TIMER_STORAGE_KEY } from '../features/timer/usePomodoro';
import { TASK_MIGRATIONS } from '../features/tasks/workload';
import { createArchive, parseArchive, type ArchiveProgress, type BlobEntry } from './archive';
import { createId } from '../lib/id';
import { announceLocalStorageChange } from '../lib/localChanges';
import {
  isValidTimerStats,
  isValidSettings,
  isValidCalendarEvent,
  isValidDeadline,
  isValidExamNote,
  isValidExamTimetableEntry,
  isValidMaterialFile,
  isValidMaterialFolder,
  isValidMaterialSubject,
  isValidNote,
  isValidPlannerEntry,
  isValidRevisionPlan,
  isValidSemesterTemplate,
  isValidStudyResource,
  isValidTask,
  isValidTimetableEntry,
} from './validators';

export interface Backup {
  /** Records-only snapshot. Absent collections must survive a recovery import. */
  recovery?: true;
  app: 'studydesk';
  schemaVersion: number;
  exportedAt: string;
  data: Record<string, unknown>;
}

export type RestoreSnapshot = {
  storage: Record<string, string | null>;
  blobs?: BlobEntry[];
  profileId?: StorageProfileId;
};
export type ImportMode = 'merge' | 'replace';
export type ImportResult =
  | {
      ok: true;
      keys: number;
      attachments: number;
      legacy: boolean;
      mode: ImportMode;
      snapshot: RestoreSnapshot;
      warning?: string;
    }
  | { ok: false; error: string };

export type ClearAllResult = {
  /** True only when both record storage and attachment storage were cleared. */
  ok: boolean;
  /** False when at least one local record key could not be removed. */
  storageOk: boolean;
  /** False when the attachment database could not be deleted. */
  attachmentsOk: boolean;
  syncOk?: boolean;
};

// These are all localStorage records. Material bytes are added separately to complete ZIP archives.
export const SNAPSHOT_KEYS = [...Object.values(KEYS), EXAM_TIMETABLE_KEY, TIMER_STORAGE_KEY];
const BACKUP_KEYS = [...SNAPSHOT_KEYS, MATERIALS_KEY];

export function validateSnapshot(records: Record<string, string | null>) {
  if (Object.keys(records).length !== SNAPSHOT_KEYS.length) throw new Error('Incomplete snapshot.');
  for (const key of SNAPSHOT_KEYS) {
    const raw = records[key];
    if (raw === null) continue;
    if (typeof raw !== 'string') throw new Error('Invalid snapshot.');
    validatedValue(key, raw);
  }
}

export function exportBackup(profileId: StorageProfileId = getActiveStorageProfile()): Backup {
  flushProfile(profileId);
  const data: Record<string, unknown> = {};
  const profileStorage = storageForProfile(profileId);
  for (const key of BACKUP_KEYS) {
    const raw = profileStorage.getItem(key);
    if (raw == null) continue;
    try {
      data[key] = JSON.parse(raw);
    } catch {
      data[key] = { corrupt: true, raw };
    }
  }
  return {
    app: 'studydesk',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data,
  };
}

let downloading = false;
export async function downloadBackup(onProgress?: (progress: ArchiveProgress) => void) {
  if (downloading) throw new Error('Backup already in progress.');
  downloading = true;
  try {
    await initiateDownload(onProgress);
  } finally {
    downloading = false;
  }
}
async function initiateDownload(onProgress?: (progress: ArchiveProgress) => void): Promise<void> {
  const profileId = getActiveStorageProfile();
  const generation = profileGeneration();
  const before = storageFailureCount();
  const data = exportBackup(profileId).data;
  if (storageFailureCount() !== before) throw new Error('Cannot verify persistent storage.');
  const blob = await createArchive(
    validateData(data, SCHEMA_VERSION),
    import.meta.env.VITE_APP_VERSION,
    onProgress,
    profileId,
  );
  if (generation !== profileGeneration() || getActiveStorageProfile() !== profileId)
    throw new Error('Backup cancelled because the profile changed.');
  downloadFile(blob, 'backup', 'zip');
}

// The emergency path must never flush, read localStorage, or depend on IndexedDB.
// Restrict the snapshot to mounted, profile-scoped records in the import allowlist.
export function recoveryBackup(profileId: StorageProfileId, timer?: unknown): Backup {
  if (profileId !== getActiveStorageProfile()) throw new Error('Profile changed.');
  const data: Record<string, unknown> = {};
  for (const key of [...Object.values(KEYS), EXAM_TIMETABLE_KEY]) {
    const current = getInMemoryPersistentValue(key);
    // An unreadable collection may only contain the empty boot fallback.
    if (current && (!current.unreadable || current.pending)) data[key] = JSON.parse(current.value);
  }
  if (timer !== undefined) data[TIMER_STORAGE_KEY] = timer;
  return {
    app: 'studydesk',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    recovery: true,
    data: validateData(data, SCHEMA_VERSION),
  };
}

export function downloadRecovery(profileId: StorageProfileId, timer?: unknown) {
  const backup = recoveryBackup(profileId, timer);
  downloadFile(
    new Blob([JSON.stringify(backup)], { type: 'application/json' }),
    'recovery',
    'json',
  );
}

function downloadFile(blob: Blob, kind: string, extension: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `oroquill-${kind}-${new Date().toISOString().slice(0, 10)}.${extension}`;
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/**
 * Validates the whole file BEFORE writing anything, so a bad import cannot
 * brick the app the way an unvalidated read does.
 */
const RECORD_VALIDATORS: Record<string, (value: unknown) => boolean> = {
  [KEYS.tasks]: isValidTask,
  [KEYS.deadlines]: isValidDeadline,
  [KEYS.timetable]: isValidTimetableEntry,
  [KEYS.notes]: isValidNote,
  [KEYS.planner]: isValidPlannerEntry,
  [KEYS.revisionPlans]: isValidRevisionPlan,
  [KEYS.calendarEvents]: isValidCalendarEvent,
  [KEYS.examNotes]: isValidExamNote,
  [KEYS.semesterTemplates]: isValidSemesterTemplate,
  [KEYS.studyResources]: isValidStudyResource,
  [EXAM_TIMETABLE_KEY]: isValidExamTimetableEntry,
};

const isRecordValue = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

type BackupEnvelope = { v: number; data: unknown };

/**
 * Migrations shared with the store. Only collections with a real schema bump
 * need an entry; every other collection keeps its records unchanged.
 */
const COLLECTION_MIGRATIONS: Record<string, Migration[]> = {
  [KEYS.tasks]: TASK_MIGRATIONS,
};

function assertSupportedBackupVersion(version: unknown): number {
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    throw new Error('That backup does not declare a valid Oroquill schema version.');
  if (version > SCHEMA_VERSION)
    throw new Error(
      `This backup uses a newer Oroquill format (v${version}); update the app before importing it.`,
    );
  return version;
}

function migrateBackupValue(key: string, value: unknown): unknown {
  try {
    return migrateStoredValue(value, COLLECTION_MIGRATIONS[key] ?? []);
  } catch (error) {
    if (error instanceof UnsupportedEnvelopeVersionError)
      throw new Error(
        `Backup record "${key}" uses a newer Oroquill format (v${error.version}); update the app before importing it.`,
      );
    throw error;
  }
}

function validateData(data: unknown, backupSchemaVersion: number): Record<string, unknown> {
  if (backupSchemaVersion > SCHEMA_VERSION)
    throw new Error(
      `This backup uses a newer Oroquill format (v${backupSchemaVersion}); update the app before importing it.`,
    );
  if (!isRecordValue(data)) throw new Error('Archive metadata is not an object.');
  const entries = Object.entries(data).filter(([k]) => BACKUP_KEYS.includes(k));
  if (!entries.length) throw new Error('That backup contains no Oroquill data.');

  const validated: Array<[string, unknown]> = [];
  for (const [key, value] of entries) {
    if (!isRecordValue(value) && !Array.isArray(value))
      throw new Error(`Backup contains an unexpected value type for "${key}".`);

    // Exported backups contain the same {v, data} envelopes as localStorage.
    // The envelope version selects the migration path for that collection.
    let envelope: BackupEnvelope | null = null;
    let payload: unknown = value;
    if (isEnvelope(value)) {
      envelope = value;
      if (value.v > SCHEMA_VERSION)
        throw new Error(
          `Backup record "${key}" uses a newer Oroquill format (v${value.v}); update the app before importing it.`,
        );
      payload = value.data;
    }

    if (key === MATERIALS_KEY) {
      if (!isRecordValue(value) || value.v !== 1 || !isRecordValue(value.data))
        throw new Error('Backup contains invalid Study Materials metadata.');
      const meta = value.data;
      for (const [field, validator] of [
        ['subjects', isValidMaterialSubject],
        ['folders', isValidMaterialFolder],
        ['files', isValidMaterialFile],
      ] as const) {
        if (!Array.isArray(meta[field]) || !meta[field]!.every(validator))
          throw new Error(`Backup contains invalid Study Materials ${field}.`);
      }
      if (!validMaterials(meta))
        throw new Error('Invalid material folder hierarchy or attachment references.');
      validated.push([key, value]);
      continue;
    }
    if (key === TIMER_STORAGE_KEY) {
      if (!isValidTimerStats(payload)) throw new Error('Backup contains invalid timer statistics.');
      validated.push([key, payload]);
      continue;
    }

    if (key === KEYS.settings) {
      if (!isValidSettings(payload)) throw new Error('Backup contains invalid settings.');
      validated.push([key, value]);
      continue;
    }

    if (Array.isArray(payload)) {
      const validator = RECORD_VALIDATORS[key];
      if (!validator) throw new Error(`Backup contains an unsupported collection "${key}".`);
      // Run the same version migrations/defaults as boot before validating, so
      // a legacy row that startup repairs is not rejected here.
      const migrated = migrateBackupValue(key, value);
      if (!Array.isArray(migrated))
        throw new Error(`Backup contains an unexpected value type for "${key}".`);
      const invalid = migrated.filter((record) => !validator(record));
      if (invalid.length)
        throw new Error(
          `Backup contains ${invalid.length} invalid record${invalid.length === 1 ? '' : 's'} in "${key}".`,
        );
      validated.push([key, envelope ? { ...envelope, data: migrated } : migrated]);
      continue;
    }
    throw new Error(`Backup contains an unexpected value type for "${key}".`);
  }
  return Object.fromEntries(validated);
}

export const downloadCompleteBackup = downloadBackup;

function checkDestination(snapshot: Record<string, string | null>) {
  for (const [key, raw] of Object.entries(snapshot)) {
    if (raw === null) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      if (BACKUP_KEYS.includes(key)) throw new Error(`Cannot verify existing data for "${key}".`);
      continue;
    }
    if (isEnvelope(parsed) && parsed.v > (key === MATERIALS_KEY ? 1 : SCHEMA_VERSION))
      throw new Error(`Existing "${key}" uses a newer Oroquill format.`);
  }
}

function validatedValue(key: string, raw: string | null) {
  if (raw === null) return undefined;
  const value = validateData({ [key]: JSON.parse(raw) }, SCHEMA_VERSION)[key];
  return isEnvelope(value) ? value.data : value;
}

function snapshotStorage(profileId: StorageProfileId): Record<string, string | null> {
  const profileStorage = storageForProfile(profileId);
  const keys = new Set(BACKUP_KEYS);
  for (let index = 0; index < profileStorage.length; index += 1) {
    const key = profileStorage.key(index);
    if (key?.startsWith('studydesk.')) keys.add(key);
  }
  return Object.fromEntries([...keys].map((key) => [key, profileStorage.getItem(key)]));
}

async function snapshotBlobs(
  profileId: StorageProfileId,
  raw: string | null,
  legacy: boolean,
): Promise<BlobEntry[] | undefined> {
  const files = materialsData(validatedValue(MATERIALS_KEY, raw)).files;
  if (legacy && !files.length) return undefined;
  const profileBlobs = materialBlobs.forProfile(profileId);
  const expected = new Map(files.map((file) => [file.blobId as string, file.sizeBytes]));
  const ids = legacy ? [...expected.keys()] : await profileBlobs.listIds();
  const entries = await Promise.all(
    ids.map(async (id) => {
      const blob = await profileBlobs.get(id);
      if (!(blob instanceof Blob) || (expected.has(id) && blob.size !== expected.get(id)))
        throw new Error('Cannot create a complete Undo snapshot. Missing or invalid attachment.');
      expected.delete(id);
      return { id, blob };
    }),
  );
  if (expected.size) throw new Error('Cannot create a complete Undo snapshot. Missing attachment.');
  return entries;
}

async function deleteAttachments(
  blobs: ReturnType<typeof materialBlobs.forProfile>,
  ids: string[],
) {
  const results = await Promise.allSettled(ids.map(async (id) => blobs.delete(id)));
  return results.every((result) => result.status === 'fulfilled');
}

type MaterialsData = {
  subjects: unknown[];
  folders: unknown[];
  files: Array<Record<string, unknown>>;
};

function materialsData(value: unknown): MaterialsData {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { subjects: [], folders: [], files: [] };
  const data = value as Partial<MaterialsData>;
  const files = Array.isArray(data.files)
    ? data.files.filter(
        (file): file is Record<string, unknown> =>
          !!file && typeof file === 'object' && !Array.isArray(file),
      )
    : [];
  return {
    subjects: Array.isArray(data.subjects) ? data.subjects : [],
    folders: Array.isArray(data.folders) ? data.folders : [],
    files,
  };
}

/** Stable identity for "same record" without relying on object key order. */
function fingerprint(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(fingerprint).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${fingerprint(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function recordIdentity(value: unknown): string {
  const id = recordId(value);
  return id === null ? `fp:${fingerprint(value)}` : `id:${id}`;
}

/** Local records win; structurally identical records are added only once. */
function mergeArchiveRecords(target: unknown, incoming: unknown): unknown[] {
  const merged = Array.isArray(target) ? [...target] : [];
  const seen = new Set(merged.map(recordIdentity));
  for (const record of Array.isArray(incoming) ? incoming : []) {
    const identity = recordIdentity(record);
    if (seen.has(identity)) continue;
    seen.add(identity);
    merged.push(record);
  }
  return merged;
}

/**
 * Build the merged state entirely in memory. Nothing is written here: the caller
 * commits only after validation succeeds, and rolls back the full snapshot on failure.
 * Attachment bytes are always given fresh blob IDs so an incoming file can never
 * overwrite an existing attachment with a colliding blobId.
 */
async function prepareMerge(
  data: Record<string, unknown>,
  blobs: BlobEntry[],
  profileId: StorageProfileId,
): Promise<{ data: Record<string, unknown>; blobs: BlobEntry[]; attachments: number }> {
  const profileStorage = storageForProfile(profileId);
  const profileBlobs = materialBlobs.forProfile(profileId);
  const archiveBlobs = new Map(blobs.map((entry) => [entry.id, entry.blob]));
  const localBlobIds = new Set(
    MATERIALS_KEY in data ? await profileBlobs.listIds() : ([] as string[]),
  );
  const mergedData: Record<string, unknown> = {};
  const blobWrites: BlobEntry[] = [];

  for (const [key, rawIncoming] of Object.entries(data)) {
    const rawLocal = profileStorage.getItem(key);
    const localValue = validatedValue(key, rawLocal);
    const incomingValue = decodedValue(JSON.stringify(rawIncoming));
    let merged: unknown;

    if (key === MATERIALS_KEY) {
      const local = materialsData(localValue);
      const incoming = materialsData(incomingValue);
      const claimed = new Set(local.files.map(recordIdentity));
      const acceptedFiles = incoming.files.filter((file) => {
        const identity = recordIdentity(file);
        if (claimed.has(identity)) return false;
        claimed.add(identity);
        return true;
      });
      const remappedFiles: Record<string, unknown>[] = [];
      for (const file of acceptedFiles) {
        const blobId = file.blobId;
        const archiveBlob = typeof blobId === 'string' ? archiveBlobs.get(blobId) : undefined;
        if (archiveBlob) {
          const nextBlobId = createId();
          blobWrites.push({ id: nextBlobId, blob: archiveBlob });
          remappedFiles.push({ ...file, blobId: nextBlobId });
        } else if (typeof blobId === 'string' && localBlobIds.has(blobId)) {
          remappedFiles.push(file);
        }
        // Without archive bytes or an existing local blob the file would point at
        // missing data, so it is skipped (legacy JSON backups have no attachments).
      }
      merged = {
        ...incoming,
        ...local,
        subjects: mergeArchiveRecords(local.subjects, incoming.subjects),
        folders: mergeArchiveRecords(local.folders, incoming.folders),
        files: mergeArchiveRecords(local.files, remappedFiles),
      };
    } else if (Array.isArray(incomingValue)) {
      merged = mergeArchiveRecords(localValue, incomingValue);
    } else {
      // Settings, timer and other singleton values: local wins; never overwritten.
      merged = localValue == null ? incomingValue : localValue;
    }
    // Keep the in-memory value parsed: commitRestore serializes it exactly once.
    mergedData[key] = JSON.parse(encodedValue(rawLocal ?? JSON.stringify(rawIncoming), merged));
  }
  return { data: mergedData, blobs: blobWrites, attachments: blobWrites.length };
}

// Fresh IDs leave the original generation intact until marker removal commits.
function stageReplacement(data: Record<string, unknown>, blobs: BlobEntry[]) {
  const ids = new Map(blobs.map((b) => [b.id, createId()]));
  const meta = data[MATERIALS_KEY] as { data: MaterialsData } | undefined;
  if (meta) for (const file of meta.data.files) file.blobId = ids.get(file.blobId as string);
  return {
    data,
    blobs: blobs.map((b) => ({ ...b, id: ids.get(b.id)! })),
    attachments: blobs.length,
  };
}
export function recoverRestore(id: StorageProfileId) {
  const store = storageForProfile(id);
  const marker = restoreKey(id);
  const failures = storageFailureCount();
  const raw = store.getItem(marker);
  if (failures !== storageFailureCount()) throw new Error('Could not read restore transaction.');
  if (raw === null) return false;
  const record = JSON.parse(raw);
  if (record.version !== 1 || record.profileId !== id || !isRecordValue(record.original))
    throw new Error('Unreadable restore transaction.');
  const entries = Object.entries(record.original);
  for (const [key, value] of entries) {
    if (
      !key.startsWith('studydesk.') ||
      key.startsWith('studydesk.sync.') ||
      key.startsWith('studydesk.profile.') ||
      (value !== null && typeof value !== 'string')
    )
      throw new Error('Invalid restore snapshot.');
  }
  for (const [key] of entries)
    if (!store.removeItem(key)) throw new Error('Could not reset interrupted restore.');
  for (const [key, value] of entries)
    if (typeof value === 'string' && !store.setItem(key, value))
      throw new Error('Could not recover interrupted restore.');
  if (!store.removeItem(marker)) throw new Error('Could not finish recovery.');
  return true;
}
export function withRestoreLock<T>(id: StorageProfileId, work: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(restoreKey(id), work) : work();
}
async function commitRestore(
  data: Record<string, unknown>,
  blobs: BlobEntry[],
  legacy: boolean,
  profileId: StorageProfileId,
  mode: ImportMode,
  check: () => void,
  onProgress?: (progress: ArchiveProgress) => void,
  recovery = false,
): Promise<ImportResult> {
  const profileStorage = storageForProfile(profileId);
  const profileBlobs = materialBlobs.forProfile(profileId);
  check();
  const failures = storageFailureCount();
  flushProfile(profileId);
  const resume = suspendPersistence(profileId);
  try {
    const storage = snapshotStorage(profileId);
    checkDestination(storage);
    const snapshot: RestoreSnapshot = {
      storage,
      profileId,
      blobs: await snapshotBlobs(profileId, storage[MATERIALS_KEY] ?? null, legacy),
    };
    const marker = restoreKey(profileId);
    if (failures !== storageFailureCount()) throw new Error('Persistent storage unavailable.');
    const verifyOriginal = () => {
      if (
        Object.entries(storage).some(([key, raw]) => profileStorage.getItem(key) !== raw) ||
        failures !== storageFailureCount()
      )
        throw new Error('Local data changed or could not be read during restore.');
    };
    let started = false;
    const stagedBlobIds: string[] = [];
    try {
      const prepared =
        mode === 'merge'
          ? await prepareMerge(data, blobs, profileId)
          : legacy
            ? { data, blobs, attachments: 0 }
            : stageReplacement(data, blobs);
      check();
      if (mode === 'merge') validateData(prepared.data, SCHEMA_VERSION);
      if (
        legacy &&
        mode === 'replace' &&
        materialsData((data[MATERIALS_KEY] as BackupEnvelope)?.data).files.length
      )
        throw new Error('JSON backup lacks attachment bytes. Use a ZIP backup.');
      const originalIds = new Set(snapshot.blobs?.map((b) => b.id));
      verifyOriginal();
      if (prepared.blobs.some((b) => originalIds.has(b.id)))
        throw new Error('Staging ID collision.');
      if (
        !profileStorage.setItem(
          marker,
          JSON.stringify({
            version: 1,
            profileId,
            original: snapshot.storage,
            staged: prepared.blobs.map((b) => b.id),
          }),
        )
      )
        throw new Error('Cannot save restore transaction.');
      started = true;
      for (const entry of prepared.blobs) {
        await profileBlobs.put(entry.id, entry.blob);
        stagedBlobIds.push(entry.id);
        if ((await profileBlobs.get(entry.id))?.size !== entry.blob.size)
          throw new Error('Could not verify staged attachment.');
        check();
      }

      onProgress?.({
        phase: 'writing',
        completed: 0,
        total: prepared.blobs.length,
        message: mode === 'merge' ? 'Merging local data…' : 'Replacing local data…',
      });
      check();
      verifyOriginal();
      if (mode === 'replace' && !recovery) {
        for (const key of Object.keys(snapshot.storage))
          if (!profileStorage.removeItem(key))
            throw new Error(profileStorage.reason ?? `Could not clear "${key}".`);
      }
      const announcements: Array<{ key: string; value: string | null }> = [];
      const writtenKeys = new Set<string>();
      for (const [key, value] of Object.entries(prepared.data)) {
        const raw = JSON.stringify(value);
        if (!profileStorage.setItem(key, raw)) {
          throw new Error(profileStorage.reason ?? `Could not persist "${key}".`);
        }
        writtenKeys.add(key);
        announcements.push({ key, value: raw });
      }
      if (mode === 'replace' && !recovery) {
        // Keys that were removed by the replacement must also clear mounted stores.
        for (const key of Object.keys(snapshot.storage)) {
          if (!writtenKeys.has(key)) announcements.push({ key, value: null });
        }
      }
      check();
      // Removing the write-ahead record is the commit point. Until then the
      // old blob IDs and all original metadata remain recoverable.
      if (!profileStorage.removeItem(marker)) throw new Error('Could not complete restore.');
      started = false;
      // The replacement is durable. Cleanup and observers cannot roll it back.
      const warnings: string[] = [];
      if (
        mode === 'replace' &&
        !legacy &&
        !(await deleteAttachments(profileBlobs, [...originalIds]))
      )
        warnings.push('Some old attachments could not be removed.');
      for (const change of announcements) {
        try {
          announceLocalStorageChange({ ...change, profileId });
        } catch {
          warnings.push('Reload to refresh local data.');
          break;
        }
      }
      try {
        onProgress?.({
          phase: 'complete',
          completed: prepared.blobs.length,
          total: prepared.blobs.length,
          message: mode === 'merge' ? 'Merge complete.' : 'Restore complete.',
        });
      } catch {
        warnings.push('Could not display import progress.');
      }
      return {
        ok: true,
        ...(warnings.length ? { warning: warnings.join(' ') } : {}),
        keys: Object.keys(prepared.data).length,
        attachments: prepared.attachments,
        legacy,
        mode,
        snapshot,
      };
    } catch (error) {
      let rollbackError: unknown = null;
      if (started) {
        try {
          if (!recoverRestore(profileId)) throw new Error('Restore transaction is missing.');
          if (!(await deleteAttachments(profileBlobs, stagedBlobIds)))
            throw new Error('Could not remove all staged attachments.');
        } catch (cause) {
          rollbackError = cause;
        }
      }
      const detail = error instanceof Error ? error.message : '';
      return {
        ok: false,
        error: `${mode === 'merge' ? 'Merge' : 'Restore'} failed; ${
          rollbackError
            ? `rollback also failed: ${
                rollbackError instanceof Error ? rollbackError.message : 'unknown error'
              }`
            : 'your existing data was kept'
        }. ${detail}`.trim(),
      };
    }
  } finally {
    resume();
  }
}

export async function importBackup(
  file: File,
  onProgress?: (progress: ArchiveProgress) => void,
  mode: ImportMode = 'replace',
  profileId: StorageProfileId = getActiveStorageProfile(),
  current: () => boolean = () => true,
): Promise<ImportResult> {
  const generation = profileGeneration();
  function check() {
    assertActiveProfile(profileId);
    if (!current() || generation !== profileGeneration())
      throw new Error('Import cancelled because the profile changed.');
  }
  const commit = (
    data: Record<string, unknown>,
    blobs: BlobEntry[],
    legacy: boolean,
    recovery = false,
  ) =>
    withRestoreLock(profileId, () =>
      commitRestore(data, blobs, legacy, profileId, mode, check, onProgress, recovery),
    );

  if (file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip') {
    try {
      // ZIP data.json has no top-level schemaVersion; archive format v1 only
      // exists in the current schema era, and each envelope still carries its
      // own version for the migration path below.
      const parsed = await parseArchive(
        file,
        (data) => validateData(data, SCHEMA_VERSION),
        onProgress,
      );
      return await commit(parsed.data, parsed.blobs, false);
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Could not read that archive.',
      };
    }
  }
  try {
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'That file is not valid JSON.' };
    }
    const backup = parsed as Partial<Backup>;
    if (backup.app !== 'studydesk' || !backup.data || typeof backup.data !== 'object')
      return { ok: false, error: 'That file is not an Oroquill backup.' };
    const version = assertSupportedBackupVersion(backup.schemaVersion);
    return await commit(validateData(backup.data, version), [], true, backup.recovery === true);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not read that file.',
    };
  }
}

function decodedValue(raw: string | null): unknown {
  if (raw === null) return undefined;
  const parsed: unknown = JSON.parse(raw);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'data' in parsed
    ? (parsed as { data: unknown }).data
    : parsed;
}

function encodedValue(raw: string | null, value: unknown): string {
  if (raw !== null) {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'data' in parsed) {
      return JSON.stringify({ ...(parsed as Record<string, unknown>), data: value });
    }
  }
  return JSON.stringify(value);
}

function recordId(value: unknown): string | null {
  return typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string'
    ? (value as { id: string }).id
    : null;
}

/**
 * Counts recoverable guest records, not the empty collections or default
 * singletons that every boot writes into storage. Used to decide whether the
 * Settings import action should be shown at all.
 */
export function guestProfileRecordCount(): number {
  const guest = storageForProfile(null);
  return BACKUP_KEYS.reduce((count, key) => {
    try {
      const value = decodedValue(guest.getItem(key));
      if (Array.isArray(value)) return count + value.length;
      if (key === MATERIALS_KEY && value && typeof value === 'object') {
        const materialData = value as {
          subjects?: unknown[];
          folders?: unknown[];
          files?: unknown[];
        };
        return (
          count +
          (materialData.subjects?.length ?? 0) +
          (materialData.folders?.length ?? 0) +
          (materialData.files?.length ?? 0)
        );
      }
      // Settings is always written on boot; a timer with no sessions is not
      // user data either. Neither should trigger an import prompt on its own.
      if (key === TIMER_STORAGE_KEY && value && typeof value === 'object') {
        const timer = value as { completed?: unknown; focusSeconds?: unknown };
        return count + (Number(timer.completed) > 0 || Number(timer.focusSeconds) > 0 ? 1 : 0);
      }
      return count;
    } catch {
      return count;
    }
  }, 0);
}

export type GuestImportProgress = {
  phase: 'reading' | 'writing' | 'complete';
  message: string;
};

function assertActiveProfile(expected: StorageProfileId): void {
  if (getActiveStorageProfile() !== expected) {
    throw new Error('The active Oroquill account changed during the import; no data was changed.');
  }
}

/**
 * Explicitly merge the browser's guest workspace into a signed-in profile.
 * The caller passes the profile from the authenticated session and it is
 * re-checked after each await. Every handle is bound to that profile, so a
 * sign-out or account switch cannot redirect a write to another account.
 */
export async function importGuestProfileIntoActive(
  expectedProfileId: StorageProfileId = getActiveStorageProfile(),
  onProgress?: (progress: GuestImportProgress) => void,
): Promise<{ records: number; attachments: number }> {
  const profileId = expectedProfileId;
  if (profileId === null) throw new Error('Sign in before importing guest data.');
  assertActiveProfile(profileId);
  const guestStorage = storageForProfile(null);
  const profileStorage = storageForProfile(profileId);
  flushProfile(profileId);
  const failures = storageFailureCount();
  const inputs = BACKUP_KEYS.flatMap((key) => {
    const guestRaw = guestStorage.getItem(key);
    if (guestRaw === null) return [];
    const targetRaw = profileStorage.getItem(key);
    return [
      {
        key,
        guestRaw,
        targetRaw,
        guestValue: validatedValue(key, guestRaw),
        targetValue: validatedValue(key, targetRaw),
      },
    ];
  });
  if (failures !== storageFailureCount()) throw new Error('Cannot read guest or account storage.');
  const materials = inputs.find((input) => input.key === MATERIALS_KEY);
  const guestMaterials = materialsData(materials?.guestValue);
  const profileMaterials = materialsData(materials?.targetValue);

  onProgress?.({ phase: 'reading', message: 'Reading guest data…' });
  const claimed = new Set(
    [...profileMaterials.files, ...profileMaterials.subjects, ...profileMaterials.folders].map(
      recordIdentity,
    ),
  );
  const acceptedFiles = guestMaterials.files.filter((file) => {
    const identity = recordIdentity(file);
    if (claimed.has(identity)) return false;
    claimed.add(identity);
    return true;
  });

  const guestBlobs = materialBlobs.forProfile(null);
  const profileBlobs = materialBlobs.forProfile(profileId);
  // Only touch IndexedDB when there is actually an attachment to copy.
  const usedBlobIds = new Set(
    acceptedFiles.length > 0 ? await profileBlobs.listIds() : ([] as string[]),
  );
  assertActiveProfile(profileId);
  const blobWrites: BlobEntry[] = [];
  const remappedFiles: Array<Record<string, unknown>> = [];
  for (const file of acceptedFiles) {
    const blobId = file.blobId;
    if (typeof blobId !== 'string' || blobId.length === 0) {
      throw new Error('Guest material metadata contains an invalid attachment reference.');
    }
    // Read-only on the guest database; bytes are copied into the account below.
    const blob = await guestBlobs.get(blobId);
    assertActiveProfile(profileId);
    if (!blob) {
      throw new Error(
        `Guest attachment "${String(file.name ?? file.id)}" is missing; no data was imported.`,
      );
    }
    if (blob.size !== file.sizeBytes) throw new Error('Guest attachment size mismatch.');
    let nextBlobId = createId();
    while (usedBlobIds.has(nextBlobId)) nextBlobId = createId();
    usedBlobIds.add(nextBlobId);
    blobWrites.push({ id: nextBlobId, blob });
    remappedFiles.push({ ...file, blobId: nextBlobId });
  }

  const changes = new Map<string, string>();
  let importedRecords = 0;
  for (const { key, guestRaw, targetRaw, guestValue, targetValue } of inputs) {
    let merged: unknown;

    if (key === MATERIALS_KEY) {
      const guestData = materialsData(guestValue);
      const targetData = materialsData(targetValue);
      const mergedSubjects = mergeArchiveRecords(targetData.subjects, guestData.subjects);
      const mergedFolders = mergeArchiveRecords(targetData.folders, guestData.folders);
      const mergedFiles = mergeArchiveRecords(targetData.files, remappedFiles);
      importedRecords +=
        mergedSubjects.length -
        targetData.subjects.length +
        (mergedFolders.length - targetData.folders.length) +
        (mergedFiles.length - targetData.files.length);
      merged = {
        ...guestData,
        ...targetData,
        subjects: mergedSubjects,
        folders: mergedFolders,
        files: mergedFiles,
      };
    } else if (Array.isArray(guestValue)) {
      const mergedRecords = mergeArchiveRecords(targetValue, guestValue);
      importedRecords +=
        mergedRecords.length - (Array.isArray(targetValue) ? targetValue.length : 0);
      merged = mergedRecords;
    } else {
      // Settings, timer and other singletons: the account value always wins.
      merged = targetValue == null ? guestValue : targetValue;
      importedRecords += targetValue == null ? 1 : 0;
    }
    const encoded = encodedValue(targetRaw ?? guestRaw, merged);
    const validated = validateData({ [key]: JSON.parse(encoded) }, SCHEMA_VERSION);
    changes.set(key, JSON.stringify(validated[key]));
  }

  const previous = new Map<string, string | null>();
  const copiedBlobIds: string[] = [];
  onProgress?.({ phase: 'writing', message: 'Merging guest data into this account…' });
  try {
    assertActiveProfile(profileId);
    for (const entry of blobWrites) {
      await profileBlobs.put(entry.id, entry.blob);
      copiedBlobIds.push(entry.id);
      assertActiveProfile(profileId);
    }
    flushProfile(profileId);
    if (
      inputs.some(({ key, targetRaw }) => profileStorage.getItem(key) !== targetRaw) ||
      failures !== storageFailureCount()
    )
      throw new Error('Account data changed or could not be verified during import.');
    for (const { key, targetRaw } of inputs) {
      assertActiveProfile(profileId);
      const value = changes.get(key)!;
      if (!profileStorage.setItem(key, value)) {
        throw new Error(profileStorage.reason ?? `Could not persist "${key}".`);
      }
      previous.set(key, targetRaw);
    }
    for (const [key, value] of changes) announceLocalStorageChange({ key, value, profileId });
  } catch (error) {
    const rollbackProblems: string[] = [];
    for (const [key, value] of previous) {
      if (value === null) {
        if (!profileStorage.removeItem(key)) rollbackProblems.push(`could not remove "${key}"`);
      } else if (!profileStorage.setItem(key, value))
        rollbackProblems.push(`could not restore "${key}"`);
    }
    if (!rollbackProblems.length && !(await deleteAttachments(profileBlobs, copiedBlobIds)))
      rollbackProblems.push('could not remove all staged attachments');
    const detail = error instanceof Error ? error.message : '';
    throw new Error(
      `Guest data import failed; the guest profile is unchanged. ${
        rollbackProblems.length
          ? `Rollback was incomplete: ${rollbackProblems.join('; ')}.`
          : 'This account was restored.'
      } ${detail}`.trim(),
    );
  }
  onProgress?.({ phase: 'complete', message: 'Guest data merged.' });
  return { records: importedRecords, attachments: copiedBlobIds.length };
}

export async function clearAllData(): Promise<ClearAllResult> {
  const profileId = getActiveStorageProfile();
  const profileStorage = storageForProfile(profileId);
  const resume = suspendPersistence(profileId);
  try {
    const sync = profileId === null ? undefined : clearSyncProfile(profileId);
    let storageOk = true;

    const clearKey = (target: typeof profileStorage, key: string, scope: string) => {
      try {
        if (!target.removeItem(key)) {
          storageOk = false;
          console.error(`[studydesk] could not clear ${scope} "${key}" from persistent storage`);
        }
      } catch (err) {
        storageOk = false;
        console.error(`[studydesk] could not clear ${scope} "${key}"`, err);
      }
    };

    for (const key of BACKUP_KEYS) clearKey(profileStorage, key, 'active-profile');
    const remainingKeys = Array.from({ length: profileStorage.length }, (_, index) =>
      profileStorage.key(index),
    ).filter((key): key is string => key != null && key.startsWith('studydesk.'));
    for (const key of remainingKeys) clearKey(profileStorage, key, 'active-profile');
    if (profileId !== null) {
      const guestStorage = storageForProfile(null);
      for (const key of [
        `studydesk.sync.shadow.${profileId}`,
        `studydesk.sync.outbox.${profileId}`,
        `studydesk.sync.outbox.${profileId}.recovery`,
        `studydesk.sync.initialization.${profileId}`,
      ]) {
        clearKey(guestStorage, key, 'guest-sync');
      }
    }
    if (profileId !== null && !(await deleteSnapshots(profileId))) storageOk = false;
    const attachmentsOk = await deleteMaterialDatabase(profileId);
    const syncOk = await sync;
    return {
      ok: storageOk && attachmentsOk && syncOk !== false,
      storageOk,
      attachmentsOk,
      ...(syncOk === false ? { syncOk } : {}),
    };
  } finally {
    resume();
  }
}

function isRestoreSnapshot(
  snapshot: RestoreSnapshot | Record<string, string | null>,
): snapshot is RestoreSnapshot {
  return typeof (snapshot as RestoreSnapshot).storage === 'object';
}

export function restoreSnapshot(snapshot: RestoreSnapshot | Record<string, string | null>) {
  return applySnapshot(snapshot, false);
}

export async function restoreLocalRecords(
  id: string,
  records: Record<string, string | null>,
  expected: Record<string, string | null>,
) {
  validateSnapshot(records);
  return applySnapshot({ profileId: id, storage: records }, true, expected);
}

async function applySnapshot(
  snapshot: RestoreSnapshot | Record<string, string | null>,
  local: boolean,
  expected?: Record<string, string | null>,
): Promise<void> {
  const profileId = isRestoreSnapshot(snapshot) ? snapshot.profileId : getActiveStorageProfile();
  if (profileId !== undefined && profileId !== getActiveStorageProfile()) {
    throw new Error('The active profile changed before this backup could be restored.');
  }
  const id = profileId ?? getActiveStorageProfile();
  await withRestoreLock(id, async () => {
    assertActiveProfile(id);
    const failures = storageFailureCount();
    flushProfile(id);
    const resume = suspendPersistence(id);
    try {
      const store = storageForProfile(id);
      const original = local
        ? Object.fromEntries(SNAPSHOT_KEYS.map((key) => [key, store.getItem(key)]))
        : snapshotStorage(id);
      if (local) {
        // Explicit recovery may repair corrupt JSON, but must never downgrade newer records.
        for (const [key, raw] of Object.entries(original)) {
          if (raw !== expected?.[key])
            throw new Error('Records changed. Review the snapshot and retry.');
          if (raw === null) continue;
          let parsed: unknown;
          try {
            parsed = JSON.parse(raw);
          } catch {
            continue;
          }
          if (isRecordValue(parsed) && typeof parsed.v === 'number' && parsed.v > SCHEMA_VERSION)
            throw new Error('A newer version of Oroquill is required.');
        }
      } else checkDestination(original);
      const marker = restoreKey(id);
      if (
        failures !== storageFailureCount() ||
        !store.setItem(marker, JSON.stringify({ version: 1, profileId: id, original, staged: [] }))
      )
        throw new Error('Could not save undo transaction.');
      try {
        await restoreSnapshotForProfile(snapshot, id);
        if (!store.removeItem(marker)) throw new Error('Could not complete undo.');
      } catch (error) {
        try {
          if (!recoverRestore(id)) throw new Error('Undo transaction is missing.');
        } catch (recovery) {
          throw new Error(
            `Undo failed (${String(error)}). Recovery also failed (${String(recovery)}).`,
          );
        }
        throw error;
      }
      const committed = isRestoreSnapshot(snapshot) ? snapshot.storage : snapshot;
      for (const [key, value] of Object.entries(committed))
        announceLocalStorageChange({ key, value, profileId: id });
    } finally {
      resume();
    }
  });
}

async function restoreSnapshotForProfile(
  snapshot: RestoreSnapshot | Record<string, string | null>,
  profileId: StorageProfileId,
): Promise<void> {
  const profileStorage = storageForProfile(profileId);
  const storageSnapshot = isRestoreSnapshot(snapshot) ? snapshot.storage : snapshot;
  // Restored originals have disjoint IDs from the newly staged generation.
  // Keep both until metadata is committed so interrupted Undo is recoverable.
  if (isRestoreSnapshot(snapshot) && snapshot.blobs) {
    const blobs = materialBlobs.forProfile(profileId);
    for (const entry of snapshot.blobs) await blobs.put(entry.id, entry.blob);
    assertActiveProfile(profileId);
  }

  for (const [key, value] of Object.entries(storageSnapshot)) {
    if (value == null) {
      if (!profileStorage.removeItem(key))
        throw new Error(profileStorage.reason ?? `Could not restore "${key}".`);
    } else if (!profileStorage.setItem(key, value))
      throw new Error(profileStorage.reason ?? `Could not restore "${key}".`);
  }
}

export function pickBackupFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/zip,.zip,application/json,.json';
    input.className = 'sr-only';
    input.setAttribute('aria-hidden', 'true');
    const finish = (file: File | null) => {
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true });
    document.body.appendChild(input);
    input.click();
  });
}
