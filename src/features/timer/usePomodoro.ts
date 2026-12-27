/**
 * StudyDesk — Focus Timer (corrected)
 *
 * THREE DEFECTS IN src/components/Timer.tsx
 * -----------------------------------------
 * 1. Side effects inside a state updater.
 *      setTimeLeft(t => { if (t <= 1) { clearTimer(); setIsRunning(false);
 *                         if (mode === 'focus') setSessions(s => s + 1); return 0 } … })
 *    React requires updater functions to be pure. In StrictMode they are invoked
 *    twice, so `sessions` double-counts; outside StrictMode it happens to work,
 *    which is exactly why adding StrictMode (recommended) would break it.
 *
 * 2. The interval is torn down and recreated every second because `timeLeft`
 *    is in the dependency array. Combined with 1000 ms `setInterval` this drifts:
 *    each cycle loses the milliseconds spent in render, so a "25 minute" session
 *    runs long.
 *
 * 3. `sessions` lives only in component state. It resets on reload and never
 *    resets at midnight, yet the UI says "completed today". Both halves of that
 *    sentence are wrong.
 *
 * THE FIX: drive the timer from an absolute deadline timestamp, not a countdown.
 * The interval only re-reads the clock, so it is drift-free, the effect depends
 * only on `isRunning`, and completion is handled in an effect (pure updater).
 * Sessions persist and are bucketed by local date.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isValidTimerStats } from '../../store/validators';
import { migrateStoredValue } from '../../store/usePersistentState';
import { useNow } from '../../hooks/useNow';
import {
  getActiveStorageProfile,
  registerFlush,
  lastStorageError,
  reportStorageFailure,
  persistenceEpoch,
  restoring,
  storage,
  storageFailureCount,
} from '../../lib/safeStorage';
import { announceLocalStorageChange } from '../../lib/localChanges';

export type TimerMode = 'focus' | 'shortBreak' | 'longBreak';

export const DURATIONS: Record<TimerMode, number> = {
  focus: 25 * 60,
  shortBreak: 5 * 60,
  longBreak: 15 * 60,
};

export const LABELS: Record<TimerMode, string> = {
  focus: 'Focus',
  shortBreak: 'Short break',
  longBreak: 'Long break',
};

/** Sessions after which a long break is offered. */
export const LONG_BREAK_EVERY = 4;

export const TIMER_STORAGE_KEY = 'studydesk.timer';

interface TimerPersist {
  /** Local yyyy-mm-dd the counts belong to. */
  day: string;
  completed: number;
  focusSeconds: number;
}

const localDay = (d = new Date()): string => {
  // Local date, NOT toISOString() — that shifts a day backwards in UTC+ timezones.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

function readStats() {
  const before = storageFailureCount();
  const raw = storage.getItem(TIMER_STORAGE_KEY);
  if (storageFailureCount() !== before) throw new Error('Cannot read timer storage.');
  if (raw === null) return null;
  const parsed = migrateStoredValue(JSON.parse(raw));
  if (!isValidTimerStats(parsed)) throw new Error('Invalid timer statistics.');
  return parsed;
}

function loadPersisted() {
  const empty: TimerPersist = { day: localDay(), completed: 0, focusSeconds: 0 };
  try {
    const parsed = readStats();
    return { stats: parsed?.day === empty.day ? { ...empty, ...parsed } : empty, readable: true };
  } catch {
    return { stats: empty, readable: false };
  }
}

export interface UsePomodoroOptions {
  /** Fired once when a session ends. Wire this to a toast + sound + Notification. */
  onComplete?: (mode: TimerMode, completedToday: number) => void;
  durations?: Partial<Record<TimerMode, number>>;
}

// The controller only subscribes to completion. The readout subscribes to seconds
// and can unmount during navigation without interrupting the deadline.
function createCountdown(initial: number) {
  let remaining = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    secondsLeft: () => remaining,
    finished: () => remaining === 0,
    setRemaining(value: number) {
      if (remaining === value) return;
      remaining = value;
      listeners.forEach((notify) => notify());
    },
  };
}

export function usePomodoro({ onComplete, durations }: UsePomodoroOptions = {}) {
  const secs = useMemo(() => ({ ...DURATIONS, ...durations }), [durations]);

  const [mode, setMode] = useState<TimerMode>('focus');
  const [isRunning, setIsRunning] = useState(false);
  const [countdown] = useState(() => createCountdown(secs.focus));
  const { setRemaining } = countdown;
  const finished = useSyncExternalStore(countdown.subscribe, countdown.finished);
  const profile = getActiveStorageProfile();
  const epoch = persistenceEpoch(profile);
  const [initial, setInitial] = useState(() => ({ ...loadPersisted(), profile, epoch }));
  const clock = useNow();
  const day = localDay(clock);
  const [stats, setStats] = useState<TimerPersist>(initial.stats);

  /** Absolute end timestamp. `null` when paused/idle. */
  const endsAtRef = useRef<number | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  // A restore, clear or sample-term replacement invalidates any in-flight deadline.
  useEffect(() => {
    if (initial.epoch === epoch && initial.profile === profile) return;
    if (restoring(profile)) return;
    const next = { ...loadPersisted(), profile, epoch };
    endsAtRef.current = null;
    setIsRunning(false);
    setRemaining(secs[mode]);
    setInitial(next);
    setStats(next.stats);
  }, [epoch, profile, initial, secs, mode, clock, setRemaining]);

  /* --- persist stats --- */
  useEffect(() => {
    if (
      stats === initial.stats ||
      !initial.readable ||
      getActiveStorageProfile() !== initial.profile ||
      restoring(initial.profile) ||
      persistenceEpoch(initial.profile) !== initial.epoch
    )
      return;
    const value = JSON.stringify(stats);
    let saved = false;
    let original: string | null | undefined;
    const persist = () => {
      if (saved || persistenceEpoch(initial.profile) !== initial.epoch) return;
      const current = JSON.stringify(readStats());
      if (original !== undefined && current !== original)
        throw new Error('Timer totals changed in another tab.');
      original = current;
      if (!storage.setItem(TIMER_STORAGE_KEY, value)) throw lastStorageError();
      saved = true;
      announceLocalStorageChange({ key: TIMER_STORAGE_KEY, value });
    };
    try {
      persist();
    } catch (error) {
      reportStorageFailure(initial.profile, error instanceof Error ? error : lastStorageError());
      return registerFlush((target) => {
        if (target === initial.profile && target === getActiveStorageProfile()) persist();
      });
    }
  }, [stats, initial]);

  /* --- single interval, only while running --- */
  useEffect(() => {
    if (!isRunning || endsAtRef.current == null) return;

    const tick = () => {
      if (
        endsAtRef.current === null ||
        initial.epoch !== persistenceEpoch(initial.profile) ||
        initial.profile !== getActiveStorageProfile()
      )
        return;
      const left = Math.max(0, Math.ceil((endsAtRef.current - Date.now()) / 1000));
      setRemaining(left);
      if (left > 0) return;

      // Completion is handled here (an effect), never inside a setState updater.
      endsAtRef.current = null;
      setIsRunning(false);

      if (mode === 'focus') {
        setStats((s) =>
          s.day === localDay()
            ? { ...s, completed: s.completed + 1, focusSeconds: s.focusSeconds + secs.focus }
            : { day: localDay(), completed: 1, focusSeconds: secs.focus },
        );
      }
    };

    tick(); // paint immediately instead of waiting a full second
    const id = window.setInterval(tick, 250); // sub-second granularity, no drift
    return () => window.clearInterval(id);
    // Deliberately NOT dependent on `remaining`: that is the drift bug.
  }, [isRunning, mode, secs.focus, initial, setRemaining]);

  /* --- notify on completion --- */
  useEffect(() => {
    if (
      isRunning ||
      !finished ||
      initial.epoch !== persistenceEpoch(initial.profile) ||
      initial.profile !== getActiveStorageProfile()
    )
      return;
    onCompleteRef.current?.(mode, stats.completed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning, finished]);

  const start = useCallback(() => {
    const remaining = countdown.secondsLeft();
    if (remaining <= 0) return;
    endsAtRef.current = Date.now() + remaining * 1000;
    setIsRunning(true);
  }, [countdown]);

  const pause = useCallback(() => {
    endsAtRef.current = null;
    setIsRunning(false);
  }, []);

  const toggle = useCallback(() => (isRunning ? pause() : start()), [isRunning, pause, start]);

  const reset = useCallback(() => {
    endsAtRef.current = null;
    setIsRunning(false);
    setRemaining(secs[mode]);
  }, [mode, secs, setRemaining]);

  const switchMode = useCallback(
    (next: TimerMode, { autostart = false }: { autostart?: boolean } = {}) => {
      endsAtRef.current = null;
      setIsRunning(false);
      setMode(next);
      setRemaining(secs[next]);
      if (autostart) {
        endsAtRef.current = Date.now() + secs[next] * 1000;
        setIsRunning(true);
      }
    },
    [secs, setRemaining],
  );

  /** Pomodoro cycle: auto-suggest a long break every N focus sessions. */
  const nextMode = useCallback((): TimerMode => {
    if (mode !== 'focus') return 'focus';
    const count = stats.day === day ? stats.completed : 0;
    return count > 0 && count % LONG_BREAK_EVERY === 0 ? 'longBreak' : 'shortBreak';
  }, [mode, stats.completed, stats.day, day]);

  const skip = useCallback(() => switchMode(nextMode()), [nextMode, switchMode]);

  /* --- Keep the tab title stable throughout each running interval. --- */
  useEffect(() => {
    if (!isRunning) return;
    const base = document.title;
    document.title = `Running · ${LABELS[mode]} — Oroquill`;
    return () => {
      document.title = base;
    };
  }, [isRunning, mode]);

  const total = secs[mode];
  return {
    mode,
    countdown,
    finished,
    isRunning,
    recoveryStats: initial.readable ? stats : undefined,
    total,
    epoch: initial.epoch,
    sessionsToday: stats.day === day ? stats.completed : 0,
    focusSecondsToday: stats.day === day ? stats.focusSeconds : 0,
    untilLongBreak:
      LONG_BREAK_EVERY - ((stats.day === day ? stats.completed : 0) % LONG_BREAK_EVERY),
    nextMode,
    toggle,
    start,
    pause,
    reset,
    skip,
    switchMode,
  };
}

/**
 * Optional completion chime via WebAudio — no asset to ship, and it respects
 * the autoplay policy because it only runs after a user gesture started the timer.
 */
export function playChime(kind: 'done' | 'break' | 'start' = 'done'): void {
  try {
    const ctx = getAudioContext();
    if (!ctx || ctx.state === 'suspended') return;
    const notes = kind === 'done' ? [660, 880] : kind === 'break' ? [520, 392] : [440];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(0.18, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.42);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.45);
    });
  } catch {
    // Audio is optional and can be unavailable or blocked by browser policy.
  }
}

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  audioContext ??= new Ctx();
  return audioContext;
}

/** Call from a user gesture so completion sounds are allowed by autoplay policy. */
export async function unlockAudio(): Promise<boolean> {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') await ctx.resume();
    return ctx.state === 'running';
  } catch {
    return false;
  }
}
