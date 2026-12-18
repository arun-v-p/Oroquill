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
  it('loads stylesheets in theme, reference, override order with a light-safe dark token scope', () => {
    const main = readSource('main.tsx');
    const themeImport = main.indexOf("import './theme.css'");
    const dsImport = main.indexOf("import './reference/ds.css'");
    const referenceImport = main.indexOf("import './reference/reference.css'");

    expect(themeImport).toBeGreaterThan(-1);
    expect(dsImport).toBeGreaterThan(themeImport);
    expect(referenceImport).toBeGreaterThan(dsImport);

    const referenceRoot = postcss.parse(readSource('reference', 'reference.css'));
    const darkTokenSelectors: string[] = [];
    const lightTokenSelectors: string[] = [];
    referenceRoot.each((node) => {
      if (node.type !== 'rule') return;
      const hasDarkDesignToken = node.nodes.some(
        (child) => child.type === 'decl' && child.prop === '--sd-bg',
      );
      const hasLightOnlyToken = node.nodes.some(
        (child) => child.type === 'decl' && child.prop === '--timer-stage-bg',
      );
      if (hasDarkDesignToken) darkTokenSelectors.push(node.selector);
      if (node.selector === ":root[data-theme='light']" && hasLightOnlyToken) {
        lightTokenSelectors.push(node.selector);
      }
    });

    // The reference dark tokens must never match the resolved light theme, so
    // theme.css light tokens win regardless of reference.css being loaded last.
    expect(darkTokenSelectors).toEqual([":root:not([data-theme='light'])"]);
    expect(lightTokenSelectors).toEqual([":root[data-theme='light']"]);
    const lightRule = referenceRoot.nodes.find(
      (node) => node.type === 'rule' && node.selector === ":root[data-theme='light']",
    );
    expect(lightRule?.type).toBe('rule');
    if (lightRule?.type === 'rule') {
      expect(
        lightRule.nodes.some((child) => child.type === 'decl' && child.prop.startsWith('--sd-')),
      ).toBe(false);
    }
  });

  it('computes light tokens over the reference dark block and restores dark defaults', () => {
    installTokenStylesheet();
    const root = document.documentElement;
    const computed = () => getComputedStyle(root);

    root.dataset.theme = 'light';
    for (const [name, value] of Object.entries({
      '--sd-bg': '#fafaf8',
      '--sd-surface': '#ffffff',
      '--sd-fg': '#171918',
      '--sd-muted': '#626763',
      '--sd-accent': '#3157d5',
      '--sd-accent-fg': '#ffffff',
      '--sd-ring': '#3157d5',
      '--sd-danger': '#b24747',
      '--sd-warning': '#91651f',
      '--sd-success': '#347a55',
      '--sd-info': '#285e91',
    })) {
      expect(computed().getPropertyValue(name).trim()).toBe(value);
    }
    expect(computed().getPropertyValue('--timer-stage-bg')).toContain('#eef2fb');

    root.dataset.theme = 'dark';
    for (const [name, value] of Object.entries({
      '--sd-bg': '#060607',
      '--sd-surface': '#101012',
      '--sd-fg': '#f2f1ee',
      '--sd-muted': '#c9c8cc',
      '--sd-accent': '#ffb02e',
      '--sd-accent-fg': '#111111',
      '--sd-ring': '#ffb02e',
      '--sd-danger': '#e8588f',
      '--sd-info': '#4f9dff',
    })) {
      expect(computed().getPropertyValue(name).trim()).toBe(value);
    }
    expect(computed().getPropertyValue('--timer-stage-bg')).toContain('#33404f');

    delete root.dataset.theme;
    expect(computed().getPropertyValue('--sd-bg').trim()).toBe('#060607');
  });

  it('keeps text and focus-ring tokens above contrast thresholds in both themes', () => {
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

  it('switches the resolved theme and computed tokens from the Settings appearance tiles', async () => {
    installTokenStylesheet();
    const user = userEvent.setup();
    renderThemedSettings();

    await screen.findByRole('heading', { name: 'Settings' });
    expect(screen.getByTestId('resolved-theme')).toHaveTextContent('dark');

    await user.click(screen.getByRole('button', { name: 'Light' }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
    expect(screen.getByTestId('resolved-theme')).toHaveTextContent('light');
    expect(getComputedStyle(document.documentElement).getPropertyValue('--sd-bg').trim()).toBe(
      '#fafaf8',
    );

    await user.click(screen.getByRole('button', { name: 'Dark' }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
    expect(screen.getByTestId('resolved-theme')).toHaveTextContent('dark');
    expect(getComputedStyle(document.documentElement).getPropertyValue('--sd-bg').trim()).toBe(
      '#060607',
    );
  });

  it('gives every appearance tile an explicit contrast-safe foreground', async () => {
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
