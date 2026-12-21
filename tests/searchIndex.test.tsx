import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SearchPalette } from '../src/components/SearchPalette';
import { AppStoreProvider, KEYS } from '../src/store/AppStore';
import { setActiveStorageProfile, storageForProfile } from '../src/lib/safeStorage';
import { MATERIALS_KEY, materialBlobs } from '../src/store/materials';
import { EXAM_TIMETABLE_KEY } from '../src/store/examTimetable';

const base = { id: 'a', createdAt: 'now', updatedAt: 'now' };
const date = '2029-04-03';
const put = (key: string, row: unknown) => localStorage.setItem(key, JSON.stringify([row]));
function mount() {
  return render(
    <MemoryRouter>
      <AppStoreProvider>
        <SearchPalette open onClose={() => {}} />
      </AppStoreProvider>
    </MemoryRouter>,
  );
}
function search(value: string) {
  fireEvent.change(screen.getByRole('combobox', { name: 'Search' }), { target: { value } });
  return screen.queryAllByRole('option').map((el) => el.textContent);
}
const metadata = {
  v: 1,
  data: {
    subjects: [{ ...base, name: 'Geography' }],
    folders: [{ ...base, subjectId: 'a', parentFolderId: null, name: 'Fieldwork' }],
    files: [
      {
        ...base,
        subjectId: 'a',
        folderId: 'a',
        blobId: 'blob',
        name: 'Glacier.pdf',
        kind: 'pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2,
        lastModified: 0,
      },
    ],
  },
};
describe('B3 search', () => {
  beforeEach(() => localStorage.clear());
  it('distinguishes identically named records and keeps arrow navigation in the search field', () => {
    put(KEYS.notes, { ...base, title: 'Seminar', content: '', tags: [] });
    put(KEYS.tasks, { ...base, title: 'Seminar', completed: false });
    mount();
    search('Seminar');
    expect(screen.getByRole('option', { name: 'Seminar, Note' })).toBeVisible();
    expect(screen.getByRole('option', { name: /Seminar, Task/ })).toBeVisible();
    const box = screen.getByRole('combobox');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box).toHaveFocus();
    const active = screen.getByRole('option', { selected: true });
    expect(box).toHaveAttribute('aria-activedescendant', active.id);
    expect(active.querySelector('.search-kind')).toHaveAttribute('data-label', 'Task');
  });
  it('T44 matches full bodies, tags, subtasks and room names', () => {
    put(KEYS.notes, {
      ...base,
      title: 'Book',
      content: 'x'.repeat(90) + 'appendix',
      tags: ['tagged'],
    });
    put(KEYS.tasks, {
      ...base,
      title: 'Outline',
      completed: false,
      subtasks: [{ id: 's', title: 'Hypothesis' }],
    });
    put(KEYS.timetable, {
      ...base,
      subject: 'Geology',
      room: 'Auditorium',
      day: 4,
      startTime: '11:00',
      endTime: '12:00',
    });
    mount();
    expect(search('appendix')[0]).toContain('Book');
    expect(search('tagged')[0]).toContain('Book');
    expect(search('Hypothesis')[0]).toContain('Outline');
    expect(search('Auditorium')[0]).toContain('Geology');
  });
  it('T45 finds exams, notes, events, revision plans and sessions', () => {
    put(EXAM_TIMETABLE_KEY, {
      ...base,
      subject: 'Thermal',
      date,
      validFrom: date,
      validUntil: date,
      startTime: '09:00',
      endTime: '10:00',
    });
    put(KEYS.examNotes, { ...base, text: 'Proofs', examId: 'a' });
    put(KEYS.calendarEvents, {
      ...base,
      title: 'Seminar',
      description: '',
      location: '',
      startDate: date,
      endDate: date,
      allDay: true,
    });
    put(KEYS.revisionPlans, {
      ...base,
      title: 'Integral',
      status: 'active',
      examAt: '2029-05-05T12:00',
      subjectIds: [],
      materialIds: [],
      targetSessionMinutes: 30,
      sessions: [
        {
          ...base,
          subjectId: '',
          materialIds: [],
          scheduledDate: date,
          scheduledTime: '12:15',
          durationMinutes: 30,
          completed: false,
        },
      ],
    });
    mount();
    for (const name of ['Thermal', 'Proofs', 'Seminar']) expect(search(name)[0]).toContain(name);
    expect(search('Integral')).toHaveLength(2);
    expect(search('12:15')[0]).toContain('Revision session');
  });
  it('T46 T48 limits materials to verified metadata in the current profile without opening IndexedDB', () => {
    put(KEYS.studyResources, {
      ...base,
      title: 'Vocabulary',
      description: '',
      subject: '',
      category: '',
      tags: [],
      url: 'https://example.org/?token=privateValue',
    });
    put(KEYS.semesterTemplates, { ...base, name: 'Autumn', timetable: [] });
    localStorage.setItem(MATERIALS_KEY, JSON.stringify(metadata));
    const blobs = vi.spyOn(materialBlobs, 'forProfile');
    try {
      const first = mount();
      for (const name of ['Geography', 'Fieldwork', 'Glacier', 'Autumn', 'Vocabulary'])
        expect(search(name)[0]).toContain(name);
      expect(search('privateValue')).toHaveLength(0);
      expect(blobs).not.toHaveBeenCalled();
      first.unmount();
      setActiveStorageProfile('another');
      storageForProfile('another').setItem(MATERIALS_KEY, JSON.stringify({ ...metadata, v: 22 }));
      const second = mount();
      expect(search('Glacier')).toHaveLength(0);
      expect(search('Vocabulary')).toHaveLength(0);
      second.unmount();
    } finally {
      blobs.mockRestore();
      setActiveStorageProfile(null);
    }
  });
  it('T47 ranks exact matches first and caps keyboard options', () => {
    localStorage.setItem(
      KEYS.tasks,
      JSON.stringify(
        Array.from({ length: 20 }, (_, i) => ({
          ...base,
          id: String(i),
          title: 'Test case ' + i,
          completed: false,
        })),
      ),
    );
    put(KEYS.notes, { ...base, title: 'Test', content: '', tags: [] });
    mount();
    const results = search('test');
    expect(results).toHaveLength(12);
    expect(results[0]).toBe('Test');
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search' }), { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
  });
});

it('B4 T41 keeps focus in the combobox with no nested action and clears stale selection', () => {
  mount();
  const box = screen.getByRole('combobox', { name: 'Search' });
  expect(box).toHaveFocus();
  expect(box).toHaveAttribute('aria-expanded', 'true');
  const list = screen.getByRole('listbox');
  expect(list.querySelector('button')).toBeNull();
  fireEvent.keyDown(box, { key: 'ArrowDown' });
  expect(box).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[1]!.id);
  search('missing-result-xyz');
  expect(box).not.toHaveAttribute('aria-activedescendant');
  expect(box).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText(/No matches/)).toHaveAttribute('role', 'status');
});
