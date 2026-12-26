/**
 * Single app-wide store.
 *
 * The original App.tsx destructured five hooks and threaded 20+ props down
 * through every page. A context removes that drilling and gives every page the
 * same API, which is also what makes the command palette possible later.
 */
import {
  createContext,
  useCallback,
  useLayoutEffect,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useCollection, usePersistentState } from './usePersistentState';
import { ExamTimetableContext, useExamTimetableStore } from './examTimetable';
import {
  isValidSettings,
  isValidCalendarEvent,
  isValidDeadline,
  isValidExamNote,
  isValidNote,
  isValidPlannerEntry,
  isValidRevisionPlan,
  isValidSemesterTemplate,
  isValidStudyResource,
  isValidTask,
  isValidTimetableEntry,
} from './validators';
import { watchStorageFailures } from '../lib/safeStorage';
import { createId } from '../lib/id';
import {
  DEFAULT_SETTINGS,
  type CalendarEvent,
  type Deadline,
  type ExamNote,
  type Note,
  type PlannerEntry,
  type RevisionPlan,
  type SemesterTemplate,
  type StudyResource,
  type Settings,
  type Task,
  type TimetableEntry,
} from '../types';
import { ToastHost, useToastController, type ToastInput } from '../components/ui/Toast';
import { TASK_MIGRATIONS } from '../features/tasks/workload';

export const KEYS = {
  tasks: 'studydesk.tasks',
  deadlines: 'studydesk.deadlines',
  timetable: 'studydesk.timetable',
  notes: 'studydesk.notes',
  planner: 'studydesk.planner',
  revisionPlans: 'studydesk.revisionPlans',
  calendarEvents: 'studydesk.calendarEvents',
  examNotes: 'studydesk.examNotes',
  semesterTemplates: 'studydesk.semesterTemplates',
  studyResources: 'studydesk.studyResources',
  settings: 'studydesk.settings',
} as const;

export interface Collection<Item extends { id: string }> {
  items: Item[];
  add: (item: Item) => void;
  update: (id: string, patch: Partial<Item>) => void;
  /** Returns the removed row so callers can offer Undo. */
  remove: (id: string) => { item: Item; index: number } | null;
  restore: (item: Item, index?: number) => void;
  setItems: React.Dispatch<React.SetStateAction<Item[]>>;
}

interface StoreValue {
  tasks: Collection<Task>;
  deadlines: Collection<Deadline>;
  timetable: Collection<TimetableEntry>;
  notes: Collection<Note>;
  planner: Collection<PlannerEntry>;
  revisionPlans: Collection<RevisionPlan>;
  calendarEvents: Collection<CalendarEvent>;
  examNotes: Collection<ExamNote>;
  semesterTemplates: Collection<SemesterTemplate>;
  studyResources: Collection<StudyResource>;
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  /** Factory helpers so pages never hand-build an id or timestamp. */
  newTask: (title: string, dueDate?: string) => Task;
  newDeadline: (d: Omit<Deadline, 'id' | 'createdAt' | 'completed'>) => Deadline;
  newTimetableEntry: (e: Omit<TimetableEntry, 'id'>) => TimetableEntry;
  newNote: (n: Pick<Note, 'title' | 'content'> & Partial<Pick<Note, 'tags' | 'pinned'>>) => Note;
  newPlannerEntry: (p: Omit<PlannerEntry, 'id'>) => PlannerEntry;
  toast: (input: ToastInput) => void;
  storageError: string | null;
  dismissStorageError: () => void;
}

const StoreContext = createContext<StoreValue | null>(null);

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const toastCtl = useToastController();

  const [storageError, setStorageError] = useState<string | null>(null);
  const lastErrorRef = useRef<string | null>(null);
  const onStorageError = useCallback((err: unknown) => {
    const name = err instanceof Error ? err.name : '';
    const message = err instanceof Error ? err.message : '';
    const quota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    const text =
      quota || name === 'QuotaExceededError'
        ? 'Browser storage is full. Free up space without clearing Oroquill site data.'
        : message || 'Browser storage is unavailable.';
    // Report distinct failures instead of suppressing every error after the first.
    if (lastErrorRef.current === text) return;
    lastErrorRef.current = text;
    setStorageError(text);
  }, []);

  useLayoutEffect(() => watchStorageFailures(onStorageError), [onStorageError]);

  const exams = useExamTimetableStore(onStorageError);
  const tasks = useCollection<Task>({
    key: KEYS.tasks,
    fallback: [],
    validateItem: isValidTask,
    migrations: TASK_MIGRATIONS,
    onError: onStorageError,
  });
  const deadlines = useCollection<Deadline>({
    key: KEYS.deadlines,
    fallback: [],
    validateItem: isValidDeadline,
    onError: onStorageError,
  });
  const timetable = useCollection<TimetableEntry>({
    key: KEYS.timetable,
    fallback: [],
    validateItem: isValidTimetableEntry,
    onError: onStorageError,
  });
  const notes = useCollection<Note>({
    key: KEYS.notes,
    fallback: [],
    validateItem: isValidNote,
    onError: onStorageError,
  });
  const planner = useCollection<PlannerEntry>({
    key: KEYS.planner,
    fallback: [],
    validateItem: isValidPlannerEntry,
    onError: onStorageError,
  });
  const revisionPlans = useCollection<RevisionPlan>({
    key: KEYS.revisionPlans,
    fallback: [],
    validateItem: isValidRevisionPlan,
    onError: onStorageError,
  });
  const calendarEvents = useCollection<CalendarEvent>({
    key: KEYS.calendarEvents,
    fallback: [],
    validateItem: isValidCalendarEvent,
    onError: onStorageError,
  });
  const examNotes = useCollection<ExamNote>({
    key: KEYS.examNotes,
    fallback: [],
    validateItem: isValidExamNote,
    onError: onStorageError,
  });
  const semesterTemplates = useCollection<SemesterTemplate>({
    key: KEYS.semesterTemplates,
    fallback: [],
    validateItem: isValidSemesterTemplate,
    onError: onStorageError,
  });
  const studyResources = useCollection<StudyResource>({
    key: KEYS.studyResources,
    fallback: [],
    validateItem: isValidStudyResource,
    onError: onStorageError,
  });
  const [settings, setSettings] = usePersistentState<Settings>({
    key: KEYS.settings,
    fallback: DEFAULT_SETTINGS,
    validateItem: isValidSettings,
    onError: onStorageError,
  });

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => setSettings((prev) => ({ ...prev, ...patch })),
    [setSettings],
  );

  const newTask = useCallback<StoreValue['newTask']>(
    (title, dueDate) => ({
      id: createId(),
      title,
      completed: false,
      ...(dueDate ? { dueDate } : {}),
      createdAt: new Date().toISOString(),
      estimatedMinutes: 0,
      subtasks: [],
    }),
    [],
  );

  const newDeadline = useCallback<StoreValue['newDeadline']>(
    (d) => ({ ...d, id: createId(), completed: false, createdAt: new Date().toISOString() }),
    [],
  );

  const newTimetableEntry = useCallback<StoreValue['newTimetableEntry']>(
    (e) => ({ ...e, id: createId() }),
    [],
  );

  const newNote = useCallback<StoreValue['newNote']>((n) => {
    const now = new Date().toISOString();
    return {
      id: createId(),
      title: n.title,
      content: n.content,
      tags: n.tags ?? [],
      pinned: n.pinned ?? false,
      createdAt: now,
      updatedAt: now,
    };
  }, []);

  const newPlannerEntry = useCallback<StoreValue['newPlannerEntry']>(
    (p) => ({ ...p, id: createId() }),
    [],
  );

  const value = useMemo<StoreValue>(
    () => ({
      tasks,
      deadlines,
      timetable,
      // Legacy notes can omit fields used by the editor and search.
      notes: {
        ...notes,
        items: notes.items.map((note) => ({
          ...note,
          content: note.content ?? '',
          tags: note.tags ?? [],
          pinned: note.pinned ?? false,
          createdAt: note.createdAt ?? '',
          updatedAt: note.updatedAt ?? '',
        })),
      },
      planner,
      revisionPlans,
      calendarEvents,
      examNotes,
      semesterTemplates,
      studyResources,
      settings,
      updateSettings,
      newTask,
      newDeadline,
      newTimetableEntry,
      newNote,
      newPlannerEntry,
      toast: toastCtl.push,
      storageError,
      dismissStorageError: () => {
        lastErrorRef.current = null;
        setStorageError(null);
      },
    }),
    [
      tasks,
      deadlines,
      timetable,
      notes,
      planner,
      revisionPlans,
      calendarEvents,
      examNotes,
      semesterTemplates,
      studyResources,
      settings,
      updateSettings,
      newTask,
      newDeadline,
      newTimetableEntry,
      newNote,
      newPlannerEntry,
      toastCtl.push,
      storageError,
    ],
  );

  return (
    <StoreContext.Provider value={value}>
      <ExamTimetableContext.Provider value={exams}>{children}</ExamTimetableContext.Provider>
      <ToastHost controller={toastCtl} />
    </StoreContext.Provider>
  );
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside <AppStoreProvider>');
  return ctx;
}
