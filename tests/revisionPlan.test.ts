import { describe, expect, it } from 'vitest';
import {
  addRevisionSession,
  completeRevisionSession,
  editRevisionPlan,
  editRevisionSession,
  findRevisionOverlaps,
  findRevisionSessionConflicts,
  removeRevisionSession,
  revisionSessionOverlapKey,
  revisionSessionsOverlap,
} from '../src/features/revision/plan';
import type { RevisionPlan, RevisionSession } from '../src/types';

const plan: RevisionPlan = {
  id: 'plan-1',
  title: 'Finals',
  examAt: '2026-10-10T09:00',
  subjectIds: ['math'],
  materialIds: [],
  targetSessionMinutes: 45,
  sessions: [
    {
      id: 'session-1',
      subjectId: 'math',
      materialIds: [],
      scheduledDate: '2026-10-01',
      scheduledTime: '09:00',
      durationMinutes: 45,
      completed: false,
      createdAt: '2026-09-30T00:00:00.000Z',
      updatedAt: '2026-09-30T00:00:00.000Z',
    },
  ],
  status: 'active',
  createdAt: '2026-09-30T00:00:00.000Z',
  updatedAt: '2026-09-30T00:00:00.000Z',
};

describe('revision plan sessions', () => {
  it('edits and reschedules a session without changing its identity', () => {
    const result = editRevisionSession(
      plan,
      'session-1',
      { scheduledDate: '2026-10-05', scheduledTime: '14:30', durationMinutes: 60 },
      '2026-10-01',
      '2026-10-01T08:00:00.000Z',
    );
    expect(result).toMatchObject({
      ok: true,
      plan: {
        sessions: [
          {
            id: 'session-1',
            scheduledDate: '2026-10-05',
            scheduledTime: '14:30',
            durationMinutes: 60,
          },
        ],
      },
    });
  });

  it('rejects rescheduling before today or on and after the exam date', () => {
    expect(
      editRevisionSession(plan, 'session-1', { scheduledDate: '2026-09-30' }, '2026-10-01'),
    ).toMatchObject({
      ok: false,
      reason: 'past-date',
    });
    expect(
      editRevisionSession(plan, 'session-1', { scheduledDate: '2026-10-10' }, '2026-10-01'),
    ).toMatchObject({
      ok: false,
      reason: 'after-exam',
    });
  });

  it('rejects same-day times in the past and sessions that end after 22:00', () => {
    expect(
      editRevisionSession(
        plan,
        'session-1',
        { scheduledDate: '2026-10-01', scheduledTime: '11:30' },
        '2026-10-01',
        '2026-10-01T12:00:00.000Z',
        '12:00',
      ),
    ).toMatchObject({ ok: false, reason: 'past-time' });
    expect(
      editRevisionSession(
        plan,
        'session-1',
        { scheduledTime: '21:30', durationMinutes: 60 },
        '2026-10-01',
        '2026-10-01T12:00:00.000Z',
        '12:00',
      ),
    ).toMatchObject({ ok: false, reason: 'too-late' });
  });

  it('completes the plan when all sessions are done and reopens it when undone', () => {
    const completed = completeRevisionSession(plan, 'session-1', true, '2026-10-01T08:00:00.000Z');
    expect(completed.status).toBe('completed');
    expect(completed.sessions[0]?.completedAt).toBe('2026-10-01T08:00:00.000Z');
    expect(completeRevisionSession(completed, 'session-1', false).status).toBe('active');
  });

  it('removes a session and retains the plan as active', () => {
    const removed = removeRevisionSession(plan, 'session-1', '2026-10-01T08:00:00.000Z');
    expect(removed.sessions).toEqual([]);
    expect(removed.status).toBe('active');
  });

  it('edits plan title and exam time while keeping sessions and validates both', () => {
    const result = editRevisionPlan(
      plan,
      { title: '  Finals retake  ', examAt: '2026-10-12T14:30' },
      '2026-10-01T08:00:00.000Z',
    );
    expect(result).toMatchObject({
      ok: true,
      plan: {
        title: 'Finals retake',
        examAt: '2026-10-12T14:30',
        sessions: plan.sessions,
        updatedAt: '2026-10-01T08:00:00.000Z',
      },
    });
    expect(editRevisionPlan(plan, { title: '   ' })).toEqual({
      ok: false,
      reason: 'invalid-title',
    });
    expect(editRevisionPlan(plan, { examAt: '2026-10-12' })).toEqual({
      ok: false,
      reason: 'invalid-exam',
    });
  });

  it('adds multiple sessions on the same or different days and enforces schedule rules', () => {
    const sameDay = addRevisionSession(
      plan,
      {
        id: 'session-2',
        scheduledDate: '2026-10-01',
        scheduledTime: '13:00',
        durationMinutes: 60,
      },
      '2026-10-01',
      '2026-10-01T08:00:00.000Z',
      '08:00',
    );
    expect(sameDay).toMatchObject({ ok: true });
    if (sameDay.ok) {
      expect(sameDay.plan.sessions).toHaveLength(2);
      expect(sameDay.plan.sessions[1]).toMatchObject({
        id: 'session-2',
        scheduledDate: '2026-10-01',
        scheduledTime: '13:00',
        durationMinutes: 60,
        completed: false,
      });
    }
    const differentDay = addRevisionSession(
      plan,
      {
        id: 'session-3',
        scheduledDate: '2026-10-05',
        scheduledTime: '09:00',
        durationMinutes: 45,
      },
      '2026-10-01',
      '2026-10-01T08:00:00.000Z',
      '08:00',
    );
    expect(differentDay).toMatchObject({ ok: true });
    expect(
      addRevisionSession(
        plan,
        { scheduledDate: '2026-10-05', scheduledTime: '09:00', durationMinutes: 4 },
        '2026-10-01',
        '2026-10-01T08:00:00.000Z',
        '08:00',
      ),
    ).toEqual({ ok: false, reason: 'invalid-duration' });
    expect(
      addRevisionSession(
        plan,
        { scheduledDate: '2026-10-05', scheduledTime: '09:00', durationMinutes: 45 },
        '2026-10-06',
        '2026-10-06T08:00:00.000Z',
        '08:00',
      ),
    ).toEqual({ ok: false, reason: 'past-date' });
  });
});

function session(
  id: string,
  scheduledDate: string,
  scheduledTime: string,
  durationMinutes: number,
  completed = false,
): RevisionSession {
  return {
    id,
    subjectId: '',
    materialIds: [],
    scheduledDate,
    scheduledTime,
    durationMinutes,
    completed,
    createdAt: '2026-09-30T00:00:00.000Z',
    updatedAt: '2026-09-30T00:00:00.000Z',
  };
}

function planWith(
  id: string,
  title: string,
  sessions: RevisionSession[],
  status: RevisionPlan['status'] = 'active',
): RevisionPlan {
  return {
    ...plan,
    id,
    title,
    sessions,
    status,
  };
}

describe('revision session overlap detection', () => {
  it('uses half-open [start, start + minutes) ranges on the same local day', () => {
    expect(
      revisionSessionsOverlap(
        { scheduledDate: '2030-01-01', scheduledTime: '10:00', durationMinutes: 45 },
        { scheduledDate: '2030-01-01', scheduledTime: '10:45', durationMinutes: 45 },
      ),
    ).toBe(false);
    expect(
      revisionSessionsOverlap(
        { scheduledDate: '2030-01-01', scheduledTime: '10:45', durationMinutes: 45 },
        { scheduledDate: '2030-01-01', scheduledTime: '10:00', durationMinutes: 45 },
      ),
    ).toBe(false);
    expect(
      revisionSessionsOverlap(
        { scheduledDate: '2030-01-01', scheduledTime: '10:00', durationMinutes: 45 },
        { scheduledDate: '2030-01-01', scheduledTime: '10:44', durationMinutes: 15 },
      ),
    ).toBe(true);
    expect(
      revisionSessionsOverlap(
        { scheduledDate: '2030-01-01', scheduledTime: '10:00', durationMinutes: 45 },
        { scheduledDate: '2030-01-02', scheduledTime: '10:00', durationMinutes: 45 },
      ),
    ).toBe(false);
  });

  it('finds overlaps within a plan and across active plans, ignoring completed and archived sessions', () => {
    const plans = [
      planWith('plan-a', 'Plan A', [
        session('a1', '2030-01-01', '10:00', 45),
        session('a2', '2030-01-01', '10:30', 30),
        session('a3', '2030-01-01', '14:00', 45, true),
        session('a4', '2030-01-01', '14:15', 30),
      ]),
      planWith('plan-b', 'Plan B', [
        session('b1', '2030-01-01', '10:15', 30),
        session('b2', '2030-01-01', '14:00', 45),
      ]),
      planWith('plan-c', 'Archived', [session('c1', '2030-01-01', '10:00', 60)], 'archived'),
    ];
    const overlaps = findRevisionOverlaps(plans);
    const keys = new Set<string>();
    for (const pair of overlaps) {
      keys.add(revisionSessionOverlapKey(pair.a.planId, pair.a.sessionId));
      keys.add(revisionSessionOverlapKey(pair.b.planId, pair.b.sessionId));
    }
    expect(overlaps).toHaveLength(4);
    expect(keys).toEqual(
      new Set([
        revisionSessionOverlapKey('plan-a', 'a1'),
        revisionSessionOverlapKey('plan-a', 'a2'),
        revisionSessionOverlapKey('plan-b', 'b1'),
        revisionSessionOverlapKey('plan-a', 'a4'),
        revisionSessionOverlapKey('plan-b', 'b2'),
      ]),
    );
  });

  it('finds candidate conflicts with formatted ranges and excludes the rescheduled session itself', () => {
    const plans = [
      planWith('plan-a', 'Plan A', [session('a1', '2030-01-01', '10:00', 45)]),
      planWith('plan-b', 'Plan B', [session('b1', '2030-01-01', '10:15', 30)]),
    ];
    const conflicts = findRevisionSessionConflicts(plans, {
      scheduledDate: '2030-01-01',
      scheduledTime: '10:20',
      durationMinutes: 20,
      excludePlanId: 'plan-a',
      excludeSessionId: 'a1',
    });
    expect(conflicts).toEqual([
      {
        planId: 'plan-b',
        planTitle: 'Plan B',
        sessionId: 'b1',
        scheduledDate: '2030-01-01',
        scheduledTime: '10:15',
        durationMinutes: 30,
        startTime: '10:15',
        endTime: '10:45',
      },
    ]);
    expect(
      findRevisionSessionConflicts(plans, {
        scheduledDate: '2030-01-01',
        scheduledTime: '11:00',
        durationMinutes: 45,
      }),
    ).toEqual([]);
  });
});
