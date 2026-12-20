import type { useStore } from '../../store/AppStore';
import type { MaterialsMetadata } from '../../store/materials';
import type { ExamTimetableEntry } from '../../types';

export interface Hit {
  id: string;
  label: string;
  detail: string;
  path: string;
  kind:
    | 'deadline'
    | 'note'
    | 'task'
    | 'planner'
    | 'class'
    | 'page'
    | 'exam'
    | 'examNote'
    | 'plan'
    | 'session'
    | 'event'
    | 'file'
    | 'folder'
    | 'subject'
    | 'resource'
    | 'template';
}
export function searchIndex(
  query: string,
  pages: Hit[],
  store: ReturnType<typeof useStore>,
  exams: ExamTimetableEntry[],
  metadata?: MaterialsMetadata,
): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return pages;
  const matches: { hit: Hit; rank: number }[] = [];
  function add(hit: Hit, additional: (string | undefined)[] = []) {
    const title = hit.label.toLowerCase();
    const rank =
      title === q
        ? 0
        : title.startsWith(q)
          ? 1
          : title.includes(q)
            ? 2
            : [hit.detail, ...additional].some((value) => value?.toLowerCase().includes(q))
              ? 3
              : -1;
    if (rank >= 0) matches.push({ hit, rank });
  }
  pages.forEach((page) => add(page));
  const record = (
    kind: Hit['kind'],
    path: string,
    id: string,
    label: string,
    detail: string,
    ...extra: (string | undefined)[]
  ) => add({ kind, path, id, label, detail }, extra);
  for (const d of store.deadlines.items)
    record(
      'deadline',
      '/deadlines',
      d.id,
      d.title,
      [d.subject, d.dueDate, d.completed ? 'Completed deadline' : 'Active deadline']
        .filter(Boolean)
        .join(' · '),
    );
  for (const n of store.notes.items)
    record(
      'note',
      '/notes',
      n.id,
      n.title,
      (n.content ?? '').slice(0, 60),
      n.content,
      n.tags?.join(' '),
    );
  for (const t of store.tasks.items)
    record(
      'task',
      '/today',
      t.id,
      t.title,
      t.completed ? 'Completed task' : 'Open task',
      t.subtasks?.map((s) => s.title).join(' '),
    );
  for (const p of store.planner.items)
    record(
      'planner',
      '/calendar',
      p.id,
      p.title,
      p.date + ' · ' + (p.category ?? 'Plan'),
      p.description,
    );
  for (const t of store.timetable.items)
    record(
      'class',
      '/timetable',
      t.id,
      t.subject,
      [t.startTime + '–' + t.endTime, t.room].filter(Boolean).join(' · '),
      t.note,
    );
  for (const e of exams)
    record(
      'exam',
      '/exams',
      e.id,
      e.subject,
      'Exam · ' + e.date,
      e.courseCode,
      e.room,
      e.semester,
      e.note,
    );
  for (const n of store.examNotes.items)
    record('examNote', '/exams', n.id, n.text.slice(0, 60), 'Exam note', n.text);
  for (const e of store.calendarEvents.items)
    record(
      'event',
      '/calendar',
      e.id,
      e.title,
      'Event · ' + e.startDate,
      e.description,
      e.location,
    );
  const subjects = new Map(metadata?.subjects.map((s) => [s.id, s.name]));
  for (const p of store.revisionPlans.items) {
    record('plan', '/revision', p.id, p.title, 'Revision plan · ' + p.examAt);
    for (const s of p.sessions)
      record(
        'session',
        '/revision',
        JSON.stringify([p.id, s.id]),
        p.title,
        'Revision session · ' + s.scheduledDate + ' ' + s.scheduledTime,
        subjects.get(s.subjectId),
      );
  }
  for (const s of metadata?.subjects ?? [])
    record('subject', '/materials', s.id, s.name, 'Material subject');
  for (const f of metadata?.folders ?? [])
    record('folder', '/materials', f.id, f.name, 'Folder', subjects.get(f.subjectId));
  for (const f of metadata?.files ?? [])
    record('file', '/materials', f.id, f.name, 'File · ' + f.kind, subjects.get(f.subjectId));
  for (const r of store.studyResources.items)
    record(
      'resource',
      '/materials',
      r.id,
      r.title,
      'Resource link',
      r.subject,
      r.category,
      r.tags.join(' '),
      r.description,
    );
  for (const t of store.semesterTemplates.items)
    record('template', '/timetable', t.id, t.name, 'Semester template');
  // Round-robin equal quality matches so a large collection cannot monopolize the list.
  const ordered: Hit[] = [];
  for (let rank = 0; rank <= 3; rank++) {
    const buckets = new Map<Hit['kind'], Hit[]>();
    for (const m of matches)
      if (m.rank === rank) {
        const group = buckets.get(m.hit.kind) ?? [];
        group.push(m.hit);
        buckets.set(m.hit.kind, group);
      }
    for (let i = 0; buckets.size; i++)
      for (const [kind, group] of buckets) {
        const hit = group[i];
        if (hit) ordered.push(hit);
        else buckets.delete(kind);
        if (ordered.length === 12) return ordered;
      }
  }
  return ordered;
}
