import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { playChime, usePomodoro, type TimerMode } from './usePomodoro';
import { useStore } from '../../store/AppStore';
import { addFocusMinutes } from '../tasks/workload';
export const MODES: readonly TimerMode[] = ['focus', 'shortBreak', 'longBreak'];
export const MODE_LABEL: Record<TimerMode, 'Focus' | 'Short break' | 'Long break'> = {
  focus: 'Focus',
  shortBreak: 'Short break',
  longBreak: 'Long break',
};
export const PRESETS = ['25/5', '50/10', '15/3', 'Custom'] as const;
const PRESET_SECONDS = {
  '25/5': { focus: 25 * 60, shortBreak: 5 * 60, longBreak: 15 * 60 },
  '50/10': { focus: 50 * 60, shortBreak: 10 * 60, longBreak: 20 * 60 },
  '15/3': { focus: 15 * 60, shortBreak: 3 * 60, longBreak: 9 * 60 },
  Custom: { focus: 25 * 60, shortBreak: 5 * 60, longBreak: 15 * 60 },
} as const;

function useController() {
  const { tasks, toast } = useStore();
  const [preset, setPreset] = useState<(typeof PRESETS)[number]>('25/5');
  const [linkedId, setLinkedId] = useState('');
  const [customFocus, setCustomFocus] = useState('25');
  const [customBreak, setCustomBreak] = useState('5');
  const valid =
    preset !== 'Custom' ||
    [customFocus, customBreak].every(
      (raw) => Number.isInteger(Number(raw)) && Number(raw) >= 1 && Number(raw) <= 480,
    );
  const durations = useMemo(() => {
    if (!valid || preset !== 'Custom') return PRESET_SECONDS[preset];
    const focus = Number(customFocus) * 60;
    const shortBreak = Number(customBreak) * 60;
    return { focus, shortBreak, longBreak: shortBreak * 3 };
  }, [valid, preset, customFocus, customBreak]);
  const [session, setSession] = useState<{ linkedId: string; minutes: number } | null>(null);
  const timer = usePomodoro({
    durations,
    onComplete: (mode) => {
      playChime(mode === 'focus' ? 'done' : 'break');
      setSession(null);
      if (mode === 'focus' && session?.linkedId) {
        const task = tasks.items.find((item) => item.id === session.linkedId);
        if (task) {
          const { minutes } = session;
          const total = addFocusMinutes(task, minutes);
          if (total === null) {
            toast({
              message: 'Session complete. Task focus limit reached. No minutes added.',
              tone: 'danger',
            });
            return;
          }
          tasks.update(task.id, { actualFocusMinutes: total });
          toast({ message: `${minutes} focus minutes added to “${task.title}”`, tone: 'success' });
          return;
        }
      }
      toast({ message: `${MODE_LABEL[mode]} session complete`, tone: 'success' });
    },
  });
  const { switchMode } = timer;
  useEffect(() => {
    setSession(null);
    setLinkedId('');
  }, [timer.epoch]);
  useEffect(() => {
    switchMode('focus');
  }, [switchMode]);
  const locked = session !== null;
  const begin = () => {
    if (!valid || timer.isRunning || timer.remaining === 0) return;
    if (!session) setSession({ linkedId, minutes: durations.focus / 60 });
    timer.start();
  };
  const reset = () => {
    setSession(null);
    timer.reset();
  };
  return {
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
  };
}
const Context = createContext<ReturnType<typeof useController> | null>(null);
export function TimerProvider({ children }: { children: ReactNode }) {
  const controller = useController();
  return <Context.Provider value={controller}>{children}</Context.Provider>;
}
export function useTimer() {
  return useContext(Context);
}
