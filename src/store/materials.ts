import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createId } from '../lib/id';
import {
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

function readMetadata(profileId: StorageProfileId = getActiveStorageProfile()): MaterialsMetadata {
  try {
    const raw = storageForProfile(profileId).getItem(MATERIALS_KEY);
    if (!raw) return EMPTY_MATERIALS;
    const parsed = JSON.parse(raw) as { v?: number; data?: MaterialsMetadata };
    if (parsed.v !== MATERIALS_SCHEMA_VERSION || !parsed.data) return EMPTY_MATERIALS;
    return {
      subjects: Array.isArray(parsed.data.subjects)
        ? parsed.data.subjects.filter(isValidMaterialSubject)
        : [],
      folders: Array.isArray(parsed.data.folders)
        ? parsed.data.folders.filter(isValidMaterialFolder)
        : [],
      files: Array.isArray(parsed.data.files) ? parsed.data.files.filter(isValidMaterialFile) : [],
    };
  } catch (error) {
    console.error('[studydesk] could not read material metadata', error);
    return EMPTY_MATERIALS;
  }
}

function writeMetadata(
  metadata: MaterialsMetadata,
  profileId: StorageProfileId = getActiveStorageProfile(),
): boolean {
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

function materialBlobStore(profileId: StorageProfileId) {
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
  put: (id: string, blob: Blob) =>
    blobRequest((store) => store.put(blob, id), getActiveStorageProfile()),
  get: (id: string) =>
    blobRequest<Blob | undefined>((store) => store.get(id), getActiveStorageProfile()),
  delete: (id: string) => blobRequest((store) => store.delete(id), getActiveStorageProfile()),
  listIds: () =>
    blobRequest<IDBValidKey[]>((store) => store.getAllKeys(), getActiveStorageProfile()).then(
      (keys) => keys.filter((key): key is string => typeof key === 'string'),
    ),
  /** Replace the complete blob store in one IndexedDB transaction. */
  replaceAll: (entries: Array<{ id: string; blob: Blob }>) =>
    materialBlobStore(getActiveStorageProfile()).replaceAll(entries),
  forProfile: (profileId: StorageProfileId) => materialBlobStore(profileId),
};

/**
 * Deletes the profile's attachment database. Returns a promise so callers can
 * report failure instead of claiming that all local data was cleared.
 */
export function deleteMaterialDatabase(profileId: StorageProfileId): Promise<boolean> {
  return new Promise((resolve) => {
    if (!globalThis.indexedDB) {
      // No IndexedDB means no attachment database can exist to delete.
      resolve(true);
      return;
    }
    try {
      const request = globalThis.indexedDB.deleteDatabase(databaseName(profileId));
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

export async function cleanupOrphanMaterialBlobs(metadata = readMetadata()): Promise<number> {
  const referenced = new Set(metadata.files.map((file) => file.blobId));
  const ids = await materialBlobs.listIds();
  let removed = 0;
  for (const id of ids) {
    if (!referenced.has(id)) {
      await materialBlobs.delete(id);
      removed++;
    }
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
    const referenced = new Set(metadata.files.map((file) => file.blobId));
    void profileBlobs
      .listIds()
      .then(async (ids) => {
        for (const id of ids) {
          if (!referenced.has(id)) {
            await profileBlobs.delete(id);
          }
        }
      })
      .catch((reason: unknown) => {
        console.error('[studydesk] could not clean material blobs', reason);
      });
  }, [metadata, profileBlobs]);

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
      await profileBlobs.put(blobId, file);
      const base = metadataRef.current;
      const next = { ...base, files: [...base.files, record] };
      if (!writeMetadata(next, profileId)) {
        await profileBlobs.delete(blobId).catch(() => undefined);
        throw new Error('Material metadata could not be saved. Check browser storage.');
      }
      metadataRef.current = next;
      setMetadata(next);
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
      while (parent) {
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
      const file = metadata.files.find((item) => item.id === fileId);
      if (!file) return;
      const next = { ...metadata, files: metadata.files.filter((item) => item.id !== fileId) };
      if (!writeMetadata(next, profileId)) throw new Error('Material could not be deleted.');
      setMetadata(next);
      await profileBlobs.delete(file.blobId);
    },
    [metadata, profileBlobs, profileId],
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
      const collect = (parentId: string) => {
        ids.add(parentId);
        metadata.folders
          .filter((folder) => folder.parentFolderId === parentId)
          .forEach((folder) => collect(folder.id));
      };
      collect(folderId);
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
