import { format, parseISO } from 'date-fns';
import { useStore } from '../store/AppStore';
import { Chip, Panel, Progress, STUDY_NAV, SectionNav } from '../reference/Reference';

/** Displays only revision plans already persisted in this account's store. */
export function RevisionPage() {
  const { revisionPlans } = useStore();
  const plans = revisionPlans.items;
  const sessions = plans.flatMap((plan) => plan.sessions);
  const done = sessions.filter((session) => session.completed).length;
  const percent = sessions.length === 0 ? 0 : Math.round((done / sessions.length) * 100);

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
      </div>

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
    </>
  );
}
