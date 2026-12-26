import { afterEach, beforeEach, vi, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { protection, RecoverySettings } from '../src/features/settings/RecoverySettings';
import {
  saveSnapshot,
  listSnapshots,
  recoverSnapshot,
  watchSnapshots,
  LIMIT,
} from '../src/store/localSnapshots';
import { KEYS } from '../src/store/AppStore';
import { storageForProfile, setActiveStorageProfile } from '../src/lib/safeStorage';
import { announceLocalStorageChange } from '../src/lib/localChanges';
import { clearAllData } from '../src/store/backup';
import { MATERIALS_KEY } from '../src/store/materials';

const db = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../src/store/snapshotDb', () => ({
  snapshotTransaction: async (
    id: string,
    update: (raw: unknown) => { write?: unknown; result: unknown },
  ) => {
    const change = update(db.get(id));
    if (change.write) db.set(id, change.write);
    return change.result;
  },
  deleteSnapshots: async (id: string) => {
    db.delete(id);
    return true;
  },
}));
const store = storageForProfile('a');
const note = (title: string) =>
  JSON.stringify({
    v: 2,
    data: [
      { id: 'n', title, content: '', pinned: false, tags: [], createdAt: 'now', updatedAt: 'now' },
    ],
  });
const set = (name: string) => store.setItem(KEYS.notes, note(name));
const original = Object.getOwnPropertyDescriptor(navigator, 'storage');
const manager = (value: unknown) =>
  Object.defineProperty(navigator, 'storage', { configurable: true, value });
beforeEach(() => {
  setActiveStorageProfile('a');
  db.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setActiveStorageProfile(null);
  if (original) Object.defineProperty(navigator, 'storage', original);
  else Reflect.deleteProperty(navigator, 'storage');
});

it('rotates six versions, ignores duplicates, and preserves the previous state before restoring', async () => {
  for (let i = 0; i < 9; i++) {
    set(String(i));
    await saveSnapshot('a', true);
  }
  await saveSnapshot('a', true);
  const entries = await listSnapshots('a');
  expect(entries).toHaveLength(LIMIT);
  expect(entries[entries.length - 1]?.records[KEYS.notes]).toBe(note('3'));
  set('latest');
  await recoverSnapshot('a', entries[2]!);
  expect(store.getItem(KEYS.notes)).toBe(note('6'));
  expect((await listSnapshots('a'))[0]?.records[KEYS.notes]).toBe(note('latest'));
});

it('coalesces bursts and ignores other profiles and cancelled timers', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2032, 0, 1, 12, 1));
  set('before');
  const stop = watchSnapshots('a', vi.fn());
  for (const title of ['edit', 'final']) {
    set(title);
    announceLocalStorageChange({ profileId: 'a', key: KEYS.notes, value: note(title) });
    await vi.advanceTimersByTimeAsync(800);
  }
  set('unrelated');
  announceLocalStorageChange({ profileId: 'b', key: KEYS.notes, value: null });
  await vi.advanceTimersByTimeAsync(800);
  announceLocalStorageChange({ profileId: 'a', key: KEYS.notes, value: null });
  stop();
  await vi.advanceTimersByTimeAsync(800);
  expect((await listSnapshots('a')).map((e) => e.records[KEYS.notes])).toEqual([
    note('final'),
    note('before'),
  ]);
});

it('rejects corrupt captures and repairs broken JSON without touching attachments or newer schemas', async () => {
  set('valid');
  store.setItem(MATERIALS_KEY, 'untouched');
  await saveSnapshot('a');
  store.setItem(KEYS.notes, '{');
  await expect(saveSnapshot('a')).rejects.toThrow();
  const [entry] = await listSnapshots('a');
  expect(entry?.records).not.toHaveProperty([MATERIALS_KEY]);
  await recoverSnapshot('a', entry!);
  expect(store.getItem(KEYS.notes)).toBe(note('valid'));
  expect(store.getItem(MATERIALS_KEY)).toBe('untouched');
  store.setItem(KEYS.notes, '{"v":99,"data":[]}');
  await expect(recoverSnapshot('a', entry!)).rejects.toThrow(/newer/);
  expect(store.getItem(KEYS.notes)).toContain('99');
});

it('refuses foreign and tampered versions and clears only the active history', async () => {
  set('private');
  await saveSnapshot('a');
  const [entry] = await listSnapshots('a');
  setActiveStorageProfile('b');
  await expect(listSnapshots('a')).rejects.toThrow();
  await expect(recoverSnapshot('b', entry!)).rejects.toThrow();
  storageForProfile('b').setItem(KEYS.notes, note('other'));
  await saveSnapshot('b');
  setActiveStorageProfile('a');
  db.set('a', [{ ...entry, records: { ...entry!.records, [KEYS.notes]: '{' } }, entry]);
  expect(await listSnapshots('a')).toHaveLength(1);
  await clearAllData();
  expect(db.has('a')).toBe(false);
  expect(db.has('b')).toBe(true);
});

it('requests protection only on user action and distinguishes refusal from a grant', async () => {
  const persist = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  manager({ persisted: async () => false, persist });
  render(<RecoverySettings id="a" />);
  const request = await screen.findByRole('button', { name: 'Request persistent storage' });
  expect(persist).not.toHaveBeenCalled();
  fireEvent.click(request);
  await screen.findByText(/browser declined/i);
  fireEvent.click(screen.getByRole('button', { name: 'Request persistent storage' }));
  await screen.findByText(/persistent storage is enabled/i);
  expect(persist).toHaveBeenCalledTimes(2);
});

it('handles unavailable, granted and rejected storage APIs', async () => {
  manager(undefined);
  expect(await protection()).toBe('unsupported');
  manager({ persisted: async () => true });
  expect(await protection()).toBe('granted');
  manager({
    persist: async () => {
      throw new Error('blocked');
    },
  });
  expect(await protection(true)).toBe('error');
});

it('rejects a stale selection after a different tab clears history', async () => {
  set('first');
  await saveSnapshot('a');
  const [entry] = await listSnapshots('a');
  set('current');
  db.delete('a');
  await expect(recoverSnapshot('a', entry!)).rejects.toThrow(/no longer available/);
  expect(store.getItem(KEYS.notes)).toBe(note('current'));
  expect(db.has('a')).toBe(false);
});
