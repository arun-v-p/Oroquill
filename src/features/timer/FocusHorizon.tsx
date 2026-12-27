import { memo } from 'react';

// A fixed engraved relief. Only the measured baseline and its cursor move.
const Relief = memo(function Relief() {
  return (
    <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: 16 }, (_, i) => {
        const rise = i / 16;
        return (
          <path
            key={i}
            vectorEffect="non-scaling-stroke"
            d={`M0 ${22 + 72 * rise} C140 ${20 + 68 * rise} 160 ${92 - 33 * rise} 310 ${87 + 7 * rise} S490 ${60 + 30 * rise} 580 ${80 + 15 * rise} S720 ${73 - 24 * rise} 815 ${47 + 46 * rise} S940 ${9 + 74 * rise} 1000 ${7 + 87 * rise}`}
          />
        );
      })}
    </svg>
  );
});

export function FocusHorizon({ progress }: { progress: number }) {
  const percent = progress * 100;
  return (
    <div
      className="focus-horizon"
      role="progressbar"
      aria-label="Interval elapsed"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.floor(percent + 1e-9)}
    >
      <Relief />
      <div className="focus-track">
        <span className="focus-fill" style={{ transform: `scaleX(${progress})` }} />
        <span className="focus-cursor" style={{ transform: `translateX(${percent}cqw)` }} />
      </div>
      <div className="focus-scale" aria-hidden="true">
        <span>0%</span>
        <span>25</span>
        <span>50</span>
        <span>75</span>
        <span>100%</span>
      </div>
    </div>
  );
}
