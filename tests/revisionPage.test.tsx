import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { RevisionPage } from '../src/pages/RevisionPage';
import { AppStoreProvider } from '../src/store/AppStore';

describe('Revision page', () => {
  beforeEach(() => localStorage.clear());

  it('creates, completes, reschedules, and deletes a revision session', async () => {
    const user = userEvent.setup();
    render(
      <AppStoreProvider>
        <RevisionPage />
      </AppStoreProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Plan' }));
    await user.type(screen.getByLabelText('Revision plan title'), 'Algorithms final');
    fireEvent.change(screen.getByLabelText('Revision exam at'), {
      target: { value: '2030-12-20T09:00' },
    });
    fireEvent.change(screen.getByLabelText('Revision session date'), {
      target: { value: '2030-12-10' },
    });
    await user.click(screen.getByRole('button', { name: 'Create plan' }));
    expect(await screen.findByText('Algorithms final')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Complete' }));
    expect(screen.getByText('Completed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reschedule' }));
    fireEvent.change(screen.getByLabelText('Reschedule date'), { target: { value: '2030-12-11' } });
    await user.click(screen.getByRole('button', { name: 'Save session' }));
    expect(screen.getByText(/Wed 11 Dec/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete Algorithms final session' }));
    expect(screen.getByText('No sessions in this plan.')).toBeInTheDocument();
  });
});
