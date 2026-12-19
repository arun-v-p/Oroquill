/** Domain model. Every collection is stored as an array under a `studydesk.*` key. */

export type Priority = 'low' | 'medium' | 'high';
export type Category = 'personal' | 'academic' | 'work' | 'health';

export interface Task {
  id: string;
  title: string;
  completed: boolean;
  /** Local yyyy-MM-dd. Absent means "no specific day" (inbox). */
  dueDate?: string;
  createdAt: string;
  completedAt?: string;
  /** Planned effort in whole minutes. Zero means that no estimate was set. */
  estimatedMinutes: number;
  /** Focus minutes explicitly recorded against this task. */
  actualFocusMinutes?: number;
  subtasks: TaskSubtask[];
}

export interface TaskSubtask {
  id: string;
  title: string;
  /** Absent on legacy data is treated as incomplete. */
  completed?: boolean;
}

export interface Deadline {
  id: string;
  title: string;
  subject: string;
  description: string;
  /** Local yyyy-MM-dd. Never derive this from toISOString(). */
  dueDate: string;
  /** HH:mm, 24h. Empty string means "all day". */
  dueTime: string;
  priority: Priority;
  completed: boolean;
  createdAt: string;
}

export interface TimetableEntry {
  id: string;
  /** 0=Sun … 6=Sat, matching Date#getDay(). */
  day: number;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  subject: string;
  room: string;
  note: string;
}

export interface ExamTimetableEntry {
  id: string;
  subject: string;
  courseCode?: string;
  semester?: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  note: string;
  validFrom: string;
  validUntil: string;
  completed?: boolean;
}

/** A note attached to one exam, or to the general exam-notes list. */
export interface ExamNote {
  id: string;
  /** null means a general exam note rather than one tied to a specific exam. */
  examId: string | null;
  text: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudyMaterialSubject {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudyMaterialFolder {
  id: string;
  subjectId: string;
  name: string;
  parentFolderId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudyMaterialFile {
  id: string;
  subjectId: string;
  folderId: string | null;
  blobId: string;
  name: string;
  kind: 'pdf' | 'txt' | 'md' | 'docx';
  mimeType: string;
  sizeBytes: number;
  lastModified: number;
  createdAt: string;
  updatedAt: string;
}

export interface StudyResource {
  id: string;
  title: string;
  url: string;
  description: string;
  subject: string;
  category: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PlannerEntry {
  id: string;
  /** Local yyyy-MM-dd. */
  date: string;
  title: string;
  description: string;
  category: Category;
}

export interface CalendarEvent {
  id: string;
  /** Optional source UID, retained to identify repeat imports without replacing data. */
  uid?: string;
  title: string;
  description: string;
  location: string;
  startDate: string;
  /** All-day end dates follow iCalendar's exclusive DTEND convention. */
  endDate: string;
  allDay: boolean;
  /** Local HH:mm values. Omitted for all-day events. */
  startTime?: string;
  endTime?: string;
  /** Optional category marker retained from imports (e.g. HOLIDAY). */
  category?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SemesterTemplate {
  id: string;
  name: string;
  timetable: Omit<TimetableEntry, 'id'>[];
  createdAt: string;
  updatedAt: string;
}

export type RevisionPlanStatus = 'active' | 'completed' | 'archived';

export interface RevisionSession {
  id: string;
  subjectId: string;
  materialIds: string[];
  scheduledDate: string;
  scheduledTime: string;
  durationMinutes: number;
  completed: boolean;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RevisionPlan {
  id: string;
  title: string;
  /** Local datetime in `yyyy-MM-dd'T'HH:mm` form; it is not a UTC instant. */
  examAt: string;
  subjectIds: string[];
  materialIds: string[];
  targetSessionMinutes: number;
  sessions: RevisionSession[];
  status: RevisionPlanStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarBreakRange {
  id: string;
  title: string;
  /** Local yyyy-MM-dd, inclusive. */
  startDate: string;
  /** Local yyyy-MM-dd, inclusive. */
  endDate: string;
}

export interface Settings {
  displayName: string;
  theme: 'dark' | 'light' | 'system';
  weekStartsOn: 0 | 1;
  /** Vacation/break ranges where recurring classes are not projected. */
  calendarBreaks: CalendarBreakRange[];
  /** Mark the 2nd and 4th Saturdays off and suppress recurring classes. */
  secondFourthSaturdayOff: boolean;
}

export const PRIORITIES: readonly Priority[] = ['low', 'medium', 'high'] as const;
export const CATEGORIES: readonly Category[] = ['personal', 'academic', 'work', 'health'] as const;

export const DEFAULT_SETTINGS: Settings = {
  displayName: '',
  theme: 'system',
  weekStartsOn: 1,
  calendarBreaks: [],
  secondFourthSaturdayOff: false,
};
