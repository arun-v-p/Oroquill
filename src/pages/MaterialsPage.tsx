import { useRef, useState } from 'react';
import { useStore } from '../store/AppStore';
import { materialBlobs, useMaterials } from '../store/materials';
import { createId } from '../lib/id';
import { Add, Chip, Icon, Panel, Pill, LIBRARY_NAV, SectionNav } from '../reference/Reference';
import { ResourceSharing } from '../features/sharing/ResourceSharing';

const ALL_FILES_FILTER = 'all';
const UNFILED_FILTER = 'unfiled';

export function MaterialsPage() {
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

  const upload = async (file?: File) => {
    if (!file) return;
    try {
      let subjectId = selectedFolder?.subjectId ?? materials.metadata.subjects[0]?.id;
      if (!subjectId) subjectId = materials.addSubject('General').id;
      await materials.addFile(file, subjectId, selectedFolder?.id ?? null);
      toast({ message: `${file.name} added to this device`, tone: 'success' });
    } catch (error) {
      toast({
        message: error instanceof Error ? error.message : 'Upload failed',
        tone: 'danger',
      });
    }
  };

  const addLink = () => {
    if (!linkTitle.trim() || !linkUrl.trim()) return;
    const now = new Date().toISOString();
    studyResources.add({
      id: createId(),
      title: linkTitle.trim(),
      url: linkUrl.trim(),
      description: '',
      subject: '',
      category: 'link',
      tags: [],
      createdAt: now,
      updatedAt: now,
    });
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

  const openFile = async (id: string) => {
    try {
      setActionError(null);
      const file = files.find((item) => item.id === id);
      if (!file) throw new Error('This file no longer exists.');
      const blob = await materialBlobs.get(file.blobId);
      if (!blob) throw new Error('The local file data is missing.');
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not open this file.');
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
    try {
      const file = files.find((item) => item.id === id);
      if (!file) return;
      const blob = await materialBlobs.get(file.blobId);
      await materials.deleteFile(id);
      toast({
        message: `Deleted “${file.name}”`,
        tone: 'danger',
        undoLabel: 'Undo',
        onUndo: () => {
          if (blob)
            void materials.addFile(
              new File([blob], file.name, { type: file.mimeType, lastModified: file.lastModified }),
              file.subjectId,
              file.folderId,
            );
        },
      });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not delete this file.');
    }
  };

  return (
    <>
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
        <Pill dark onClick={() => setAddingLink((open) => !open)}>
          Add link
        </Pill>
        <Add label="Upload" onClick={() => fileRef.current?.click()} />
        <input
          ref={fileRef}
          className="sr-only"
          type="file"
          accept=".pdf,.txt,.md,.docx"
          aria-label="Upload study material"
          onChange={(event) => {
            void upload(event.target.files?.[0]);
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
          <Pill onClick={addLink}>Add link</Pill>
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
              <button
                type="button"
                className={`rw c folder-filter ${folderFilter === folder.id ? 'on' : ''}`.trim()}
                aria-pressed={folderFilter === folder.id}
                key={folder.id}
                onClick={() => setFolderFilter(folder.id)}
              >
                <Icon name="folder" />
                <span className="g1">{folder.name}</span>
                <span className="eb"> · {folderCounts.get(folder.id) ?? 0}</span>
              </button>
            ))
          )}
        </Panel>

        <Panel style={{ margin: 0 }}>
          <h3>Files</h3>
          <div className="dz">Drop files here or choose from device</div>
          {visibleFiles.length === 0 ? (
            <p className="text-subtle py-1 text-sm">{filesEmptyMessage}</p>
          ) : (
            visibleFiles.map((file) => (
              <div className="rw c" key={file.id}>
                <Icon name="file" />
                <span className="g1">{file.name}</span>
                <Chip tone="lo">Uploaded</Chip>
                <span className="eb">{Math.round(file.sizeBytes / 1024)} KB</span>
                <Pill dark small onClick={() => void openFile(file.id)}>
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
    </>
  );
}
