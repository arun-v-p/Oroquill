import { isResolvableDayKey } from '../../lib/dates';
import { isValidMinutes } from '../tasks/workload';
import {
  isValidCalendarEvent,
  isValidRevisionPlan,
  isValidStudyResource,
  isValidSemesterTemplate,
} from '../../store/validators';
import { CATEGORIES, PRIORITIES } from '../../types';
import type * as Domain from '../../types';

type Check = (value: unknown) => boolean;
const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);
export function object(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

// Protocol documents are closed shapes, unlike legacy local-storage inputs.
export function shape(
  required: Record<string, Check>,
  optional: Record<string, Check> = {},
): Check {
  return (value) =>
    object(value) &&
    Object.keys(required).every((key) => own(value, key)) &&
    Object.keys(value).every((key) =>
      own(required, key)
        ? required[key]!(value[key])
        : own(optional, key) && optional[key]!(value[key]),
    );
}
const string = (v: unknown): v is string => typeof v === 'string';
const bool: Check = (v) => typeof v === 'boolean';
const natural = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const list =
  (check: Check): Check =>
  (v) =>
    Array.isArray(v) && Array.from(v).every(check);
const nullable =
  (check: Check): Check =>
  (v) =>
    v === null || check(v);
export const uuid = (v: unknown): v is string =>
  string(v) && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v);
const id = (v: unknown): v is string =>
  string(v) && v.trim().length > 0 && Array.from(v).length <= 200;
const time: Check = (v) => string(v) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
export const instant = (v: unknown): v is string =>
  string(v) &&
  /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(v) &&
  isResolvableDayKey(v.slice(0, 10)) &&
  Number.isFinite(Date.parse(v));
const dates = { createdAt: instant, updatedAt: instant };
const course = {
  day: (v: unknown) => natural(v) && v < 7,
  startTime: time,
  endTime: time,
  subject: string,
  room: string,
  note: string,
};
const day = isResolvableDayKey;
const preference = {
  displayName: string,
  theme: (v: unknown) => v === 'light' || v === 'dark' || v === 'system',
  weekStartsOn: (v: unknown) => v === 0 || v === 1,
  secondFourthSaturdayOff: bool,
} satisfies Record<Exclude<keyof Domain.Settings, 'calendarBreaks'>, Check>;

export interface Payloads {
  tasks: Domain.Task;
  deadlines: Domain.Deadline;
  timetable: Domain.TimetableEntry;
  notes: Domain.Note;
  planner: Domain.PlannerEntry;
  revision_plans: Domain.RevisionPlan;
  calendar_events: Domain.CalendarEvent;
  semester_templates: Domain.SemesterTemplate;
  study_resources: Domain.StudyResource;
  exam_timetable: Domain.ExamTimetableEntry;
  exam_notes: Domain.ExamNote;
  material_subjects: Domain.StudyMaterialSubject;
  material_folders: Domain.StudyMaterialFolder;
  material_files: Omit<Domain.StudyMaterialFile, 'blobId'>;
  preference: { value: Domain.Settings[keyof typeof preference] };
  calendar_breaks: Domain.CalendarBreakRange;
  focus_sessions: { completedAt: string; localDay: string; focusSeconds: number };
}
export type Scope = keyof Payloads;
const payloads: Record<Scope, Check> = {
  tasks: shape(
    {
      id,
      title: string,
      completed: bool,
      createdAt: instant,
      estimatedMinutes: isValidMinutes,
      subtasks: list(shape({ id, title: string }, { completed: bool })),
    },
    { dueDate: day, completedAt: instant, actualFocusMinutes: isValidMinutes },
  ),
  deadlines: shape({
    id,
    title: string,
    subject: string,
    description: string,
    dueDate: day,
    dueTime: (v) => v === '' || time(v),
    priority: (v) => PRIORITIES.some((p) => p === v),
    completed: bool,
    createdAt: instant,
  }),
  timetable: shape({ id, ...course }),
  notes: shape({ id, title: string, content: string, tags: list(string), pinned: bool, ...dates }),
  planner: shape({
    id,
    date: day,
    title: string,
    description: string,
    category: (v) => CATEGORIES.some((c) => c === v),
  }),
  revision_plans: (v) =>
    shape({
      id,
      title: string,
      examAt: string,
      subjectIds: list(id),
      materialIds: list(id),
      targetSessionMinutes: natural,
      status: string,
      ...dates,
      sessions: list(
        shape(
          {
            id,
            subjectId: id,
            materialIds: list(id),
            scheduledDate: day,
            scheduledTime: time,
            durationMinutes: natural,
            completed: bool,
            ...dates,
          },
          { completedAt: instant },
        ),
      ),
    })(v) && isValidRevisionPlan(v),
  calendar_events: (v) =>
    shape(
      {
        id,
        title: string,
        description: string,
        location: string,
        startDate: day,
        endDate: day,
        allDay: bool,
        ...dates,
      },
      { uid: string, startTime: time, endTime: time, category: string },
    )(v) && isValidCalendarEvent(v),
  semester_templates: (v) =>
    shape({ id, name: string, timetable: list(shape(course)), ...dates })(v) &&
    isValidSemesterTemplate(v),
  study_resources: (v) =>
    shape({
      id,
      title: string,
      url: string,
      description: string,
      subject: string,
      category: string,
      tags: list(string),
      ...dates,
    })(v) && isValidStudyResource(v),
  exam_timetable: (v) =>
    object(v) &&
    shape(
      {
        id,
        subject: string,
        date: day,
        startTime: time,
        endTime: time,
        room: string,
        note: string,
        validFrom: day,
        validUntil: day,
      },
      { semester: string, courseCode: string, completed: bool },
    )(v) &&
    String(v.validFrom) <= String(v.validUntil),
  exam_notes: shape({ id, examId: nullable(id), text: string, ...dates }),
  material_subjects: shape({ id, name: string, ...dates }),
  material_folders: (v) =>
    object(v) &&
    shape({ id, subjectId: id, parentFolderId: nullable(id), name: string, ...dates })(v) &&
    v.parentFolderId !== v.id,
  material_files: shape({
    id,
    subjectId: id,
    folderId: nullable(id),
    name: string,
    kind: (v) => string(v) && ['pdf', 'md', 'txt', 'docx'].includes(v),
    mimeType: string,
    sizeBytes: natural,
    lastModified: natural,
    ...dates,
  }),
  preference: shape({ value: (v) => string(v) || bool(v) || natural(v) }),
  calendar_breaks: (v) =>
    object(v) &&
    shape({ id, title: string, startDate: day, endDate: day })(v) &&
    String(v.startDate) <= String(v.endDate),
  focus_sessions: shape({
    completedAt: instant,
    localDay: day,
    focusSeconds: (v) => natural(v) && v > 0,
  }),
};
export const isScope = (v: unknown): v is Scope => string(v) && own(payloads, v);
export function validRecord(
  scope: unknown,
  key: unknown,
  payload: unknown,
  deleted: unknown,
): boolean {
  if (!isScope(scope) || !id(key) || !bool(deleted)) return false;
  if (scope === 'preference' && !own(preference, key)) return false;
  if (scope === 'focus_sessions' && !uuid(key)) return false;
  if (deleted) return payload === null;
  if (!object(payload) || !payloads[scope](payload)) return false;
  if (scope === 'preference') return preference[key as keyof typeof preference](payload.value);
  return scope === 'focus_sessions' || payload.id === key;
}
