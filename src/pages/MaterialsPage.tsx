import { useRef, useState } from 'react';
import { useStore } from '../store/AppStore';
import { useMaterials } from '../store/materials';
import { createId } from '../lib/id';
import { Add, Chip, Icon, Panel, Pill, LIBRARY_NAV, SectionNav } from '../reference/Reference';

export function MaterialsPage() {
  const { studyResources, toast } = useStore();
  const materials = useMaterials();
  const fileRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [addingLink, setAddingLink] = useState(false);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');

  const files = materials.metadata.files;
  const folders = materials.metadata.folders;
  const links = studyResources.items;
  const totalBytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
  const visibleFiles = files.filter((file) =>
    file.name.toLowerCase().includes(search.toLowerCase()),
  );
  const visibleLinks = links.filter((link) =>
    link.title.toLowerCase().includes(search.toLowerCase()),
  );

  const upload = async (file?: File) => {
    if (!file) return;
    try {
      let subjectId = materials.metadata.subjects[0]?.id;
      if (!subjectId) subjectId = materials.addSubject('General').id;
      await materials.addFile(file, subjectId, null);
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

      <div className="cols a3" style={{ marginTop: 0 }}>
        <Panel style={{ margin: 0 }}>
          <h3>Folders</h3>
          {folders.length === 0 ? (
            <p className="text-subtle py-1 text-sm">No folders yet.</p>
          ) : (
            folders.map((folder) => (
              <div className="rw c" key={folder.id}>
                <Icon name="folder" />
                <span className="g1">{folder.name}</span>
              </div>
            ))
          )}
        </Panel>

        <Panel style={{ margin: 0 }}>
          <h3>Files</h3>
          <div className="dz">Drop files here or choose from device</div>
          {visibleFiles.length === 0 ? (
            <p className="text-subtle py-1 text-sm">No files uploaded yet.</p>
          ) : (
            visibleFiles.map((file) => (
              <div className="rw c" key={file.id}>
                <Icon name="file" />
                <span className="g1">{file.name}</span>
                <Chip tone="lo">Uploaded</Chip>
                <span className="eb">{Math.round(file.sizeBytes / 1024)} KB</span>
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
        </Panel>
      </div>
    </>
  );
}
