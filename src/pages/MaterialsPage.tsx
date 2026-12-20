import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useStore } from '../store/AppStore';
import { Modal } from '../components/ui/Modal';
import { getActiveStorageProfile, profileGeneration } from '../lib/safeStorage';
import { isValidStudyResource } from '../store/validators';
import type { StudyMaterialFile } from '../types';
import {
  materialBlobs,
  useMaterials,
  materialKind,
  MAX_MATERIAL_SIZE_BYTES,
} from '../store/materials';
import { createId } from '../lib/id';
import { Add, Chip, Icon, Panel, Pill, LIBRARY_NAV, SectionNav } from '../reference/Reference';
import { ResourceSharing } from '../features/sharing/ResourceSharing';

const ALL_FILES_FILTER = 'all';
const UNFILED_FILTER = 'unfiled';
const FOLDER_MENU_ITEMS = '[role="menuitem"]:not([disabled])';

function FolderOptionsMenu({
  folder,
  onRename,
  onDelete,
}: {
  folder: { id: string; name: string };
  onRename: (folder: { id: string; name: string }) => void;
  onDelete: (folder: { id: string; name: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>(FOLDER_MENU_ITEMS)?.focus();

    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const { key } = event;
    if (key === 'Tab') {
      setOpen(false);
      return;
    }
    if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>(FOLDER_MENU_ITEMS) ?? [],
    );
    if (items.length === 0) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next = 0;
    if (key === 'End') next = items.length - 1;
    else if (key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
    else if (key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1;
    items[next]?.focus();
  };

  const choose = (action: (folder: { id: string; name: string }) => void) => {
    setOpen(false);
    action(folder);
  };

  return (
    <div className="folder-options" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        className="ib folder-options-trigger"
        aria-label={`Folder options for ${folder.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div
          id={menuId}
          ref={menuRef}
          className="folder-menu"
          role="menu"
          aria-label={`Options for ${folder.name}`}
          tabIndex={-1}
          onKeyDown={handleMenuKeyDown}
        >
          <button
            type="button"
            role="menuitem"
            className="folder-menu-item"
            onClick={() => choose(onRename)}
          >
            Rename
          </button>
          <button
            type="button"
            role="menuitem"
            className="folder-menu-item danger"
            onClick={() => choose(onDelete)}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

function FilePreview({ file, close }: { file: StudyMaterialFile; close: () => void }) {
  const [url, setUrl] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let href = '';
    const generation = profileGeneration();
    const current = () => active && generation === profileGeneration();
    const blobs = materialBlobs.forProfile(getActiveStorageProfile());
    const load = async () => {
      const blob = await blobs.get(file.blobId);
      if (!current()) return;
      if (!blob || blob.size !== file.sizeBytes)
        throw new Error('Local file data is missing or incomplete.');
      const type =
        file.kind === 'pdf'
          ? 'application/pdf'
          : file.kind === 'docx'
            ? 'application/octet-stream'
            : 'text/plain';
      href = URL.createObjectURL(blob.slice(0, blob.size, type));
      setUrl(href);
      if (type === 'text/plain') {
        const reader = new FileReader();
        reader.onload = () => {
          if (current()) setText(String(reader.result));
        };
        reader.onerror = () => {
          if (current()) setError('Text preview unavailable.');
        };
        reader.readAsText(blob.slice(0, 128 * 1024));
      }
    };
    void load().catch((reason) => {
      if (current())
        setError(reason instanceof Error ? reason.message : 'Could not read local file.');
    });
    return () => {
      active = false;
      if (href) URL.revokeObjectURL(href);
    };
  }, [file]);
  return (
    <Modal
      open
      title={file.name}
      onClose={close}
      footer={
        <>
          {url && (
            <>
              <a className="pill" href={url} download={file.name}>
                Download
              </a>
              {file.kind !== 'docx' && (
                <a className="pill d" href={url} target="_blank" rel="noopener noreferrer">
                  Open in new tab
                </a>
              )}
            </>
          )}
          <Pill dark onClick={close}>
            Close preview
          </Pill>
        </>
      }
    >
      {error ? (
        <p role="alert">{error}</p>
      ) : !url ? (
        <p role="status">Reading local file…</p>
      ) : file.kind === 'docx' ? (
        <p>DOCX preview unavailable. Download to open in a document editor.</p>
      ) : file.kind === 'pdf' ? (
        <object data={url} type="application/pdf" width="100%" height="420">
          PDF preview unavailable. Download to view.
        </object>
      ) : (
        <>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</pre>
          {file.sizeBytes > 128 * 1024 && <p>Showing the first 128 KiB.</p>}
        </>
      )}
    </Modal>
  );
}

export function MaterialsPage() {
  const [preview, setPreview] = useState<StudyMaterialFile | null>(null);
  const uploading = useRef(false);
  const [busy, setBusy] = useState(false);
  const { studyResources, toast } = useStore();
  const materials = useMaterials();
  const fileRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [addingLink, setAddingLink] = useState(false);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [folderRenaming, setFolderRenaming] = useState<{ id: string; name: string } | null>(null);
  const [folderRenameError, setFolderRenameError] = useState<string | null>(null);
  const [folderDeleting, setFolderDeleting] = useState<{ id: string; name: string } | null>(null);
  const [folderFilter, setFolderFilter] = useState(ALL_FILES_FILTER);

  const files = materials.metadata.files;
  const folders = materials.metadata.folders;
  const links = studyResources.items;
  const totalBytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
  const selectedFolder = folders.find((folder) => folder.id === folderFilter) ?? null;
  const folderCounts = new Map(
    folders.map((folder) => [
      folder.id,
      files.filter((file) => file.folderId === folder.id).length,
    ]),
  );
  const visibleFiles = files.filter((file) => {
    const matchesSearch = file.name.toLowerCase().includes(search.toLowerCase());
    const matchesFolder =
      folderFilter === ALL_FILES_FILTER ||
      (folderFilter === UNFILED_FILTER ? file.folderId == null : file.folderId === folderFilter);
    return matchesSearch && matchesFolder;
  });
  const filesEmptyMessage =
    search.trim().length > 0
      ? 'No files match your search.'
      : selectedFolder
        ? `No files in "${selectedFolder.name}" yet.`
        : folderFilter === UNFILED_FILTER
          ? 'No unfiled files.'
          : 'No files uploaded yet.';
  const visibleLinks = links.filter((link) =>
    link.title.toLowerCase().includes(search.toLowerCase()),
  );

  const upload = async (batch: File[]) => {
    if (!batch.length || uploading.current) return;
    uploading.current = true;
    setBusy(true);
    setActionError(null);
    const generation = profileGeneration();
    const errors: string[] = [];
    let subjectId = selectedFolder?.subjectId ?? materials.metadata.subjects[0]?.id;
    let saved = 0;
    try {
      for (const file of batch) {
        if (generation !== profileGeneration()) return;
        try {
          if (!materialKind(file))
            throw new Error('Supported files are PDF, TXT, Markdown, and DOCX.');
          if (file.size > MAX_MATERIAL_SIZE_BYTES) throw new Error('File exceeds 50 MiB.');
          subjectId ??= materials.addSubject('General').id;
          await materials.addFile(file, subjectId, selectedFolder?.id ?? null);
          saved++;
        } catch (error) {
          errors.push(
            file.name + ' · ' + (error instanceof Error ? error.message : 'Could not save file.'),
          );
        }
      }
      if (generation !== profileGeneration()) return;
      if (errors.length) setActionError(errors.join(' · '));
      if (saved)
        toast({
          message:
            (batch.length === 1 ? batch[0]!.name : saved + ' files') + ' added to this device',
          tone: 'success',
        });
    } finally {
      uploading.current = false;
      setBusy(false);
    }
  };

  const addLink = () => {
    if (!linkTitle.trim() || !linkUrl.trim()) return setActionError('Enter a title and link URL.');
    const now = new Date().toISOString();
    const resource = {
      id: createId(),
      title: linkTitle.trim(),
      url: linkUrl.trim(),
      description: '',
      subject: '',
      category: 'link',
      tags: [],
      createdAt: now,
      updatedAt: now,
    };
    if (!isValidStudyResource(resource))
      return setActionError('Use an HTTP or HTTPS link without credentials.');
    setActionError(null);
    studyResources.add(resource);
    setLinkTitle('');
    setLinkUrl('');
    setAddingLink(false);
    toast({ message: 'Link added', tone: 'success' });
  };

  const createFolder = () => {
    const trimmed = folderName.trim();
    if (!trimmed) {
      setFolderError('A folder name is required.');
      return;
    }
    try {
      const subjectId = materials.metadata.subjects[0]?.id ?? materials.addSubject('General').id;
      materials.addFolder(trimmed, subjectId, null);
      setFolderName('');
      setFolderError(null);
      setAddingFolder(false);
      toast({ message: `Folder “${trimmed}” created`, tone: 'success' });
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : 'Could not create this folder.');
    }
  };

  const openFolderRename = (folder: { id: string; name: string }) => {
    setAddingFolder(false);
    setFolderDeleting(null);
    setFolderRenameError(null);
    setFolderRenaming({ id: folder.id, name: folder.name });
  };

  const renameFolder = () => {
    if (!folderRenaming) return;
    const trimmed = folderRenaming.name.trim();
    if (!trimmed) {
      setFolderRenameError('A folder name is required.');
      return;
    }
    try {
      materials.renameFolder(folderRenaming.id, trimmed);
      setFolderRenaming(null);
      setFolderRenameError(null);
      toast({ message: `Folder renamed to “${trimmed}”`, tone: 'success' });
    } catch (error) {
      setFolderRenameError(
        error instanceof Error ? error.message : 'Could not rename this folder.',
      );
    }
  };

  const deleteFolder = () => {
    if (!folderDeleting) return;
    const target = folderDeleting;
    try {
      materials.deleteFolder(target.id);
      setFolderDeleting(null);
      if (folderFilter === target.id) setFolderFilter(UNFILED_FILTER);
      toast({ message: `Deleted folder “${target.name}”`, tone: 'success' });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not delete this folder.');
      setFolderDeleting(null);
    }
  };

  const renameFile = (id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return setActionError('A file name is required.');
    try {
      materials.renameFile(id, trimmed);
      setRenaming(null);
      setActionError(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not rename this file.');
    }
  };
  const deleteFile = async (id: string) => {
    setActionError(null);
    const generation = profileGeneration();
    try {
      const { file, undo, cleanupFailed } = await materials.deleteFile(id);
      if (generation !== profileGeneration()) return;
      const problem = cleanupFailed
        ? 'The file listing was removed, but device cleanup failed.'
        : !undo
          ? 'File listing removed. Original bytes unavailable for Undo.'
          : null;
      if (problem) setActionError(problem);
      toast({
        message: problem ?? `Deleted “${file.name}”`,
        tone: problem ? 'warning' : 'danger',
        ...(undo
          ? {
              undoLabel: 'Undo',
              onUndo: () => {
                void undo()
                  .then(() => setActionError(null))
                  .catch((reason) =>
                    toast({
                      tone: 'danger',
                      message: reason instanceof Error ? reason.message : 'Could not restore file.',
                    }),
                  );
              },
            }
          : {}),
      });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not delete this file.');
    }
  };

  return (
    <>
      {preview && (
        <FilePreview key={preview.blobId} file={preview} close={() => setPreview(null)} />
      )}
      <SectionNav items={LIBRARY_NAV} active="/materials" />
      <div className="wh">
        <div>
          <div className="eb">
            {files.length + links.length} item{files.length + links.length === 1 ? '' : 's'} ·{' '}
            {Math.round(totalBytes / 1024)} KB on this device
          </div>
          <h2 className="t">Study materials</h2>
        </div>
        <span className="sp" />
        <Pill dark aria-label="Add resource link" onClick={() => setAddingLink((open) => !open)}>
          Add link
        </Pill>
        <Add label="Upload" onClick={() => fileRef.current?.click()} />
        <input
          ref={fileRef}
          className="sr-only"
          type="file"
          multiple
          disabled={busy}
          accept=".pdf,.txt,.md,.docx"
          aria-label="Upload study material"
          onChange={(event) => {
            void upload(Array.from(event.target.files ?? []));
            event.target.value = '';
          }}
        />
      </div>

      {addingLink && (
        <div className="dr">
          <div style={{ flex: 1, maxWidth: 280 }}>
            <input
              aria-label="Link title"
              placeholder="Title"
              value={linkTitle}
              onChange={(event) => setLinkTitle(event.target.value)}
              style={{ margin: 0, borderRadius: 999 }}
            />
          </div>
          <div style={{ flex: 1, maxWidth: 340 }}>
            <input
              aria-label="Link URL"
              placeholder="https://…"
              value={linkUrl}
              onChange={(event) => setLinkUrl(event.target.value)}
              style={{ margin: 0, borderRadius: 999 }}
            />
          </div>
          <Pill onClick={addLink}>Save link</Pill>
        </div>
      )}

      <div className="dr" style={{ marginTop: 0 }}>
        <div style={{ flex: 1, maxWidth: 340 }}>
          <input
            aria-label="Search materials"
            placeholder="Search files and links…"
            style={{ margin: 0, borderRadius: 999 }}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>
      {(actionError || materials.error) && (
        <p role="alert" style={{ color: 'var(--sd-danger)' }}>
          {actionError ?? materials.error}
        </p>
      )}

      <div className="cols a3" style={{ marginTop: 0 }}>
        <Panel style={{ margin: 0 }}>
          <div
            className="th"
            style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <h3 style={{ margin: 0 }}>Folders</h3>
            <button
              type="button"
              className="pill d s"
              style={{ marginLeft: 'auto' }}
              onClick={() => {
                if (addingFolder) setFolderName('');
                setAddingFolder((open) => !open);
                setFolderError(null);
              }}
            >
              + Folder
            </button>
          </div>
          {addingFolder && (
            <div className="dr" style={{ marginTop: 0, marginBottom: 8 }}>
              <div style={{ flex: 1, minWidth: 140 }}>
                <input
                  aria-label="Folder name"
                  placeholder="Folder name"
                  value={folderName}
                  onChange={(event) => {
                    setFolderName(event.target.value);
                    if (folderError) setFolderError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      createFolder();
                    }
                  }}
                  style={{ margin: 0, borderRadius: 999 }}
                />
              </div>
              <Pill small onClick={createFolder}>
                Create folder
              </Pill>
              <Pill
                dark
                small
                onClick={() => {
                  setAddingFolder(false);
                  setFolderName('');
                  setFolderError(null);
                }}
              >
                Cancel
              </Pill>
            </div>
          )}
          {folderError && (
            <p role="alert" style={{ color: 'var(--sd-danger)', fontSize: 12 }}>
              {folderError}
            </p>
          )}
          <div className="dr" style={{ marginTop: 0, marginBottom: 8 }}>
            <Pill
              small
              dark={folderFilter !== ALL_FILES_FILTER}
              aria-pressed={folderFilter === ALL_FILES_FILTER}
              onClick={() => setFolderFilter(ALL_FILES_FILTER)}
            >
              All files
            </Pill>
            <Pill
              small
              dark={folderFilter !== UNFILED_FILTER}
              aria-pressed={folderFilter === UNFILED_FILTER}
              onClick={() => setFolderFilter(UNFILED_FILTER)}
            >
              Unfiled
            </Pill>
          </div>
          {folders.length === 0 ? (
            <p className="text-subtle py-1 text-sm">No folders yet.</p>
          ) : (
            folders.map((folder) => (
              <div className="folder-row" key={folder.id}>
                <button
                  type="button"
                  className={`rw c folder-filter ${folderFilter === folder.id ? 'on' : ''}`.trim()}
                  aria-pressed={folderFilter === folder.id}
                  onClick={() => setFolderFilter(folder.id)}
                >
                  <Icon name="folder" />
                  <span className="g1">{folder.name}</span>
                  <span className="eb"> · {folderCounts.get(folder.id) ?? 0}</span>
                </button>
                <FolderOptionsMenu
                  folder={folder}
                  onRename={openFolderRename}
                  onDelete={(target) => {
                    setFolderRenaming(null);
                    setFolderDeleting({ id: target.id, name: target.name });
                  }}
                />
              </div>
            ))
          )}
        </Panel>

        <Panel style={{ margin: 0 }}>
          <h3>Files</h3>
          <button
            className="dz"
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void upload(Array.from(e.dataTransfer.files));
            }}
          >
            {busy ? 'Saving to this device…' : 'Drop files here or choose from device'}
          </button>
          {visibleFiles.length === 0 ? (
            <p className="text-subtle py-1 text-sm">{filesEmptyMessage}</p>
          ) : (
            visibleFiles.map((file) => (
              <div className="rw c" key={file.id}>
                <Icon name="file" />
                <span className="g1">{file.name}</span>
                <Chip tone="lo">Local file</Chip>
                <span className="eb">{Math.round(file.sizeBytes / 1024)} KB</span>
                <Pill
                  dark
                  small
                  onClick={() => {
                    setActionError(null);
                    setPreview(file);
                  }}
                >
                  Open
                </Pill>
                <Pill dark small onClick={() => setRenaming({ id: file.id, name: file.name })}>
                  Rename
                </Pill>
                <label className="eb">
                  Folder
                  <select
                    aria-label={`Move ${file.name} to folder`}
                    value={file.folderId ?? ''}
                    onChange={(event) => {
                      try {
                        materials.moveFile(file.id, event.target.value || null);
                        setActionError(null);
                      } catch (error) {
                        setActionError(
                          error instanceof Error ? error.message : 'Could not move file.',
                        );
                      }
                    }}
                    style={{ margin: 0 }}
                  >
                    <option value="">No folder</option>
                    {folders
                      .filter((folder) => folder.subjectId === file.subjectId)
                      .map((folder) => (
                        <option key={folder.id} value={folder.id}>
                          {folder.name}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="ib"
                  aria-label={`Delete ${file.name}`}
                  onClick={() => void deleteFile(file.id)}
                >
                  <Icon name="close" />
                </button>
              </div>
            ))
          )}
        </Panel>

        <Panel style={{ margin: 0 }}>
          <h3>Resource links</h3>
          {visibleLinks.length === 0 ? (
            <p className="text-subtle py-1 text-sm">No resource links yet.</p>
          ) : (
            visibleLinks.map((link) => (
              <div className="rw c" key={link.id}>
                <Icon name="link" />
                <a className="g1" href={link.url} target="_blank" rel="noreferrer">
                  {link.title}
                </a>
                <Chip tone="am">Link</Chip>
              </div>
            ))
          )}
          <div style={{ marginTop: 16 }}>
            <ResourceSharing />
          </div>
        </Panel>
      </div>
      {renaming && (
        <aside className="dw" role="dialog" aria-label="Rename file" style={{ marginTop: 16 }}>
          <label className="f">
            File name
            <input
              aria-label="File name"
              value={renaming.name}
              onChange={(event) => setRenaming({ ...renaming, name: event.target.value })}
            />
          </label>
          <Pill onClick={() => renameFile(renaming.id, renaming.name)}>Save name</Pill>{' '}
          <Pill dark onClick={() => setRenaming(null)}>
            Cancel
          </Pill>
        </aside>
      )}
      {folderRenaming && (
        <aside className="dw" role="dialog" aria-label="Rename folder" style={{ marginTop: 16 }}>
          <label className="f">
            Folder name
            <input
              aria-label="Folder name"
              value={folderRenaming.name}
              onChange={(event) => {
                setFolderRenaming({ ...folderRenaming, name: event.target.value });
                if (folderRenameError) setFolderRenameError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  renameFolder();
                }
              }}
            />
          </label>
          {folderRenameError && (
            <p role="alert" style={{ color: 'var(--sd-danger)', fontSize: 12 }}>
              {folderRenameError}
            </p>
          )}
          <Pill onClick={renameFolder}>Save name</Pill>{' '}
          <Pill
            dark
            onClick={() => {
              setFolderRenaming(null);
              setFolderRenameError(null);
            }}
          >
            Cancel
          </Pill>
        </aside>
      )}
      {folderDeleting && (
        <aside
          className="dw"
          role="dialog"
          aria-label={`Delete folder ${folderDeleting.name}?`}
          style={{ marginTop: 16 }}
        >
          <p>Delete folder “{folderDeleting.name}”? Files inside will move to Unfiled.</p>
          <p style={{ marginTop: 12 }}>
            <Pill onClick={deleteFolder}>Delete</Pill>{' '}
            <Pill dark onClick={() => setFolderDeleting(null)}>
              Cancel
            </Pill>
          </p>
        </aside>
      )}
    </>
  );
}
