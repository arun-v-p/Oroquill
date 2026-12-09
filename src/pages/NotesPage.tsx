import { useMemo, useState } from 'react';
import { useStore } from '../store/AppStore';
import { Add, Chip, LIBRARY_NAV, Panel, Pill, SectionNav } from '../reference/Reference';
import type { Note } from '../types';

export function NotesPage() {
  const { notes, newNote, toast } = useStore();
  const [search, setSearch] = useState('');
  const [capture, setCapture] = useState('');
  const [selected, setSelected] = useState<Note | null>(null);
  const [newNoteOpen, setNewNoteOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');

  const recent = useMemo(
    () =>
      notes.items
        .filter((note) => note.title.toLowerCase().includes(search.toLowerCase()))
        .slice(0, 8),
    [notes.items, search],
  );
  const pinned = notes.items.filter((note) => note.pinned).length;

  const quickCapture = () => {
    const title = capture.trim();
    if (!title) return;
    const note = newNote({ title, content: '' });
    notes.add(note);
    setSelected(note);
    setCapture('');
    toast({ message: 'Note added', tone: 'success' });
  };

  return (
    <>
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
        <div style={{ flex: 1, maxWidth: 340 }}>
          <input
            aria-label="Search notes"
            placeholder="Search notes…"
            style={{ margin: 0, borderRadius: 999 }}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <span className="sp" />
        <div style={{ width: 340 }}>
          <input
            aria-label="Quick capture"
            placeholder="Quick capture — Ctrl+K from anywhere"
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
          <div style={{ flex: 1, maxWidth: 340 }}>
            <input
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
            <p className="text-subtle py-1 text-sm">No notes yet.</p>
          ) : (
            recent.map((note) => (
              <div
                className="rw c"
                key={note.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelected(note)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelected(note);
                  }
                }}
              >
                <span className="g1">
                  {note.title}
                  <small>{note.tags[0] ?? 'Note'}</small>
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
                  className="pill d s sr-only"
                  aria-label="Edit note"
                  onClick={() => {
                    setEditTitle(selected.title);
                    setEditContent(selected.content);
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
                {selected.tags.map((tag) => (
                  <Chip tone="lo" key={tag}>
                    {tag}
                  </Chip>
                ))}{' '}
                {selected.pinned && <Chip tone="am">Pinned</Chip>}
              </p>
              <p style={{ marginTop: 18, color: '#c9c8cc' }}>
                {selected.content || 'This note has no content yet.'}
              </p>
            </>
          ) : (
            <p className="text-subtle py-1 text-sm">Select a note to read it.</p>
          )}
        </Panel>
      </div>

      {editing && selected && (
        <aside className="dw" role="dialog" aria-label="Edit note" style={{ marginTop: 16 }}>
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
          <p>
            <Pill
              onClick={() => {
                notes.update(selected.id, { title: editTitle, content: editContent });
                setSelected({ ...selected, title: editTitle, content: editContent });
                setEditing(false);
              }}
            >
              Save note
            </Pill>{' '}
            <Pill dark onClick={() => setEditing(false)}>
              Cancel
            </Pill>
          </p>
        </aside>
      )}
    </>
  );
}
