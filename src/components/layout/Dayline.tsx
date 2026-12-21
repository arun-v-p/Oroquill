import { useEffect, useRef, useState } from 'react';

/** A contour cut with a single survey pennant. */
export function DaylineMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 38" width="44" height="35" fill="none">
      <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
        <path d="M2 26C12 25 15 10 27 12S38 24 46 23M2 30C15 28 17 14 27 16S37 27 46 27M5 33C17 31 21 18 28 20S37 31 44 31M13 35C20 32 24 22 29 24S36 34 39 34M22 35L29 29L34 35M26 12V2" />
      </g>
      <path fill="var(--sd-marker)" d="M27 1v8l12-4z" />
    </svg>
  );
}

/** Local wall time, midnight to midnight. No timer when the ruler is out of view. */
export function useVisibleMinute() {
  const ruler = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number | undefined;
    let visible = true;
    function refresh() {
      window.clearTimeout(timer);
      if (!visible || document.hidden) return;
      const date = new Date();
      setNow(date);
      timer = window.setTimeout(refresh, 60000 - (date.getTime() % 60000));
    }
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            visible = entries[entries.length - 1]?.isIntersecting ?? false;
            refresh();
          });
    if (ruler.current) observer?.observe(ruler.current);
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return { ruler, now };
}
export function DaylineRuler() {
  const { ruler, now } = useVisibleMinute();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const clock = [now.getHours(), now.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
  return (
    <div ref={ruler} className="dayline-ruler">
      <time
        dateTime={clock}
        aria-label={'Local time ' + clock}
        style={{ left: (minutes / 1440) * 100 + '%' }}
      >
        {clock}
      </time>
    </div>
  );
}
