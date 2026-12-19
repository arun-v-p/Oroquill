import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialsPage } from '../src/pages/MaterialsPage';
import { AppStoreProvider } from '../src/store/AppStore';
import { MATERIALS_KEY, materialBlobs } from '../src/store/materials';

interface StoredMaterials {
  subjects: Array<{ id: string; name: string }>;
  folders: Array<{ id: string; name: string; subjectId: string }>;
  files: Array<{ id: string; name: string; subjectId: string; folderId: string | null }>;
}

function readStoredMaterials(): StoredMaterials {
  const raw = localStorage.getItem(MATERIALS_KEY);
  if (!raw) return { subjects: [], folders: [], files: [] };
  return (JSON.parse(raw) as { data: StoredMaterials }).data;
}

describe('Materials folder creation', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(materialBlobs, 'forProfile').mockImplementation(
      () =>
        ({
          put: vi.fn(async (id: string) => id),
          get: vi.fn(async () => undefined),
          delete: vi.fn(async () => undefined),
          listIds: vi.fn(async () => []),
          replaceAll: vi.fn(async () => undefined),
        }) as unknown as ReturnType<typeof materialBlobs.forProfile>,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates folders, shows counts, strictly filters files, and uploads into the selected folder', async () => {
    const user = userEvent.setup();
    render(
      <AppStoreProvider>
        <MaterialsPage />
      </AppStoreProvider>,
    );

    expect(screen.getByText('No folders yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All files' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByRole('button', { name: '+ Folder' }));
    const nameInput = screen.getByRole('textbox', { name: 'Folder name' });

    await user.type(nameInput, '   ');
    await user.click(screen.getByRole('button', { name: 'Create folder' }));
    expect(screen.getByRole('alert')).toHaveTextContent('A folder name is required.');
    expect(readStoredMaterials().folders).toHaveLength(0);

    await user.clear(nameInput);
    await user.type(nameInput, 'Semester notes');
    await user.click(screen.getByRole('button', { name: 'Create folder' }));

    expect(screen.queryByRole('textbox', { name: 'Folder name' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Semester notes/ })).toHaveTextContent(
      'Semester notes · 0',
    );
    let stored = readStoredMaterials();
    expect(stored.subjects).toHaveLength(1);
    expect(stored.subjects[0]?.name).toBe('General');
    expect(stored.folders).toHaveLength(1);
    expect(stored.folders[0]).toMatchObject({
      name: 'Semester notes',
      subjectId: stored.subjects[0]?.id,
    });

    await user.click(screen.getByRole('button', { name: '+ Folder' }));
    await user.type(screen.getByRole('textbox', { name: 'Folder name' }), 'Python');
    await user.click(screen.getByRole('button', { name: 'Create folder' }));
    expect(screen.getByRole('button', { name: /^Python/ })).toHaveTextContent('Python · 0');

    await user.click(screen.getByRole('button', { name: /^Python/ }));
    expect(screen.getByRole('button', { name: /^Python/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('No files in "Python" yet.')).toBeInTheDocument();

    const file = new File(['notes'], 'lecture.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Upload study material'), {
      target: { files: [file] },
    });
    expect(await screen.findByText('lecture.pdf')).toBeInTheDocument();
    await waitFor(() => expect(readStoredMaterials().files).toHaveLength(1));

    stored = readStoredMaterials();
    const pythonFolder = stored.folders.find((folder) => folder.name === 'Python');
    const semesterFolder = stored.folders.find((folder) => folder.name === 'Semester notes');
    expect(stored.files[0]?.subjectId).toBe(stored.subjects[0]?.id);
    expect(stored.files[0]?.folderId).toBe(pythonFolder?.id);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Python/ })).toHaveTextContent('Python · 1'),
    );

    await user.click(screen.getByRole('button', { name: /^Semester notes/ }));
    expect(screen.queryByText('lecture.pdf')).not.toBeInTheDocument();
    expect(screen.getByText('No files in "Semester notes" yet.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Unfiled' }));
    expect(screen.getByText('No unfiled files.')).toBeInTheDocument();
    expect(screen.queryByText('lecture.pdf')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'All files' }));
    expect(screen.getByText('lecture.pdf')).toBeInTheDocument();
    const folderSelect = screen.getByRole('combobox', {
      name: 'Move lecture.pdf to folder',
    });
    expect(
      within(folderSelect).getByRole('option', { name: 'Semester notes' }),
    ).toBeInTheDocument();
    await user.selectOptions(folderSelect, 'Semester notes');
    expect(readStoredMaterials().files[0]?.folderId).toBe(semesterFolder?.id);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Semester notes/ })).toHaveTextContent(
        'Semester notes · 1',
      );
      expect(screen.getByRole('button', { name: /^Python/ })).toHaveTextContent('Python · 0');
    });
  });
});
