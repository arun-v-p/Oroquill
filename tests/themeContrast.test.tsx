import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { afterEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccountProfileProvider } from '../src/features/sync/AccountProfile';
import { useTheme } from '../src/hooks/useTheme';
import { SettingsPage } from '../src/pages/SettingsPage';
import { AppStoreProvider, useStore } from '../src/store/AppStore';

function relativeLuminance(color: string): number {
  const hex = color.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) throw new Error(`Expected a 6-digit hex color, got ${color}`);
  const [r, g, b] = [0, 2, 4]
    .map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((channel) =>
      channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4),
    ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foreground: string, background: string): number {
  const lighter = Math.max(relativeLuminance(foreground), relativeLuminance(background));
  const darker = Math.min(relativeLuminance(foreground), relativeLuminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

const STYLE_ID = 'studydesk-theme-token-test-style';

function readSource(...segments: string[]): string {
  return readFileSync(resolve(process.cwd(), 'src', ...segments), 'utf8');
}

function topLevelRootTokenRules(css: string): string[] {
  const parsed = postcss.parse(css);
  const rules: string[] = [];
  parsed.each((node) => {
    if (node.type !== 'rule' || !node.selector.includes(':root')) return;
    const hasToken = node.nodes.some(
      (child) => child.type === 'decl' && child.prop.startsWith('--'),
    );
    if (hasToken) rules.push(node.toString());
  });
  return rules;
}

function installTokenStylesheet(): void {
  const existing = document.getElementById(STYLE_ID);
  if (existing) existing.remove();
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = [
    ...topLevelRootTokenRules(readSource('theme.css')),
    ...topLevelRootTokenRules(readSource('reference', 'reference.css')),
  ].join('\n');
  document.head.appendChild(style);
}

function ThemeProbe() {
  const { settings, updateSettings } = useStore();
  const { resolved } = useTheme(settings.theme, (theme) => updateSettings({ theme }));
  return <output data-testid="resolved-theme">{resolved}</output>;
}

function renderThemedSettings() {
  return render(
    <AccountProfileProvider>
      <AppStoreProvider>
        <SettingsPage />
        <ThemeProbe />
      </AppStoreProvider>
    </AccountProfileProvider>,
  );
}

afterEach(() => {
  document.getElementById(STYLE_ID)?.remove();
  delete document.documentElement.dataset.theme;
});

describe('theme token cascade', () => {
  it('B4 T01 loads stylesheets in theme, reference, override order with a light-safe dark token scope', () => {
    const main = readSource('main.tsx');
    const themeImport = main.indexOf("import './theme.css'");
    const dsImport = main.indexOf("import './reference/ds.css'");
    const referenceImport = main.indexOf("import './reference/reference.css'");

    expect(themeImport).toBeGreaterThan(-1);
    expect(dsImport).toBeGreaterThan(themeImport);
    expect(referenceImport).toBeGreaterThan(dsImport);

    const referenceRoot = postcss.parse(readSource('reference', 'reference.css'));
    const selectors: string[] = [];
    postcss.parse(readSource('theme.css')).walkDecls('--sd-bg', (decl) => {
      if (decl.parent?.type === 'rule') selectors.push(decl.parent.selector);
    });
    expect(selectors).toEqual([":root:not([data-theme='light'])", ":root[data-theme='light']"]);
    referenceRoot.walkDecls(/^--sd-/, (decl) => {
      expect(decl.parent?.type === 'rule' && decl.parent.selector.includes(':root')).toBe(false);
    });
    for (const theme of [":root:not([data-theme='light'])", ":root[data-theme='light']"]) {
      expect(
        referenceRoot.nodes.some(
          (node) =>
            node.type === 'rule' &&
            node.selector === theme &&
            node.nodes.some((child) => child.type === 'decl' && child.prop === '--focus-contour'),
        ),
      ).toBe(true);
    }
  });

  it('B4 T02 T03 computes light tokens and restores dark defaults', () => {
    installTokenStylesheet();
    const root = document.documentElement;
    const computed = () => getComputedStyle(root);

    root.dataset.theme = 'light';
    for (const [name, value] of Object.entries({
      '--sd-bg': '#f6f3e9',
      '--sd-surface': '#fffdf6',
      '--sd-fg': '#123b31',
      '--sd-muted': '#415d53',
      '--sd-accent': '#116057',
      '--sd-accent-fg': '#ffffff',
      '--sd-ring': '#116057',
      '--sd-danger': '#a33235',
      '--sd-warning': '#a33b10',
      '--sd-success': '#216446',
      '--sd-info': '#285e91',
    })) {
      expect(computed().getPropertyValue(name).trim()).toBe(value);
    }
    expect(computed().getPropertyValue('--focus-contour')).toContain('#116057');

    root.dataset.theme = 'dark';
    for (const [name, value] of Object.entries({
      '--sd-bg': '#102b25',
      '--sd-surface': '#193b32',
      '--sd-fg': '#f6f3e9',
      '--sd-muted': '#c1d1c7',
      '--sd-accent': '#85d7bc',
      '--sd-accent-fg': '#102b25',
      '--sd-ring': '#85d7bc',
      '--sd-danger': '#ffa4a0',
      '--sd-info': '#a1d4ff',
    })) {
      expect(computed().getPropertyValue(name).trim()).toBe(value);
    }
    expect(computed().getPropertyValue('--focus-contour')).toContain('#85d7bc');

    delete root.dataset.theme;
    expect(computed().getPropertyValue('--sd-bg').trim()).toBe('#102b25');
  });

  it('B4 T09 T12 keeps text and focus-ring tokens above contrast thresholds in both themes', () => {
    installTokenStylesheet();
    const root = document.documentElement;
    const token = (name: string) => getComputedStyle(root).getPropertyValue(name).trim();
    const assertPairs = (pairs: Array<[string, number]>) => {
      const bg = token('--sd-bg');
      const surface = token('--sd-surface');
      const resolved: Record<string, string> = { '--sd-bg': bg, '--sd-surface': surface };
      for (const [name, min] of pairs) {
        const fgName = name.split('/')[0]!;
        const bgName = name.split('/')[1]!;
        const fg = resolved[fgName] ?? token(fgName);
        const backdrop = resolved[bgName] ?? token(bgName);
        expect(contrastRatio(fg, backdrop), `${fgName} on ${bgName}`).toBeGreaterThanOrEqual(min);
      }
    };

    const textPairs: Array<[string, number]> = [
      ['--sd-fg/--sd-bg', 4.5],
      ['--sd-subtle/--sd-bg', 4.5],
      ['--sd-accent/--sd-bg', 4.5],
      ['--sd-warning/--sd-bg', 4.5],
      ['--sd-fg/--sd-surface', 4.5],
      ['--sd-muted/--sd-surface', 4.5],
      ['--sd-subtle/--sd-surface', 4.5],
      ['--sd-accent-fg/--sd-accent', 4.5],
      ['--sd-danger/--sd-surface', 4.5],
      ['--sd-warning/--sd-surface', 4.5],
      ['--sd-success/--sd-surface', 4.5],
      ['--sd-info/--sd-surface', 4.5],
    ];
    const focusPairs: Array<[string, number]> = [
      ['--sd-ring/--sd-bg', 3],
      ['--sd-border-input/--sd-sunken', 3],
      ['--sd-ring/--sd-surface', 3],
    ];

    root.dataset.theme = 'light';
    assertPairs([...textPairs, ...focusPairs]);

    root.dataset.theme = 'dark';
    assertPairs([
      ...textPairs.filter(([pair]) => pair !== '--sd-accent-fg/--sd-accent'),
      ['--sd-accent-fg/--sd-accent', 4.5],
      ...focusPairs,
    ]);

    const themeCss = readSource('theme.css');
    const referenceCss = readSource('reference', 'reference.css');
    expect(themeCss).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--sd-ring\)/s);
    expect(referenceCss).toMatch(
      /\.win :focus-visible\s*\{[^}]*outline:\s*2px solid var\(--sd-ring\)/s,
    );
    expect(referenceCss).not.toContain('outline: 2px solid #ffbb45');
  });

  it('B4 T08 switches the resolved theme and computed tokens from the Settings appearance tiles', async () => {
    installTokenStylesheet();
    const user = userEvent.setup();
    renderThemedSettings();

    await screen.findByRole('heading', { name: 'Settings' });
    expect(screen.getByTestId('resolved-theme')).toHaveTextContent('dark');

    await user.click(screen.getByRole('button', { name: 'Light' }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
    expect(screen.getByTestId('resolved-theme')).toHaveTextContent('light');
    const group = within(screen.getByRole('group', { name: 'Appearance' }));
    expect(group.getByRole('button', { pressed: true })).toHaveTextContent('Light');
    expect(group.getByRole('button', { pressed: true })).toHaveClass('tile', 'on');
    expect(group.getAllByRole('button', { pressed: false })).toHaveLength(2);
    expect(getComputedStyle(document.documentElement).getPropertyValue('--sd-bg').trim()).toBe(
      '#f6f3e9',
    );

    await user.click(screen.getByRole('button', { name: 'Dark' }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
    expect(screen.getByTestId('resolved-theme')).toHaveTextContent('dark');
    expect(getComputedStyle(document.documentElement).getPropertyValue('--sd-bg').trim()).toBe(
      '#102b25',
    );
  });

  it('moves focus to each Settings section and expands the preferences summary', async () => {
    const user = userEvent.setup();
    renderThemedSettings();
    const index = within(await screen.findByRole('navigation', { name: 'Settings sections' }));
    for (const button of index.getAllByRole('button')) {
      await user.click(button);
      const target = button.getAttribute('aria-controls');
      expect(target).toBeTruthy();
      expect(document.getElementById(target!)).toHaveFocus();
    }
    const preferences = index.getByRole('button', { name: 'Preferences' });
    expect(preferences).toHaveAttribute('aria-expanded', 'true');
    await user.click(preferences);
    expect(preferences).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Records on this device')).toBeNull();
  });
  it('B4 T07 gives every appearance tile an explicit contrast-safe foreground', async () => {
    renderThemedSettings();
    await screen.findByRole('heading', { name: 'Settings' });

    const darkTile = screen.getByRole('button', { name: 'Dark' });
    const lightTile = screen.getByRole('button', { name: 'Light' });
    const systemTile = screen.getByRole('button', { name: 'System' });

    expect(getComputedStyle(darkTile).color).toBe('rgb(242, 241, 238)');
    expect(getComputedStyle(lightTile).color).toBe('rgb(23, 25, 24)');

    const systemLabel = within(systemTile).getByText('System');
    expect(systemLabel.style.background).toBe('var(--sd-surface)');
    expect(systemLabel.style.color).toBe('var(--sd-fg)');
  });
});

describe('B4 Glass component overrides', () => {
  const css = readSource('reference', 'reference.css');
  it('T10 bounds both gradient stops and backs Glass labels', () => {
    const stops = css
      .match(/sg button\.on\s*\{[^}]+linear-gradient\(180deg, (#[a-f0-9]+), (#[a-f0-9]+)/)
      ?.slice(1);
    expect(stops).toHaveLength(2);
    for (const color of stops ?? [])
      expect(contrastRatio('#ffffff', color)).toBeGreaterThanOrEqual(4.5);
    expect(css).toMatch(/\.gl:is\(\.m1, \.m2\)[^{]+\{[^}]+background: rgba\(6, 6, 7, 0.72\)/);
  });
  it('T11 avoids multiplying adjacent day text by low opacity', () => {
    expect(css).toMatch(/\.cal \.d\.o\s*\{\s*opacity: 1/);
    expect(css.match(/\.rdt-day\.outside\s*\{[^}]+/)?.[0]).toContain('var(--sd-muted)');
  });
  it('T45 sizes native controls independently of field widths', () => {
    expect(css).toMatch(
      /input:is\(\[type='radio'\], \[type='checkbox'\]\)\s*\{\s*width: 1.5rem;\s*height: 1.5rem/,
    );
  });
  it('T46 keeps reduced motion overrides for metrics and transitions', () => {
    expect(readSource('features', 'today', 'today.css')).toMatch(
      /prefers-reduced-motion: reduce[\s\S]+hatches i[^}]*transition: none/,
    );
    expect(readSource('theme.css')).toContain('prefers-reduced-motion: reduce');
  });
});
