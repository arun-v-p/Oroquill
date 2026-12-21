import { Link, useInRouterContext } from 'react-router-dom';
import { ArrowUpRight, Check, FlagTriangleRight, Trash2 } from 'lucide-react';
import '../features/planning/planning.css';
import '../features/revision/revision.css';
import { SearchTarget } from '../components/SearchPalette';
import { format, parseISO } from 'date-fns';
import { useMemo, useState } from 'react';
import { InlineDialog, ConfirmDialog } from '../components/ui/Modal';
import { useStore } from '../store/AppStore';
import { createId } from '../lib/id';
import { inspectMetadata } from '../store/materials';
import { getActiveStorageProfile } from '../lib/safeStorage';
import { isValidRevisionPlan } from '../store/validators';
import { generateReviewSchedule } from '../features/revision/schedule';
import { dayKey } from '../lib/dates';
import {
  withUpdatedStatus,
  addRevisionSession,
  completeRevisionSession,
  editRevisionPlan,
  editRevisionSession,
  findRevisionOverlaps,
  findRevisionSessionConflicts,
  removeRevisionSession,
  revisionSessionOverlapKey,
  type RevisionSessionRef,
} from '../features/revision/plan';
import { RevisionDateTimePicker } from '../features/revision/RevisionDateTimePicker';
import { Add, Pill, STUDY_NAV, SectionNav } from '../reference/Reference';
import type { RevisionPlan, RevisionSession } from '../types';

function overlapWarningText(conflict: RevisionSessionRef): string {
  return `Overlaps with '${conflict.planTitle}' (${conflict.startTime}–${conflict.endTime})`;
}

function OverlapWarnings({ conflicts }: { conflicts: RevisionSessionRef[] }) {
  if (conflicts.length === 0) return null;
  return (
    <div className="revision-overlap-warnings" role="status">
      {conflicts.map((conflict) => (
        <p className="revision-overlap-warning" key={`${conflict.planId}:${conflict.sessionId}`}>
          {overlapWarningText(conflict)}
        </p>
      ))}
    </div>
  );
}

/** Displays only revision plans already persisted in this account's store. */
export function RevisionPage() {
  const { revisionPlans, toast } = useStore();
  const [adding, setAdding] = useState(false);
  const routed = useInRouterContext();
  const { subjects, files } = useMemo(() => {
    const meta = inspectMetadata(getActiveStorageProfile());
    return meta.status === 'verified' ? meta.data : { subjects: [], files: [] };
  }, []);
  const materials = (ids: string[], subjectId?: string) => {
    const subject = subjects.find((item) => item.id === subjectId);
    const targets = [
      ...(subject ? [{ kind: 'subject', id: subject.id, name: subject.name }] : []),
      ...Array.from(new Set(ids)).map((id) => ({
        kind: 'file',
        id,
        name: files.find((file) => file.id === id)?.name,
      })),
    ];
    if (!targets.length) return null;
    return (
      <div className="revision-links">
        {targets.map(({ kind, id, name }) =>
          name && routed ? (
            <Link key={kind + id} to="/materials" state={{ searchTarget: { kind, id } }}>
              {name}
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          ) : (
            <span key={kind + id}>{name ?? 'Material unavailable'}</span>
          ),
        )}
      </div>
    );
  };
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [examAt, setExamAt] = useState('');
  const [sessionDate, setSessionDate] = useState(dayKey(new Date()));
  const [sessionTime, setSessionTime] = useState('10:00');
  const [duration, setDuration] = useState('45');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ plan: RevisionPlan; session: RevisionSession } | null>(
    null,
  );
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [rescheduleMinutes, setRescheduleMinutes] = useState('');
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [editPlanTitle, setEditPlanTitle] = useState('');
  const [editPlanExamAt, setEditPlanExamAt] = useState('');
  const [planEditError, setPlanEditError] = useState<string | null>(null);
  const [deletePlanId, setDeletePlanId] = useState<string | null>(null);
  const [addSessionPlanId, setAddSessionPlanId] = useState<string | null>(null);
  const [newSessionDate, setNewSessionDate] = useState('');
  const [newSessionTime, setNewSessionTime] = useState('10:00');
  const [newSessionMinutes, setNewSessionMinutes] = useState('45');
  const [addSessionError, setAddSessionError] = useState<string | null>(null);
  const plans = useMemo(
    () => [...revisionPlans.items].sort((a, b) => a.examAt.localeCompare(b.examAt)),
    [revisionPlans.items],
  );
  const sessions = plans.flatMap((plan) => plan.sessions);
  const done = sessions.filter((session) => session.completed).length;
  const deletePlanTarget = deletePlanId
    ? (plans.find((plan) => plan.id === deletePlanId) ?? null)
    : null;
  const overlappingSessionKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const pair of findRevisionOverlaps(plans)) {
      keys.add(revisionSessionOverlapKey(pair.a.planId, pair.a.sessionId));
      keys.add(revisionSessionOverlapKey(pair.b.planId, pair.b.sessionId));
    }
    return keys;
  }, [plans]);
  const addSessionConflicts = addSessionPlanId
    ? findRevisionSessionConflicts(plans, {
        scheduledDate: newSessionDate,
        scheduledTime: newSessionTime,
        durationMinutes: Number(newSessionMinutes),
      })
    : [];
  const rescheduleConflicts = editing
    ? findRevisionSessionConflicts(plans, {
        scheduledDate: rescheduleDate,
        scheduledTime: rescheduleTime,
        durationMinutes: Number(rescheduleMinutes),
        excludePlanId: editing.plan.id,
        excludeSessionId: editing.session.id,
      })
    : [];

  const addPlan = () => {
    const minutes = Number(duration);
    if (!title.trim()) return setError('Plan title is required.');
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480)
      return setError('Session duration must be 5-480 minutes.');
    const now = new Date().toISOString();
    let plan: RevisionPlan = {
      id: createId(),
      title: title.trim(),
      examAt,
      subjectIds: selected,
      materialIds: [],
      targetSessionMinutes: minutes,
      sessions: [],
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    if (!isValidRevisionPlan(plan)) return setError('Pick a valid exam date and time.');
    const today = new Date(now);
    let slots = [{ subjectId: '', scheduledDate: sessionDate, scheduledTime: sessionTime }];
    if (selected.length) {
      const current = inspectMetadata(getActiveStorageProfile());
      if (
        current.status !== 'verified' ||
        !selected.every((id) => current.data.subjects.some((s) => s.id === id))
      )
        return setError('A selected subject is no longer available.');
      const result = generateReviewSchedule(selected, examAt, today, minutes, sessionTime);
      if (!result.ok)
        return setError(
          result.reason === 'insufficient-days'
            ? 'Choose fewer subjects or a later exam. Each subject needs a separate study day.'
            : 'Could not schedule: ' + result.reason.replace(/-/g, ' ') + '.',
        );
      slots = result.sessions;
    }
    for (const slot of slots) {
      const result = addRevisionSession(
        plan,
        { ...slot, durationMinutes: minutes },
        dayKey(today),
        now,
        format(today, 'HH:mm'),
      );
      if (!result.ok)
        return setError('Could not schedule: ' + result.reason.replace(/-/g, ' ') + '.');
      plan = result.plan;
    }
    revisionPlans.add(plan);
    setSelected([]);
    setTitle('');
    setExamAt('');
    setError(null);
    setAdding(false);
    toast({ message: 'Revision plan created', tone: 'success' });
  };

  const openReschedule = (plan: RevisionPlan, session: RevisionSession) => {
    setEditing({ plan, session });
    setRescheduleDate(session.scheduledDate);
    setRescheduleTime(session.scheduledTime);
    setRescheduleMinutes(String(session.durationMinutes));
    setError(null);
  };

  const updateSession = () => {
    if (!editing) return;
    const currentPlan = plans.find((plan) => plan.id === editing.plan.id);
    if (!currentPlan) return setError('This revision plan no longer exists.');
    const result = editRevisionSession(
      currentPlan,
      editing.session.id,
      {
        scheduledDate: rescheduleDate,
        scheduledTime: rescheduleTime,
        durationMinutes: Number(rescheduleMinutes),
      },
      dayKey(new Date()),
    );
    if (!result.ok) return setError(`Could not reschedule: ${result.reason.replace(/-/g, ' ')}.`);
    revisionPlans.update(currentPlan.id, result.plan);
    setEditing(null);
    setError(null);
    toast({ message: 'Revision session updated', tone: 'success' });
  };

  const openEditPlan = (plan: RevisionPlan) => {
    setEditingPlanId(plan.id);
    setEditPlanTitle(plan.title);
    setEditPlanExamAt(plan.examAt);
    setPlanEditError(null);
  };

  const savePlanEdit = () => {
    if (!editingPlanId) return;
    const currentPlan = plans.find((plan) => plan.id === editingPlanId);
    if (!currentPlan) {
      setPlanEditError('This revision plan no longer exists.');
      return;
    }
    const result = editRevisionPlan(currentPlan, {
      title: editPlanTitle,
      examAt: editPlanExamAt,
    });
    if (!result.ok) {
      setPlanEditError(
        result.reason === 'invalid-title'
          ? 'Plan title is required.'
          : result.reason === 'session-conflict'
            ? 'Move sessions before the new exam date first.'
            : 'Pick a valid exam date and time.',
      );
      return;
    }
    revisionPlans.update(currentPlan.id, result.plan);
    setEditingPlanId(null);
    setPlanEditError(null);
    toast({ message: 'Revision plan updated', tone: 'success' });
  };

  const deletePlan = () => {
    if (!deletePlanTarget) return;
    const planId = deletePlanTarget.id;
    revisionPlans.remove(planId);
    if (editingPlanId === planId) {
      setEditingPlanId(null);
      setPlanEditError(null);
    }
    if (addSessionPlanId === planId) {
      setAddSessionPlanId(null);
      setAddSessionError(null);
    }
    if (editing?.plan.id === planId) {
      setEditing(null);
      setError(null);
    }
    setDeletePlanId(null);
    toast({ message: 'Revision plan deleted', tone: 'danger' });
  };

  const openAddSession = (plan: RevisionPlan) => {
    setAddSessionPlanId(plan.id);
    setNewSessionDate(dayKey(new Date()));
    setNewSessionTime('10:00');
    setNewSessionMinutes(
      String(
        plan.targetSessionMinutes >= 5 && plan.targetSessionMinutes <= 480
          ? plan.targetSessionMinutes
          : 45,
      ),
    );
    setAddSessionError(null);
  };

  const saveNewSession = (plan: RevisionPlan) => {
    const currentPlan = plans.find((candidate) => candidate.id === plan.id);
    if (!currentPlan) return setAddSessionError('This revision plan no longer exists.');
    const result = addRevisionSession(
      currentPlan,
      {
        scheduledDate: newSessionDate,
        scheduledTime: newSessionTime,
        durationMinutes: Number(newSessionMinutes),
      },
      dayKey(new Date()),
    );
    if (!result.ok) {
      setAddSessionError(`Could not add session: ${result.reason.replace(/-/g, ' ')}.`);
      return;
    }
    revisionPlans.update(currentPlan.id, result.plan);
    setAddSessionPlanId(null);
    setAddSessionError(null);
    toast({ message: 'Revision session added', tone: 'success' });
  };

  return (
    <div className="plan-sheet revision-sheet">
      <SearchTarget />
      <SectionNav items={STUDY_NAV} active="/revision" />
      <div className="plan-heading">
        <div>
          <div className="eb">
            {plans.length} plan{plans.length === 1 ? '' : 's'} · {done} of {sessions.length}{' '}
            sessions complete
          </div>
          <h1>Revision</h1>
        </div>
        <span className="sp" />
        <Add label="Plan" onClick={() => setAdding((open) => !open)} />
      </div>

      {adding && (
        <div className="dw" style={{ marginTop: 0 }}>
          <label className="f">
            Plan title
            <input
              aria-label="Revision plan title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <div className="cols a11">
            <label className="f">
              Exam at
              <input
                aria-label="Revision exam at"
                type="datetime-local"
                value={examAt}
                onChange={(event) => setExamAt(event.target.value)}
              />
            </label>
            {!selected.length && (
              <label className="f">
                First session date
                <input
                  aria-label="Revision session date"
                  type="date"
                  value={sessionDate}
                  onChange={(event) => setSessionDate(event.target.value)}
                />
              </label>
            )}
          </div>
          <div className="cols a11">
            <label className="f">
              {selected.length ? 'Preferred start time' : 'First session time'}
              <input
                aria-label="Revision session time"
                type="time"
                value={sessionTime}
                onChange={(event) => setSessionTime(event.target.value)}
              />
            </label>
            <label className="f">
              Minutes
              <input
                aria-label="Revision session minutes"
                type="number"
                min="5"
                max="480"
                value={duration}
                onChange={(event) => setDuration(event.target.value)}
              />
            </label>
            {!selected.length && (
              <RevisionDateTimePicker
                labelPrefix="Revision session"
                date={sessionDate}
                time={sessionTime}
                onChange={({ date, time }) => {
                  setSessionDate(date);
                  setSessionTime(time);
                }}
              />
            )}
          </div>
          {subjects.length > 0 && (
            <fieldset>
              <legend>Automatic schedule (optional)</legend>
              <p>Choose one subject per study day, or leave all unchecked for manual scheduling.</p>
              {subjects.map((s) => (
                <label className="rw c" key={s.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(s.id)}
                    onChange={() =>
                      setSelected((ids) =>
                        ids.includes(s.id) ? ids.filter((id) => id !== s.id) : [...ids, s.id],
                      )
                    }
                  />
                  {s.name}
                </label>
              ))}
            </fieldset>
          )}
          {error && (
            <p role="alert" style={{ color: 'var(--sd-danger)' }}>
              {error}
            </p>
          )}
          <Pill onClick={addPlan}>Create plan</Pill>
        </div>
      )}

      {plans.length === 0 ? (
        !adding && (
          <div className="revision-empty">
            <FlagTriangleRight aria-hidden="true" size={36} strokeWidth={1.4} />
            <h2>No revision plans yet.</h2>
            <p>
              Start with an exam date. Choose subjects to schedule study days, or place your first
              session yourself.
            </p>
            <Pill onClick={() => setAdding(true)}>Create a plan</Pill>
          </div>
        )
      ) : (
        <div className="revision-paths">
          {plans.map((plan) => (
            <section data-search-row={'plan:' + plan.id} key={plan.id} aria-label={plan.title}>
              <header className="revision-title">
                <div className="measure-label">
                  {plan.status} · {plan.sessions.filter((session) => session.completed).length} /{' '}
                  {plan.sessions.length} complete
                </div>
                <h2>{plan.title}</h2>
                {materials(plan.materialIds)}
                <Pill dark small onClick={() => openEditPlan(plan)}>
                  Edit
                </Pill>
              </header>
              <div className="revision-branches">
                {editingPlanId === plan.id && (
                  <InlineDialog
                    className="dw"
                    onDismiss={() => {
                      setEditingPlanId(null);
                      setPlanEditError(null);
                    }}
                    aria-label={`Edit plan ${plan.title}`}
                    style={{ marginTop: 8 }}
                  >
                    <label className="f">
                      Plan title
                      <input
                        aria-label="Edit plan title"
                        value={editPlanTitle}
                        onChange={(event) => {
                          setEditPlanTitle(event.target.value);
                          if (planEditError) setPlanEditError(null);
                        }}
                      />
                    </label>
                    <label className="f">
                      Exam at
                      <input
                        aria-label="Edit exam date and time"
                        type="datetime-local"
                        value={editPlanExamAt}
                        onChange={(event) => {
                          setEditPlanExamAt(event.target.value);
                          if (planEditError) setPlanEditError(null);
                        }}
                      />
                    </label>
                    {planEditError && (
                      <p role="alert" style={{ color: 'var(--sd-danger)' }}>
                        {planEditError}
                      </p>
                    )}
                    <p
                      style={{
                        marginTop: 12,
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <Pill onClick={savePlanEdit}>Save plan</Pill>
                      <Pill
                        dark
                        onClick={() => {
                          setEditingPlanId(null);
                          setPlanEditError(null);
                        }}
                      >
                        Cancel
                      </Pill>
                      <Pill
                        dark
                        className="revision-delete-plan"
                        onClick={() => setDeletePlanId(plan.id)}
                      >
                        Delete plan
                      </Pill>
                    </p>
                  </InlineDialog>
                )}
                {plan.sessions.length === 0 ? (
                  <p className="text-subtle py-1 text-sm">No sessions in this plan.</p>
                ) : (
                  [...plan.sessions]
                    .sort((a, b) =>
                      (a.scheduledDate + a.scheduledTime).localeCompare(
                        b.scheduledDate + b.scheduledTime,
                      ),
                    )
                    .map((session) => (
                      <div
                        className="rw revision-session"
                        data-complete={session.completed}
                        data-search-row={'session:' + JSON.stringify([plan.id, session.id])}
                        key={session.id}
                      >
                        <span className="revision-node" aria-hidden="true">
                          {session.completed && <Check size={13} strokeWidth={3} />}
                        </span>
                        <div className="revision-date">
                          {format(parseISO(`${session.scheduledDate}T12:00:00`), 'EEE d MMM')}
                          <small>
                            {session.scheduledTime} · {session.durationMinutes}m
                          </small>
                        </div>
                        <div className="revision-state">
                          {materials(session.materialIds, session.subjectId)}
                          {overlappingSessionKeys.has(
                            revisionSessionOverlapKey(plan.id, session.id),
                          ) && <strong>Overlap </strong>}
                          <span>{session.completed ? 'Completed' : 'Scheduled'}</span>
                        </div>
                        <div className="revision-actions">
                          <Pill
                            dark
                            small
                            onClick={() =>
                              revisionPlans.update(
                                plan.id,
                                completeRevisionSession(plan, session.id, !session.completed),
                              )
                            }
                          >
                            {session.completed ? 'Undo' : 'Complete'}
                          </Pill>
                          <Pill dark small onClick={() => openReschedule(plan, session)}>
                            Reschedule
                          </Pill>
                          <button
                            type="button"
                            className="ib"
                            aria-label={`Delete ${plan.title} session`}
                            onClick={() => {
                              const index = plan.sessions.indexOf(session);
                              revisionPlans.update(
                                plan.id,
                                removeRevisionSession(plan, session.id),
                              );
                              toast({
                                message: 'Revision session deleted',
                                tone: 'danger',
                                undoLabel: 'Undo',
                                onUndo: () => {
                                  const stamp = new Date().toISOString();
                                  revisionPlans.setItems((items) =>
                                    items.map((current) => {
                                      if (
                                        current.id !== plan.id ||
                                        current.sessions.some((s) => s.id === session.id) ||
                                        session.scheduledDate >= current.examAt.slice(0, 10)
                                      )
                                        return current;
                                      const restored = [...current.sessions];
                                      restored.splice(index, 0, session);
                                      return withUpdatedStatus(current, restored, stamp);
                                    }),
                                  );
                                },
                              });
                            }}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))
                )}

                {addSessionPlanId === plan.id ? (
                  <div
                    className="dw"
                    role="group"
                    aria-label={`Add session to ${plan.title}`}
                    style={{ marginTop: 10 }}
                  >
                    <div className="rdt-form-row">
                      <label className="f">
                        Session date
                        <input
                          aria-label="New session date"
                          type="date"
                          value={newSessionDate}
                          onChange={(event) => {
                            setNewSessionDate(event.target.value);
                            if (addSessionError) setAddSessionError(null);
                          }}
                        />
                      </label>
                      <label className="f">
                        Session time
                        <input
                          aria-label="New session time"
                          type="time"
                          value={newSessionTime}
                          onChange={(event) => {
                            setNewSessionTime(event.target.value);
                            if (addSessionError) setAddSessionError(null);
                          }}
                        />
                      </label>
                      <label className="f">
                        Minutes
                        <input
                          aria-label="New session minutes"
                          type="number"
                          min="5"
                          max="480"
                          value={newSessionMinutes}
                          onChange={(event) => {
                            setNewSessionMinutes(event.target.value);
                            if (addSessionError) setAddSessionError(null);
                          }}
                        />
                      </label>
                      <RevisionDateTimePicker
                        labelPrefix="New session"
                        date={newSessionDate}
                        time={newSessionTime}
                        onChange={({ date, time }) => {
                          setNewSessionDate(date);
                          setNewSessionTime(time);
                          if (addSessionError) setAddSessionError(null);
                        }}
                      />
                    </div>
                    <OverlapWarnings conflicts={addSessionConflicts} />
                    {addSessionError && (
                      <p role="alert" style={{ color: 'var(--sd-danger)' }}>
                        {addSessionError}
                      </p>
                    )}
                    <p style={{ marginTop: 12 }}>
                      <Pill onClick={() => saveNewSession(plan)}>Save session</Pill>{' '}
                      <Pill
                        dark
                        onClick={() => {
                          setAddSessionPlanId(null);
                          setAddSessionError(null);
                        }}
                      >
                        Cancel
                      </Pill>
                    </p>
                  </div>
                ) : (
                  <p style={{ marginTop: 8 }}>
                    <Pill dark small onClick={() => openAddSession(plan)}>
                      + Add session
                    </Pill>
                  </p>
                )}
                <div className="revision-finish">
                  <FlagTriangleRight aria-hidden="true" size={22} />
                  Exam {format(parseISO(plan.examAt), 'd MMM, HH:mm')} ·{' '}
                  {format(parseISO(plan.examAt), 'yyyy')}
                </div>
              </div>
            </section>
          ))}
        </div>
      )}
      {editing && (
        <InlineDialog
          className="dw"
          onDismiss={() => {
            setEditing(null);
            setError(null);
          }}
          aria-label="Reschedule revision session"
          style={{ marginTop: 16 }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 12,
            }}
          >
            <label className="f" style={{ margin: 0 }}>
              Date
              <input
                aria-label="Reschedule date"
                type="date"
                value={rescheduleDate}
                onChange={(event) => setRescheduleDate(event.target.value)}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Time
              <input
                aria-label="Reschedule time"
                type="time"
                value={rescheduleTime}
                onChange={(event) => setRescheduleTime(event.target.value)}
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              Minutes
              <input
                aria-label="Reschedule minutes"
                type="number"
                min="5"
                max="480"
                value={rescheduleMinutes}
                onChange={(event) => setRescheduleMinutes(event.target.value)}
              />
            </label>
          </div>
          <div style={{ marginTop: 10 }}>
            <RevisionDateTimePicker
              labelPrefix="Reschedule"
              date={rescheduleDate}
              time={rescheduleTime}
              onChange={({ date, time }) => {
                setRescheduleDate(date);
                setRescheduleTime(time);
                if (error) setError(null);
              }}
            />
          </div>
          <OverlapWarnings conflicts={rescheduleConflicts} />
          {error && (
            <p role="alert" style={{ color: 'var(--sd-danger)' }}>
              {error}
            </p>
          )}
          <Pill onClick={updateSession}>Save session</Pill>{' '}
          <Pill
            dark
            onClick={() => {
              setEditing(null);
              setError(null);
            }}
          >
            Cancel
          </Pill>
        </InlineDialog>
      )}
      <ConfirmDialog
        open={Boolean(deletePlanTarget)}
        title={
          deletePlanTarget
            ? `Delete plan '${deletePlanTarget.title}' and its sessions?`
            : 'Delete revision plan?'
        }
        description="This removes the plan and all of its sessions from this account's local data."
        confirmLabel="Delete plan"
        undoHint={false}
        onConfirm={deletePlan}
        onCancel={() => setDeletePlanId(null)}
      />
    </div>
  );
}
