import { useState, type CSSProperties } from 'react';
import { usePomodoro, type TimerMode } from '../features/timer/usePomodoro';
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

const MODES: readonly TimerMode[] = ['focus', 'shortBreak', 'longBreak'];
const MODE_LABEL: Record<TimerMode, 'Focus' | 'Short break' | 'Long break'> = {
  focus: 'Focus',
  shortBreak: 'Short break',
  longBreak: 'Long break',
};
const PRESETS = ['25/5', '50/10', '15/3', 'Custom'] as const;

export function TimerPage() {
  const { tasks, toast } = useStore();
  const [preset, setPreset] = useState<(typeof PRESETS)[number]>('25/5');
  const [linkedId, setLinkedId] = useState('');
  const timer = usePomodoro({
    onComplete: (mode) =>
      toast({ message: `${MODE_LABEL[mode]} session complete`, tone: 'success' }),
  });

  const minutes = String(timer.minutes).padStart(2, '0');
  const seconds = String(timer.seconds).padStart(2, '0');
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
            background:
              'radial-gradient(circle at 50% 52%, rgba(255,170,50,.4), transparent 52%), linear-gradient(150deg,#33404f,#0d1118 70%)',
          }}
        >
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', textAlign: 'left' }}>
            <label className="f g1" style={{ margin: 0 }}>
              Linked to
              <select value={linkedId} onChange={(event) => setLinkedId(event.target.value)}>
                <option value="">None</option>
                {tasks.items.map((task) => (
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
                if (next === '25/5') timer.switchMode('focus');
              }}
              label="Pomodoro preset"
            />
          </div>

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
          <p style={{ color: '#c9c8cc', margin: '14px 0' }}>
            Session {timer.sessionsToday + 1} of 4
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
            <Pill onClick={timer.start}>Start</Pill>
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
