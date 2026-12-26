import { RecoverySettings } from '../features/settings/RecoverySettings';
import { isDemo } from '../lib/demo';
import { Check, HardDrive } from 'lucide-react';
import '../features/planning/planning.css';
import '../features/settings/settings.css';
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
import { Pill, Segmented } from '../reference/Reference';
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

  useEffect(() => {
    if (preferencesOpen) document.getElementById('setting-4')?.focus();
  }, [preferencesOpen]);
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
    <div className="plan-sheet settings-sheet">
      <ConfirmDialog
        open={sampleTarget !== null}
        title="Replace your data with a sample term?"
        description="This replaces tasks, deadlines, timetable classes, notes and planner entries in this profile. Export a backup first if you want to keep them."
        confirmLabel="Replace with sample term"
        undoHint={false}
        onConfirm={loadSample}
        onCancel={() => setSampleTarget(null)}
      />
      <div className="plan-heading">
        <div>
          <div className="eb">Account &amp; preferences</div>
          <h1>Settings</h1>
        </div>
        <span className="sp" />
      </div>

      <div className="settings-layout">
        <nav aria-label="Settings sections">
          {SECTIONS.map((section, index) => {
            if (isDemo && (index === 0 || index === 3)) return null;
            const expandable = section === 'Preferences';
            return (
              <button
                type="button"
                key={section}
                aria-expanded={expandable ? preferencesOpen : undefined}
                aria-controls={!expandable || preferencesOpen ? 'setting-' + index : undefined}
                onClick={() => {
                  if (expandable) setPreferencesOpen((open) => !open);
                  else {
                    const heading = document.getElementById('setting-' + index);
                    heading?.focus({ preventScroll: true });
                    heading?.scrollIntoView?.({ block: 'start' });
                  }
                }}
              >
                <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                {section}
                {expandable && <span aria-hidden="true">{preferencesOpen ? '−' : '+'}</span>}
              </button>
            );
          })}
        </nav>
        <div className="settings-sections">
          {!isDemo && (
            <section>
              <h2 id="setting-0" tabIndex={-1}>
                Backup &amp; restore
              </h2>
              <p>
                {recordSync
                  ? 'Your workspace stays in this browser. Use manual ZIP export/import for backups and device transfers.'
                  : 'Oroquill v1 stores this profile locally in this browser. Cloud record sync is disabled in v1. Use manual ZIP export/import to move your data.'}
              </p>
              <p>
                Export a ZIP regularly and keep an independent copy on another drive. Check the
                download before clearing site data. Recovery JSON excludes Study Materials and
                attachments.
              </p>
              <p style={{ marginTop: 12 }}>
                <Pill dark onClick={exportBackup}>
                  Export backup
                </Pill>{' '}
                <Pill onClick={() => setConfirmRestore(true)}>Import backup</Pill>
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
              {profileId && <RecoverySettings key={profileId} id={profileId} />}
            </section>
          )}

          <section>
            <h2 id="setting-1" tabIndex={-1}>
              Subjects
            </h2>
            {materials.metadata.subjects.length === 0 ? (
              <p className="text-subtle py-1 text-sm">No subjects yet.</p>
            ) : (
              materials.metadata.subjects.map((subject) => (
                <div className="rw c" key={subject.id}>
                  <span className="g1">{subject.name}</span>
                </div>
              ))
            )}
          </section>

          <section>
            <h2 id="setting-2" tabIndex={-1}>
              Appearance
            </h2>
            <div role="group" aria-label="Appearance" className="appearance-options">
              {(['dark', 'light', 'system'] as const).map((option) => {
                const active = settings.theme === option;
                return (
                  <button
                    type="button"
                    key={option}
                    data-theme-option={option}
                    className={active ? 'tile on' : 'tile'}
                    style={{
                      color:
                        option === 'dark'
                          ? '#f2f1ee'
                          : option === 'light'
                            ? '#171918'
                            : 'var(--sd-fg)',
                    }}
                    aria-pressed={active}
                    onClick={() => setTheme(option)}
                  >
                    <span
                      style={
                        option === 'system'
                          ? { background: 'var(--sd-surface)', color: 'var(--sd-fg)' }
                          : undefined
                      }
                    >
                      {option[0]!.toUpperCase() + option.slice(1)}
                    </span>
                    {active && <Check size={16} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </section>
          {!isDemo && (
            <section>
              <h2 id="setting-3" tabIndex={-1}>
                Account &amp; sync
              </h2>
              <label className="f">
                Name
                <input
                  value={settings.displayName}
                  placeholder="Your name"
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
                <p className="local-caption">
                  <HardDrive aria-hidden="true" size={16} />
                  Cloud record sync disabled in v1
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
            </section>
          )}

          {preferencesOpen && (
            <section>
              <h2 id="setting-4" tabIndex={-1}>
                Preferences
              </h2>
              <span className="eb">Records on this device</span>
              <dl className="settings-records">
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
                    <dd>{count}</dd>
                  </div>
                ))}
              </dl>
              {Object.values(counts).every((count) => count === 0) && (
                <p role="status" className="eb" style={{ marginTop: 12 }}>
                  No local study records yet. Create records or import a backup to see them counted
                  here.
                </p>
              )}
              {!isDemo && (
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
              )}
              {confirmClear && (
                <p style={{ marginTop: 8 }}>
                  Removes all Oroquill data from this profile, including local snapshots, exams,
                  materials and timer stats.{' '}
                  <Pill onClick={clearData} small>
                    Delete everything
                  </Pill>
                </p>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
