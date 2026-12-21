import { ConfirmDialog } from '../components/ui/Modal';
import { getActiveStorageProfile, profileGeneration } from '../lib/safeStorage';
import { useState, useRef, useEffect } from 'react';
import { useStore } from '../store/AppStore';
import { useAccountProfile } from '../features/sync/AccountProfile';
import { useRecordSync } from '../features/sync/SyncProvider';
import {
  clearAllData,
  downloadBackup,
  guestProfileRecordCount,
  importBackup,
  importGuestProfileIntoActive,
  pickBackupFile,
  restoreSnapshot,
  type ClearAllResult,
} from '../store/backup';
import { loadSampleTerm } from '../store/seed';
import { selectDataCounts } from '../store/selectors';
import { useExamTimetable } from '../store/examTimetable';
import { useMaterials } from '../store/materials';
import { Chip, Panel, Pill, SectionHead, Segmented } from '../reference/Reference';
import type { Settings } from '../types';

const IMPORT_TOAST_DURATION = 8000;
const SECTIONS = [
  'Backup & restore',
  'Academic setup',
  'Appearance',
  'Account & sync',
  'Preferences',
];

/** User-facing result of Clear all data, separating records from attachments. */
export function clearAllFeedback(result: ClearAllResult): {
  message: string;
  tone: 'info' | 'danger';
} {
  if (result.syncOk === false)
    return {
      message: 'Some local sync data could not be cleared. Reloading anyway.',
      tone: 'danger',
    };
  if (result.ok) {
    return { message: 'All local data cleared — reloading', tone: 'info' };
  }
  if (!result.storageOk && !result.attachmentsOk) {
    return {
      message: 'Some local records and attachment storage could not be removed. Reloading anyway.',
      tone: 'danger',
    };
  }
  if (!result.storageOk) {
    return {
      message: 'Some local records could not be removed from browser storage. Reloading anyway.',
      tone: 'danger',
    };
  }
  return {
    message:
      'Local records were cleared, but attachment storage could not be removed. Reloading anyway.',
    tone: 'danger',
  };
}

export function SettingsPage() {
  const { settings, updateSettings, toast, tasks, deadlines, timetable, notes, planner } =
    useStore();
  const exams = useExamTimetable();
  const materials = useMaterials();
  const { profileId } = useAccountProfile();
  const recordSync = useRecordSync();
  const guestRecords = profileId === null ? 0 : guestProfileRecordCount();
  const [importMode, setImportMode] = useState<'Merge' | 'Replace'>('Merge');
  const [confirmGuestImport, setConfirmGuestImport] = useState(false);
  const [guestImportBusy, setGuestImportBusy] = useState(false);
  const [guestImportMessage, setGuestImportMessage] = useState<{
    tone: 'status' | 'alert';
    text: string;
  } | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const exporting = useRef(false);
  const picker = useRef(0);
  useEffect(
    () => () => {
      picker.current++;
    },
    [profileId],
  );
  const exportBackup = async () => {
    if (exporting.current) return;
    exporting.current = true;
    try {
      await downloadBackup();
      toast({ message: 'Backup downloaded', tone: 'success' });
    } catch (error) {
      console.error(error);
      toast({
        message: error instanceof Error ? 'Export failed — ' + error.message : 'Export failed',
        tone: 'danger',
      });
    } finally {
      exporting.current = false;
    }
  };

  const importSelected = () => {
    // Capture the mode before the async file picker so a later UI change cannot alter it.
    const mode = importMode === 'Merge' ? 'merge' : 'replace';
    setConfirmRestore(false);
    const target = getActiveStorageProfile(),
      generation = profileGeneration(),
      request = ++picker.current;
    const current = () =>
      target === getActiveStorageProfile() &&
      generation === profileGeneration() &&
      picker.current === request;
    void pickBackupFile().then((file) => {
      if (!file || !current()) return;
      void importBackup(file, undefined, mode, target, current).then((result) => {
        if (!current()) return;
        if (!result.ok) {
          toast({ message: result.error, tone: 'danger', duration: 6000 });
          return;
        }
        let reloadTimeout: number | undefined;
        toast({
          message: `${result.mode === 'merge' ? 'Merged' : 'Imported'} ${result.keys} collection(s) — reloading${result.warning ? ' · ' + result.warning : ''}`,
          tone: result.warning ? 'warning' : 'success',
          undoLabel: 'Undo import',
          duration: IMPORT_TOAST_DURATION,
          onUndo: () => {
            if (reloadTimeout != null) window.clearTimeout(reloadTimeout);
            if (!current()) return;
            void restoreSnapshot(result.snapshot)
              .then(() => {
                if (current()) window.location.reload();
              })
              .catch(() =>
                toast({
                  message: 'Could not undo import. Reload to check recovery.',
                  tone: 'danger',
                }),
              );
          },
        });
        reloadTimeout = window.setTimeout(() => {
          if (current()) window.location.reload();
        }, IMPORT_TOAST_DURATION);
      });
    });
  };

  const importGuest = () => {
    if (profileId === null) return;
    const targetProfile = profileId;
    setConfirmGuestImport(false);
    setGuestImportBusy(true);
    setGuestImportMessage({ tone: 'status', text: 'Reading guest data…' });
    void importGuestProfileIntoActive(targetProfile, (progress) => {
      setGuestImportMessage({ tone: 'status', text: progress.message });
    })
      .then((result) => {
        setGuestImportMessage({
          tone: 'status',
          text: `Imported ${result.records} guest record(s) and ${result.attachments} attachment(s). Guest data was left in place.`,
        });
        toast({ message: `Guest data merged (${result.records} record(s))`, tone: 'success' });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'Could not import guest data.';
        setGuestImportMessage({ tone: 'alert', text: message });
        toast({ message, tone: 'danger', duration: 6000 });
      })
      .finally(() => setGuestImportBusy(false));
  };

  const setTheme = (theme: Settings['theme']) => updateSettings({ theme });

  const counts = selectDataCounts({
    tasks: tasks.items,
    deadlines: deadlines.items,
    timetable: timetable.items,
    notes: notes.items,
    planner: planner.items,
    exams: exams.items,
    materialFiles: materials.metadata.files,
  });

  const [sampleTarget, setSampleTarget] = useState<{
    profile: typeof profileId;
    generation: number;
  } | null>(null);
  const loadSample = () => {
    setSampleTarget(null);
    if (
      !sampleTarget ||
      sampleTarget.profile !== getActiveStorageProfile() ||
      sampleTarget.generation !== profileGeneration()
    ) {
      toast({ message: 'Profile changed. Sample term cancelled.', tone: 'warning' });
      return;
    }
    const result = loadSampleTerm('replace', true);
    toast(
      result.ok
        ? { message: 'Sample term loaded', tone: 'success' }
        : { message: result.error ?? 'Could not load sample term.', tone: 'danger' },
    );
  };

  const clearData = () => {
    setConfirmClear(false);
    void clearAllData().then((result) => {
      const feedback = clearAllFeedback(result);
      toast(feedback);
      window.setTimeout(() => window.location.reload(), 700);
    });
  };

  return (
    <>
      <ConfirmDialog
        open={sampleTarget !== null}
        title="Replace your data with a sample term?"
        description="This replaces tasks, deadlines, timetable classes, notes and planner entries in this profile. Export a backup first if you want to keep them."
        confirmLabel="Replace with sample term"
        undoHint={false}
        onConfirm={loadSample}
        onCancel={() => setSampleTarget(null)}
      />
      <div className="wh">
        <div>
          <div className="eb">Account &amp; preferences</div>
          <h2 className="t">Settings</h2>
        </div>
        <span className="sp" />
      </div>

      <div className="cols at" style={{ marginTop: 0 }}>
        <Panel style={{ margin: 0, alignSelf: 'start' }}>
          {SECTIONS.map((section, index) => (
            <div
              className="rw c"
              key={section}
              style={
                (index === 0 && !preferencesOpen) || (section === 'Preferences' && preferencesOpen)
                  ? { boxShadow: 'inset 0 0 0 1px var(--sd-accent)' }
                  : undefined
              }
              aria-expanded={section === 'Preferences' ? preferencesOpen : undefined}
              role={section === 'Preferences' ? 'button' : undefined}
              tabIndex={section === 'Preferences' ? 0 : undefined}
              aria-label={section === 'Preferences' ? 'Preferences' : undefined}
              onClick={
                section === 'Preferences' ? () => setPreferencesOpen((open) => !open) : undefined
              }
              onKeyDown={
                section === 'Preferences'
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setPreferencesOpen((open) => !open);
                      }
                    }
                  : undefined
              }
            >
              {section}
            </div>
          ))}
        </Panel>

        <div style={{ display: 'grid', gap: 16, minWidth: 0 }}>
          <Panel style={{ margin: 0 }}>
            <SectionHead title="Backup & restore" style={{ marginBottom: 6 }} />
            <span className="eb">
              {recordSync
                ? 'Your workspace stays in this browser. Use manual ZIP export/import for backups and device transfers.'
                : 'StudyDesk v1 stores this profile locally in this browser. Cloud record sync is disabled in v1; use manual ZIP export/import to back up or move data between devices.'}
            </span>
            <p style={{ marginTop: 12 }}>
              <Pill onClick={exportBackup}>Export backup</Pill>{' '}
              <Pill dark onClick={() => setConfirmRestore(true)}>
                Import backup
              </Pill>
            </p>
            {confirmRestore && (
              <aside className="dw" style={{ marginTop: 12 }}>
                <p style={{ color: 'var(--sd-fg)' }}>
                  {importMode === 'Merge'
                    ? 'Merge backup into this profile?'
                    : 'Replace data in this profile?'}
                </p>
                <p style={{ marginTop: 8 }}>
                  {importMode === 'Merge'
                    ? 'Merge is non-destructive: it adds records that are not already present and keeps your existing notes, tasks, settings and attachments. Records with the same ID are kept unchanged.'
                    : 'Replace overwrites this profile’s records. ZIP also replaces attachments. Older JSON contains no attachment files. Export a backup first.'}
                </p>
                <p style={{ marginTop: 12 }}>
                  <Pill onClick={importSelected}>
                    {importMode === 'Merge'
                      ? 'Choose backup and merge data'
                      : 'Choose backup and replace data'}
                  </Pill>{' '}
                  <Pill dark onClick={() => setConfirmRestore(false)}>
                    Cancel
                  </Pill>
                </p>
              </aside>
            )}
            <div className="dr" style={{ marginTop: 14 }}>
              <span className="eb">On import</span>
              <Segmented
                options={['Merge', 'Replace'] as const}
                value={importMode}
                onChange={setImportMode}
                label="Import mode"
              />
              <span className="eb">
                {importMode === 'Merge'
                  ? 'Merge keeps existing data'
                  : 'Replace overwrites existing data'}
              </span>
            </div>
          </Panel>

          <Panel style={{ margin: 0 }}>
            <h3>Subjects</h3>
            {materials.metadata.subjects.length === 0 ? (
              <p className="text-subtle py-1 text-sm">No subjects yet.</p>
            ) : (
              materials.metadata.subjects.map((subject) => (
                <div className="rw c" key={subject.id}>
                  <span className="g1">{subject.name}</span>
                </div>
              ))
            )}
          </Panel>

          <div className="cols a11" style={{ margin: 0 }}>
            <Panel style={{ margin: 0 }}>
              <h3>Appearance</h3>
              <div
                role="group"
                aria-label="Appearance"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 6rem), 1fr))',
                  gap: 12,
                  marginTop: 12,
                }}
              >
                <button
                  type="button"
                  className={settings.theme === 'dark' ? 'tile on' : 'tile'}
                  style={{
                    background:
                      'radial-gradient(circle at 80% 40%,rgba(255,170,50,.48),transparent 50%),#0d1118',
                    color: '#f2f1ee',
                  }}
                  aria-pressed={settings.theme === 'dark'}
                  onClick={() => setTheme('dark')}
                >
                  Dark
                </button>
                <button
                  type="button"
                  className={settings.theme === 'light' ? 'tile on' : 'tile'}
                  style={{ background: '#e9e8e4', color: '#171918' }}
                  aria-pressed={settings.theme === 'light'}
                  onClick={() => setTheme('light')}
                >
                  Light
                </button>
                <button
                  type="button"
                  className={settings.theme === 'system' ? 'tile on' : 'tile'}
                  style={{ background: 'linear-gradient(110deg,#0d1118 50%,#e9e8e4 50%)' }}
                  aria-pressed={settings.theme === 'system'}
                  onClick={() => setTheme('system')}
                >
                  <span
                    style={{
                      display: 'inline-block',
                      maxWidth: '100%',
                      boxSizing: 'border-box',
                      padding: '2px 8px',
                      borderRadius: 999,
                      border: '1px solid var(--sd-border)',
                      background: 'var(--sd-surface)',
                      color: 'var(--sd-fg)',
                      fontSize: 12,
                      lineHeight: 1.35,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    System
                  </span>
                </button>
              </div>
            </Panel>

            <Panel style={{ margin: 0 }}>
              <h3>Account &amp; sync</h3>
              <label className="f">
                Name
                <input
                  value={settings.displayName}
                  placeholder="Arun"
                  onChange={(event) => updateSettings({ displayName: event.target.value })}
                />
              </label>
              {recordSync ? (
                <>
                  <label className="rw c">
                    <span className="g1">Enable staging record sync</span>
                    <input
                      type="checkbox"
                      checked={recordSync.enabled}
                      onChange={(event) => recordSync.setEnabled(event.target.checked)}
                    />
                  </label>
                  <p className="eb">
                    Downloads test records and sends queued test edits for this account. Your
                    workspace and attachments stay separate.
                  </p>
                  {recordSync.message && <p role="status">{recordSync.message}</p>}
                </>
              ) : (
                <p>
                  <Chip tone="lo">Cloud record sync disabled in v1</Chip>
                </p>
              )}
              {guestRecords > 0 && (
                <div style={{ marginTop: 12 }}>
                  <p className="eb">Previous guest workspace on this browser</p>
                  <p style={{ marginTop: 4 }}>
                    {guestRecords} recoverable guest record(s) remain from before you signed in.
                    Importing merges new records into this account: existing account records and
                    settings are kept, and the guest workspace is not deleted.
                  </p>
                  <p style={{ marginTop: 8 }}>
                    <Pill onClick={() => setConfirmGuestImport(true)} disabled={guestImportBusy}>
                      Import guest data
                    </Pill>
                  </p>
                  {confirmGuestImport && (
                    <aside className="dw" style={{ marginTop: 8 }}>
                      <p style={{ color: 'var(--sd-fg)' }}>Merge guest data into this account?</p>
                      <p style={{ marginTop: 8 }}>
                        Existing account records win when IDs match. Guest attachments are copied
                        into this account's attachment store; the original guest data stays
                        recoverable.
                      </p>
                      <p style={{ marginTop: 12 }}>
                        <Pill onClick={importGuest} disabled={guestImportBusy}>
                          Merge guest data
                        </Pill>{' '}
                        <Pill
                          dark
                          onClick={() => setConfirmGuestImport(false)}
                          disabled={guestImportBusy}
                        >
                          Cancel
                        </Pill>
                      </p>
                    </aside>
                  )}
                  {guestImportBusy && (
                    <p role="status" className="eb" style={{ marginTop: 8 }}>
                      Importing guest data…
                    </p>
                  )}
                  {guestImportMessage && (
                    <p
                      role={guestImportMessage.tone === 'alert' ? 'alert' : 'status'}
                      className="eb"
                      style={{ marginTop: 8 }}
                    >
                      {guestImportMessage.text}
                    </p>
                  )}
                </div>
              )}
              <label className="rw c">
                <span className="g1">Week starts Monday</span>
                <input
                  type="checkbox"
                  checked={settings.weekStartsOn === 1}
                  onChange={(event) =>
                    updateSettings({ weekStartsOn: event.target.checked ? 1 : 0 })
                  }
                />
              </label>
            </Panel>
          </div>

          {preferencesOpen && (
            <Panel style={{ margin: 0 }}>
              <h3>Preferences</h3>
              <span className="eb">Records on this device</span>
              <dl
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 6rem), 1fr))',
                  gap: 8,
                  marginTop: 12,
                }}
              >
                {(
                  [
                    ['Active Tasks', counts.activeTasks],
                    ['Completed Tasks', counts.completedTasks],
                    ['Active Deadlines', counts.activeDeadlines],
                    ['Completed Deadlines', counts.completedDeadlines],
                    ['Classes', counts.classes],
                    ['Notes', counts.notes],
                    ['Planner Entries', counts.plannerEntries],
                    ['Exams', counts.exams],
                    ['Material Files', counts.materialFiles],
                  ] as const
                ).map(([label, count]) => (
                  <div key={label}>
                    <dt className="eb">{label}</dt>
                    <dd style={{ margin: 0, fontSize: 22 }}>{count}</dd>
                  </div>
                ))}
              </dl>
              {Object.values(counts).every((count) => count === 0) && (
                <p role="status" className="eb" style={{ marginTop: 12 }}>
                  No local study records yet. Create records or import a backup to see them counted
                  here.
                </p>
              )}
              <p style={{ marginTop: 16 }}>
                <Pill
                  dark
                  onClick={() =>
                    setSampleTarget({ profile: profileId, generation: profileGeneration() })
                  }
                  small
                >
                  Load sample term
                </Pill>{' '}
                <Pill dark small onClick={() => setConfirmClear((open) => !open)}>
                  Clear all data
                </Pill>
              </p>
              {confirmClear && (
                <p style={{ marginTop: 8 }}>
                  Removes all StudyDesk data from this profile, including exams, materials and timer
                  stats.{' '}
                  <Pill onClick={clearData} small>
                    Delete everything
                  </Pill>
                </p>
              )}
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
