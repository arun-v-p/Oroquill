import { useState } from 'react';
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';

/** Works both inside the app router and in isolated component tests. */
export function SafeLink({
  to,
  children,
  ...rest
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const inRouter = useInRouterContext();
  return inRouter ? (
    <Link to={to} {...rest}>
      {children}
    </Link>
  ) : (
    <a href={to} {...rest}>
      {children}
    </a>
  );
}

/** SVG paths copied from the reference mockups, so line work and weight match. */
type IconName =
  | 'invite'
  | 'bell'
  | 'chevron'
  | 'left'
  | 'right'
  | 'close'
  | 'check'
  | 'book'
  | 'clock'
  | 'file'
  | 'folder'
  | 'link'
  | 'pause';

const ICON_PATHS: Record<IconName, ReactNode> = {
  invite: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-4 3-6 6.5-6s6.5 2 6.5 6M19 8v6M16 11h6" />
    </>
  ),
  bell: <path d="M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 20a2 2 0 004 0" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  left: <path d="M15 6l-6 6 6 6" />,
  right: <path d="M9 6l6 6-6 6" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M5 12l4 4 10-10" />,
  book: <path d="M5 4h13v16H7a2 2 0 01-2-2zM5 18a2 2 0 012-2h11" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  file: <path d="M7 3h8l4 4v14H7zM15 3v4h4" />,
  folder: <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />,
  link: (
    <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" />
  ),
  pause: <path d="M9 6v12M15 6v12" />,
};

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

type IBProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  children: ReactNode;
};

export function IB({ label, children, className = '', ...rest }: IBProps) {
  return (
    <button type="button" className={`ib ${className}`} aria-label={label} {...rest}>
      {children}
    </button>
  );
}

export function Pill({
  children,
  dark,
  small,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  children: ReactNode;
  dark?: boolean;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      className={`${dark && small ? 'pill d s' : dark ? 'pill d' : small ? 'pill s' : 'pill'} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export type Tone = 'lo' | 'im' | 'hp' | 'am';

export function Chip({
  tone = 'lo',
  children,
  className = '',
  ...rest
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`cp ${tone} ${className}`.trim()} {...rest}>
      {children}
    </span>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  labelFor,
}: {
  options: readonly T[];
  value: T;
  onChange: (next: T) => void;
  label: string;
  labelFor?: (option: T) => string;
}) {
  return (
    <div className="sg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option}
          className={option === value ? 'on' : undefined}
          aria-pressed={option === value}
          onClick={() => onChange(option)}
        >
          {labelFor ? labelFor(option) : option}
        </button>
      ))}
    </div>
  );
}

export function Add({
  label,
  to,
  onClick,
  ariaLabel,
}: {
  label: string;
  to?: string;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  const inner = (
    <>
      <i aria-hidden="true">+</i>
      {label}
    </>
  );
  if (to) {
    return (
      <SafeLink className="add" to={to}>
        {inner}
      </SafeLink>
    );
  }
  return (
    <button type="button" className="add" aria-label={ariaLabel} onClick={onClick}>
      {inner}
    </button>
  );
}

/** Pill sub-navigation shared by the Plan and Study sections. */
export function SectionNav({
  items,
  active,
}: {
  items: readonly { path: string; label: string }[];
  active: string;
}) {
  return (
    <nav className="sub" aria-label="Section navigation">
      {items.map((item) => (
        <SafeLink
          key={item.path}
          to={item.path}
          className={item.path === active ? 'on' : undefined}
          aria-current={item.path === active ? 'page' : undefined}
        >
          {item.label}
        </SafeLink>
      ))}
    </nav>
  );
}

export const PLAN_NAV = [
  { path: '/calendar', label: 'Calendar' },
  { path: '/deadlines', label: 'Deadlines' },
  { path: '/timetable', label: 'Timetable' },
  { path: '/exams', label: 'Exams' },
] as const;

export const STUDY_NAV = [
  { path: '/timer', label: 'Timer' },
  { path: '/revision', label: 'Revision' },
] as const;

export const LIBRARY_NAV = [
  { path: '/notes', label: 'Notes' },
  { path: '/materials', label: 'Materials' },
] as const;

export function Panel({
  children,
  className = '',
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <section className={`pn ${className}`.trim()} style={style}>
      {children}
    </section>
  );
}

export function SectionHead({
  title,
  meta,
  action,
  style,
}: {
  title: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div className="th" style={style}>
      <b>{title}</b>
      {meta != null && <span>{meta}</span>}
      {action}
    </div>
  );
}

export function Hero({
  eyebrow,
  title,
  note,
  actions,
}: {
  eyebrow: string;
  title: string;
  note?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="hero">
      <div>
        <div className="eb">{eyebrow}</div>
        <h1>{title}</h1>
      </div>
      {note}
      <span className="sp" />
      {actions}
    </div>
  );
}

export function PageHead({
  eyebrow,
  title,
  actions,
}: {
  eyebrow: string;
  title: string;
  actions?: ReactNode;
}) {
  return (
    <div className="wh">
      <div>
        <div className="eb">{eyebrow}</div>
        <h2 className="t">{title}</h2>
      </div>
      <span className="sp" />
      {actions}
    </div>
  );
}

export function Field({
  label,
  value,
  onChange,
  type = 'text',
  defaultValue,
  ariaLabel,
  style,
}: {
  label?: string;
  value?: string;
  onChange?: (value: string) => void;
  type?: string;
  defaultValue?: string;
  ariaLabel?: string;
  style?: CSSProperties;
}) {
  const input = (
    <input
      type={type}
      value={value}
      defaultValue={defaultValue}
      aria-label={ariaLabel}
      onChange={(event) => onChange?.(event.target.value)}
      style={style}
    />
  );
  if (!label) return input;
  return (
    <label className="f">
      {label}
      {input}
    </label>
  );
}

export function Check({
  label,
  checked,
  onChange,
  ariaLabel,
}: {
  label?: ReactNode;
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  ariaLabel?: string;
}) {
  return (
    <label className={label != null ? 'rw c' : undefined}>
      <input
        type="checkbox"
        checked={checked}
        aria-label={ariaLabel}
        onChange={(event) => onChange?.(event.target.checked)}
      />
      {label != null && <span className="g1">{label}</span>}
    </label>
  );
}

export function Progress({ percent, style }: { percent: number; style?: CSSProperties }) {
  return (
    <div className="pg" style={style}>
      <i style={{ width: `${percent}%` }} />
    </div>
  );
}

/** Shared seven-column keyboard model for month views. Selection follows activation. */
export function DayGrid({
  label,
  className,
  headings,
  children,
  initialIndex,
}: {
  label: string;
  className: string;
  headings: ReactNode;
  children: (focus: (position: number) => { tabIndex: number; onFocus: () => void }) => ReactNode[];
  initialIndex: number;
}) {
  const [cursor, setCursor] = useState(initialIndex);
  const index = Math.max(0, cursor);
  const cells = children((position) => ({
    tabIndex: position === index ? 0 : -1,
    onFocus: () => setCursor(position),
  }));
  return (
    <div
      role="grid"
      tabIndex={-1}
      aria-label={label}
      className={className}
      onKeyDown={(event) => {
        const moves: Record<string, number> = {
          ArrowLeft: index - 1,
          ArrowRight: index + 1,
          ArrowUp: index - 7,
          ArrowDown: index + 7,
          Home: index - (index % 7),
          End: index - (index % 7) + 6,
        };
        const next = moves[event.key];
        if (typeof next !== 'number') return;
        event.preventDefault();
        const targets = event.currentTarget.querySelectorAll<HTMLElement>(
          '[role=gridcell][tabindex], [role=gridcell] button',
        );
        targets[next]?.focus();
      }}
    >
      <div role="row">{headings}</div>
      {Array.from({ length: cells.length / 7 }, (_, week) => (
        <div role="row" key={week}>
          {cells.slice(week * 7, week * 7 + 7)}
        </div>
      ))}
    </div>
  );
}
