import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialsPage } from '../src/pages/MaterialsPage';
import { AppStoreProvider } from '../src/store/AppStore';
import { MATERIALS_KEY, materialBlobs } from '../src/store/materials';

function seedMaterials() {
  const now = '2026-01-01T00:00:00.000Z';
  localStorage.setItem(
    MATERIALS_KEY,
    JSON.stringify({
      v: 1,
      data: {
        subjects: [{ id: 'subject-1', name: 'General', createdAt: now, updatedAt: now }],
        folders: [
          {
            id: 'folder-python',
            subjectId: 'subject-1',
            name: 'Python',
            parentFolderId: null,
            createdAt: now,
            updatedAt: now,
          },
        ],
        files: [
          {
            id: 'file-1',
            blobId: 'blob-1',
            subjectId: 'subject-1',
            folderId: 'folder-python',
            name: 'lecture.pdf',
            kind: 'pdf',
            mimeType: 'application/pdf',
            sizeBytes: 2048,
            lastModified: 1,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'file-2',
            blobId: 'blob-2',
            subjectId: 'subject-1',
            folderId: null,
            name: 'notes.md',
            kind: 'md',
            mimeType: 'text/markdown',
            sizeBytes: 512,
            lastModified: 1,
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
    }),
  );
}

function storedMaterials() {
  const raw = localStorage.getItem(MATERIALS_KEY);
  return (
    JSON.parse(raw ?? '{}') as {
      data: {
        subjects: Array<{ id: string; name: string }>;
        folders: Array<{ id: string; name: string }>;
        files: Array<{ id: string; name: string; folderId: string | null }>;
      };
    }
  ).data;
}

function renderPage() {
  return render(
    <AppStoreProvider>
      <MaterialsPage />
    </AppStoreProvider>,
  );
}

describe('Materials custom folder actions', () => {
  let blobStore: {
    put: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    listIds: ReturnType<typeof vi.fn>;
    replaceAll: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    localStorage.clear();
    seedMaterials();
    blobStore = {
      put: vi.fn(async (id: string) => id),
      get: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
      listIds: vi.fn(async () => []),
      replaceAll: vi.fn(async () => undefined),
    };
    vi.spyOn(materialBlobs, 'forProfile').mockImplementation(
      () => blobStore as unknown as ReturnType<typeof materialBlobs.forProfile>,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('offers a menu trigger only for custom folders and hides actions until opened', () => {
    renderPage();

    expect(screen.getByRole('button', { name: 'All files' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unfiled' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rename folder/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete folder/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    const trigger = screen.getByRole('button', { name: 'Folder options for Python' });
    expect(trigger).toHaveTextContent('⋯');
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByRole('button', { name: /^Folder options for / })).toHaveLength(1);
    expect(
      screen.queryByRole('button', { name: /Folder options for (All files|Unfiled)/ }),
    ).not.toBeInTheDocument();
  });

  it('trims and validates folder rename from the options menu', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Folder options for Python' }));
    expect(screen.getByRole('button', { name: 'Folder options for Python' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const menu = screen.getByRole('menu', { name: 'Options for Python' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Rename', 'Delete']);

    await user.click(within(menu).getByRole('menuitem', { name: 'Rename' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    const dialog = screen.getByRole('dialog', { name: 'Rename folder' });
    const input = within(dialog).getByRole('textbox', { name: 'Folder name' });
    expect(input).toHaveValue('Python');

    await user.clear(input);
    await user.type(input, '   ');
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('A folder name is required.');
    expect(storedMaterials().folders[0]?.name).toBe('Python');

    await user.clear(input);
    await user.type(input, '  Advanced Python  ');
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }));

    expect(storedMaterials().folders[0]?.name).toBe('Advanced Python');
    expect(screen.queryByRole('dialog', { name: 'Rename folder' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Folder options for Python' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Folder options for Advanced Python' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Advanced Python/ })).toHaveTextContent(
      'Advanced Python · 1',
    );
  });

  it('confirms folder deletion from the options menu, moves files to Unfiled, and keeps blobs', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /^Python/ }));
    expect(screen.getByText('lecture.pdf')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Folder options for Python' }));
    const menu = screen.getByRole('menu', { name: 'Options for Python' });
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    const dialog = screen.getByRole('dialog', { name: 'Delete folder Python?' });
    expect(within(dialog).getByText(/move to Unfiled/)).toBeInTheDocument();
    expect(storedMaterials().folders).toHaveLength(1);
    expect(blobStore.delete).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(storedMaterials().folders).toHaveLength(0));
    expect(storedMaterials().files).toHaveLength(2);
    expect(storedMaterials().files.find((file) => file.id === 'file-1')?.folderId).toBeNull();
    expect(blobStore.delete).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: 'Folder options for Python' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unfiled' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('lecture.pdf')).toBeInTheDocument();
    expect(screen.getByText('notes.md')).toBeInTheDocument();
  });

  it('supports arrow-key navigation and closes on Escape or outside click', async () => {
    const user = userEvent.setup();
    renderPage();

    const trigger = screen.getByRole('button', { name: 'Folder options for Python' });
    await user.click(trigger);

    const rename = screen.getByRole('menuitem', { name: 'Rename' });
    const remove = screen.getByRole('menuitem', { name: 'Delete' });
    await waitFor(() => expect(rename).toHaveFocus());

    await user.keyboard('{ArrowDown}');
    expect(remove).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(rename).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();

    trigger.focus();
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Rename' })).toHaveFocus());

    await user.click(screen.getByRole('heading', { name: 'Folders' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('filters the atlas by subject and uploads into that subject', async () => {
    const meta = storedMaterials();
    meta.subjects.push({ ...meta.subjects[0]!, id: 'botany', name: 'Botany' });
    localStorage.setItem(MATERIALS_KEY, JSON.stringify({ v: 1, data: meta }));
    renderPage();
    const toggle = screen.getByRole('button', { name: 'Subjects & folders' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Botany/ }));
    expect(screen.queryByText('lecture.pdf')).toBeNull();
    fireEvent.change(screen.getByLabelText('Upload study material'), {
      target: { files: [new File(['leaf'], 'field.md')] },
    });
    expect(await screen.findByText('field.md')).toBeVisible();
    expect(storedMaterials().files.find((f) => f.name === 'field.md')).toMatchObject({
      subjectId: 'botany',
      folderId: null,
    });
    fireEvent.click(screen.getByRole('button', { name: 'All files' }));
    expect(screen.getByText('lecture.pdf')).toBeVisible();
  });
  it('T28 processes dropped files, picker and per-file errors', async () => {
    renderPage();
    const choose = screen.getByLabelText('Upload study material');
    const click = vi.spyOn(choose, 'click');
    const zone = screen.getByRole('button', { name: /Drop files/ });
    fireEvent.click(zone);
    expect(click).toHaveBeenCalled();
    fireEvent.drop(zone, {
      dataTransfer: {
        files: [
          new File(['bad'], 'bad.exe'),
          new File(['one'], 'one.md'),
          new File(['two'], 'two.txt'),
        ],
      },
    });
    expect(await screen.findByText('two.txt')).toBeVisible();
    expect(screen.getByText('one.md')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('bad.exe');
    fireEvent.change(choose, { target: { files: [new File(['three'], 'three.docx')] } });
    expect(await screen.findByText('three.docx')).toBeVisible();
    expect(screen.queryByText('Uploaded')).toBeNull();
  });
  it('T29 previews escaped text and revokes its download URL', async () => {
    const revoke = vi.fn();
    class PreviewURL extends URL {
      static createObjectURL = () => 'blob:preview';
      static revokeObjectURL = revoke;
    }
    vi.stubGlobal('URL', PreviewURL);
    try {
      blobStore.get.mockResolvedValue(new Blob(['<b>Notes</b>'.padEnd(512)]));
      renderPage();
      fireEvent.click(screen.getAllByText('Open')[1]!);
      expect(await screen.findByText('<b>Notes</b>')).toBeVisible();
      expect(screen.getByText('Download')).toHaveAttribute('download', 'notes.md');
      fireEvent.click(screen.getByText('Close preview'));
      expect(revoke).toHaveBeenCalledWith('blob:preview');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('T30 reports missing bytes and never offers a broken download', async () => {
    renderPage();
    fireEvent.click(screen.getAllByText('Open')[0]!);
    expect(await screen.findByRole('alert')).toHaveTextContent(/missing/);
    expect(screen.queryByText('Download')).toBeNull();
  });
  it('T31 renames and moves a file without changing identity', () => {
    renderPage();
    fireEvent.click(screen.getAllByText('Rename')[0]!);
    fireEvent.change(screen.getByLabelText('File name'), { target: { value: 'Outline.pdf' } });
    fireEvent.click(screen.getByText('Save name'));
    fireEvent.change(screen.getByLabelText('Move Outline.pdf to folder'), {
      target: { value: '' },
    });
    expect(storedMaterials().files[0]).toMatchObject({
      name: 'Outline.pdf',
      folderId: null,
      id: 'file-1',
      blobId: 'blob-1',
    });
  });
  it('T32 restores original metadata and bytes on Undo', async () => {
    const bytes = new Blob([new Uint8Array(2048)]);
    blobStore.get.mockResolvedValue(bytes);
    renderPage();
    const original = storedMaterials().files;
    fireEvent.click(screen.getByLabelText('Delete lecture.pdf'));
    fireEvent.click(await screen.findByText('Undo'));
    await waitFor(() => expect(storedMaterials().files).toEqual(original));
    expect(blobStore.put).toHaveBeenCalledWith('blob-1', bytes);
  });
  it('T33 distinguishes failed upload and partial cleanup', async () => {
    blobStore.put.mockRejectedValue(new Error('Quota exhausted'));
    blobStore.delete.mockRejectedValue(new Error('blocked'));
    renderPage();
    fireEvent.change(screen.getByLabelText('Upload study material'), {
      target: { files: [new File(['x'], 'failed.txt')] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Quota exhausted');
    expect(storedMaterials().files).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('Delete lecture.pdf'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('cleanup failed'));
    expect(storedMaterials().files).toHaveLength(1);
    expect(screen.queryByText('Undo')).toBeNull();
  });
  it('T34 / B3 T35 validates links before adding', () => {
    renderPage();
    fireEvent.click(screen.getByLabelText('Add resource link'));
    fireEvent.change(screen.getByLabelText('Link title'), { target: { value: 'Reference' } });
    const url = screen.getByLabelText('Link URL');
    fireEvent.change(url, { target: { value: 'ftp://example.org' } });
    fireEvent.click(screen.getByText('Save link'));
    expect(screen.getByRole('alert')).toHaveTextContent('HTTPS');
    fireEvent.change(url, { target: { value: 'https://example.org' } });
    fireEvent.click(screen.getByText('Save link'));
    expect(screen.getByRole('link', { name: 'Reference' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Add link' })).toBeNull();
  });
});
