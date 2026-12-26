import { isDemo } from '../lib/demo';
import { storage } from '../lib/safeStorage';
import { KEYS } from './AppStore';
import { EXAM_TIMETABLE_KEY } from './examTimetable';
import {
  MATERIALS_KEY,
  MATERIALS_SCHEMA_VERSION,
  materialBlobs,
  type MaterialsMetadata,
} from './materials';
import { TIMER_STORAGE_KEY } from '../features/timer/usePomodoro';
import { DEFAULT_SETTINGS, type RevisionPlan, type ExamTimetableEntry } from '../types';
import {
  buildSampleTasks,
  buildSampleDeadlines,
  buildSampleTimetable,
  buildSampleNotes,
  buildSamplePlanner,
  dayFromToday,
} from './seed';
import { SCHEMA_VERSION } from './usePersistentState';

// Called once per demo document, before React mounts. Reset starts a fresh document.
export function seedDemo(now = new Date()) {
  if (!isDemo) throw new Error('Demo records require an isolated workspace.');
  const day = (offset: number) => dayFromToday(offset, now);
  const stamp = now.toISOString();
  const dates = { createdAt: stamp, updatedAt: stamp };
  const save = (key: string, data: unknown, v = SCHEMA_VERSION) =>
    storage.setItem(key, JSON.stringify({ v, data }));
  const timetable = buildSampleTimetable();
  save(KEYS.settings, { ...DEFAULT_SETTINGS, displayName: 'Alex' });
  save(
    KEYS.tasks,
    buildSampleTasks(now).map((task, i) => ({
      ...task,
      dueDate: day(i < 4 || task.completed ? 0 : i - 3),
      estimatedMinutes: [25, 40, 45, 20, 10, 25, 5, 60][i],
      ...(task.completed ? { completedAt: stamp, actualFocusMinutes: 25 } : {}),
      subtasks:
        i === 1
          ? [
              { id: 'plot', title: 'Plot outlet temperatures', completed: true },
              { id: 'loss', title: 'Check the heat balance', completed: false },
            ]
          : [],
    })),
  );
  save(KEYS.deadlines, buildSampleDeadlines(now));
  save(KEYS.timetable, timetable);
  save(KEYS.semesterTemplates, [
    {
      id: 'engineering',
      name: 'Mechanical engineering',
      timetable: timetable.map(({ day, startTime, endTime, subject, room, note }) => ({
        day,
        startTime,
        endTime,
        subject,
        room,
        note,
      })),
      ...dates,
    },
  ]);
  save(KEYS.notes, buildSampleNotes(now));
  save(KEYS.planner, buildSamplePlanner(now));
  save(TIMER_STORAGE_KEY, { day: day(0), completed: 2, focusSeconds: 3000 });
  const courses = [
    [
      'Thermodynamics',
      'ME-301',
      'Cycle efficiency',
      'For a reversible engine, efficiency = 1 - Tc/Th. Use kelvin. With reservoirs at 300 K and 600 K, the upper limit is 50%. Try increasing the hot reservoir to 750 K.',
    ],
    [
      'Numerical Methods',
      'MA-204',
      'Iterative solvers',
      'Jacobi uses the previous iterate for every component. Gauss-Seidel uses each updated component immediately. Compare residuals after three iterations.',
    ],
    [
      'Fluid Mechanics',
      'ME-205',
      'Continuity',
      'For steady incompressible flow, A1 v1 = A2 v2. Halving the pipe diameter quarters its area. What happens to the mean velocity?',
    ],
  ] as const;
  const exams: ExamTimetableEntry[] = courses.map(([subject, courseCode], i) => ({
    id: 'exam-' + courseCode,
    subject,
    courseCode,
    date: day(5 + i * 4),
    startTime: '09:30',
    endTime: '12:00',
    room: ['Hall B', 'C-12', 'A-205'][i]!,
    note: 'Bring your student ID and a scientific calculator.',
    validFrom: day(-14),
    validUntil: day(21),
  }));
  save(EXAM_TIMETABLE_KEY, exams);
  save(
    KEYS.examNotes,
    exams.map((exam, i) => ({
      id: 'note-' + exam.id,
      examId: exam.id,
      text: courses[i]![3],
      ...dates,
    })),
  );
  const subjects = courses.map(([name, id]) => ({ name, id, ...dates }));
  const files: MaterialsMetadata['files'] = courses.map(([, subjectId, title, body]) => {
    const blob = new Blob([title + '\n\n' + body], { type: 'text/plain' });
    const blobId = 'blob-' + subjectId;
    void materialBlobs.put(blobId, blob);
    return {
      id: 'file-' + subjectId,
      subjectId,
      folderId: null,
      blobId,
      name: title + '.txt',
      kind: 'txt',
      mimeType: blob.type,
      sizeBytes: blob.size,
      lastModified: now.getTime(),
      ...dates,
    };
  });
  save(MATERIALS_KEY, { subjects, folders: [], files }, MATERIALS_SCHEMA_VERSION);
  const subjectId = subjects[0]!.id;
  const materialIds = [files[0]!.id];
  const plan: RevisionPlan = {
    id: 'revision-thermo',
    title: 'Thermodynamics midterm',
    examAt: day(5) + 'T09:30',
    subjectIds: [subjectId],
    materialIds,
    targetSessionMinutes: 35,
    status: 'active',
    ...dates,
    sessions: [-1, 0, 2, 4].map((offset) => ({
      id: 'session-' + offset,
      subjectId,
      materialIds,
      scheduledDate: day(offset),
      scheduledTime: '17:00',
      durationMinutes: 35,
      completed: offset < 0,
      ...dates,
    })),
  };
  save(KEYS.revisionPlans, [plan]);
  save(KEYS.calendarEvents, [
    {
      id: 'clinic',
      title: 'Project design review',
      description: 'Bring the prototype and test results.',
      location: 'Design studio',
      startDate: day(2),
      endDate: day(2),
      allDay: false,
      startTime: '14:00',
      endTime: '15:00',
      ...dates,
    },
  ]);
  save(KEYS.studyResources, [
    {
      id: 'mit',
      title: 'MIT OpenCourseWare',
      url: 'https://ocw.mit.edu/',
      description: 'Lecture notes and practice problems',
      subject: 'Thermodynamics',
      category: 'Reference',
      tags: ['practice'],
      ...dates,
    },
  ]);
}
