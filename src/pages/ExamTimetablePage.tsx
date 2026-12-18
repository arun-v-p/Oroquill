import { useMemo, useState } from 'react';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { FileUp } from 'lucide-react';
import { useExamTimetable } from '../store/examTimetable';
import { createId } from '../lib/id';
import { dayKey, isResolvableDayKey } from '../lib/dates';
import { useStore } from '../store/AppStore';
import { TemplateImportModal } from '../features/semester/SemesterTemplatesPanel';
import { Add, Chip, Hero, Icon, Panel, Pill, PLAN_NAV, SectionNav } from '../reference/Reference';
import type { ExamTimetableEntry } from '../types';

type Draft = {
  subject: string;
  courseCode: string;
  semester: string;
  date: string;
};

const EMPTY_DRAFT: Draft = { subject: '', courseCode: '', semester: '', date: '' };

/** Whole local calendar days from `todayKey` to an exam's local day key. */
export function examCountdownDays(date: string, todayKey: string = dayKey(new Date())): number {
  return differenceInCalendarDays(parseISO(date), parseISO(todayKey));
}

export function ExamTimetablePage() {
  const exams = useExamTimetable();
  const { toast } = useStore();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const [descending, setDescending] = useState(false);
  const [editing, setEditing] = useState<ExamTimetableEntry | null>(null);
  const [editDraft, setEditDraft] = useState<Draft>(EMPTY_DRAFT);
  const [deleting, setDeleting] = useState<ExamTimetableEntry | null>(null);
  const [templateImportOpen, setTemplateImportOpen] = useState(false);

  const realExams = useMemo(() => {
    const sorted = [...exams.items].sort((a, b) => a.date.localeCompare(b.date));
    if (descending) sorted.reverse();
    return sorted;
  }, [exams.items, descending]);
  const todayKey = dayKey(new Date());
  const nextExam = useMemo(() => {
    return [...exams.items]
      .filter((exam) => !exam.completed && exam.date >= todayKey)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
  }, [exams.items, todayKey]);

  const addExam = () => {
    if (!draft.subject.trim()) {
      setError('Exam subject is required.');
      return;
    }
    if (!isResolvableDayKey(draft.date)) {
      setError('Pick a valid exam date.');
      return;
    }
    exams.add({
      id: createId(),
      subject: draft.subject.trim(),
      courseCode: draft.courseCode.trim(),
      semester: draft.semester.trim(),
      date: draft.date,
      startTime: '10:00',
      endTime: '11:00',
      room: '',
      note: '',
      validFrom: '2020-01-01',
      validUntil: '2099-12-31',
      completed: false,
    });
    setDraft(EMPTY_DRAFT);
    setError(null);
    setAdding(false);
  };

  const saveEdit = () => {
    if (!editing) return;
    if (!editDraft.subject.trim()) {
      setError('Exam subject is required.');
      return;
    }
    if (!isResolvableDayKey(editDraft.date)) {
      setError('Pick a valid exam date.');
      return;
    }
    exams.update(editing.id, {
      subject: editDraft.subject.trim(),
      courseCode: editDraft.courseCode.trim(),
      semester: editDraft.semester.trim(),
      date: editDraft.date,
    });
    setError(null);
    setEditing(null);
  };

  const removeExam = () => {
    if (!deleting) return;
    const removed = exams.remove(deleting.id);
    setDeleting(null);
    if (removed)
      toast({
        message: `Deleted “${removed.item.subject}”`,
        tone: 'danger',
        undoLabel: 'Undo',
        onUndo: () => exams.restore(removed.item, removed.index),
      });
  };

  return (
    <>
      <SectionNav items={PLAN_NAV} active="/exams" />
      <Hero
        eyebrow="Exam schedule"
        title="Know Your Countdown"
        note={
          nextExam ? (
            <div className="note">
              <span className="ic">
                <Icon name="clock" />
              </span>
              <div>
                <b>Next: {nextExam.subject}</b>
                <span>
                  {format(parseISO(nextExam.date), 'd MMM')}
                  {nextExam.startTime ? ` · ${nextExam.startTime}` : ''}
                  {nextExam.room ? ` · ${nextExam.room}` : ''}
                </span>
              </div>
            </div>
          ) : (
            <div className="note">
              <span className="ic">
                <Icon name="clock" />
              </span>
              <div>
                <b>No upcoming exams</b>
                <span>Add an exam to start your countdown.</span>
              </div>
            </div>
          )
        }
        actions={
          <>
            <button
              type="button"
              className="btn btn--ghost !min-h-9 !py-1.5"
              onClick={() => setTemplateImportOpen(true)}
            >
              <FileUp className="h-4 w-4" aria-hidden="true" /> Import Template (JSON / CSV)
            </button>
            <Add label="Exam" ariaLabel="Add exam" onClick={() => setAdding((open) => !open)} />
          </>
        }
      />

      {adding && (
        <div className="dw" style={{ marginBottom: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12 }}>
            <label className="f" style={{ margin: 0 }}>
              Subject
              <input
                aria-label="Subject"
                value={draft.subject}
                onChange={(event) => setDraft({ ...draft, subject: event.target.value })}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Course code
              <input
                aria-label="Course code"
                value={draft.courseCode}
                onChange={(event) => setDraft({ ...draft, courseCode: event.target.value })}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Semester
              <input
                aria-label="Semester"
                value={draft.semester}
                onChange={(event) => setDraft({ ...draft, semester: event.target.value })}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Exam date
              <input
                type="date"
                aria-label="Exam date"
                value={draft.date}
                onChange={(event) => setDraft({ ...draft, date: event.target.value })}
              />
            </label>
          </div>
          {error && (
            <p role="alert" style={{ marginTop: 8, color: 'var(--sd-danger)' }}>
              {error}
            </p>
          )}
          <p style={{ marginTop: 12 }}>
            <Pill onClick={addExam}>Add exam</Pill>
          </p>
        </div>
      )}

      <div className="g3" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
        <section className="gl m1">
          <div className="ct">Next Exam In</div>
          <span className="pb">
            <Icon name="clock" />
          </span>
          <div className="val">
            {nextExam ? `${Math.max(0, examCountdownDays(nextExam.date, todayKey))} days` : '—'}
          </div>
        </section>
        <section className="gl m2">
          <div className="ct">Scheduled exams</div>
          <div className="val">
            {realExams.filter((exam) => !exam.completed && exam.date >= todayKey).length}
          </div>
        </section>
        <section className="gl m4">
          <div className="ct">Completed exams</div>
          <div className="val">{realExams.filter((exam) => exam.completed).length}</div>
        </section>
      </div>

      <div className="cols a21">
        <Panel>
          <div className="th" style={{ marginBottom: 8 }}>
            <b>All exams</b>
            <button
              type="button"
              className="pill d s sr-only"
              aria-label="Sort by Date"
              onClick={() => setDescending((value) => !value)}
              style={{ marginLeft: 'auto' }}
            >
              Date
            </button>
          </div>
          {realExams.length > 0 ? (
            realExams.map((exam) => (
              <div className="rw" key={exam.id}>
                <Icon name={exam.completed ? 'check' : 'file'} />
                <span className="g1">
                  {exam.subject}
                  <small>
                    {format(parseISO(exam.date), 'EEE d MMM')}
                    {exam.courseCode ? ` · ${exam.courseCode}` : ''}
                    {exam.room ? ` · ${exam.room}` : ''}
                  </small>
                </span>
                {exam.semester && <Chip tone="lo">{exam.semester}</Chip>}
                <Chip tone={exam.completed ? 'im' : exam.date < todayKey ? 'lo' : 'am'}>
                  {exam.completed ? 'Completed' : exam.date < todayKey ? 'Past' : 'Scheduled'}
                </Chip>
                <button
                  type="button"
                  className="ib"
                  aria-label={`Mark ${exam.subject} completed`}
                  onClick={() => exams.update(exam.id, { completed: !exam.completed })}
                >
                  <Icon name="check" />
                </button>
                <button
                  type="button"
                  className="pill d s"
                  aria-label={`Edit ${exam.subject}`}
                  onClick={() => {
                    setEditing(exam);
                    setEditDraft({
                      subject: exam.subject,
                      courseCode: exam.courseCode ?? '',
                      semester: exam.semester ?? '',
                      date: exam.date,
                    });
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="ib"
                  aria-label={`Delete ${exam.subject}`}
                  onClick={() => setDeleting(exam)}
                >
                  <Icon name="close" />
                </button>
              </div>
            ))
          ) : (
            <p className="text-subtle py-1 text-sm">No exams scheduled yet.</p>
          )}
        </Panel>

        <Panel>
          <h3>Exam notes</h3>
          <p className="text-subtle py-1 text-sm">No exam notes yet.</p>
        </Panel>
      </div>

      {editing && (
        <aside className="dw" role="dialog" aria-label="Edit exam" style={{ marginTop: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12 }}>
            <label className="f" style={{ margin: 0 }}>
              Subject
              <input
                aria-label="Subject"
                value={editDraft.subject}
                onChange={(event) => setEditDraft({ ...editDraft, subject: event.target.value })}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Course code
              <input
                aria-label="Course code"
                value={editDraft.courseCode}
                onChange={(event) => setEditDraft({ ...editDraft, courseCode: event.target.value })}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Semester
              <input
                aria-label="Semester"
                value={editDraft.semester}
                onChange={(event) => setEditDraft({ ...editDraft, semester: event.target.value })}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Exam date
              <input
                type="date"
                aria-label="Exam date"
                value={editDraft.date}
                onChange={(event) => setEditDraft({ ...editDraft, date: event.target.value })}
              />
            </label>
          </div>
          <p style={{ marginTop: 12 }}>
            {error && (
              <span role="alert" style={{ color: 'var(--sd-danger)', marginRight: 10 }}>
                {error}
              </span>
            )}
            <Pill onClick={saveEdit}>Save changes</Pill>{' '}
            <Pill dark onClick={() => setEditing(null)}>
              Cancel
            </Pill>
          </p>
        </aside>
      )}

      {deleting && (
        <aside
          className="dw"
          role="dialog"
          aria-label="Delete this exam?"
          style={{ marginTop: 16 }}
        >
          <p>Delete {deleting.subject}?</p>
          <p style={{ marginTop: 12 }}>
            <Pill onClick={removeExam}>Delete</Pill>{' '}
            <Pill dark onClick={() => setDeleting(null)}>
              Cancel
            </Pill>
          </p>
        </aside>
      )}

      <TemplateImportModal
        open={templateImportOpen}
        onClose={() => setTemplateImportOpen(false)}
        defaultKind="exam"
      />
    </>
  );
}
