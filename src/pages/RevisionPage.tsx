import { format, parseISO } from 'date-fns';
import { useState } from 'react';
import { useStore } from '../store/AppStore';
import { createId } from '../lib/id';
import { dayKey, isResolvableDayKey } from '../lib/dates';
import {
  completeRevisionSession,
  editRevisionSession,
  removeRevisionSession,
} from '../features/revision/plan';
import { Add, Chip, Panel, Pill, Progress, STUDY_NAV, SectionNav } from '../reference/Reference';
import type { RevisionPlan, RevisionSession } from '../types';

/** Displays only revision plans already persisted in this account's store. */
export function RevisionPage() {
  const { revisionPlans, toast } = useStore();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [examAt, setExamAt] = useState('');
  const [sessionDate, setSessionDate] = useState(dayKey(new Date()));
  const [sessionTime, setSessionTime] = useState('10:00');
  const [duration, setDuration] = useState('45');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ plan: RevisionPlan; session: RevisionSession } | null>(
    null,
  );
  const plans = revisionPlans.items;
  const sessions = plans.flatMap((plan) => plan.sessions);
  const done = sessions.filter((session) => session.completed).length;
  const percent = sessions.length === 0 ? 0 : Math.round((done / sessions.length) * 100);
  const addPlan = () => {
    const minutes = Number(duration);
    if (!title.trim()) return setError('Plan title is required.');
    if (!examAt || !isResolvableDayKey(examAt.slice(0, 10)))
      return setError('Pick a valid exam date and time.');
    if (!isResolvableDayKey(sessionDate) || !/^\d{2}:\d{2}$/.test(sessionTime))
      return setError('Pick a valid session date and time.');
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480)
      return setError('Session duration must be 5–480 minutes.');
    const now = new Date().toISOString();
    const plan: RevisionPlan = {
      id: createId(),
      title: title.trim(),
      examAt,
      subjectIds: [],
      materialIds: [],
      targetSessionMinutes: minutes,
      sessions: [
        {
          id: createId(),
          subjectId: '',
          materialIds: [],
          scheduledDate: sessionDate,
          scheduledTime: sessionTime,
          durationMinutes: minutes,
          completed: false,
          createdAt: now,
          updatedAt: now,
        },
      ],
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    revisionPlans.add(plan);
    setTitle('');
    setExamAt('');
    setError(null);
    setAdding(false);
    toast({ message: 'Revision plan created', tone: 'success' });
  };
  const updateSession = (
    plan: RevisionPlan,
    session: RevisionSession,
    patch: Partial<Pick<RevisionSession, 'scheduledDate' | 'scheduledTime' | 'durationMinutes'>>,
  ) => {
    const result = editRevisionSession(plan, session.id, patch, dayKey(new Date()));
    if (!result.ok) return setError(`Could not reschedule: ${result.reason.replace('-', ' ')}.`);
    revisionPlans.update(plan.id, result.plan);
    setEditing(null);
    setError(null);
    toast({ message: 'Revision session updated', tone: 'success' });
  };

  return (
    <>
      <SectionNav items={STUDY_NAV} active="/revision" />
      <div className="wh">
        <div>
          <div className="eb">
            {plans.length} plan{plans.length === 1 ? '' : 's'} · {done} of {sessions.length}{' '}
            sessions complete
          </div>
          <h2 className="t">Revision</h2>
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
            <label className="f">
              First session date
              <input
                aria-label="Revision session date"
                type="date"
                value={sessionDate}
                onChange={(event) => setSessionDate(event.target.value)}
              />
            </label>
          </div>
          <div className="cols a11">
            <label className="f">
              First session time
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
          </div>
          {error && (
            <p role="alert" style={{ color: 'var(--sd-danger)' }}>
              {error}
            </p>
          )}
          <Pill onClick={addPlan}>Create plan</Pill>
        </div>
      )}

      {plans.length === 0 ? (
        <Panel style={{ marginTop: 0 }}>
          <p className="text-subtle py-1 text-sm">No revision plans yet.</p>
        </Panel>
      ) : (
        <div className="cols a21" style={{ marginTop: 0 }}>
          <Panel style={{ margin: 0 }}>
            {plans.map((plan) => (
              <section key={plan.id} aria-label={plan.title}>
                <h3>{plan.title}</h3>
                <p className="eb" style={{ marginTop: 4 }}>
                  Exam {format(parseISO(plan.examAt), 'd MMM, HH:mm')} · {plan.status}
                </p>
                {plan.sessions.length === 0 ? (
                  <p className="text-subtle py-1 text-sm">No sessions in this plan.</p>
                ) : (
                  plan.sessions.map((session) => (
                    <div className="rw c" key={session.id}>
                      <span className="g1">
                        {format(parseISO(`${session.scheduledDate}T12:00:00`), 'EEE d MMM')}
                        <small>
                          {session.scheduledTime} · {session.durationMinutes}m
                        </small>
                      </span>
                      <Chip tone={session.completed ? 'im' : 'am'}>
                        {session.completed ? 'Completed' : 'Scheduled'}
                      </Chip>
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
                      <Pill
                        dark
                        small
                        onClick={() => {
                          setEditing({ plan, session });
                          setError(null);
                        }}
                      >
                        Reschedule
                      </Pill>
                      <button
                        type="button"
                        className="ib"
                        aria-label={`Delete ${plan.title} session`}
                        onClick={() => {
                          const before = plan;
                          revisionPlans.update(plan.id, removeRevisionSession(plan, session.id));
                          toast({
                            message: 'Revision session deleted',
                            tone: 'danger',
                            undoLabel: 'Undo',
                            onUndo: () => revisionPlans.update(before.id, before),
                          });
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))
                )}
              </section>
            ))}
          </Panel>

          <Panel style={{ margin: 0 }}>
            <h3>Progress</h3>
            <Progress percent={percent} />
            <p className="eb" style={{ marginTop: 12 }}>
              {done} of {sessions.length} sessions complete
            </p>
          </Panel>
        </div>
      )}
      {editing && (
        <aside
          className="dw"
          role="dialog"
          aria-label="Reschedule revision session"
          style={{ marginTop: 16 }}
        >
          <label className="f">
            Date
            <input
              aria-label="Reschedule date"
              type="date"
              defaultValue={editing.session.scheduledDate}
              id="revision-reschedule-date"
            />
          </label>
          <label className="f">
            Time
            <input
              aria-label="Reschedule time"
              type="time"
              defaultValue={editing.session.scheduledTime}
              id="revision-reschedule-time"
            />
          </label>
          <label className="f">
            Minutes
            <input
              aria-label="Reschedule minutes"
              type="number"
              min="5"
              max="480"
              defaultValue={editing.session.durationMinutes}
              id="revision-reschedule-minutes"
            />
          </label>
          {error && (
            <p role="alert" style={{ color: 'var(--sd-danger)' }}>
              {error}
            </p>
          )}
          <Pill
            onClick={() =>
              updateSession(editing.plan, editing.session, {
                scheduledDate: (
                  document.getElementById('revision-reschedule-date') as HTMLInputElement
                ).value,
                scheduledTime: (
                  document.getElementById('revision-reschedule-time') as HTMLInputElement
                ).value,
                durationMinutes: Number(
                  (document.getElementById('revision-reschedule-minutes') as HTMLInputElement)
                    .value,
                ),
              })
            }
          >
            Save session
          </Pill>{' '}
          <Pill dark onClick={() => setEditing(null)}>
            Cancel
          </Pill>
        </aside>
      )}
    </>
  );
}
