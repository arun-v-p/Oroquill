import { InlineDialog } from '../components/ui/Modal';
import { SearchTarget } from '../components/SearchPalette';
import { useInRouterContext, useSearchParams } from 'react-router-dom';
import { useNow } from '../hooks/useNow';
import { useMemo, useState, useEffect, useRef } from 'react';
import { formatDistance } from 'date-fns';
import { useStore } from '../store/AppStore';
import { Add, Chip, LIBRARY_NAV, Panel, Pill, SectionNav } from '../reference/Reference';
function ComposeNote({ open }: { open: (value: boolean) => void }) {
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (!params.has('compose')) return;
    open(true);
    const next = new URLSearchParams(params);
    next.delete('compose');
    setParams(next, { replace: true });
  }, [params, setParams, open]);
  return null;
}
const timestamp = (value: string) => Date.parse(value) || 0;

export function NotesPage() {
  const { notes, newNote, toast } = useStore();
  const [search, setSearch] = useState('');
  const [capture, setCapture] = useState('');
  const now = useNow();
  const routed = useInRouterContext();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = notes.items.find((n) => n.id === selectedId);
  const [error, setError] = useState('');
  const select = (id: string | null) => {
    setSelectedId(id);
    setEditing(false);
    setError('');
  };
  const [newNoteOpen, setNewNoteOpen] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (newNoteOpen) titleInput.current?.focus();
  }, [newNoteOpen]);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editTags, setEditTags] = useState('');

  const recent = useMemo(() => {
    const term = search.trim().toLowerCase();
    return notes.items
      .filter((n) =>
        [n.title, n.content ?? '', ...(n.tags ?? [])].some((text) =>
          text.toLowerCase().includes(term),
        ),
      )
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) || timestamp(b.updatedAt) - timestamp(a.updatedAt),
      );
  }, [notes.items, search]);
  const pinned = notes.items.filter((note) => note.pinned).length;

  const quickCapture = () => {
    const title = capture.trim();
    if (!title) return;
    const note = newNote({ title, content: '' });
    notes.add(note);
    select(note.id);
    setSearch('');
    setCapture('');
    setNewNoteOpen(false);
    toast({ message: 'Note added', tone: 'success' });
  };

  return (
    <>
      {routed && <ComposeNote open={setNewNoteOpen} />}
      <SearchTarget
        reveal={({ id }) => {
          if (!editing && notes.items.some((n) => n.id === id)) {
            setSearch('');
            select(id);
          }
        }}
      />
      <SectionNav items={LIBRARY_NAV} active="/notes" />
      <div className="wh">
        <div>
          <div className="eb">
            {notes.items.length} note{notes.items.length === 1 ? '' : 's'} · {pinned} pinned
          </div>
          <h2 className="t">Notes</h2>
        </div>
        <span className="sp" />
        <Add label="New note" onClick={() => setNewNoteOpen((open) => !open)} />
      </div>

      <div className="dr" style={{ marginTop: 0 }}>
        <div style={{ flex: '1 1 16rem', maxWidth: 340 }}>
          <input
            aria-label="Search notes"
            placeholder="Search notes…"
            style={{ margin: 0, borderRadius: 999 }}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <span className="sp" />
        <div style={{ flex: '1 1 16rem', maxWidth: 340 }}>
          <input
            aria-label="Quick capture"
            placeholder="Quick capture"
            style={{ margin: 0, borderRadius: 999 }}
            value={capture}
            onChange={(event) => setCapture(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                quickCapture();
              }
            }}
          />
        </div>
      </div>

      {newNoteOpen && (
        <div className="dr">
          <div style={{ flex: '1 1 16rem', maxWidth: 340 }}>
            <input
              ref={titleInput}
              aria-label="New note title"
              placeholder="Note title"
              value={capture}
              onChange={(event) => setCapture(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  quickCapture();
                }
              }}
              style={{ margin: 0, borderRadius: 999 }}
            />
          </div>
          <Pill onClick={quickCapture}>Add note</Pill>
        </div>
      )}

      <div className="cols an" style={{ marginTop: 0 }}>
        <Panel style={{ margin: 0 }}>
          <h3>Recent</h3>
          {recent.length === 0 ? (
            <p className="text-subtle py-1 text-sm">
              {notes.items.length ? 'No matching notes.' : 'No notes yet.'}
            </p>
          ) : (
            recent.map((note) => (
              <div
                className="rw c"
                data-search-row={'note:' + note.id}
                key={note.id}
                role="button"
                tabIndex={0}
                onClick={() => select(note.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    select(note.id);
                  }
                }}
              >
                <span className="g1">
                  {note.title}
                  <small>{note.tags?.[0] ?? 'Note'}</small>
                </span>
              </div>
            ))
          )}
        </Panel>

        <Panel style={{ margin: 0, minHeight: 560 }}>
          {selected ? (
            <>
              <div className="dr">
                <span className="sp" />
                <button
                  type="button"
                  className="pill d s"
                  aria-label="Edit note"
                  onClick={() => {
                    setEditTitle(selected.title);
                    setEditContent(selected.content ?? '');
                    setEditTags((selected.tags ?? []).join(', '));
                    setError('');
                    setEditing(true);
                  }}
                >
                  Edit
                </button>
              </div>
              <h2 style={{ fontSize: 28, fontWeight: 400, margin: '6px 0 10px' }}>
                {selected.title}
              </h2>
              <p>
                {(selected.tags ?? []).map((tag) => (
                  <Chip tone="lo" key={tag}>
                    {tag}
                  </Chip>
                ))}{' '}
                {selected.pinned && <Chip tone="am">Pinned</Chip>}
              </p>
              <p style={{ marginTop: 18, color: 'var(--sd-muted)' }}>
                {selected.content || 'This note has no content yet.'}
              </p>
              <p className="eb">
                {selected.updatedAt && Number.isFinite(Date.parse(selected.updatedAt))
                  ? `Updated ${formatDistance(new Date(selected.updatedAt), now, { addSuffix: true })}`
                  : 'Update time unavailable'}
              </p>
              <p style={{ marginTop: 10 }}>
                <Pill
                  dark
                  small
                  onClick={() => {
                    const patch = { pinned: !selected.pinned, updatedAt: new Date().toISOString() };
                    notes.update(selected.id, patch);
                  }}
                >
                  {selected.pinned ? 'Unpin' : 'Pin'}
                </Pill>{' '}
                <Pill
                  dark
                  small
                  onClick={() => {
                    const removed = notes.remove(selected.id);
                    select(null);
                    if (removed)
                      toast({
                        message: `Deleted “${removed.item.title}”`,
                        tone: 'danger',
                        undoLabel: 'Undo',
                        onUndo: () => notes.restore(removed.item, removed.index),
                      });
                  }}
                >
                  Delete
                </Pill>
              </p>
            </>
          ) : (
            <p className="text-subtle py-1 text-sm">Select a note to read it.</p>
          )}
        </Panel>
      </div>

      {editing && selected && (
        <InlineDialog
          className="dw"
          onDismiss={() => setEditing(false)}
          aria-label="Edit note"
          style={{ marginTop: 16 }}
        >
          <label className="f" style={{ margin: 0 }}>
            Title
            <input
              aria-label="Note title"
              value={editTitle}
              onChange={(event) => setEditTitle(event.target.value)}
            />
          </label>
          <label className="f">
            Content
            <textarea
              aria-label="Note content"
              value={editContent}
              onChange={(event) => setEditContent(event.target.value)}
              rows={6}
            />
          </label>
          <label className="f">
            Tags (comma-separated)
            <input
              aria-label="Note tags"
              value={editTags}
              onChange={(event) => setEditTags(event.target.value)}
            />
          </label>
          <p>
            <Pill
              onClick={() => {
                if (!editTitle.trim()) return setError('Note title is required.');
                const tags = [
                  ...new Set(
                    editTags
                      .split(',')
                      .map((tag) => tag.trim())
                      .filter(Boolean),
                  ),
                ];
                const updatedAt = new Date().toISOString();
                notes.update(selected.id, {
                  title: editTitle.trim(),
                  content: editContent,
                  tags,
                  updatedAt,
                });
                setEditing(false);
              }}
            >
              Save note
            </Pill>{' '}
            {error && <span role="alert">{error}</span>}
            <Pill dark onClick={() => setEditing(false)}>
              Cancel
            </Pill>
          </p>
        </InlineDialog>
      )}
    </>
  );
}
