import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { TodayPage } from '../src/pages/TodayPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import type { Task } from '../src/types';

const RING_CIRCUMFERENCE = 2 * Math.PI * 15;

function renderToday() {
  return render(
    <AppStoreProvider>
      <TodayPage theme="dark" />
    </AppStoreProvider>,
  );
}

function seedTasks(tasks: Task[]) {
  localStorage.setItem(KEYS.tasks, JSON.stringify({ v: SCHEMA_VERSION, data: tasks }));
}

function task(id: string, title: string, completed: boolean, completedAt?: string): Task {
  return {
    id,
    title,
    completed,
    ...(completedAt ? { completedAt } : {}),
    createdAt: '2026-12-01T09:00:00.000Z',
    estimatedMinutes: 0,
    subtasks: [],
  };
}

function ringParts() {
  const ring = document.querySelector('.today-ring') as HTMLElement;
  const progress = ring.querySelector('.today-ring-progress') as SVGCircleElement;
  return { ring, progress };
}

describe('Today goal progress ring', () => {
  beforeEach(() => localStorage.clear());

  it('shows a gentle idle ring at 0/0 with no checkmark', () => {
    renderToday();
    const { ring, progress } = ringParts();
    expect(ring).toHaveClass('is-idle');
    expect(ring).not.toHaveClass('is-complete');
    expect(ring).toHaveAttribute('data-progress', '0');
    expect(Number(progress.getAttribute('stroke-dashoffset'))).toBeCloseTo(RING_CIRCUMFERENCE);
    expect(ring.querySelector('.today-ring-check')).toBeNull();
    expect(screen.getByText('Add a task to start your day.')).toBeInTheDocument();
  });

  it('reflects completed / total progress in stroke-dashoffset', () => {
    const now = new Date().toISOString();
    seedTasks([task('open-1', 'Open task', false), task('done-1', 'Done task', true, now)]);
    renderToday();
    const { ring, progress } = ringParts();
    expect(ring).not.toHaveClass('is-idle');
    expect(ring).not.toHaveClass('is-complete');
    expect(ring).toHaveAttribute('data-progress', '50');
    expect(Number(progress.getAttribute('stroke-dashoffset'))).toBeCloseTo(RING_CIRCUMFERENCE / 2);
    expect(ring.querySelector('.today-ring-check')).toBeNull();
    expect(screen.getByText('1 of 2 tasks completed')).toBeInTheDocument();
  });

  it('draws the checkmark and completes the ring when every goal is done', () => {
    const now = new Date().toISOString();
    seedTasks([task('done-1', 'Done task', true, now)]);
    renderToday();
    const { ring, progress } = ringParts();
    expect(ring).toHaveClass('is-complete');
    expect(ring).not.toHaveClass('is-idle');
    expect(ring).toHaveAttribute('data-progress', '100');
    expect(Number(progress.getAttribute('stroke-dashoffset'))).toBeCloseTo(0);
    expect(ring.querySelector('.today-ring-check')).not.toBeNull();
    expect(screen.getByText('All done for today')).toBeInTheDocument();
  });

  it('styles the ring as a minimal amber-gold SVG stroke with reduced-motion support', () => {
    const css = readFileSync(resolve(process.cwd(), 'src', 'reference', 'reference.css'), 'utf8');
    const start = css.indexOf('/* Today goal progress ring');
    const end = css.indexOf('/* Calendar:', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const ringCss = css.slice(start, end);

    expect(ringCss).not.toContain('linear-gradient');
    expect(ringCss).not.toContain('rotate(-6deg)');
    expect(ringCss).toMatch(/\.note \.ic\.today-ring \{[^}]*background:\s*transparent;/s);
    expect(ringCss).toMatch(/\.note \.ic\.today-ring \{[^}]*box-shadow:\s*none;/s);
    expect(ringCss).toMatch(/\.today-ring-track \{[^}]*stroke-width:\s*1\.75;/s);
    expect(ringCss).toMatch(/\.today-ring-progress \{[^}]*stroke:\s*var\(--sd-warning\);/s);
    expect(ringCss).toMatch(/\.today-ring-progress \{[^}]*stroke-width:\s*2\.5;/s);
    expect(ringCss).toMatch(/\.today-ring-progress \{[^}]*transition:\s*stroke-dashoffset/s);
    expect(ringCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.today-ring-progress \{[^}]*transition:\s*none;/s,
    );
  });
});
