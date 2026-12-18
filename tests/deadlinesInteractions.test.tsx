import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { DeadlinesPage } from '../src/pages/DeadlinesPage';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { SCHEMA_VERSION } from '../src/store/usePersistentState';
import type { Deadline } from '../src/types';

function renderPage() {
  return render(
    <AppStoreProvider>
      <DeadlinesPage />
    </AppStoreProvider>,
  );
}

describe('Deadlines interactions', () => {
  beforeEach(() => localStorage.clear());

  it('rejects a whitespace quick add and groups completed deadlines with reopening', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText('Quick add'), '   ');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Deadline title is required.');

    const items: Deadline[] = [
      {
        id: 'done',
        title: 'Finished report',
        subject: '',
        description: '',
        dueDate: '2030-01-01',
        dueTime: '',
        priority: 'medium',
        completed: true,
        createdAt: '2029-01-01T00:00:00.000Z',
      },
    ];
    localStorage.setItem(KEYS.deadlines, JSON.stringify({ v: SCHEMA_VERSION, data: items }));
    window.dispatchEvent(new StorageEvent('storage', { key: KEYS.deadlines }));
    // A fresh provider reads the persisted completed row.
    renderPage();
    expect(screen.getAllByText('Completed').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(screen.getAllByText('Upcoming').length).toBeGreaterThan(0);
  });
});
