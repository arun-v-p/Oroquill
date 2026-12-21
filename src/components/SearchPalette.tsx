import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation, useInRouterContext } from 'react-router-dom';
import {
  CalendarRange,
  CornerDownLeft,
  FileText,
  ListTodo,
  Search,
  StickyNote,
} from 'lucide-react';
import { Modal } from './ui/Modal';
import { useStore } from '../store/AppStore';

import { searchIndex, type Hit } from '../features/search/searchIndex';
import { getActiveStorageProfile } from '../lib/safeStorage';
import { inspectMetadata } from '../store/materials';
import { useExamTimetable } from '../store/examTimetable';

type Target = Pick<Hit, 'kind' | 'id'>;
export function SearchTarget(props: { reveal?: (target: Target) => void }) {
  return useInRouterContext() ? <RoutedTarget {...props} /> : null;
}
function RoutedTarget({ reveal }: { reveal?: (target: Target) => void }) {
  const location = useLocation();
  const callback = useRef(reveal);
  callback.current = reveal;
  useEffect(() => {
    const target = location.state?.searchTarget;
    if (!target || typeof target.kind !== 'string' || typeof target.id !== 'string') return;
    let focus = 0;
    const timer = window.setTimeout(() => {
      callback.current?.(target);
      focus = window.requestAnimationFrame(() => {
        const row = Array.from(document.querySelectorAll<HTMLElement>('[data-search-row]')).find(
          (el) => el.dataset.searchRow === target.kind + ':' + target.id,
        );
        if (row) {
          if (!row.hasAttribute('tabindex')) row.tabIndex = -1;
          row.focus();
          row.scrollIntoView?.({ block: 'nearest' });
        }
      });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(focus);
    };
  }, [location.key, location.state]);
  return null;
}

/**
 * ⌘K palette across every entity. Routing makes this possible — the original
 * had no URLs at all, so there was nothing to navigate to.
 */
export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const store = useStore();
  const exams = useExamTimetable();

  useEffect(() => {
    setQuery('');
    setActive(0);
  }, [open]);

  const pages: Hit[] = useMemo(
    () => [
      { id: 'p-today', label: 'Today', detail: 'Today workspace', path: '/today', kind: 'page' },
      {
        id: 'p-deadlines',
        label: 'Deadlines',
        detail: 'Plan · All deadlines',
        path: '/deadlines',
        kind: 'page',
      },
      {
        id: 'p-timetable',
        label: 'Timetable',
        detail: 'Plan · Weekly classes',
        path: '/timetable',
        kind: 'page',
      },
      {
        id: 'p-calendar',
        label: 'Calendar',
        detail: 'Plan · Month and planner',
        path: '/calendar',
        kind: 'page',
      },
      {
        id: 'p-exams',
        label: 'Exam Timetable',
        detail: 'Plan · Exams',
        path: '/exams',
        kind: 'page',
      },
      {
        id: 'p-timer',
        label: 'Focus Timer',
        detail: 'Study · Pomodoro',
        path: '/timer',
        kind: 'page',
      },
      {
        id: 'p-revision',
        label: 'Revision Plans',
        detail: 'Study · Revision schedules',
        path: '/revision',
        kind: 'page',
      },
      {
        id: 'p-notes',
        label: 'Notes',
        detail: 'Library · All notes',
        path: '/notes',
        kind: 'page',
      },
      {
        id: 'p-materials',
        label: 'Study Materials',
        detail: 'Library · Files and links',
        path: '/materials',
        kind: 'page',
      },
      {
        id: 'p-settings',
        label: 'Settings',
        detail: 'You · Theme, name, data',
        path: '/settings',
        kind: 'page',
      },
    ],
    [],
  );

  const hits = useMemo(() => {
    if (!open) return [];
    if (!query.trim()) return pages;
    const meta = inspectMetadata(getActiveStorageProfile());
    return searchIndex(
      query,
      pages,
      store,
      exams.items,
      meta.status === 'verified' ? meta.data : undefined,
    );
  }, [open, query, pages, store, exams.items]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (active >= hits.length) setActive(0);
    else document.getElementById('search-option-' + active)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, hits]);
  const choose = (hit: Hit | undefined) => {
    if (!hit) return;
    onClose();
    navigate(hit.path, {
      state: hit.kind === 'page' ? null : { searchTarget: { id: hit.id, kind: hit.kind } },
    });
  };

  return (
    <Modal open={open} onClose={onClose} title="Search StudyDesk" width="max-w-xl">
      <div className="relative">
        <Search
          className="text-subtle pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
          aria-hidden="true"
        />
        <input
          type="search"
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-autocomplete="list"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((i) => Math.max(0, Math.min(i + 1, hits.length - 1)));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((i) => Math.max(i - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              choose(hits[active]);
            }
          }}
          placeholder="Search pages, tasks, schedules, notes and materials…"
          aria-controls="search-results"
          aria-activedescendant={hits[active] ? 'search-option-' + active : undefined}
          aria-label="Search"
          className="field-input pl-9"
          autoComplete="off"
        />
      </div>

      {hits.length === 0 && (
        <p role="status" className="text-subtle px-3 py-6 text-center text-sm">
          No matches for “{query}”.
        </p>
      )}
      <ul
        className="mt-3 max-h-72 overflow-y-auto"
        id="search-results"
        hidden={!hits.length}
        role="listbox"
        aria-label="Search results"
      >
        {hits.map((h, i) => (
          <li
            key={`${h.kind}-${h.id}`}
            id={'search-option-' + i}
            role="option"
            aria-selected={i === active}
            tabIndex={-1}
            onClick={() => choose(h)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                choose(h);
              }
            }}
            onMouseEnter={() => setActive(i)}
            className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors ${
              i === active ? 'bg-accent-soft' : 'hover:bg-raised'
            }`}
          >
            <KindIcon kind={h.kind} />
            <span className="min-w-0 flex-1">
              <span className="text-fg block truncate text-sm font-medium">{h.label}</span>
              {h.detail && <span className="text-muted block truncate text-xs">{h.detail}</span>}
            </span>
            {i === active && (
              <CornerDownLeft className="text-subtle h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function KindIcon({ kind }: { kind: Hit['kind'] }) {
  const cls = 'h-4 w-4 shrink-0 text-subtle';
  switch (kind) {
    case 'deadline':
      return <ListTodo className={cls} aria-hidden="true" />;
    case 'note':
      return <StickyNote className={cls} aria-hidden="true" />;
    case 'class':
      return <CalendarRange className={cls} aria-hidden="true" />;
    case 'planner':
      return <CalendarRange className={cls} aria-hidden="true" />;
    default:
      return <FileText className={cls} aria-hidden="true" />;
  }
}
