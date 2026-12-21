import {
  BookOpen,
  BookOpenCheck,
  CalendarDays,
  CalendarRange,
  Clock,
  FileText,
  GraduationCap,
  LayoutDashboard,
  ListTodo,
  Settings as SettingsIcon,
  type LucideIcon,
} from 'lucide-react';

/** Route table — the primary spaces and their secondary destinations. */
export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  pageTitle?: string;
}

export interface NavSpace extends NavItem {
  destinations?: NavItem[];
}

export const NAV_WORKSPACES: NavSpace[] = [
  { path: '/today', label: 'Today', icon: LayoutDashboard, end: true },
  {
    path: '/calendar',
    label: 'Plan',
    icon: CalendarRange,
    pageTitle: 'Calendar',
    destinations: [
      { path: '/deadlines', label: 'Deadlines', icon: ListTodo },
      { path: '/timetable', label: 'Timetable', icon: CalendarDays },
      { path: '/exams', label: 'Exam Timetable', icon: GraduationCap },
    ],
  },
  {
    path: '/timer',
    label: 'Study',
    icon: Clock,
    pageTitle: 'Focus Timer',
    destinations: [{ path: '/revision', label: 'Revision Plans', icon: BookOpenCheck }],
  },
  {
    path: '/notes',
    label: 'Library',
    icon: BookOpen,
    pageTitle: 'Notes',
    destinations: [{ path: '/materials', label: 'Study Materials', icon: FileText }],
  },
];

export const YOU_SPACE: NavSpace = {
  path: '/settings',
  label: 'You',
  icon: SettingsIcon,
  pageTitle: 'Settings',
};
export const NAV_SPACES: NavSpace[] = [...NAV_WORKSPACES, YOU_SPACE];

export const NAV_ITEMS: NavItem[] = NAV_SPACES.flatMap(({ destinations, ...space }) => [
  space,
  ...(destinations ?? []),
]);

export function isSpaceActive(space: NavSpace, pathname: string): boolean {
  return (
    pathname === space.path ||
    (space.destinations?.some((destination) => pathname.startsWith(destination.path)) ?? false)
  );
}

export function titleFor(pathname: string): string {
  const match = NAV_ITEMS.find((item) =>
    item.end ? pathname === item.path : pathname.startsWith(item.path),
  );
  if (match) return match.pageTitle ?? match.label;
  if (pathname.startsWith('/settings')) return 'Settings';
  if (pathname.startsWith('/privacy')) return 'Privacy Policy';
  if (pathname.startsWith('/terms')) return 'Terms of Service';
  return 'Oroquill';
}
