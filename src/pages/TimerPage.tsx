import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { playChime, unlockAudio, usePomodoro, type TimerMode } from '../features/timer/usePomodoro';
import { useStore } from '../store/AppStore';
import { addFocusMinutes } from '../features/tasks/workload';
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

const MODES: readonly TimerMode[] = ['focus', 'shortBreak', 'longBreak'];
const MODE_LABEL: Record<TimerMode, 'Focus' | 'Short break' | 'Long break'> = {
  focus: 'Focus',
  shortBreak: 'Short break',
  longBreak: 'Long break',
};
const PRESETS = ['25/5', '50/10', '15/3', 'Custom'] as const;
const PRESET_SECONDS = {
  '25/5': { focus: 25 * 60, shortBreak: 5 * 60, longBreak: 15 * 60 },
  '50/10': { focus: 50 * 60, shortBreak: 10 * 60, longBreak: 20 * 60 },
  '15/3': { focus: 15 * 60, shortBreak: 3 * 60, longBreak: 9 * 60 },
  Custom: { focus: 25 * 60, shortBreak: 5 * 60, longBreak: 15 * 60 },
} as const;

export function TimerPage() {
  const { tasks, toast } = useStore();
  const [preset, setPreset] = useState<(typeof PRESETS)[number]>('25/5');
  const [linkedId, setLinkedId] = useState('');
  const [customFocus, setCustomFocus] = useState('25');
  const [customBreak, setCustomBreak] = useState('5');
  const durations = useMemo(() => {
    if (preset !== 'Custom') return PRESET_SECONDS[preset];
    const focus = Math.max(1, Number(customFocus) || 25) * 60;
    const shortBreak = Math.max(1, Number(customBreak) || 5) * 60;
    return { focus, shortBreak, longBreak: shortBreak * 3 };
  }, [preset, customFocus, customBreak]);
  const timer = usePomodoro({
    durations,
    onComplete: (mode) => {
      playChime(mode === 'focus' ? 'done' : 'break');
      if (mode === 'focus' && linkedId) {
        const task = tasks.items.find((item) => item.id === linkedId);
        if (task) {
          const minutes = Math.round(durations.focus / 60);
          tasks.update(task.id, { actualFocusMinutes: addFocusMinutes(task, minutes) });
          toast({ message: `${minutes} focus minutes added to “${task.title}”`, tone: 'success' });
          return;
        }
      }
      toast({ message: `${MODE_LABEL[mode]} session complete`, tone: 'success' });
    },
  });
  useEffect(() => {
    timer.switchMode('focus');
    // Changing a preset intentionally restarts a fresh focus duration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, customFocus, customBreak]);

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
          <Segmented
            options={MODES}
            value={timer.mode}
            onChange={(mode) => timer.switchMode(mode)}
            label="Timer mode"
            labelFor={(mode) => MODE_LABEL[mode]}
          />
        }
      />

      <div className="cols a21" style={{ marginTop: 0 }}>
        <section
          className="gl m1"
          style={{
            minHeight: 540,
            textAlign: 'center',
            background: 'var(--timer-stage-bg)',
          }}
        >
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
                  value={customBreak}
                  onChange={(event) => setCustomBreak(event.target.value)}
                />
              </label>
            </div>
          )}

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
            Session {timer.sessionsToday + 1} of 4
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Pill
              onClick={() => {
                void unlockAudio();
                playChime('start');
                timer.start();
              }}
            >
              Start
            </Pill>
            <Pill dark onClick={timer.pause}>
              Pause
            </Pill>
            <Pill dark onClick={timer.reset}>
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
