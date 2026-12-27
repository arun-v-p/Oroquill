import { useEffect, useSyncExternalStore } from 'react';
import { FocusHorizon } from '../features/timer/FocusHorizon';
import '../features/planning/planning.css';
import '../features/timer/focus.css';
import { playChime, unlockAudio } from '../features/timer/usePomodoro';
import {
  TimerProvider,
  useTimer,
  MODE_LABEL,
  MODES,
  PRESETS,
} from '../features/timer/TimerProvider';
import { useStore } from '../store/AppStore';
import { Pill, Progress, STUDY_NAV, SectionNav, Segmented } from '../reference/Reference';

function Countdown({ timer }: { timer: NonNullable<ReturnType<typeof useTimer>>['timer'] }) {
  const { countdown, total } = timer;
  const remaining = useSyncExternalStore(countdown.subscribe, countdown.secondsLeft);
  const minutes = String(Math.floor(remaining / 60));
  const seconds = String(remaining % 60).padStart(2, '0');
  const digits = Math.max(2, String(Math.floor(total / 60)).length);
  const time = `${minutes.padStart(digits, '0')}:${seconds}`;
  return (
    <>
      <div role="timer" aria-label="Time remaining" className="focus-clock" data-digits={digits}>
        {/* Keep cells in place across ticks so only changed glyphs need paint. */}
        {Array.from(time, (character, position) =>
          character === ':' ? (
            <span key={position}>:</span>
          ) : (
            <span className="focus-digit" key={position}>
              {character}
            </span>
          ),
        )}
      </div>
      <FocusHorizon progress={total > 0 ? 1 - remaining / total : 0} />
    </>
  );
}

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
  const { finished } = timer;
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
  // Completed tasks are not selectable, but keep an actively linked task
  // visible if it is completed while the timer session is in progress.
  const linkedTasks = tasks.items.filter((task) => !task.completed || task.id === linkedId);
  const goalMinutes = 180;
  const goalPercent = Math.min(100, (timer.focusSecondsToday / (60 * goalMinutes)) * 100);
  const goalHours = Math.floor(timer.focusSecondsToday / 3600);
  const goalMins = Math.floor((timer.focusSecondsToday % 3600) / 60);

  const status = finished ? 'Complete' : timer.isRunning ? 'Running' : locked ? 'Paused' : 'Ready';
  const recordedSeconds = timer.focusSecondsToday % 60;
  const recorded =
    goalHours + 'h ' + goalMins + 'm' + (recordedSeconds ? ' ' + recordedSeconds + 's' : '');
  return (
    <div className="plan-sheet focus-sheet">
      <SectionNav items={STUDY_NAV} active="/timer" />
      <header className="plan-heading">
        <h1>Focus Timer</h1>
        <span className="sp" />
        <fieldset disabled={locked}>
          <Segmented
            options={MODES}
            value={timer.mode}
            onChange={(mode) => timer.switchMode(mode)}
            label="Timer mode"
            labelFor={(mode) => MODE_LABEL[mode]}
          />
        </fieldset>
      </header>
      <section className="focus-stage" aria-label="Current interval">
        <div className="measure-label" role="status">
          {MODE_LABEL[timer.mode]} · {status}
        </div>
        <Countdown timer={timer} />
        <p className="focus-cycle">
          Session{' '}
          {(Math.max(0, timer.sessionsToday - (finished || timer.mode !== 'focus' ? 1 : 0)) % 4) +
            1}{' '}
          of 4
        </p>

        <div className="focus-controls">
          {finished ? (
            <Pill onClick={() => timer.skip()}>Next: {MODE_LABEL[timer.nextMode()]}</Pill>
          ) : (
            <Pill
              disabled={!valid || timer.isRunning}
              dark={timer.isRunning}
              onClick={() => {
                void unlockAudio();
                playChime('start');
                begin();
              }}
            >
              {locked && !timer.isRunning ? 'Resume' : 'Start'}
            </Pill>
          )}

          <Pill disabled={!timer.isRunning} dark={!timer.isRunning} onClick={timer.pause}>
            Pause
          </Pill>
          <Pill dark onClick={reset}>
            Reset
          </Pill>
        </div>
        <p className="focus-hint">Space to start / pause</p>
      </section>
      <fieldset disabled={locked} className="focus-settings">
        <label className="f">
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

        {preset === 'Custom' && (
          <div className="dr">
            <label className="f">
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
            <label className="f">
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
      <section className="focus-log" aria-label="Today’s recorded focus">
        <div>
          <h2>Focus today</h2>
          <p>{timer.focusSecondsToday ? recorded : 'No focus time recorded today.'}</p>
          <p>
            {timer.sessionsToday > 0
              ? `${timer.sessionsToday} session${timer.sessionsToday === 1 ? '' : 's'} completed today.`
              : 'No sessions recorded today.'}
          </p>
        </div>
        <div className="pn">
          <div className="focus-goal">
            <h2>Daily goal</h2>
            <span>{recorded} of 3h</span>
          </div>
          <Progress percent={goalPercent} />
        </div>
      </section>
    </div>
  );
}
