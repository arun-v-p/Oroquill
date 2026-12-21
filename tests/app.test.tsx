import { setActiveStorageProfile } from '../src/lib/safeStorage';
import { DaylineRuler } from '../src/components/layout/Dayline';
import { Modal } from '../src/components/ui/Modal';
import { act, waitFor, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/App';
import { SEED_KEYS, loadSampleTerm } from '../src/store/seed';

const auth = vi.hoisted(() => ({
  callback: null as
    ((event: string, session: { user: { id: string; email: string } } | null) => void) | null,
  session: { user: { id: 'app-test-user', email: 'student@example.test' } },
}));

vi.mock('../src/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: auth.session }, error: null })),
      onAuthStateChange: vi.fn((callback: typeof auth.callback) => {
        auth.callback = callback;
        callback?.('INITIAL_SESSION', auth.session);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signOut: vi.fn(async () => ({ error: null })),
    },
  },
}));

vi.setConfig({ testTimeout: 15_000 });

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

const ROUTE_LOAD_TIMEOUT = 10_000;
const heading = (name: RegExp | string) =>
  screen.findByRole('heading', { name }, { timeout: ROUTE_LOAD_TIMEOUT });

async function openSection(user: ReturnType<typeof userEvent.setup>, section: string) {
  await user.click(
    within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', {
      name: new RegExp(`^${section}`, 'i'),
    }),
  );
}

async function openPlan(user: ReturnType<typeof userEvent.setup>) {
  await openSection(user, 'Plan');
  await screen.findByRole(
    'navigation',
    { name: 'Section navigation' },
    { timeout: ROUTE_LOAD_TIMEOUT },
  );
}

async function openDestination(user: ReturnType<typeof userEvent.setup>, destination: string) {
  await user.click(
    within(screen.getByRole('navigation', { name: 'Section navigation' })).getByRole('link', {
      name: new RegExp(`^${destination}`, 'i'),
    }),
  );
}

describe('App shell', () => {
  it('renders the shell and navigates by route', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);

    await openSection(user, 'Library');
    await heading(/^notes$/i);
    expect(window.location.pathname).toBe('/notes');
  });

  it('exposes five navigation spaces and section destinations', async () => {
    render(<App />);
    await heading(/stay on track today/i);

    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    for (const [label, path] of [
      ['Today', '/today'],
      ['Plan', '/calendar'],
      ['Study', '/timer'],
      ['Library', '/notes'],
      ['You', '/settings'],
    ]) {
      expect(nav.getByRole('link', { name: label })).toHaveAttribute('href', path);
    }

    const user = userEvent.setup();
    await openPlan(user);
    const sectionNav = within(screen.getByRole('navigation', { name: 'Section navigation' }));
    for (const label of ['Deadlines', 'Timetable', 'Exams']) {
      expect(sectionNav.getByRole('link', { name: label })).toBeInTheDocument();
    }
  });

  it('links to the privacy policy from the account menu and explains important limits', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);

    await user.click(screen.getByRole('button', { name: /^account:/i }));
    const menu = screen.getByRole('region', { name: 'Account menu' });
    await user.click(within(menu).getByRole('menuitem', { name: 'Privacy Policy' }));
    expect(
      await screen.findByRole(
        'heading',
        { level: 2, name: 'Privacy Policy' },
        { timeout: ROUTE_LOAD_TIMEOUT },
      ),
    ).toBeVisible();
    expect(window.location.pathname).toBe('/privacy');
    expect(
      screen.getByText(/offers email-and-password sign-in and account creation through Supabase/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/an account is required to access its workspace/i)).toBeInTheDocument();
    expect(
      screen.getByText(/does not provide passwordless email links or a password-reset flow/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/does not provide anonymous or guest access/i)).toBeInTheDocument();
    expect(screen.getByText(/no user-facing account deletion/i)).toBeInTheDocument();
    expect(screen.getByText(/does not sign you out or clear Supabase/i)).toBeInTheDocument();
    expect(screen.getByText(/integrity checks, not encryption/i)).toBeInTheDocument();
    expect(screen.getByText(/operated by Arun V P, an individual developer/i)).toBeInTheDocument();
    expect(screen.getByText(/intended for users worldwide/i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'vparun.work@gmail.com' })[0]).toHaveAttribute(
      'href',
      'mailto:vparun.work@gmail.com',
    );
    expect(screen.getByText(/Effective date: 5 December 2026/i)).toBeInTheDocument();
  });

  it('links to the terms of service from the account menu', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);

    await user.click(screen.getByRole('button', { name: /^account:/i }));
    await user.click(
      within(screen.getByRole('region', { name: 'Account menu' })).getByRole('menuitem', {
        name: 'Terms of Service',
      }),
    );
    expect(
      await screen.findByRole(
        'heading',
        { level: 2, name: 'Terms of Service' },
        { timeout: ROUTE_LOAD_TIMEOUT },
      ),
    ).toBeVisible();
    expect(window.location.pathname).toBe('/terms');
    expect(screen.getByRole('heading', { name: 'Governing law' })).toBeInTheDocument();
    expect(screen.getByText(/applicable Indian law, with Kerala, India/i)).toBeInTheDocument();
    expect(screen.getByText(/intended for users worldwide/i)).toBeInTheDocument();
    expect(screen.getByText(/not presented as a registered company/i)).toBeInTheDocument();
    expect(
      screen.getByText(/account and authenticated session are required to access the workspace/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/outstanding|must be supplied|not established/i),
    ).not.toBeInTheDocument();
  });

  it('loads a policy route directly beneath the GitHub Pages base path', async () => {
    window.history.replaceState({}, '', '/StudyDesk/privacy');
    render(<App basename="/StudyDesk/" />);

    expect(
      await screen.findByRole(
        'heading',
        { level: 2, name: 'Privacy Policy' },
        { timeout: ROUTE_LOAD_TIMEOUT },
      ),
    ).toBeVisible();
    expect(window.location.pathname).toBe('/StudyDesk/privacy');
  });

  it('marks the active nav item with aria-current', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    await openPlan(user);

    expect(
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Plan' }),
    ).toHaveAttribute('aria-current', 'page');
    expect(
      within(screen.getByRole('navigation', { name: 'Section navigation' })).getByRole('link', {
        name: 'Calendar',
      }),
    ).toHaveAttribute('aria-current', 'page');
  });

  it('adds, completes and reopens a task', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);

    await user.click(screen.getByRole('button', { name: 'Task' }));
    await user.type(screen.getByRole('textbox', { name: 'New task' }), 'Reopen me');
    await user.click(screen.getByRole('button', { name: 'Add task' }));
    await user.click(screen.getByRole('checkbox', { name: 'Mark “Reopen me” as done' }));

    await user.click(screen.getByText('Completed tasks (1)'));
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(screen.getByRole('checkbox', { name: 'Mark “Reopen me” as done' })).toBeInTheDocument();
  });

  it('renders the reference first screen with truthful empty states', async () => {
    render(<App />);
    await heading(/stay on track today/i);
    expect(screen.getByText('Your daily plan')).toBeInTheDocument();
    expect(screen.getAllByText('Your Daily Goals').length).toBeGreaterThan(0);
    expect(screen.getByText('Add a task to start your day.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Priority tasks' })).toBeInTheDocument();
    expect(screen.getByText('No open tasks.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Upcoming deadlines' })).toBeInTheDocument();
    expect(screen.getByText('Nothing due yet.')).toBeInTheDocument();
    expect(screen.getByText(/No classes scheduled for/i)).toBeInTheDocument();
    expect(screen.queryByText(/no pending tasks\. add one above\./i)).not.toBeInTheDocument();
  });

  it('gives every icon-only button an accessible name', async () => {
    render(<App />);
    await heading(/stay on track today/i);
    const unnamed = screen
      .getAllByRole('button')
      .filter(
        (button) =>
          button.querySelector('svg') &&
          !button.textContent?.trim() &&
          !button.getAttribute('aria-label'),
      );
    expect(unnamed.map((button) => button.outerHTML.slice(0, 80))).toEqual([]);
  });

  it('offers real search instead of unavailable Invite and Notifications controls', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    expect(
      screen.queryByRole('button', { name: /^(Invite|Notifications)/i }),
    ).not.toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: 'Search StudyDesk' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: /search/i });
    await waitFor(() => expect(within(dialog).getByRole('combobox')).toHaveFocus());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('keeps search available through the keyboard', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);

    await user.keyboard('{Control>}k{/Control}');
    expect(await screen.findByRole('dialog', { name: /search/i })).toBeInTheDocument();
  });

  it('never suppresses the focus ring with focus:outline-none', async () => {
    render(<App />);
    await heading(/stay on track today/i);
    for (const el of document.querySelectorAll('input, textarea, select, button, a')) {
      expect(el.className, el.outerHTML.slice(0, 90)).not.toMatch(/focus:outline-none/);
    }
  });

  it('labels every form control with a real label', async () => {
    render(<App />);
    await heading(/stay on track today/i);
    for (const el of document.querySelectorAll('input, textarea, select')) {
      const id = el.getAttribute('id');
      const label =
        el.getAttribute('aria-label') ||
        (id && document.querySelector(`label[for="${id}"]`)) ||
        el.closest('label');
      expect(label, el.outerHTML.slice(0, 90)).toBeTruthy();
    }
  });
});

describe('data seeding', () => {
  it('populates every panel from the sample term', async () => {
    loadSampleTerm('replace', true);
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);

    expect(screen.queryByText(/no classes scheduled/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByText(/thermodynamics|linear algebra|study group|materials science/i).length,
    ).toBeGreaterThan(0);

    await openPlan(user);
    await openDestination(user, 'Deadlines');
    await heading(/^deadlines$/i);
    expect(await screen.findByRole('heading', { name: /active deadlines/i })).toBeInTheDocument();
  });

  it('survives malformed localStorage that white-screened the shipped build', async () => {
    for (const key of Object.values(SEED_KEYS)) localStorage.setItem(key, '{}');
    localStorage.setItem('studydesk.notes', 'null');
    localStorage.setItem('studydesk.tasks', '[{"id":"t1","title":"x","completed:fal');

    expect(() => render(<App />)).not.toThrow();
    await heading(/stay on track today/i);
    expect(document.body.textContent?.trim().length ?? 0).toBeGreaterThan(20);
  });
});

describe('timetable rendering', () => {
  it('renders the classes the shipped grid hid', async () => {
    loadSampleTerm('replace', true);
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);

    await openPlan(user);
    await openDestination(user, 'Timetable');

    const grid = await screen.findByLabelText(
      /weekly class timetable/i,
      {},
      { timeout: ROUTE_LOAD_TIMEOUT },
    );

    const labels = Array.from(grid.querySelectorAll('[aria-label]')).map(
      (item) => item.getAttribute('aria-label') ?? '',
    );
    expect(labels.some((label) => label.includes('09:30'))).toBe(true);
    expect(labels.some((label) => label.includes('11:00 to 13:00'))).toBe(true);
    expect(labels.some((label) => label.includes('07:30'))).toBe(true);
    expect(labels.some((label) => label.includes('20:30'))).toBe(true);
    expect(
      labels.filter((label) => label.includes('Thermodynamics')).length,
    ).toBeGreaterThanOrEqual(2);
  });

  describe('notes', () => {
    it('selects a note in the editor while keeping edit separate', async () => {
      loadSampleTerm('replace', true);
      const user = userEvent.setup();
      render(<App />);
      await heading(/stay on track today/i);
      await openSection(user, 'Library');
      await heading(/^notes$/i);

      const title = 'Carnot cycle — key relations';
      await user.click(screen.getByRole('button', { name: new RegExp(title) }));
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Edit note' }));
      const dialog = screen.getByRole('dialog', { name: 'Edit note' });
      expect(within(dialog).getByRole('textbox', { name: 'Note title' })).toHaveValue(title);
    });

    describe('focus timer controls', () => {
      it('offers the reference timer modes and controls', async () => {
        const user = userEvent.setup();
        render(<App />);
        await heading(/stay on track today/i);
        await openSection(user, 'Study');
        await heading(/^focus timer$/i);

        expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument();
        expect(screen.getByText('Space to start / pause')).toBeInTheDocument();
      });

      it('lets a stored task be linked to the next focus session', async () => {
        loadSampleTerm('replace', true);
        const user = userEvent.setup();
        render(<App />);
        await heading(/stay on track today/i);
        await openSection(user, 'Study');
        await heading(/^focus timer$/i);

        const linked = screen.getByLabelText('Linked to');
        expect(linked).toBeInstanceOf(HTMLSelectElement);
        expect((linked as HTMLSelectElement).options.length).toBeGreaterThan(1);
      });
    });
  });

  it('retains focus while typing in the add-class field', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    await openPlan(user);
    await openDestination(user, 'Timetable');
    await user.click(screen.getByRole('button', { name: 'Class' }));

    const subject = screen.getByRole('textbox', { name: 'Subject' });
    await user.type(subject, 'Math');
    expect(subject).toHaveValue('Math');
    expect(subject).toHaveFocus();
  });
});

describe('calendar rendering', () => {
  it('keeps date numbers visible for selected, today, and adjacent dates', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    await openPlan(user);
    const grid = await screen.findByRole('grid', { name: /\d{4}/ });
    const days = screen.getAllByRole('gridcell');

    expect(days.length).toBeGreaterThanOrEqual(28);
    for (const day of days) {
      expect(day.textContent).toMatch(/\d+/);
      expect(getComputedStyle(day).color).not.toBe('transparent');
    }

    const adjacent = days.find((day) => day.classList.contains('o'));
    expect(adjacent).toBeDefined();
    expect(adjacent?.textContent).toMatch(/\d+/);

    const today = days.find((day) => day.getAttribute('aria-current') === 'date');
    expect(today).toBeDefined();
    if (!today) throw new Error('Expected the calendar to contain today');
    await user.click(today);
    expect(today).toHaveAttribute('aria-selected', 'true');
    expect(grid).toBeInTheDocument();
  });
});

describe('theme', () => {
  it('changes the applied theme from the Settings appearance tiles', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    await openSection(user, 'You');
    await heading(/^settings$/i);

    await user.click(screen.getByRole('button', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    await user.click(screen.getByRole('button', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});

describe('B3 routed interactions', () => {
  it('T17 propagates a new timetable entry to Today and Calendar', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    await openPlan(user);
    await openDestination(user, 'Timetable');
    await user.click(await screen.findByRole('button', { name: 'Class' }));
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Shared lecture' } });
    await user.click(screen.getByRole('button', { name: 'Add class' }));
    await openSection(user, 'Today');
    expect(await screen.findByRole('img', { name: /Shared lecture/ })).toBeVisible();
    await openPlan(user);
    expect((await screen.findAllByText('Shared lecture')).length).toBeGreaterThan(0);
  });
  it('T27 retains a running session across routes and ignores Space on Today', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    await openSection(user, 'Study');
    await heading(/^focus timer$/i);
    await user.click(screen.getByRole('button', { name: '15/3' }));
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await openSection(user, 'Today');
    await heading(/stay on track today/i);
    fireEvent.keyDown(document.body, { code: 'Space' });
    await openSection(user, 'Study');
    await heading(/^focus timer$/i);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '15/3' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('T43 T47 opens with either modifier and navigates to the selected note without a query URL', async () => {
    loadSampleTerm('replace', true);
    render(<App />);
    await heading(/stay on track today/i);
    for (const modifier of ['metaKey', 'ctrlKey']) {
      fireEvent.keyDown(window, { key: 'k', [modifier]: true });
      const input = screen.getByRole('combobox', { name: 'Search' });
      fireEvent.change(input, { target: { value: 'absentXYZ' } });
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(screen.getByText(/No matches/)).toBeVisible();
      if (modifier === 'metaKey') fireEvent.keyDown(window, { key: 'k', metaKey: true });
    }
    const input = screen.getByRole('combobox', { name: 'Search' });
    fireEvent.change(input, { target: { value: 'Carnot cycle' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await heading('Carnot cycle — key relations');
    expect(location.pathname).toBe('/notes');
    expect(location.search).toBe('');
  });
});

describe('B4 shell and overlays', () => {
  it('T18 T20 T43 preserves the task draft under Escape in the account menu', async () => {
    const user = userEvent.setup();
    setActiveStorageProfile(auth.session.user.id);
    loadSampleTerm('replace', true);
    render(<App />);
    await heading(/stay on track today/i);
    const edit = screen.getAllByRole('button', { name: /^Edit “/ })[0]!;
    await user.click(edit);
    const input = screen.getByLabelText('Task title');
    expect(input).toHaveFocus();
    await user.type(input, ' draft');
    await user.click(screen.getByRole('button', { name: /^Account:/ }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect((input as HTMLInputElement).value).toContain('draft');
    await user.click(input);
    await user.keyboard('{Escape}');
    expect(edit).toHaveFocus();
  });
  it.each([
    [390, 844, 'T25 T28'],
    [1280, 800, 'T29'],
    [1920, 1080, 'T30'],
    [320, 800, 'T31'],
  ])('%i x %i %s keeps all spaces and skip target in the same shell', async (width, height) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    try {
      render(<App />);
      await heading(/stay on track today/i);
      expect(
        within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link'),
      ).toHaveLength(5);
      expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
        'href',
        '#' + screen.getByRole('main').id,
      );
      // No scroll container now. Tab from the last quick action straight into the schedule.
      const schedule = screen.getByRole('region', { name: 'Daily schedule' });
      screen.getByRole('link', { name: 'Start focus' }).focus();
      await userEvent.tab();
      expect(
        within(schedule).getByRole('link', { name: 'Add a class in Timetable' }),
      ).toHaveFocus();
      expect(document.querySelector('.dayline-ruler')).toBeNull();
      expect(within(schedule).getByRole('img', { name: /Current time/ })).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('T26 T27 T35 T37 T38 exposes named controls and current spaces across all ten routes', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    await user.tab();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveFocus();
    for (const [space, paths] of Object.entries({
      Today: ['today'],
      Plan: ['calendar', 'deadlines', 'timetable', 'exams'],
      Study: ['timer', 'revision'],
      Library: ['notes', 'materials'],
      You: ['settings'],
    })) {
      await openSection(user, space);
      for (const [i, path] of paths.entries()) {
        if (i) await openDestination(user, path);
        await within(screen.getByRole('navigation', { name: 'Main' })).findByRole(
          'link',
          { name: space, current: 'page' },
          { timeout: ROUTE_LOAD_TIMEOUT },
        );
        expect(location.pathname).toBe('/' + path);
        expect(
          within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', {
            current: 'page',
          }),
        ).toHaveTextContent(space);
        if (paths.length > 1)
          await waitFor(
            () =>
              expect(
                within(screen.getByRole('navigation', { name: 'Section navigation' })).getByRole(
                  'link',
                  { current: 'page' },
                ),
              ).toHaveAttribute('href', '/' + path),
            { timeout: ROUTE_LOAD_TIMEOUT },
          );
        if (path === 'timer') {
          await user.click(await screen.findByText('Custom'));
          expect(screen.getByLabelText('Custom focus minutes')).toBeEnabled();
        }
      }
    }
  });
  it('T42 wraps modal focus and restores the invoking link', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    const link = screen.getByRole('link', { name: 'Study' });
    link.focus();
    await user.keyboard('{Control>}k{/Control}');
    const box = screen.getByRole('combobox', { name: 'Search' });
    expect(box).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Close dialog' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(box).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(link).toHaveFocus();
    expect(document.body.style.overflow).not.toBe('hidden');
  });
  it('T47 T48 checks axe structure on the signed-in shell, menus, forms and palette', async () => {
    const axe = (await import('axe-core')).default;
    const scan = async () => {
      const result = await axe.run(document.body, {
        runOnly: {
          type: 'rule',
          values: [
            'aria-required-parent',
            'aria-required-children',
            'aria-valid-attr-value',
            'aria-allowed-attr',
            'button-name',
            'label',
            'nested-interactive',
            'aria-dialog-name',
            'aria-input-field-name',
          ],
        },
      });
      expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    };
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);
    await openSection(user, 'You');
    await heading('Settings');
    for (const name of ['Dark', 'Light']) {
      await user.click(screen.getByRole('button', { name }));
      await scan();
    }
    await user.click(screen.getByRole('button', { name: /^Account:/ }));
    await scan();
    await user.keyboard('{Escape}');
    await user.keyboard('{Control>}k{/Control}');
    await scan();
  });
});

it('B4 T42 closes only the top dialog and restores focus in reverse order', async () => {
  const user = userEvent.setup();
  const closeOuter = vi.fn(),
    closeInner = vi.fn();
  const dialogs = (inner: boolean) => (
    <>
      <Modal open onClose={closeOuter} title="Outer">
        <button>Open nested</button>
      </Modal>
      <Modal open={inner} onClose={closeInner} title="Inner">
        <button>Done</button>
      </Modal>
    </>
  );
  const view = render(dialogs(false));
  const trigger = screen.getByText('Open nested');
  trigger.focus();
  view.rerender(dialogs(true));
  await user.keyboard('{Escape}');
  expect(closeOuter).not.toHaveBeenCalled();
  expect(closeInner).toHaveBeenCalledTimes(1);
  view.rerender(dialogs(false));
  expect(trigger).toHaveFocus();
  expect(document.body.style.overflow).toBe('hidden');
  await user.keyboard('{Escape}');
  expect(closeOuter).toHaveBeenCalledTimes(1);
});

it('positions local noon halfway across the ruler, rolls over and releases its timer', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 0, 1, 12));
    const { unmount } = render(<DaylineRuler />);
    expect(screen.getByLabelText('Local time 12:00')).toHaveStyle({ left: '50%' });
    vi.setSystemTime(new Date(2026, 0, 1, 23, 59));
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByLabelText('Local time 00:00')).toHaveStyle({ left: '0%' });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
