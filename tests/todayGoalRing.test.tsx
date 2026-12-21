import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { TodayPage } from '../src/pages/TodayPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import type { Task } from '../src/types';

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

describe('Today engraved task progress', () => {
  beforeEach(() => localStorage.clear());
  function assertMarks(percent: number, total: number, completed: number) {
    expect(document.querySelector('.engraving')).toHaveAttribute('data-progress', String(percent));
    expect(document.querySelectorAll('.hatches i')).toHaveLength(total);
    expect(document.querySelectorAll('.hatches [data-cut=true]')).toHaveLength(completed);
    expect(document.querySelector('.today-ring')).toBeNull();
  }
  it('leaves the sheet blank at 0/0 without suggesting progress', () => {
    renderToday();
    assertMarks(0, 0, 0);
    expect(screen.queryByText('All done for today')).toBeNull();
    expect(screen.getByText('Add a task to start your day.')).toBeVisible();
  });
  it('engraves only completed work in the day scope', () => {
    seedTasks([
      task('open', 'Open', false),
      task('done', 'Done', true, new Date().toISOString()),
      task('unknown', 'No date', true),
    ]);
    renderToday();
    assertMarks(50, 2, 1);
    expect(screen.getByText('1 of 2 tasks completed')).toBeVisible();
    expect(screen.queryByText('All done for today')).toBeNull();
  });
  it('fills the engraving on completion and clears it on reopen', () => {
    seedTasks([task('done', 'Done', true, new Date().toISOString())]);
    renderToday();
    assertMarks(100, 1, 1);
    expect(screen.getByText('All done for today')).toBeVisible();
    fireEvent.click(screen.getByLabelText('Mark “Done” as incomplete'));
    assertMarks(0, 1, 0);
  });
  it('uses ink and relief with an explicit reduced motion alternative', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/features/today/today.css'), 'utf8');
    expect(css).toContain('scaleY(1.25)');
    expect(css).toMatch(/hatches i\s*\{[^}]*transition:/);
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]+hatches i[^}]*transition: none/);
    expect(css).not.toMatch(/linear-gradient|box-shadow/);
  });
});
