import { NavLink, useLocation } from 'react-router-dom';
import { BookOpen, Download, Upload } from 'lucide-react';
import { isSpaceActive, NAV_SPACES, NAV_WORKSPACES, YOU_SPACE, type NavItem } from './nav';
import { IconButton } from '../ui/IconButton';
import { useStore } from '../../store/AppStore';
import { deadlineStatus } from '../../lib/status';
import { selectActiveDeadlines } from '../../store/selectors';
import { useNow } from '../../hooks/useNow';

export function Sidebar({
  open,
  onClose,
  onExport,
  onImport,
  storagePercent,
}: {
  open: boolean;
  onClose: () => void;
  onExport: () => void;
  onImport: () => void;
  storagePercent: number;
}) {
  const { pathname } = useLocation();
  const { deadlines, notes } = useStore();
  const now = useNow(60_000);

  const overdue = selectActiveDeadlines(deadlines.items).filter(
    (deadline) => deadlineStatus(deadline, now) === 'overdue',
  ).length;

  const counts: Record<string, number | undefined> = {
    '/deadlines': overdue || undefined,
    '/notes': notes.items.length || undefined,
  };

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[2px] lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        id="app-sidebar"
        className={`border-border bg-surface ease-out-soft fixed inset-y-0 left-0 z-50 flex w-[220px] flex-col border-r px-3 py-4 transition-transform duration-200 lg:translate-x-0 ${
          open ? 'shadow-pop translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center gap-2.5 px-2 pb-5">
          <span
            aria-hidden="true"
            className="bg-accent-soft text-accent grid h-9 w-9 shrink-0 place-items-center rounded-lg"
          >
            <BookOpen className="h-[18px] w-[18px]" strokeWidth={2} />
          </span>
          <span className="min-w-0">
            <span className="text-fg block text-[15px] font-semibold tracking-tight">Oroquill</span>
            <span className="text-2xs text-subtle block">Study planner</span>
          </span>
          <IconButton
            aria-label="Close navigation"
            onClick={onClose}
            size="sm"
            className="ml-auto lg:hidden"
          >
            <span aria-hidden="true" className="text-lg leading-none">
              ×
            </span>
          </IconButton>
        </div>

        <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto">
          <ul className="flex flex-col gap-2">
            {NAV_WORKSPACES.map((space) => (
              <li key={space.path}>
                <NavLink
                  to={space.path}
                  end={space.end}
                  onClick={onClose}
                  className={({ isActive }) =>
                    `nav-link ${isActive || isSpaceActive(space, pathname) ? 'nav-link--active' : ''}`.trim()
                  }
                >
                  <space.icon className="h-[17px] w-[17px]" aria-hidden="true" strokeWidth={2} />
                  <span className="truncate">{space.label}</span>
                </NavLink>
                {space.destinations && (
                  <ul
                    aria-label={`${space.label} destinations`}
                    className="mt-1 flex flex-col gap-0.5"
                  >
                    {space.destinations.map((destination) => (
                      <NavRow
                        key={destination.path}
                        item={destination}
                        badge={counts[destination.path]}
                        onNavigate={onClose}
                        secondary
                      />
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </nav>

        <div className="border-border mt-3 flex shrink-0 flex-col gap-2.5 border-t pt-3">
          <ul>
            <NavRow
              item={YOU_SPACE}
              onNavigate={onClose}
              active={isSpaceActive(YOU_SPACE, pathname)}
            />
          </ul>
          <div
            className="text-2xs text-subtle flex items-center gap-2 px-2.5"
            title="Approximate local browser storage used by Oroquill records, measured against 5 MB. Uploaded attachment files are stored separately."
          >
            <span className="shrink-0">Local data</span>
            <span aria-hidden="true" className="bg-raised h-1 flex-1 overflow-hidden rounded-full">
              <span
                className="bg-accent block h-full rounded-full"
                style={{ width: `${Math.min(100, Math.max(2, storagePercent))}%` }}
              />
            </span>
            <span className="tabular-nums">
              {storagePercent < 1 ? '<1' : Math.round(storagePercent)}% of 5 MB
            </span>
          </div>
          <div className="flex gap-1.5 px-1">
            <button type="button" onClick={onExport} className="mini-btn flex-1">
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export
            </button>
            <button type="button" onClick={onImport} className="mini-btn flex-1">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Import
            </button>
          </div>
        </div>
      </aside>

      <nav className="mobile-space-nav lg:hidden" aria-label="Primary navigation">
        {NAV_SPACES.map((space) => {
          const Icon = space.icon;
          const active = isSpaceActive(space, pathname);
          return (
            <NavLink
              key={space.path}
              to={space.path}
              end={space.end}
              aria-current={active ? 'page' : undefined}
              className={`mobile-space-nav__link ${active ? 'mobile-space-nav__link--active' : ''}`}
            >
              <Icon className="h-[18px] w-[18px]" aria-hidden="true" strokeWidth={2} />
              <span>{space.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </>
  );
}

function NavRow({
  item,
  badge,
  onNavigate,
  active = false,
  secondary = false,
}: {
  item: NavItem;
  badge?: number;
  onNavigate: () => void;
  active?: boolean;
  secondary?: boolean;
}) {
  const Icon = item.icon;
  const isDanger = item.path === '/deadlines';
  return (
    <li>
      <NavLink
        to={item.path}
        end={item.end}
        onClick={onNavigate}
        className={({ isActive }) =>
          `nav-link ${secondary ? 'nav-link--secondary' : ''} ${
            isActive || active ? 'nav-link--active' : ''
          }`.trim()
        }
      >
        <Icon className="h-[17px] w-[17px]" aria-hidden="true" strokeWidth={2} />
        <span className="truncate">{item.label}</span>
        {badge != null && badge > 0 && (
          <span
            className={`nav-count ${isDanger ? 'nav-count--danger' : ''}`}
            aria-label={isDanger ? `${badge} overdue` : `${badge} items`}
          >
            {badge}
          </span>
        )}
      </NavLink>
    </li>
  );
}
