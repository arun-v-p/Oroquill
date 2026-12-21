import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { THEME_CHROME_COLORS, useTheme, type ResolvedTheme } from '../src/hooks/useTheme';
import type { Settings } from '../src/types';

function ThemeColorProbe({ preference }: { preference: Settings['theme'] }) {
  useTheme(preference, () => {});
  return null;
}

afterEach(() => {
  document.head.querySelector('meta[name="theme-color"]')?.remove();
  delete document.documentElement.dataset.theme;
});

describe('theme-color meta synchronization', () => {
  it('matches the Dark Glass default and light page background tokens', () => {
    expect(THEME_CHROME_COLORS).toEqual({ dark: '#102b25', light: '#F6F3E9' });
  });

  it('B4 T06 updates the single meta tag when the resolved theme changes', () => {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = THEME_CHROME_COLORS.dark;
    document.head.appendChild(meta);

    const { rerender } = render(<ThemeColorProbe preference="dark" />);
    expect(meta.content).toBe('#102b25');
    expect(document.documentElement.dataset.theme).toBe('dark');

    rerender(<ThemeColorProbe preference="light" />);
    expect(meta.content).toBe('#F6F3E9');
    expect(document.documentElement.dataset.theme).toBe('light');

    rerender(<ThemeColorProbe preference="dark" />);
    expect(meta.content).toBe('#102b25');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('keeps the resolved theme names aligned with the chrome colour map', () => {
    const themes: ResolvedTheme[] = ['dark', 'light'];
    expect(themes.every((theme) => /^#[0-9A-F]{6}$/i.test(THEME_CHROME_COLORS[theme]))).toBe(true);
  });
});

it('B4 T04 follows a live OS change only in System mode', () => {
  const mq = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => mq);
  try {
    const page = render(<ThemeColorProbe preference="system" />);
    expect(document.documentElement.dataset.theme).toBe('dark');
    mq.matches = true;
    act(() => {
      mq.dispatchEvent(new Event('change'));
    });
    expect(document.documentElement.dataset.theme).toBe('light');
    page.rerender(<ThemeColorProbe preference="dark" />);
    act(() => {
      mq.dispatchEvent(new Event('change'));
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
  } finally {
    vi.unstubAllGlobals();
  }
});
it('B4 T05 remounts the explicit preference after System', () => {
  render(<ThemeColorProbe preference="system" />).unmount();
  render(<ThemeColorProbe preference="light" />);
  expect(document.documentElement.dataset.theme).toBe('light');
});
