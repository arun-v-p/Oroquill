import { isDemo } from '../lib/demo';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createId } from '../lib/id';
import {
  restoring,
  persistenceEpoch,
  profileGeneration,
  getActiveStorageProfile,
  storageForProfile,
  type StorageProfileId,
} from '../lib/safeStorage';
import { announceLocalStorageChange, LOCAL_STORAGE_CHANGE } from '../lib/localChanges';
import type { StudyMaterialFile, StudyMaterialFolder, StudyMaterialSubject } from '../types';
import { isValidMaterialFile, isValidMaterialFolder, isValidMaterialSubject } from './validators';

export const MATERIALS_KEY = 'studydesk.materials.metadata';
export const MATERIALS_SCHEMA_VERSION = 1;
export const MAX_MATERIAL_SIZE_BYTES = 50 * 1024 * 1024;
const DB_NAME = 'studydesk-materials';
const DB_VERSION = 1;
const BLOB_STORE = 'blobs';

export type MaterialKind = 'pdf' | 'txt' | 'md' | 'docx';
export interface MaterialsMetadata {
  subjects: StudyMaterialSubject[];
  folders: StudyMaterialFolder[];
  files: StudyMaterialFile[];
}

export const EMPTY_MATERIALS: MaterialsMetadata = { subjects: [], folders: [], files: [] };

export function materialKind(file: File): MaterialKind | null {
  const ext = file.name.toLowerCase().split('.').pop();
  return ext === 'pdf' || ext === 'txt' || ext === 'md' || ext === 'docx' ? ext : null;
}

export function validMaterials(value: unknown): value is MaterialsMetadata {
  const m = value as MaterialsMetadata;
  if (
    !m ||
    !Array.isArray(m.subjects) ||
    !m.subjects.every(isValidMaterialSubject) ||
    !Array.isArray(m.folders) ||
    !m.folders.every(isValidMaterialFolder) ||
    !Array.isArray(m.files) ||
    !m.files.every(isValidMaterialFile)
  )
    return false;
  const subjects = new Set(m.subjects.map((s) => s.id));
  const folders = new Map(m.folders.map((f) => [f.id, f]));
  if (
    subjects.size !== m.subjects.length ||
    folders.size !== m.folders.length ||
    subjects.has('') ||
    folders.has('')
  )
    return false;
  const done = new Set<string>();
  for (const folder of m.folders) {
    if (!subjects.has(folder.subjectId)) return false;
    const seen = new Set<string>();
    let current = folder;
    while (!done.has(current.id)) {
      if (seen.has(current.id)) return false;
      seen.add(current.id);
      if (current.parentFolderId === null) break;
      const parent = folders.get(current.parentFolderId);
      if (!parent || parent.subjectId !== folder.subjectId) return false;
      current = parent;
    }
    for (const id of seen) done.add(id);
  }
  return (
    new Set(m.files.map((f) => f.blobId)).size === m.files.length &&
    m.files.every(
      (f) =>
        f.blobId &&
        Number.isSafeInteger(f.sizeBytes) &&
        subjects.has(f.subjectId) &&
        (f.folderId === null || folders.get(f.folderId)?.subjectId === f.subjectId),
    )
  );
}
export function inspectMetadata(profileId: StorageProfileId) {
  const store = storageForProfile(profileId);
  try {
    const raw = store.getItem(MATERIALS_KEY);
    if (!isDemo && !store.persistent) return { status: 'unreadable' } as const;
    if (raw === null) return { status: 'missing' } as const;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.v === 'number' && parsed.v !== MATERIALS_SCHEMA_VERSION)
      return { status: 'unsupported' } as const;
    if (parsed?.v === MATERIALS_SCHEMA_VERSION && validMaterials(parsed.data))
      return { status: 'verified', data: parsed.data as MaterialsMetadata, raw } as const;
    // Keep individually readable files visible for recovery, but never use a
    // partial view for writes, traversal of invalid graphs, or blob deletion.
    if (parsed?.v === MATERIALS_SCHEMA_VERSION && Array.isArray(parsed.data?.files)) {
      const files: StudyMaterialFile[] = parsed.data.files.filter(isValidMaterialFile);
      const graph = { subjects: parsed.data.subjects, folders: parsed.data.folders, files: [] };
      const data = validMaterials(graph) ? { ...graph, files } : { ...EMPTY_MATERIALS, files };
      return { status: 'malformed', data } as const;
    }
  } catch {
    return { status: 'malformed' } as const;
  }
  return { status: 'malformed' } as const;
}
function readMetadata(id: StorageProfileId): MaterialsMetadata {
  return inspectMetadata(id).data ?? EMPTY_MATERIALS;
}
function writeMetadata(
  metadata: MaterialsMetadata,
  profileId: StorageProfileId = getActiveStorageProfile(),
): boolean {
  if (
    !validMaterials(metadata) ||
    restoring(profileId) ||
    !['missing', 'verified'].includes(inspectMetadata(profileId).status)
  )
    return false;
  const value = JSON.stringify({ v: MATERIALS_SCHEMA_VERSION, data: metadata });
  const profileStorage = storageForProfile(profileId);
  const ok = profileStorage.setItem(MATERIALS_KEY, value);
  if (ok) announceLocalStorageChange({ key: MATERIALS_KEY, value, profileId });
  return ok;
}

function databaseName(profileId: StorageProfileId): string {
  return profileId === null ? DB_NAME : `${DB_NAME}.profile.${encodeURIComponent(profileId)}`;
}

function openDatabase(
  profileId: StorageProfileId = getActiveStorageProfile(),
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is unavailable in this browser context.'));
      return;
    }
    const request = indexedDB.open(databaseName(profileId), DB_VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore(BLOB_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open material storage.'));
  });
}

function blobRequest<T>(
  operation: (store: IDBObjectStore) => IDBRequest<T>,
  profileId: StorageProfileId = getActiveStorageProfile(),
): Promise<T> {
  return openDatabase(profileId).then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let settled = false;
        const finish = (settle: () => void) => {
          if (settled) return;
          settled = true;
          db.close();
          settle();
        };
        const fail = (error: unknown) => {
          finish(() => reject(error ?? new Error('Material storage operation failed.')));
        };

        let tx: IDBTransaction;
        try {
          tx = db.transaction(BLOB_STORE, 'readwrite');
        } catch (error) {
          fail(error);
          return;
        }

        let request: IDBRequest<T>;
        try {
          request = operation(tx.objectStore(BLOB_STORE));
        } catch (error) {
          fail(error);
          return;
        }

        // A request can succeed and the surrounding transaction can still abort,
        // so only the transaction's completion is authoritative.
        request.onerror = () => {
          fail(request.error ?? new Error('Material storage operation failed.'));
        };
        tx.oncomplete = () => {
          finish(() => resolve(request.result));
        };
        tx.onabort = tx.onerror = () => {
          fail(tx.error ?? request.error ?? new Error('Material storage operation failed.'));
        };
      }),
  );
}

const demoFiles = new Map<string, Blob>();
function materialBlobStore(profileId: StorageProfileId) {
  if (isDemo)
    return {
      put: async (id: string, blob: Blob): Promise<IDBValidKey> => {
        demoFiles.set(id, blob);
        return id;
      },
      get: async (id: string) => demoFiles.get(id),
      delete: async (id: string) => {
        demoFiles.delete(id);
        return undefined;
      },
      listIds: async () => [...demoFiles.keys()],
      replaceAll: async (entries: Array<{ id: string; blob: Blob }>) => {
        demoFiles.clear();
        for (const { id, blob } of entries) demoFiles.set(id, blob);
      },
    };
  return {
    put: (id: string, blob: Blob) => blobRequest((store) => store.put(blob, id), profileId),
    get: (id: string) => blobRequest<Blob | undefined>((store) => store.get(id), profileId),
    delete: (id: string) => blobRequest((store) => store.delete(id), profileId),
    listIds: () =>
      blobRequest<IDBValidKey[]>((store) => store.getAllKeys(), profileId).then((keys) =>
        keys.filter((key): key is string => typeof key === 'string'),
      ),
    /** Replace the complete blob store in one IndexedDB transaction. */
    replaceAll: (entries: Array<{ id: string; blob: Blob }>) =>
      openDatabase(profileId).then(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(BLOB_STORE, 'readwrite');
            const store = tx.objectStore(BLOB_STORE);
            store.clear();
            for (const entry of entries) store.put(entry.blob, entry.id);
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onabort = tx.onerror = () => {
              db.close();
              reject(tx.error ?? new Error('Material storage operation failed.'));
            };
          }),
      ),
  };
}

export const materialBlobs = {
  put: (id: string, blob: Blob) => materialBlobStore(getActiveStorageProfile()).put(id, blob),
  get: (id: string) => materialBlobStore(getActiveStorageProfile()).get(id),
  delete: (id: string) => materialBlobStore(getActiveStorageProfile()).delete(id),
  listIds: () => materialBlobStore(getActiveStorageProfile()).listIds(),
  replaceAll: (entries: Array<{ id: string; blob: Blob }>) =>
    materialBlobStore(getActiveStorageProfile()).replaceAll(entries),
  forProfile: (profileId: StorageProfileId) => materialBlobStore(profileId),
};

/**
 * Deletes the profile's attachment database. Returns a promise so callers can
 * report failure instead of claiming that all local data was cleared.
 */
export function deleteMaterialDatabase(profileId: StorageProfileId): Promise<boolean> {
  if (isDemo) {
    demoFiles.clear();
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    try {
      const db = globalThis.indexedDB;
      if (!db) {
        // No IndexedDB means no attachment database can exist to delete.
        resolve(true);
        return;
      }
      const request = db.deleteDatabase(databaseName(profileId));
      request.onsuccess = () => resolve(true);
      request.onerror = () => {
        console.error('[studydesk] could not clear material storage', request.error);
        resolve(false);
      };
      request.onblocked = () => {
        console.error('[studydesk] material storage deletion is blocked by another tab');
        resolve(false);
      };
    } catch (error) {
      console.error('[studydesk] could not clear material storage', error);
      resolve(false);
    }
  });
}

// A blob can exist briefly before its metadata is committed.
const pendingBlobs = new Set<string>();
export async function cleanupOrphanMaterialBlobs(id: StorageProfileId = getActiveStorageProfile()) {
  const initial = inspectMetadata(id);
  if (initial.status !== 'verified' || restoring(id)) return 0;
  const epoch = persistenceEpoch(id);
  const blobs = materialBlobs.forProfile(id);
  const referenced = new Set(initial.data.files.map((f) => f.blobId));
  let removed = 0;
  for (const key of await blobs.listIds()) {
    if (referenced.has(key) || pendingBlobs.has(key)) continue;
    if (restoring(id) || epoch !== persistenceEpoch(id) || inspectMetadata(id).raw !== initial.raw)
      break;
    await blobs.delete(key);
    removed++;
  }
  return removed;
}

export function useMaterials() {
  const profileId = getActiveStorageProfile();
  const profileBlobs = useMemo(() => materialBlobs.forProfile(profileId), [profileId]);
  const [metadata, setMetadata] = useState(() => readMetadata(profileId));
  const metadataRef = useRef(metadata);
  metadataRef.current = metadata;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void cleanupOrphanMaterialBlobs(profileId).catch((reason: unknown) => {
      console.error('[studydesk] could not clean material blobs', reason);
    });
  }, [metadata, profileId]);

  useEffect(() => {
    const onLocalChange = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; profileId?: StorageProfileId }>).detail;
      if (detail?.key === MATERIALS_KEY && detail.profileId === profileId)
        setMetadata(readMetadata(profileId));
    };
    window.addEventListener(LOCAL_STORAGE_CHANGE, onLocalChange);
    return () => window.removeEventListener(LOCAL_STORAGE_CHANGE, onLocalChange);
  }, [profileId]);

  const addFile = useCallback(
    async (file: File, subjectId: string, folderId: string | null) => {
      const kind = materialKind(file);
      if (!kind) throw new Error('Supported files are PDF, TXT, Markdown, and DOCX.');
      if (file.size > MAX_MATERIAL_SIZE_BYTES) {
        throw new Error('This file is larger than the 50 MiB Study Materials limit.');
      }
      setError(null);
      const blobId = createId();
      const record: StudyMaterialFile = {
        id: createId(),
        blobId,
        subjectId,
        folderId,
        name: file.name,
        kind,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        lastModified: file.lastModified,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      if (restoring(profileId)) throw new Error('Restore in progress.');
      const epoch = persistenceEpoch(profileId);
      pendingBlobs.add(blobId);
      try {
        await profileBlobs.put(blobId, file);
        // Include folder moves, renames and other uploads committed during the write.
        const base = readMetadata(profileId);
        const next = { ...base, files: [...base.files, record] };
        if (epoch !== persistenceEpoch(profileId) || !writeMetadata(next, profileId)) {
          await profileBlobs.delete(blobId).catch(() => {
            throw new Error('File was not saved and temporary bytes could not be removed.');
          });
          throw new Error('Material metadata could not be saved. Check browser storage.');
        }
        metadataRef.current = next;
        setMetadata(next);
      } finally {
        pendingBlobs.delete(blobId);
      }
      return record;
    },
    [profileBlobs, profileId],
  );

  const addSubject = useCallback(
    (name: string) => {
      const subject: StudyMaterialSubject = {
        id: createId(),
        name: name.trim(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const base = metadataRef.current;
      const next = { ...base, subjects: [...base.subjects, subject] };
      if (!writeMetadata(next, profileId))
        throw new Error('Subject could not be saved. Check browser storage.');
      metadataRef.current = next;
      setMetadata(next);
      return subject;
    },
    [profileId],
  );

  const addFolder = useCallback(
    (name: string, subjectId: string, parentFolderId: string | null = null) => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error('A folder name is required.');
      const now = new Date().toISOString();
      const folder: StudyMaterialFolder = {
        id: createId(),
        subjectId,
        name: trimmed,
        parentFolderId,
        createdAt: now,
        updatedAt: now,
      };
      const base = metadataRef.current;
      const next = { ...base, folders: [...base.folders, folder] };
      if (!writeMetadata(next, profileId))
        throw new Error('Folder could not be saved. Check browser storage.');
      metadataRef.current = next;
      setMetadata(next);
      return folder;
    },
    [profileId],
  );

  const renameSubject = useCallback(
    (subjectId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error('A subject name is required.');
      const next = {
        ...metadata,
        subjects: metadata.subjects.map((subject) =>
          subject.id === subjectId
            ? { ...subject, name: trimmed, updatedAt: new Date().toISOString() }
            : subject,
        ),
      };
      if (!writeMetadata(next, profileId)) throw new Error('Subject could not be renamed.');
      setMetadata(next);
    },
    [metadata, profileId],
  );

  const renameFolder = useCallback(
    (folderId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error('A folder name is required.');
      const next = {
        ...metadata,
        folders: metadata.folders.map((folder) =>
          folder.id === folderId
            ? { ...folder, name: trimmed, updatedAt: new Date().toISOString() }
            : folder,
        ),
      };
      if (!writeMetadata(next, profileId)) throw new Error('Folder could not be renamed.');
      setMetadata(next);
    },
    [metadata, profileId],
  );

  const moveFile = useCallback(
    (fileId: string, folderId: string | null) => {
      const next = {
        ...metadata,
        files: metadata.files.map((file) =>
          file.id === fileId ? { ...file, folderId, updatedAt: new Date().toISOString() } : file,
        ),
      };
      if (!writeMetadata(next, profileId)) throw new Error('Material location could not be saved.');
      setMetadata(next);
    },
    [metadata, profileId],
  );

  const renameFile = useCallback(
    (fileId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error('A file name is required.');
      if (!metadata.files.some((file) => file.id === fileId))
        throw new Error('Material no longer exists.');
      const next = {
        ...metadata,
        files: metadata.files.map((file) =>
          file.id === fileId
            ? { ...file, name: trimmed, updatedAt: new Date().toISOString() }
            : file,
        ),
      };
      if (!writeMetadata(next, profileId)) throw new Error('Material could not be renamed.');
      setMetadata(next);
    },
    [metadata, profileId],
  );

  const moveFolder = useCallback(
    (folderId: string, parentFolderId: string | null) => {
      const folder = metadata.folders.find((item) => item.id === folderId);
      if (!folder) throw new Error('Folder no longer exists.');
      if (parentFolderId === folderId) throw new Error('A folder cannot contain itself.');
      let parent = parentFolderId;
      const visited = new Set<string>();
      while (parent) {
        if (visited.has(parent)) throw new Error('Folder cycle.');
        visited.add(parent);
        if (parent === folderId) throw new Error('A folder cannot be moved into its own child.');
        parent = metadata.folders.find((item) => item.id === parent)?.parentFolderId ?? null;
      }
      const next = {
        ...metadata,
        folders: metadata.folders.map((item) =>
          item.id === folderId
            ? { ...item, parentFolderId, updatedAt: new Date().toISOString() }
            : item,
        ),
      };
      if (!writeMetadata(next, profileId)) throw new Error('Folder location could not be saved.');
      setMetadata(next);
    },
    [metadata, profileId],
  );

  const deleteFile = useCallback(
    async (fileId: string) => {
      const original = metadataRef.current.files.find((f) => f.id === fileId);
      if (!original) throw new Error('Material no longer exists.');
      const generation = profileGeneration();
      const epoch = persistenceEpoch(profileId);
      const check = () => {
        if (
          generation !== profileGeneration() ||
          profileId !== getActiveStorageProfile() ||
          epoch !== persistenceEpoch(profileId) ||
          restoring(profileId)
        )
          throw new Error('Workspace changed. Reopen Study materials.');
      };
      const blob = await profileBlobs.get(original.blobId);
      check();
      const base = readMetadata(profileId);
      const index = base.files.findIndex((f) => f.id === fileId && f.blobId === original.blobId);
      const file = base.files[index];
      if (!file) throw new Error('Material changed. Try again.');
      const next = { ...base, files: base.files.filter((f) => f.id !== fileId) };
      if (!writeMetadata(next, profileId)) throw new Error('Material could not be deleted.');
      metadataRef.current = next;
      setMetadata(next);
      let cleanupFailed = false;
      try {
        await profileBlobs.delete(file.blobId);
      } catch {
        cleanupFailed = true;
      }
      const undo =
        blob && blob.size === file.sizeBytes
          ? async () => {
              check();
              const current = readMetadata(profileId);
              const files = [...current.files];
              files.splice(index, 0, file);
              const restored = { ...current, files };
              if (current.files.some((f) => f.id === fileId) || !validMaterials(restored))
                throw new Error('The original file or folder changed. Cannot undo.');
              pendingBlobs.add(file.blobId);
              try {
                await profileBlobs.put(file.blobId, blob);
                check();
                if (
                  JSON.stringify(readMetadata(profileId)) !== JSON.stringify(current) ||
                  !writeMetadata(restored, profileId)
                )
                  throw new Error('Could not restore file metadata.');
                metadataRef.current = restored;
                setMetadata(restored);
              } finally {
                pendingBlobs.delete(file.blobId);
              }
            }
          : undefined;
      return { file, undo, cleanupFailed };
    },
    [profileBlobs, profileId],
  );

  const replaceFile = useCallback(
    async (fileId: string, replacement: File) => {
      const current = metadata.files.find((file) => file.id === fileId);
      const kind = materialKind(replacement);
      if (!current) throw new Error('Material no longer exists.');
      if (!kind) throw new Error('Supported files are PDF, TXT, Markdown, and DOCX.');
      if (replacement.size > MAX_MATERIAL_SIZE_BYTES)
        throw new Error('This file is larger than the 50 MiB Study Materials limit.');
      const previousBlob = await profileBlobs.get(current.blobId);
      if (restoring(profileId)) throw new Error('Restore in progress.');
      await profileBlobs.put(current.blobId, replacement);
      const next = {
        ...metadata,
        files: metadata.files.map((file) =>
          file.id === fileId
            ? {
                ...file,
                name: replacement.name,
                kind,
                mimeType: replacement.type || 'application/octet-stream',
                sizeBytes: replacement.size,
                lastModified: replacement.lastModified,
                updatedAt: new Date().toISOString(),
              }
            : file,
        ),
      };
      if (!writeMetadata(next, profileId)) {
        if (previousBlob) await profileBlobs.put(current.blobId, previousBlob);
        throw new Error('Replacement metadata could not be saved.');
      }
      setMetadata(next);
    },
    [metadata, profileBlobs, profileId],
  );

  const deleteFolder = useCallback(
    (folderId: string) => {
      if (!metadata.folders.some((folder) => folder.id === folderId)) return;
      const ids = new Set<string>();
      const queue = [folderId];
      for (const id of queue) {
        if (ids.has(id)) continue;
        ids.add(id);
        for (const child of metadata.folders) if (child.parentFolderId === id) queue.push(child.id);
      }
      // Deleting a folder only reorganises metadata: contained files move to
      // Unfiled and their IndexedDB blobs are never deleted.
      const next = {
        ...metadata,
        folders: metadata.folders.filter((folder) => !ids.has(folder.id)),
        files: metadata.files.map((file) =>
          file.folderId && ids.has(file.folderId)
            ? { ...file, folderId: null, updatedAt: new Date().toISOString() }
            : file,
        ),
      };
      if (!writeMetadata(next, profileId)) throw new Error('Folder could not be deleted.');
      setMetadata(next);
    },
    [metadata, profileId],
  );

  const deleteSubject = useCallback(
    async (subjectId: string) => {
      const files = metadata.files.filter((file) => file.subjectId === subjectId);
      const next = {
        ...metadata,
        subjects: metadata.subjects.filter((subject) => subject.id !== subjectId),
        folders: metadata.folders.filter((folder) => folder.subjectId !== subjectId),
        files: metadata.files.filter((file) => file.subjectId !== subjectId),
      };
      if (!writeMetadata(next, profileId)) throw new Error('Subject could not be deleted.');
      setMetadata(next);
      await Promise.all(files.map((file) => profileBlobs.delete(file.blobId)));
    },
    [metadata, profileBlobs, profileId],
  );

  return {
    metadata,
    error,
    setError,
    addFile,
    addSubject,
    addFolder,
    renameSubject,
    renameFolder,
    moveFile,
    renameFile,
    moveFolder,
    deleteFile,
    deleteFolder,
    deleteSubject,
    replaceFile,
  };
}
