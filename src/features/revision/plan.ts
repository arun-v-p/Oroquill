import { format, isResolvableDayKey, toMinutes } from '../../lib/dates';
import { createId } from '../../lib/id';
import type { RevisionPlan, RevisionSession } from '../../types';

export type SessionScheduleReason =
  | 'invalid-date'
  | 'past-date'
  | 'after-exam'
  | 'invalid-time'
  | 'invalid-duration'
  | 'past-time'
  | 'too-late';

export type SessionUpdateResult =
  | { ok: true; plan: RevisionPlan }
  | {
      ok: false;
      reason: 'missing-session' | SessionScheduleReason;
    };

export type PlanUpdateResult =
  | { ok: true; plan: RevisionPlan }
  | { ok: false; reason: 'invalid-title' | 'invalid-exam' | 'session-conflict' };

export type AddRevisionSessionResult =
  { ok: true; plan: RevisionPlan } | { ok: false; reason: SessionScheduleReason };

function isValidExamAt(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value);
  return Boolean(match && isResolvableDayKey(match[1]!) && toMinutes(match[2]!) != null);
}

function validateScheduledSlot(
  plan: RevisionPlan,
  scheduledDate: string,
  scheduledTime: string,
  duration: number,
  todayKey: string,
  currentTime: string,
): SessionScheduleReason | null {
  if (!isResolvableDayKey(scheduledDate)) return 'invalid-date';
  if (scheduledDate < todayKey) return 'past-date';
  if (scheduledDate >= plan.examAt.slice(0, 10)) return 'after-exam';
  if (toMinutes(scheduledTime) == null) return 'invalid-time';
  if (!Number.isInteger(duration) || duration < 5 || duration > 480) return 'invalid-duration';
  const startMinutes = toMinutes(scheduledTime)!;
  if (startMinutes + duration > 22 * 60) return 'too-late';
  if (scheduledDate === todayKey && startMinutes < (toMinutes(currentTime) ?? 0))
    return 'past-time';
  return null;
}

export function withUpdatedStatus(
  plan: RevisionPlan,
  sessions: RevisionSession[],
  now: string,
): RevisionPlan {
  const complete = sessions.length > 0 && sessions.every((session) => session.completed);
  return {
    ...plan,
    sessions,
    status: plan.status === 'archived' ? 'archived' : complete ? 'completed' : 'active',
    updatedAt: now,
  };
}

export function editRevisionSession(
  plan: RevisionPlan,
  sessionId: string,
  patch: Partial<Pick<RevisionSession, 'scheduledDate' | 'scheduledTime' | 'durationMinutes'>>,
  todayKey: string,
  now = new Date().toISOString(),
  currentTime = format(new Date(), 'HH:mm'),
): SessionUpdateResult {
  const current = plan.sessions.find((session) => session.id === sessionId);
  if (!current) return { ok: false, reason: 'missing-session' };
  const scheduledDate = patch.scheduledDate ?? current.scheduledDate;
  const scheduledTime = patch.scheduledTime ?? current.scheduledTime;
  const duration = patch.durationMinutes ?? current.durationMinutes;
  const invalid = validateScheduledSlot(
    plan,
    scheduledDate,
    scheduledTime,
    duration,
    todayKey,
    currentTime,
  );
  if (invalid) return { ok: false, reason: invalid };
  const sessions = plan.sessions.map((session) =>
    session.id === sessionId ? { ...session, ...patch, updatedAt: now } : session,
  );
  return { ok: true, plan: withUpdatedStatus(plan, sessions, now) };
}

/** Renames a plan and optionally moves its exam date/time, keeping its sessions. */
export function editRevisionPlan(
  plan: RevisionPlan,
  patch: Partial<Pick<RevisionPlan, 'title' | 'examAt'>>,
  now = new Date().toISOString(),
): PlanUpdateResult {
  const title = (patch.title ?? plan.title).trim();
  if (!title) return { ok: false, reason: 'invalid-title' };
  const examAt = patch.examAt ?? plan.examAt;
  if (!isValidExamAt(examAt)) return { ok: false, reason: 'invalid-exam' };
  if (examAt !== plan.examAt && plan.sessions.some((s) => s.scheduledDate >= examAt.slice(0, 10)))
    return { ok: false, reason: 'session-conflict' };
  return {
    ok: true,
    plan: { ...plan, title, examAt, updatedAt: now },
  };
}

/** Appends an additional scheduled session while enforcing plan timing rules. */
export function addRevisionSession(
  plan: RevisionPlan,
  input: {
    scheduledDate: string;
    scheduledTime: string;
    durationMinutes: number;
    subjectId?: string;
    materialIds?: string[];
    id?: string;
  },
  todayKey: string,
  now = new Date().toISOString(),
  currentTime = format(new Date(), 'HH:mm'),
): AddRevisionSessionResult {
  const invalid = validateScheduledSlot(
    plan,
    input.scheduledDate,
    input.scheduledTime,
    input.durationMinutes,
    todayKey,
    currentTime,
  );
  if (invalid) return { ok: false, reason: invalid };
  const session: RevisionSession = {
    id: input.id ?? createId(),
    subjectId: input.subjectId ?? '',
    materialIds: input.materialIds ?? [],
    scheduledDate: input.scheduledDate,
    scheduledTime: input.scheduledTime,
    durationMinutes: input.durationMinutes,
    completed: false,
    createdAt: now,
    updatedAt: now,
  };
  return { ok: true, plan: withUpdatedStatus(plan, [...plan.sessions, session], now) };
}

export function completeRevisionSession(
  plan: RevisionPlan,
  sessionId: string,
  completed: boolean,
  now = new Date().toISOString(),
): RevisionPlan {
  const sessions = plan.sessions.map((session) =>
    session.id === sessionId
      ? {
          ...session,
          completed,
          ...(completed ? { completedAt: now } : { completedAt: undefined }),
          updatedAt: now,
        }
      : session,
  );
  return withUpdatedStatus(plan, sessions, now);
}

export function removeRevisionSession(
  plan: RevisionPlan,
  sessionId: string,
  now = new Date().toISOString(),
): RevisionPlan {
  return withUpdatedStatus(
    plan,
    plan.sessions.filter((session) => session.id !== sessionId),
    now,
  );
}

export interface RevisionSessionSlot {
  scheduledDate: string;
  scheduledTime: string;
  durationMinutes: number;
}

export interface RevisionSessionRef extends RevisionSessionSlot {
  planId: string;
  planTitle: string;
  sessionId: string;
  startTime: string;
  endTime: string;
}

export interface RevisionOverlapPair {
  a: RevisionSessionRef;
  b: RevisionSessionRef;
}

export interface RevisionConflictCandidate extends RevisionSessionSlot {
  excludePlanId?: string;
  excludeSessionId?: string;
}

function formatSessionMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Half-open `[start, start + minutes)` overlap on the same local day. */
export function revisionSessionsOverlap(a: RevisionSessionSlot, b: RevisionSessionSlot): boolean {
  if (!a.scheduledDate || a.scheduledDate !== b.scheduledDate) return false;
  if (
    !Number.isFinite(a.durationMinutes) ||
    !Number.isFinite(b.durationMinutes) ||
    a.durationMinutes <= 0 ||
    b.durationMinutes <= 0
  ) {
    return false;
  }
  const aStart = toMinutes(a.scheduledTime);
  const bStart = toMinutes(b.scheduledTime);
  if (aStart == null || bStart == null) return false;
  const aEnd = aStart + a.durationMinutes;
  const bEnd = bStart + b.durationMinutes;
  return aStart < bEnd && bStart < aEnd;
}

function sessionRef(plan: RevisionPlan, session: RevisionSession): RevisionSessionRef {
  const start = toMinutes(session.scheduledTime);
  const startMinutes = start ?? 0;
  return {
    planId: plan.id,
    planTitle: plan.title,
    sessionId: session.id,
    scheduledDate: session.scheduledDate,
    scheduledTime: session.scheduledTime,
    durationMinutes: session.durationMinutes,
    startTime: start == null ? session.scheduledTime : formatSessionMinutes(startMinutes),
    endTime: formatSessionMinutes(startMinutes + session.durationMinutes),
  };
}

/** Identifies a session within its plan; ids alone may not be globally unique. */
export function revisionSessionOverlapKey(planId: string, sessionId: string): string {
  return `${planId}\u0000${sessionId}`;
}

/**
 * Finds every pair of overlapping uncompleted sessions in active plans, both
 * within one plan and across different plans.
 */
export function findRevisionOverlaps(plans: readonly RevisionPlan[]): RevisionOverlapPair[] {
  const refs: Array<{ plan: RevisionPlan; session: RevisionSession; ref: RevisionSessionRef }> = [];
  for (const plan of plans) {
    if (plan.status !== 'active') continue;
    for (const session of plan.sessions) {
      if (session.completed) continue;
      refs.push({ plan, session, ref: sessionRef(plan, session) });
    }
  }
  const pairs: RevisionOverlapPair[] = [];
  for (let i = 0; i < refs.length; i += 1) {
    for (let j = i + 1; j < refs.length; j += 1) {
      const first = refs[i]!;
      const second = refs[j]!;
      if (revisionSessionsOverlap(first.session, second.session)) {
        pairs.push({ a: first.ref, b: second.ref });
      }
    }
  }
  return pairs;
}

/**
 * Returns uncompleted active-plan sessions that overlap a candidate slot. Pass
 * the edited plan/session ids when rescheduling so the candidate does not
 * conflict with itself.
 */
export function findRevisionSessionConflicts(
  plans: readonly RevisionPlan[],
  candidate: RevisionConflictCandidate,
): RevisionSessionRef[] {
  const conflicts: RevisionSessionRef[] = [];
  for (const plan of plans) {
    if (plan.status !== 'active') continue;
    for (const session of plan.sessions) {
      if (session.completed) continue;
      if (plan.id === candidate.excludePlanId && session.id === candidate.excludeSessionId) {
        continue;
      }
      if (revisionSessionsOverlap(candidate, session)) {
        conflicts.push(sessionRef(plan, session));
      }
    }
  }
  return conflicts;
}
