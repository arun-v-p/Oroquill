import { SearchTarget } from '../components/SearchPalette';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { FileUp } from 'lucide-react';
import { ConfirmDialog } from '../components/ui/Modal';
import { useExamTimetable } from '../store/examTimetable';
import { createId } from '../lib/id';
import { useNow } from '../hooks/useNow';
import { dayKey, isResolvableDayKey, toMinutes } from '../lib/dates';
import { useStore } from '../store/AppStore';
import { TemplateImportModal } from '../features/semester/SemesterTemplatesPanel';
import { Add, Chip, Hero, Icon, Panel, Pill, PLAN_NAV, SectionNav } from '../reference/Reference';
import type { ExamNote, ExamTimetableEntry } from '../types';

type Draft = {
  subject: string;
  courseCode: string;
  semester: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  note: string;
};

const EMPTY_DRAFT: Draft = {
  subject: '',
  courseCode: '',
  semester: '',
  date: '',
  startTime: '10:00',
  endTime: '11:00',
  room: '',
  note: '',
};

function ExamFields({ value, change }: { value: Draft; change: (v: Draft) => void }) {
  return (
    <>
      {(['startTime', 'endTime', 'room', 'note'] as const).map((field, index) => (
        <label className="f" key={field}>
          {['Start time', 'End time', 'Room', 'Exam note'][index]}
          <input
            type={index < 2 ? 'time' : 'text'}
            value={value[field]}
            onChange={(event) => change({ ...value, [field]: event.target.value })}
          />
        </label>
      ))}
    </>
  );
}
function validTimes(d: Draft) {
  const start = toMinutes(d.startTime),
    end = toMinutes(d.endTime);
  return start !== null && end !== null && start < end;
}
function sessionStatus(exam: ExamTimetableEntry, now: Date) {
  if (exam.completed) return 'Completed';
  const today = dayKey(now),
    minutes = now.getHours() * 60 + now.getMinutes();
  if (exam.date < today || (exam.date === today && minutes >= (toMinutes(exam.endTime) ?? 1440)))
    return 'Past';
  if (exam.date === today && minutes >= (toMinutes(exam.startTime) ?? 1440)) return 'In progress';
  return 'Scheduled';
}
function chronological(a: ExamTimetableEntry, b: ExamTimetableEntry) {
  return (
    a.date.localeCompare(b.date) ||
    a.startTime.localeCompare(b.startTime) ||
    a.subject.localeCompare(b.subject)
  );
}

const SEMESTER_NUMERALS: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
};

export interface SemesterGroup {
  key: string;
  label: string;
  order: number;
  exams: ExamTimetableEntry[];
}

/** Maps stored semester labels (`IV`, `Semester 4`, `S4`) to a shared S-group. */
export function normalizeSemester(raw: string | undefined): {
  key: string;
  label: string;
  order: number;
} {
  const value = (raw ?? '').trim();
  if (!value || value.toLocaleLowerCase() === 'unassigned')
    return { key: 'unassigned', label: 'Unassigned', order: -1 };
  const numeric = /^(?:s(?:em(?:ester)?)?[\s._-]*)?(\d+)$/i.exec(value);
  if (numeric) {
    const number = Number(numeric[1]);
    if (number >= 1) return { key: `s${number}`, label: `S${number}`, order: number };
  }
  const numeral = value.replace(/[.\s_-]+$/g, '').toUpperCase();
  const numeralNumber = SEMESTER_NUMERALS[numeral];
  if (numeralNumber != null)
    return { key: `s${numeralNumber}`, label: `S${numeralNumber}`, order: numeralNumber };
  const prefixedNumeral =
    /^(?:semester|sem|s)[\s._-]*([ivx]+)\.?$/i.exec(value)?.[1]?.toUpperCase() ?? '';
  const prefixedNumeralNumber = SEMESTER_NUMERALS[prefixedNumeral];
  if (prefixedNumeralNumber != null)
    return {
      key: `s${prefixedNumeralNumber}`,
      label: `S${prefixedNumeralNumber}`,
      order: prefixedNumeralNumber,
    };
  return { key: `raw:${value.toLocaleLowerCase()}`, label: value, order: 0 };
}

/** Groups exams by semester label and sorts chronologically inside each group. */
export function groupExamsBySemester(
  exams: readonly ExamTimetableEntry[],
  descending = false,
): SemesterGroup[] {
  const groups = new Map<string, SemesterGroup>();
  for (const exam of exams) {
    const normalized = normalizeSemester(exam.semester);
    let group = groups.get(normalized.key);
    if (!group) {
      group = {
        key: normalized.key,
        label: normalized.label,
        order: normalized.order,
        exams: [],
      };
      groups.set(normalized.key, group);
    }
    group.exams.push(exam);
  }
  const sortedGroups = [...groups.values()].sort(
    (a, b) => b.order - a.order || a.label.localeCompare(b.label),
  );
  for (const group of sortedGroups) {
    group.exams.sort(chronological);
    if (descending) group.exams.reverse();
  }
  return sortedGroups;
}

/** Whole local calendar days from `todayKey` to an exam's local day key. */
export function examCountdownDays(date: string, todayKey: string = dayKey(new Date())): number {
  return differenceInCalendarDays(parseISO(date), parseISO(todayKey));
}

/** Human-readable name for the upcoming exam detail line. */
export function formatNextExamName(exam: ExamTimetableEntry): string {
  const subject = exam.subject.trim();
  const code = (exam.courseCode ?? '').trim();
  const base =
    code && !subject.toLocaleLowerCase().startsWith(code.toLocaleLowerCase())
      ? `${code} ${subject}`
      : subject;
  const normalized = normalizeSemester(exam.semester);
  const semesterLabel = normalized.key === 'unassigned' ? '' : normalized.label;
  if (!semesterLabel) return base;
  if (base.toLocaleLowerCase().includes(`${semesterLabel.toLocaleLowerCase()} exam`)) return base;
  return `${base} - ${semesterLabel} Exam`;
}

/** Formatted date/time for the upcoming exam detail line. */
export function formatNextExamWhen(exam: ExamTimetableEntry): string {
  const dateLabel = format(parseISO(exam.date), 'd MMM');
  return exam.startTime ? `${dateLabel}, ${exam.startTime}` : dateLabel;
}

function RunningClock() {
  return (
    <svg className="exam-running-clock-svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="exam-clock-face" cx="12" cy="12" r="8.25" />
      <path className="exam-clock-hand" d="M12 7.5V12l3 2" />
      <circle className="exam-clock-pivot" cx="12" cy="12" r="1" />
    </svg>
  );
}

export function ExamTimetablePage() {
  const exams = useExamTimetable();
  const { examNotes, toast } = useStore();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const [descending, setDescending] = useState(false);
  const [editing, setEditing] = useState<ExamTimetableEntry | null>(null);
  const [editDraft, setEditDraft] = useState<Draft>(EMPTY_DRAFT);
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmMarkPast, setConfirmMarkPast] = useState(false);
  const [templateImportOpen, setTemplateImportOpen] = useState(false);
  const [selectedExamId, setSelectedExamId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteDraft, setEditNoteDraft] = useState('');
  const editSubjectRef = useRef<HTMLInputElement>(null);

  const realExams = useMemo(() => {
    const sorted = [...exams.items].sort(chronological);
    if (descending) sorted.reverse();
    return sorted;
  }, [exams.items, descending]);
  const examGroups = useMemo(
    () => groupExamsBySemester(exams.items, descending),
    [exams.items, descending],
  );
  const selectedExam = selectedExamId
    ? (exams.items.find((exam) => exam.id === selectedExamId) ?? null)
    : null;
  const notesScopeId = selectedExam?.id ?? null;
  const scopedNotes = useMemo(
    () =>
      examNotes.items
        .filter((note) => note.examId === notesScopeId)
        .sort(
          (a, b) =>
            b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt),
        ),
    [examNotes.items, notesScopeId],
  );
  const now = useNow();
  const todayKey = dayKey(now);
  const scheduled = exams.items
    .filter((exam) => sessionStatus(exam, now) === 'Scheduled')
    .sort(chronological);
  const nextExam = scheduled[0];
  const running = exams.items.find((exam) => sessionStatus(exam, now) === 'In progress');
  const pastUnconfirmedCount = realExams.filter(
    (exam) => sessionStatus(exam, now) === 'Past',
  ).length;
  const nextExamDetail = nextExam
    ? `${formatNextExamName(nextExam)} · ${formatNextExamWhen(nextExam)}`
    : null;

  useEffect(() => {
    if (!editing) return;
    editSubjectRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setEditing(null);
        setEditError(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [editing]);

  const selectExamForNotes = (examId: string | null) => {
    setSelectedExamId(examId);
    setEditingNoteId(null);
    setEditNoteDraft('');
    setNoteDraft('');
    setNoteError(null);
  };

  const addNote = () => {
    const text = noteDraft.trim();
    if (!text) {
      setNoteError('Note text is required.');
      return;
    }
    const now = new Date().toISOString();
    examNotes.add({
      id: createId(),
      examId: notesScopeId,
      text,
      createdAt: now,
      updatedAt: now,
    });
    setNoteDraft('');
    setNoteError(null);
    toast({ message: 'Exam note added', tone: 'success' });
  };

  const startEditNote = (note: ExamNote) => {
    setEditingNoteId(note.id);
    setEditNoteDraft(note.text);
    setNoteError(null);
  };

  const saveNote = (note: ExamNote) => {
    const text = editNoteDraft.trim();
    if (!text) {
      setNoteError('Note text is required.');
      return;
    }
    examNotes.update(note.id, { text, updatedAt: new Date().toISOString() });
    setEditingNoteId(null);
    setEditNoteDraft('');
    setNoteError(null);
    toast({ message: 'Exam note updated', tone: 'success' });
  };

  const removeNote = (note: ExamNote) => {
    const removed = examNotes.remove(note.id);
    if (editingNoteId === note.id) {
      setEditingNoteId(null);
      setEditNoteDraft('');
    }
    if (!removed) return;
    toast({
      message: 'Exam note deleted',
      tone: 'danger',
      undoLabel: 'Undo',
      onUndo: () => examNotes.restore(removed.item, removed.index),
    });
  };

  const addExam = () => {
    if (!draft.subject.trim()) {
      setError('Exam subject is required.');
      return;
    }
    if (!isResolvableDayKey(draft.date)) {
      setError('Pick a valid exam date.');
      return;
    }
    if (!validTimes(draft)) return setError('End time must be after start time.');
    exams.add({
      id: createId(),
      subject: draft.subject.trim(),
      courseCode: draft.courseCode.trim(),
      semester: draft.semester.trim(),
      date: draft.date,
      startTime: draft.startTime,
      endTime: draft.endTime,
      room: draft.room.trim(),
      note: draft.note.trim(),
      validFrom: draft.date,
      validUntil: draft.date,
      completed: false,
    });
    setDraft(EMPTY_DRAFT);
    setError(null);
    setAdding(false);
  };

  const openEditExam = (exam: ExamTimetableEntry) => {
    setEditing(exam);
    setEditDraft({
      subject: exam.subject,
      courseCode: exam.courseCode ?? '',
      semester: exam.semester ?? '',
      date: exam.date,
      startTime: exam.startTime,
      endTime: exam.endTime,
      room: exam.room ?? '',
      note: exam.note ?? '',
    });
    setEditError(null);
  };

  const closeEditExam = () => {
    setEditing(null);
    setEditError(null);
  };

  const saveEdit = () => {
    if (!editing) return;
    if (!editDraft.subject.trim()) {
      setEditError('Exam subject is required.');
      return;
    }
    if (!isResolvableDayKey(editDraft.date)) {
      setEditError('Pick a valid exam date.');
      return;
    }
    if (!validTimes(editDraft)) return setEditError('End time must be after start time.');
    exams.update(editing.id, {
      startTime: editDraft.startTime,
      endTime: editDraft.endTime,
      room: editDraft.room.trim(),
      note: editDraft.note.trim(),
      ...(editing.validFrom === editing.date && editing.validUntil === editing.date
        ? { validFrom: editDraft.date, validUntil: editDraft.date }
        : {}),
      subject: editDraft.subject.trim(),
      courseCode: editDraft.courseCode.trim(),
      semester: editDraft.semester.trim(),
      date: editDraft.date,
    });
    closeEditExam();
  };

  const markPastCompleted = () => {
    const ids = exams.items
      .filter((exam) => sessionStatus(exam, now) === 'Past')
      .map((exam) => exam.id);
    for (const id of ids) exams.update(id, { completed: true });
    setConfirmMarkPast(false);
    if (ids.length > 0) {
      toast({
        message: `Marked ${ids.length} past exam${ids.length === 1 ? '' : 's'} completed`,
        tone: 'success',
      });
    }
  };

  const removeExam = (exam: ExamTimetableEntry) => {
    const removed = exams.remove(exam.id);
    if (selectedExamId === exam.id) selectExamForNotes(null);
    if (editing?.id === exam.id) closeEditExam();
    if (removed)
      toast({
        message: `Deleted "${removed.item.subject}"`,
        tone: 'danger',
        undoLabel: 'Undo',
        onUndo: () => exams.restore(removed.item, removed.index),
      });
  };

  return (
    <>
      <SearchTarget
        reveal={({ kind, id }) => {
          if (!noteDraft && !editingNoteId)
            selectExamForNotes(
              kind === 'exam' ? id : (examNotes.items.find((n) => n.id === id)?.examId ?? null),
            );
        }}
      />
      <SectionNav items={PLAN_NAV} active="/exams" />
      <Hero
        eyebrow="Exam schedule"
        title="Know Your Countdown"
        note={
          nextExam ? (
            <div className="note">
              <span className="ic exam-running-clock" aria-hidden="true">
                <RunningClock />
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
                <b>{running ? `In progress: ${running.subject}` : 'No upcoming exams'}</b>
                <span>
                  {running ? `Ends at ${running.endTime}` : 'Add an exam to start your countdown.'}
                </span>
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
            <ExamFields value={draft} change={setDraft} />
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
        <section className="gl m1 exam-next-card">
          <div className="ct">Next Exam In</div>
          <span className="pb exam-running-clock" aria-hidden="true">
            <RunningClock />
          </span>
          <div className="val">
            {nextExam
              ? nextExam.date === todayKey
                ? `${(toMinutes(nextExam.startTime) ?? 0) - now.getHours() * 60 - now.getMinutes()} min`
                : `${examCountdownDays(nextExam.date, todayKey)} ${examCountdownDays(nextExam.date, todayKey) === 1 ? 'day' : 'days'}`
              : '—'}
          </div>
          {nextExamDetail && (
            <div className="exam-next-detail" title={nextExamDetail}>
              {nextExamDetail}
            </div>
          )}
        </section>
        <section className="gl m2 exam-scheduled-card">
          <div className="ct">Scheduled exams</div>
          <div className="val">{scheduled.length}</div>
          <div className="exam-metric-sub">{pastUnconfirmedCount} past unconfirmed</div>
        </section>
        <section className="gl m4 exam-completed-card">
          <div className="ct">Completed exams</div>
          <div className="val">{realExams.filter((exam) => exam.completed).length}</div>
        </section>
      </div>

      <div className="cols a21">
        <Panel>
          <div className="th" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
            <b>All exams</b>
            <div
              className="exam-list-actions"
              style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}
            >
              {pastUnconfirmedCount > 0 && (
                <button type="button" className="pill d s" onClick={() => setConfirmMarkPast(true)}>
                  Mark past as completed
                </button>
              )}
              <button
                type="button"
                className="pill d s sr-only"
                aria-label="Sort by Date"
                onClick={() => setDescending((value) => !value)}
              >
                Date
              </button>
            </div>
          </div>
          {realExams.length > 0 ? (
            examGroups.map((group) => (
              <section
                className="exam-group"
                key={group.key}
                aria-label={`Semester ${group.label}`}
              >
                <div className="exam-group-head">
                  <div className="exam-group-title">
                    <span className="eb">Semester</span>
                    <h3 className="exam-group-heading">{group.label}</h3>
                  </div>
                  <span className="eb">
                    {group.exams.length} exam{group.exams.length === 1 ? '' : 's'}
                  </span>
                </div>
                {group.exams.map((exam) => (
                  <Fragment key={exam.id}>
                    <div
                      data-search-row={'exam:' + exam.id}
                      className={`rw exam-row${selectedExamId === exam.id ? 'selected' : ''}`}
                    >
                      <Icon name={exam.completed ? 'check' : 'file'} />
                      <span className="g1">
                        <button
                          type="button"
                          className="exam-subject-button"
                          aria-pressed={selectedExamId === exam.id}
                          title={`Show notes for ${exam.subject}`}
                          onClick={() =>
                            selectExamForNotes(selectedExamId === exam.id ? null : exam.id)
                          }
                        >
                          {exam.subject}
                        </button>
                        <small>
                          {format(parseISO(exam.date), 'EEE d MMM')} · {exam.startTime}–
                          {exam.endTime}
                          {exam.note ? ' · ' + exam.note : ''}
                          {exam.courseCode ? ` · ${exam.courseCode}` : ''}
                          {exam.room ? ` · ${exam.room}` : ''}
                        </small>
                      </span>
                      {exam.semester && exam.semester !== group.label && (
                        <Chip tone="lo">{exam.semester}</Chip>
                      )}
                      <Chip
                        tone={
                          exam.completed ? 'im' : sessionStatus(exam, now) === 'Past' ? 'lo' : 'am'
                        }
                      >
                        {sessionStatus(exam, now)}
                      </Chip>
                      <button
                        type="button"
                        className="pill d s"
                        aria-label={`Notes for ${exam.subject}`}
                        aria-pressed={selectedExamId === exam.id}
                        onClick={() =>
                          selectExamForNotes(selectedExamId === exam.id ? null : exam.id)
                        }
                      >
                        Notes
                      </button>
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
                        aria-expanded={editing?.id === exam.id}
                        onClick={() => openEditExam(exam)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="ib"
                        aria-label={`Delete ${exam.subject}`}
                        onClick={() => removeExam(exam)}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                    {editing?.id === exam.id && (
                      <aside className="dw exam-inline-editor" role="dialog" aria-label="Edit exam">
                        <div className="exam-edit-grid">
                          <label className="f" style={{ margin: 0 }}>
                            Subject
                            <input
                              ref={editSubjectRef}
                              aria-label="Subject"
                              value={editDraft.subject}
                              onChange={(event) => {
                                setEditDraft({ ...editDraft, subject: event.target.value });
                                if (editError) setEditError(null);
                              }}
                            />
                          </label>
                          <label className="f" style={{ margin: 0 }}>
                            Course code
                            <input
                              aria-label="Course code"
                              value={editDraft.courseCode}
                              onChange={(event) => {
                                setEditDraft({ ...editDraft, courseCode: event.target.value });
                                if (editError) setEditError(null);
                              }}
                            />
                          </label>
                          <label className="f" style={{ margin: 0 }}>
                            Semester
                            <input
                              aria-label="Semester"
                              value={editDraft.semester}
                              onChange={(event) => {
                                setEditDraft({ ...editDraft, semester: event.target.value });
                                if (editError) setEditError(null);
                              }}
                            />
                          </label>
                          <label className="f" style={{ margin: 0 }}>
                            Exam date
                            <input
                              type="date"
                              aria-label="Exam date"
                              value={editDraft.date}
                              onChange={(event) => {
                                setEditDraft({ ...editDraft, date: event.target.value });
                                if (editError) setEditError(null);
                              }}
                            />
                          </label>
                          <ExamFields value={editDraft} change={setEditDraft} />
                        </div>
                        <div className="exam-inline-actions">
                          {editError && (
                            <span role="alert" className="exam-inline-error">
                              {editError}
                            </span>
                          )}
                          <Pill onClick={saveEdit}>Save changes</Pill>
                          <Pill dark onClick={closeEditExam}>
                            Cancel
                          </Pill>
                        </div>
                      </aside>
                    )}
                  </Fragment>
                ))}
              </section>
            ))
          ) : (
            <p className="text-subtle py-1 text-sm">No exams scheduled yet.</p>
          )}
        </Panel>

        <Panel>
          <div className="th" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>Exam notes</h3>
            {selectedExam && (
              <button
                type="button"
                className="pill d s"
                onClick={() => selectExamForNotes(null)}
                style={{ marginLeft: 'auto' }}
              >
                General notes
              </button>
            )}
          </div>
          <p className="eb" style={{ marginBottom: 10 }}>
            {selectedExam ? `Notes for ${selectedExam.subject}` : 'General exam notes'}
          </p>
          {scopedNotes.length > 0 ? (
            <ul
              className="exam-notes-list"
              aria-label="Exam notes list"
              style={{ listStyle: 'none', padding: 0, margin: 0 }}
            >
              {scopedNotes.map((note) => (
                <li className="exam-note" data-search-row={'examNote:' + note.id} key={note.id}>
                  {editingNoteId === note.id ? (
                    <div>
                      <textarea
                        aria-label="Edit exam note text"
                        rows={2}
                        value={editNoteDraft}
                        onChange={(event) => {
                          setEditNoteDraft(event.target.value);
                          if (noteError) setNoteError(null);
                        }}
                        style={{
                          display: 'block',
                          width: '100%',
                          borderRadius: 12,
                          background: 'var(--sd-sunken)',
                          border: '1px solid var(--sd-border-input)',
                          color: 'var(--sd-fg)',
                          padding: '8px 10px',
                        }}
                      />
                      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                        <Pill small onClick={() => saveNote(note)}>
                          Save note
                        </Pill>
                        <Pill
                          small
                          dark
                          onClick={() => {
                            setEditingNoteId(null);
                            setEditNoteDraft('');
                            setNoteError(null);
                          }}
                        >
                          Cancel
                        </Pill>
                      </div>
                    </div>
                  ) : (
                    <div className="exam-note-row">
                      <span className="g1" style={{ whiteSpace: 'pre-wrap' }}>
                        {note.text}
                      </span>
                      <Pill
                        dark
                        small
                        aria-label={`Edit note: ${note.text}`}
                        onClick={() => startEditNote(note)}
                      >
                        Edit note
                      </Pill>
                      <button
                        type="button"
                        className="ib"
                        aria-label={`Delete note: ${note.text}`}
                        onClick={() => removeNote(note)}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-subtle py-1 text-sm">No exam notes yet.</p>
          )}
          {noteError && (
            <p role="alert" style={{ marginTop: 8, color: 'var(--sd-danger)' }}>
              {noteError}
            </p>
          )}
          <div style={{ marginTop: 12 }}>
            <textarea
              aria-label="Exam note text"
              placeholder={
                selectedExam ? `Add a note for ${selectedExam.subject}` : 'Add a general exam note'
              }
              rows={2}
              value={noteDraft}
              onChange={(event) => {
                setNoteDraft(event.target.value);
                if (noteError) setNoteError(null);
              }}
              style={{
                display: 'block',
                width: '100%',
                borderRadius: 12,
                background: 'var(--sd-sunken)',
                border: '1px solid var(--sd-border-input)',
                color: 'var(--sd-fg)',
                padding: '10px 12px',
              }}
            />
            <Pill small onClick={addNote} style={{ marginTop: 8 }}>
              Add note
            </Pill>
          </div>
        </Panel>
      </div>

      <ConfirmDialog
        open={confirmMarkPast}
        title="Mark past exams as completed?"
        description={`Mark ${pastUnconfirmedCount} past unconfirmed exam${
          pastUnconfirmedCount === 1 ? '' : 's'
        } as completed?`}
        confirmLabel="Mark as completed"
        undoHint={false}
        onConfirm={markPastCompleted}
        onCancel={() => setConfirmMarkPast(false)}
      />

      <TemplateImportModal
        open={templateImportOpen}
        onClose={() => setTemplateImportOpen(false)}
        defaultKind="exam"
      />
    </>
  );
}
