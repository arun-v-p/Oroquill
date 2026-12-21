import { vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ResourceSharing } from '../src/features/sharing/ResourceSharing';
import { AppStoreProvider, KEYS, useStore } from '../src/store/AppStore';

const existing = {
  id: 'existing-resource',
  title: 'Existing guide',
  url: 'https://example.org/guide',
  description: 'Keep this unchanged',
  subject: 'Biology',
  category: 'Reading',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const incomingList = JSON.stringify({
  format: 'studydesk-resource-list',
  version: 1,
  resources: [
    {
      title: 'Updated guide',
      url: 'https://example.org/guide/#section',
      description: 'Possible duplicate',
      subject: 'Biology',
      category: 'Reading',
    },
    {
      title: 'New guide',
      url: 'https://example.org/new',
      description: '<img src=x onerror=alert(1)>',
      subject: 'Chemistry',
      category: 'Reference',
    },
  ],
});

function SharingHarness() {
  const { studyResources } = useStore();
  return (
    <>
      <ResourceSharing />
      <output aria-label="Saved resources">{JSON.stringify(studyResources.items)}</output>
    </>
  );
}

describe('resource sharing import flow', () => {
  it('T38 previews unsafe-looking text, defaults duplicates off, and adds selected items without replacing', async () => {
    localStorage.setItem(KEYS.studyResources, JSON.stringify({ v: 2, data: [existing] }));
    const user = userEvent.setup();
    render(
      <AppStoreProvider>
        <SharingHarness />
      </AppStoreProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Import shared resource list' }));
    const file = new File([incomingList], 'resources.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => incomingList });
    fireEvent.change(screen.getByLabelText('Choose a shared resource list JSON file'), {
      target: { files: [file] },
    });

    const dialog = await screen.findByRole('dialog', { name: 'Import shared resource list' });
    expect(within(dialog).getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(within(dialog).queryByRole('img')).not.toBeInTheDocument();
    const possibleDuplicate = within(dialog).getByRole('checkbox', {
      name: 'Import Updated guide as a new duplicate',
    });
    expect(possibleDuplicate).not.toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'Import New guide' })).toBeChecked();

    await user.click(possibleDuplicate);
    await user.click(within(dialog).getByRole('button', { name: 'Import 2 resources' }));

    await waitFor(() => {
      const records = JSON.parse(screen.getByLabelText('Saved resources').textContent ?? '[]');
      expect(records).toHaveLength(3);
      expect(records[0]).toEqual(existing);
      expect(records[1].id).not.toBe(existing.id);
      expect(records[1].title).toBe('Updated guide');
      expect(records[2].title).toBe('New guide');
    });
  });

  it('shows unsupported-version errors without adding records', async () => {
    const payload = JSON.stringify({
      format: 'studydesk-resource-list',
      version: 99,
      resources: [],
    });
    const user = userEvent.setup();
    render(
      <AppStoreProvider>
        <SharingHarness />
      </AppStoreProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Import shared resource list' }));
    const file = new File([payload], 'future.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => payload });
    fireEvent.change(screen.getByLabelText('Choose a shared resource list JSON file'), {
      target: { files: [file] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('version 99 is not supported');
    expect(screen.getByLabelText('Saved resources')).toHaveTextContent('[]');
  });
});

describe('B3 reviewed transfers', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      KEYS.studyResources,
      JSON.stringify([{ ...existing, tags: ['PrivateTag'] }]),
    );
  });
  const mount = () =>
    render(
      <AppStoreProvider>
        <SharingHarness />
      </AppStoreProvider>,
    );
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  it('T36 T37 cancels without downloads and exports only reviewed fields with fresh tag consent', async () => {
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const blobs: Blob[] = [];
    const Original = URL;
    class TestURL extends Original {
      static createObjectURL(blob: Blob) {
        blobs.push(blob);
        return 'blob:test';
      }
      static revokeObjectURL() {}
    }
    vi.stubGlobal('URL', TestURL);
    try {
      mount();
      const open = () => click('Export shareable resource list');
      open();
      fireEvent.click(screen.getByRole('checkbox'));
      click('Cancel');
      expect(download).not.toHaveBeenCalled();
      expect(blobs).toHaveLength(0);
      open();
      expect(screen.getByRole('checkbox')).not.toBeChecked();
      click('Download JSON');
      open();
      fireEvent.click(screen.getByRole('checkbox'));
      click('Download JSON');
      expect(download).toHaveBeenCalledTimes(2);
      const read = (blob: Blob) =>
        new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.readAsText(blob);
        });
      const first = JSON.parse(await read(blobs[0]!));
      expect(Object.keys(first.resources[0]).sort()).toEqual([
        'category',
        'description',
        'subject',
        'title',
        'url',
      ]);
      expect(JSON.parse(await read(blobs[1]!)).resources[0].tags).toEqual(['PrivateTag']);
    } finally {
      download.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  it('T39 ignores a canceled file read after reopening', async () => {
    mount();
    let finish!: (s: string) => void;
    const text = new Promise<string>((resolve) => {
      finish = resolve;
    });
    click('Import shared resource list');
    fireEvent.change(screen.getByLabelText('Choose a shared resource list JSON file'), {
      target: { files: [{ size: 1, text: () => text }] },
    });
    click('Cancel');
    click('Import shared resource list');
    await act(async () => {
      finish(incomingList);
      await text;
    });
    expect(screen.queryByText('New guide')).toBeNull();
    expect(screen.getByLabelText('Saved resources')).not.toHaveTextContent('New guide');
  });
});
