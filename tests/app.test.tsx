import { fireEvent } from '@testing-library/react';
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

  it('does not wire unavailable Invite and Notifications controls to fake actions', async () => {
    const user = userEvent.setup();
    render(<App />);
    await heading(/stay on track today/i);

    const invite = screen.getByRole('button', {
      name: /Invite — community invitations are not available yet/i,
    });
    const notifications = screen.getByRole('button', {
      name: /Notifications — notifications are not available yet/i,
    });
    expect(invite).toBeDisabled();
    expect(notifications).toBeDisabled();

    await user.click(invite);
    await user.click(notifications);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('No new notifications.')).not.toBeInTheDocument();
  });

  it('keeps search available through the keyboard while shell controls stay unavailable', async () => {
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
      const input = screen.getByRole('searchbox');
      fireEvent.change(input, { target: { value: 'absentXYZ' } });
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(screen.getByText(/No matches/)).toBeVisible();
      if (modifier === 'metaKey') fireEvent.keyDown(window, { key: 'k', metaKey: true });
    }
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'Carnot cycle' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await heading('Carnot cycle — key relations');
    expect(location.pathname).toBe('/notes');
    expect(location.search).toBe('');
  });
});
