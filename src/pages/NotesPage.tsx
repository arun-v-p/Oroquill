import { ArrowLeft, CornerDownLeft, Pin, Search, PenLine } from 'lucide-react';
import '../features/planning/planning.css';
import '../features/library/library.css';
import { InlineDialog } from '../components/ui/Modal';
import { SearchTarget } from '../components/SearchPalette';
import { useInRouterContext, useSearchParams } from 'react-router-dom';
import { useNow } from '../hooks/useNow';
import { useMemo, useState, useEffect, useRef } from 'react';
import { formatDistance } from 'date-fns';
import { useStore } from '../store/AppStore';
import { Add, LIBRARY_NAV, Pill, SectionNav } from '../reference/Reference';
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
  const reader = useRef<HTMLButtonElement>(null);
  const index = useRef<HTMLInputElement>(null);
  const lastSelected = useRef<string | null>(null);
  useEffect(() => {
    if (selectedId && selectedId !== lastSelected.current) reader.current?.focus();
    if (!selectedId && lastSelected.current) index.current?.focus();
    lastSelected.current = selectedId;
  }, [selectedId]);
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
    <div className="plan-sheet library-sheet notebook" data-reading={Boolean(selected)}>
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
      <div className="plan-heading">
        <div>
          <div className="eb">
            {notes.items.length} note{notes.items.length === 1 ? '' : 's'} · {pinned} pinned
          </div>
          <h1>Notes</h1>
        </div>
        <span className="sp" />
        <Add label="New note" onClick={() => setNewNoteOpen((open) => !open)} />
      </div>

      <div className="library-columns">
        <section className="note-index" aria-label="Note index">
          <div className="library-field">
            <Search size={18} aria-hidden="true" />
            <input
              ref={index}
              aria-label="Search notes"
              placeholder="Search notes…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="measure-label">Recent</div>
          {recent.length === 0 ? (
            <p className="library-muted" role="status">
              {notes.items.length ? 'No matching notes.' : 'No notes yet.'}
            </p>
          ) : (
            recent.map((note, i) => (
              <button
                type="button"
                className="note-entry"
                key={note.id}
                data-search-row={'note:' + note.id}
                aria-current={selectedId === note.id ? 'true' : undefined}
                onClick={() => select(note.id)}
              >
                <span className="note-number">
                  {note.pinned ? (
                    <Pin size={15} role="img" aria-label="Pinned" />
                  ) : (
                    <span aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                  )}
                </span>
                <span>
                  {note.title}
                  {note.tags?.length > 0 && (
                    <small>
                      {note.tags[0]}
                      {note.tags.length > 1 && ' +' + (note.tags.length - 1)}
                    </small>
                  )}
                </span>
              </button>
            ))
          )}
        </section>
        <div className="note-page">
          <form
            className="library-field capture"
            onSubmit={(e) => {
              e.preventDefault();
              quickCapture();
            }}
          >
            <PenLine size={18} aria-hidden="true" />
            <input
              ref={titleInput}
              aria-label={newNoteOpen ? 'New note title' : 'Quick capture'}
              placeholder={newNoteOpen ? 'Note title' : 'Quick capture'}
              value={capture}
              onChange={(e) => setCapture(e.target.value)}
            />
            <button
              className="pill d"
              type="submit"
              aria-label="Add note"
              disabled={!capture.trim()}
            >
              {newNoteOpen ? 'Add note' : <CornerDownLeft size={18} aria-hidden="true" />}
            </button>
          </form>
          {selected ? (
            <article aria-label="Note reader">
              <div className="note-tools">
                <Pill dark className="note-back" onClick={() => select(null)}>
                  <ArrowLeft size={15} aria-hidden="true" />
                  Index
                </Pill>
                <span className="sp" />
                <button
                  type="button"
                  className="pill d s"
                  ref={reader}
                  disabled={editing}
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
              </div>
              {editing && selected && (
                <InlineDialog
                  className="note-editor"
                  onDismiss={() => setEditing(false)}
                  aria-label="Edit note"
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
                      rows={10}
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
              {!editing && (
                <>
                  <p className="note-byline">
                    {selected.pinned && <strong>Pinned</strong>}{' '}
                    {selected.updatedAt && Number.isFinite(Date.parse(selected.updatedAt))
                      ? `Updated ${formatDistance(new Date(selected.updatedAt), now, { addSuffix: true })}`
                      : 'Update time unavailable'}
                  </p>
                  <h2>{selected.title}</h2>
                  <div className="note-tags">
                    {(selected.tags ?? []).map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </div>
                  <p className="note-copy">{selected.content || 'This note has no content yet.'}</p>
                </>
              )}
            </article>
          ) : (
            <div className="note-invitation">
              <svg viewBox="0 0 200 76" aria-hidden="true" fill="none" stroke="currentColor">
                {Array.from({ length: 8 }, (_, i) => (
                  <path
                    key={i}
                    d={`M8 ${12 + i * 6} Q54 ${-4 + i * 7} 100 ${34 + i * 5} Q146 ${-4 + i * 7} 192 ${12 + i * 6}`}
                  />
                ))}
                <path d="M141 8v28l7-6 7 6V6Z" fill="var(--sd-marker)" stroke="none" />
              </svg>
              <h2>{notes.items.length ? 'Select a note to read it.' : 'A fresh page'}</h2>
              {!notes.items.length && (
                <p className="library-muted">
                  Capture a title above to start writing. <span>Select a note to read it.</span>
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
