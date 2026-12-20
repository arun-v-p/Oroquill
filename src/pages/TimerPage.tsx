import { useEffect, type CSSProperties } from 'react';
import { playChime, unlockAudio } from '../features/timer/usePomodoro';
import {
  TimerProvider,
  useTimer,
  MODE_LABEL,
  MODES,
  PRESETS,
} from '../features/timer/TimerProvider';
import { useStore } from '../store/AppStore';
import {
  Hero,
  Panel,
  Pill,
  Progress,
  STUDY_NAV,
  SectionHead,
  SectionNav,
  Segmented,
} from '../reference/Reference';

export function TimerPage() {
  const controller = useTimer();
  return controller ? (
    <TimerView controller={controller} />
  ) : (
    <TimerProvider>
      <TimerPage />
    </TimerProvider>
  );
}
function TimerView({ controller }: { controller: NonNullable<ReturnType<typeof useTimer>> }) {
  const { tasks } = useStore();
  const {
    begin,
    reset,
    timer,
    locked,
    valid,
    preset,
    setPreset,
    linkedId,
    setLinkedId,
    customFocus,
    setCustomFocus,
    customBreak,
    setCustomBreak,
  } = controller;
  const finished = timer.remaining === 0;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.code !== 'Space' ||
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !valid ||
        finished ||
        document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')
      )
        return;
      if (
        event.target instanceof Element &&
        event.target.closest('input,textarea,select,button,a,[contenteditable],[role="textbox"]')
      )
        return;
      event.preventDefault();
      void unlockAudio();
      if (timer.isRunning) timer.pause();
      else begin();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [timer, valid, finished, begin]);
  const minutes = String(timer.minutes).padStart(2, '0');
  const seconds = String(timer.seconds).padStart(2, '0');
  // Completed tasks are not selectable, but keep an actively linked task
  // visible if it is completed while the timer session is in progress.
  const linkedTasks = tasks.items.filter((task) => !task.completed || task.id === linkedId);
  const goalMinutes = 180;
  const goalPercent = Math.min(100, Math.round((timer.focusSecondsToday / 60 / goalMinutes) * 100));
  const goalHours = Math.floor(timer.focusSecondsToday / 3600);
  const goalMins = Math.floor((timer.focusSecondsToday % 3600) / 60);

  return (
    <>
      <SectionNav items={STUDY_NAV} active="/timer" />
      <Hero
        eyebrow="Deep work"
        title="Focus Timer"
        actions={
          <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <Segmented
              options={MODES}
              value={timer.mode}
              onChange={(mode) => timer.switchMode(mode)}
              label="Timer mode"
              labelFor={(mode) => MODE_LABEL[mode]}
            />
          </fieldset>
        }
      />

      <div className="cols a21" style={{ marginTop: 0 }}>
        <section
          className="gl m1 timer-stage"
          style={{
            minHeight: 540,
            textAlign: 'center',
            background: 'var(--timer-stage-bg)',
          }}
        >
          <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <div
              style={{
                display: 'flex',
                gap: 12,
                alignItems: 'flex-end',
                flexWrap: 'wrap',
                textAlign: 'left',
              }}
            >
              <label className="f g1" style={{ margin: 0 }}>
                Linked to
                <select value={linkedId} onChange={(event) => setLinkedId(event.target.value)}>
                  <option value="">None</option>
                  {linkedTasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.title}
                    </option>
                  ))}
                </select>
              </label>
              <Segmented
                options={PRESETS}
                value={preset}
                onChange={(next) => {
                  setPreset(next);
                }}
                label="Pomodoro preset"
              />
            </div>
            {preset === 'Custom' && (
              <div className="dr" style={{ marginTop: 12, justifyContent: 'center' }}>
                <label className="f" style={{ margin: 0 }}>
                  Focus minutes
                  <input
                    aria-label="Custom focus minutes"
                    type="number"
                    min="1"
                    max="480"
                    value={customFocus}
                    onChange={(event) => setCustomFocus(event.target.value)}
                  />
                </label>
                <label className="f" style={{ margin: 0 }}>
                  Break minutes
                  <input
                    aria-label="Custom break minutes"
                    type="number"
                    min="1"
                    max="480"
                    value={customBreak}
                    onChange={(event) => setCustomBreak(event.target.value)}
                  />
                </label>
              </div>
            )}
          </fieldset>
          {!valid && <p role="alert">Use whole minutes from 1 to 480.</p>}
          <div style={{ display: 'grid', placeItems: 'center', marginTop: 22 }}>
            <div
              className="ring"
              style={{ '--p': Math.round(timer.progress * 100) } as CSSProperties}
            >
              <b>
                {minutes}:{seconds}
              </b>
            </div>
          </div>
          <p style={{ color: 'var(--sd-muted)', margin: '14px 0' }}>
            Session{' '}
            {(Math.max(0, timer.sessionsToday - (finished || timer.mode !== 'focus' ? 1 : 0)) % 4) +
              1}{' '}
            of 4
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            {finished ? (
              <Pill onClick={() => timer.skip()}>Next: {MODE_LABEL[timer.nextMode()]}</Pill>
            ) : (
              <Pill
                disabled={!valid || timer.isRunning}
                onClick={() => {
                  void unlockAudio();
                  playChime('start');
                  begin();
                }}
              >
                {locked && !timer.isRunning ? 'Resume' : 'Start'}
              </Pill>
            )}
            <Pill disabled={!timer.isRunning} dark onClick={timer.pause}>
              Pause
            </Pill>
            <Pill dark onClick={reset}>
              Reset
            </Pill>
          </div>
          <p className="eb">Space to start / pause</p>
        </section>

        <div>
          <Panel style={{ marginTop: 0 }}>
            <SectionHead
              title="Daily goal"
              meta={`${goalHours}h ${goalMins}m of 3h`}
              style={{ marginBottom: 8 }}
            />
            <Progress percent={goalPercent} />
          </Panel>

          <Panel>
            <h3>Focus today</h3>
            {timer.focusSecondsToday > 0 ? (
              <div className="hb">
                <span>Total</span>
                <Progress percent={goalPercent} />
                <span>
                  {goalHours}h {goalMins}m
                </span>
              </div>
            ) : (
              <p className="text-subtle py-1 text-sm">No focus time recorded today.</p>
            )}
          </Panel>

          <Panel>
            <h3>Session history</h3>
            <p className="text-subtle py-1 text-sm">
              {timer.sessionsToday > 0
                ? `${timer.sessionsToday} session${timer.sessionsToday === 1 ? '' : 's'} completed today.`
                : 'No sessions recorded today.'}
            </p>
          </Panel>
        </div>
      </div>
    </>
  );
}
