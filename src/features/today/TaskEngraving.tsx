import { format } from 'date-fns';

export function TaskEngraving({
  completed,
  total,
  date,
  isToday,
}: {
  completed: number;
  total: number;
  date: Date;
  isToday: boolean;
}) {
  const finished = total > 0 && completed === total;
  const percent = total ? Math.round((completed / total) * 100) : 0;
  // The exact counts remain readable even when the hatch marks become dense.
  const marks = Math.min(total, 60);
  return (
    <div className="engraving" data-progress={percent} aria-live="polite">
      <div className="ledger-heading">
        <h2>{isToday ? 'Your Daily Goals' : 'Goals for ' + format(date, 'd MMM')}</h2>
        {total > 0 && <strong>{percent}%</strong>}
      </div>
      {marks > 0 && (
        <div className="hatches" aria-hidden="true">
          {Array.from({ length: marks }, (_, i) => (
            <i key={i} data-cut={i < Math.round((completed / total) * marks)} />
          ))}
        </div>
      )}
      {finished && (
        <strong>{isToday ? 'All done for today' : 'All done for ' + format(date, 'd MMM')}</strong>
      )}
      <p>
        {total === 0
          ? isToday
            ? 'Add a task to start your day.'
            : 'No tasks for this date.'
          : completed
            ? completed + ' of ' + total + ' tasks completed'
            : '0 of ' + total + ' tasks'}
      </p>
    </div>
  );
}
