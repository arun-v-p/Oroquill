import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FileUp, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Card, CardHeader } from '../../components/ui/Card';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { Select, TextArea, TextField } from '../../components/ui/Field';
import { toMinutes } from '../../lib/dates';
import { createId } from '../../lib/id';
import { useStore } from '../../store/AppStore';
import { useExamTimetable } from '../../store/examTimetable';
import {
  applySemesterTemplate,
  createSemesterTemplate,
  refreshSemesterTemplate,
  renameSemesterTemplate,
  validateTemplateName,
} from './semesterTemplates';
import {
  AI_TEMPLATE_PROMPT,
  MAX_TEMPLATE_TEXT_LENGTH,
  existingTemplateDuplicateKeys,
  parseTemplateText,
  templateItemDuplicateKey,
  type ParsedScheduleItem,
  type TemplateKind,
  type UniversalTemplate,
} from '../templates/universalTemplate';
import type { SemesterTemplate, TimetableEntry } from '../../types';

type NameMode = 'create' | 'rename' | null;
type ApplyMode = 'append' | 'replace';
type CsvKindChoice = 'auto' | TemplateKind;

interface ImportPreviewRow {
  id: string;
  itemIndex: number;
  option: string | null;
  title: string;
  item: ParsedScheduleItem;
  duplicate: boolean;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const KIND_LABEL: Record<TemplateKind, string> = {
  academic_weekly: 'Weekly classes',
  exam: 'Exam timetable',
  event: 'Dated events',
};

function uniqueTemplateName(base: string, existing: SemesterTemplate[]): string {
  const trimmed = base.trim() || 'Imported template';
  const taken = (value: string) =>
    existing.some(
      (template) => template.name.trim().toLocaleLowerCase() === value.toLocaleLowerCase(),
    );
  if (!taken(trimmed)) return trimmed;
  let suffix = 2;
  while (taken(`${trimmed} (${suffix})`)) suffix += 1;
  return `${trimmed} (${suffix})`;
}

function scheduleLabel(template: UniversalTemplate, item: ParsedScheduleItem): string {
  const room = item.room ?? template.defaultRoom;
  const when =
    template.kind === 'academic_weekly'
      ? `${WEEKDAY_SHORT[item.dayOfWeek ?? 0]}`
      : (item.date ?? '');
  return `${when} · ${item.startTime}–${item.endTime}${room ? ` · ${room}` : ''}`;
}

export interface TemplateImportPreset {
  label: string;
  template: UniversalTemplate;
}

export function TemplateImportModal({
  open,
  onClose,
  defaultKind,
  presets,
}: {
  open: boolean;
  onClose: () => void;
  defaultKind?: TemplateKind;
  presets?: readonly TemplateImportPreset[];
}) {
  const { timetable, semesterTemplates, calendarEvents, newTimetableEntry, toast } = useStore();
  const exams = useExamTimetable();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importText, setImportText] = useState('');
  const [importKindChoice, setImportKindChoice] = useState<CsvKindChoice>(defaultKind ?? 'auto');
  const [importError, setImportError] = useState<string | null>(null);
  const [parsedTemplate, setParsedTemplate] = useState<UniversalTemplate | null>(null);
  const [importRows, setImportRows] = useState<ImportPreviewRow[]>([]);
  const [selectedRows, setSelectedRows] = useState<Record<string, boolean>>({});
  const [duplicateOptIn, setDuplicateOptIn] = useState(false);
  const [saveImportedTemplate, setSaveImportedTemplate] = useState(false);
  const request = useRef(0);

  const resetImporter = () => {
    setImportText('');
    setImportKindChoice(defaultKind ?? 'auto');
    setImportError(null);
    setParsedTemplate(null);
    setImportRows([]);
    setSelectedRows({});
    setDuplicateOptIn(false);
    request.current++;
    setSaveImportedTemplate(false);
  };

  useEffect(() => {
    request.current++;
    if (!open) return;
    setImportText('');
    setImportKindChoice(defaultKind ?? 'auto');
    setImportError(null);
    setParsedTemplate(null);
    setImportRows([]);
    setSelectedRows({});
    setDuplicateOptIn(false);
    setSaveImportedTemplate(false);
  }, [open, defaultKind]);

  const closeImporter = () => {
    onClose();
    resetImporter();
  };

  const buildPreviewRows = (template: UniversalTemplate): ImportPreviewRow[] => {
    const existing = existingTemplateDuplicateKeys(template.kind, {
      timetable: timetable.items,
      exams: exams.items,
      calendarEvents: calendarEvents.items,
    });
    const seen = new Set<string>();
    const rows: ImportPreviewRow[] = [];
    template.items.forEach((item, itemIndex) => {
      const titles: (string | null)[] =
        item.isElectiveChoice === true && item.options && item.options.length > 0
          ? item.options
          : [null];
      for (const option of titles) {
        const title = option ?? item.title;
        const key = templateItemDuplicateKey(template.kind, item, title);
        const duplicate = existing.has(key) || seen.has(key);
        seen.add(key);
        rows.push({
          id: `${itemIndex}:${option ?? ''}`,
          itemIndex,
          option,
          title,
          item,
          duplicate,
        });
      }
    });
    return rows;
  };

  const parseImport = (text: string, nameOverride?: string, kindOverride?: TemplateKind) => {
    request.current++;
    setImportError(null);
    try {
      const kind = kindOverride ?? importKindChoice;
      const template = parseTemplateText(text, {
        ...(kind === 'auto' ? {} : { kind }),
        ...(nameOverride ? { name: nameOverride } : {}),
      });
      const rows = buildPreviewRows(template);
      const initialSelection: Record<string, boolean> = {};
      for (const row of rows) {
        initialSelection[row.id] = !row.duplicate && row.item.isElectiveChoice !== true;
      }
      setParsedTemplate(template);
      setImportRows(rows);
      setSelectedRows(initialSelection);
      setDuplicateOptIn(false);
      setSaveImportedTemplate(false);
    } catch (error) {
      setParsedTemplate(null);
      setImportRows([]);
      setSelectedRows({});
      setImportError(error instanceof Error ? error.message : 'Could not read this template.');
    }
  };

  const readTemplateFile = async (file: File) => {
    const token = ++request.current;
    setParsedTemplate(null);
    setImportText('');
    setImportRows([]);
    setSelectedRows({});
    setImportError(null);
    try {
      if (file.size > MAX_TEMPLATE_TEXT_LENGTH) {
        throw new Error(
          `Template file exceeds the ${MAX_TEMPLATE_TEXT_LENGTH.toLocaleString()} character import limit.`,
        );
      }
      const text = await file.text();
      if (token !== request.current) return;
      setImportText(text);
      parseImport(text, file.name.replace(/\.(json|csv|txt)$/i, ''));
    } catch (error) {
      if (token !== request.current) return;
      setParsedTemplate(null);
      setImportRows([]);
      setSelectedRows({});
      setImportError(error instanceof Error ? error.message : 'Could not read this template file.');
    }
  };

  const copyAiPrompt = async () => {
    try {
      await navigator.clipboard.writeText(AI_TEMPLATE_PROMPT);
      toast({ message: 'AI prompt copied', tone: 'success' });
    } catch {
      toast({
        message: 'Could not copy the AI prompt. Check clipboard permissions and try again.',
        tone: 'danger',
      });
    }
  };

  const duplicateCount = importRows.filter((row) => row.duplicate).length;
  const includedCount = importRows.filter((row) => selectedRows[row.id]).length;

  const toggleDuplicateOptIn = (checked: boolean) => {
    setDuplicateOptIn(checked);
    setSelectedRows((current) => {
      const next = { ...current };
      for (const row of importRows) {
        if (row.duplicate) next[row.id] = checked;
      }
      return next;
    });
  };

  const importTemplate = () => {
    if (!parsedTemplate) return;
    const selected = importRows.filter((row) => selectedRows[row.id]);
    if (selected.length === 0) {
      setImportError('Select at least one item to import.');
      return;
    }
    const existing = existingTemplateDuplicateKeys(parsedTemplate.kind, {
      timetable: timetable.items,
      exams: exams.items,
      calendarEvents: calendarEvents.items,
    });
    let added = 0;
    let skipped = 0;
    const addedClasses: TimetableEntry[] = [];
    const now = new Date().toISOString();

    for (const row of selected) {
      const key = templateItemDuplicateKey(parsedTemplate.kind, row.item, row.title);
      if (existing.has(key) && !duplicateOptIn) {
        skipped += 1;
        continue;
      }
      existing.add(key);
      const room = row.item.room ?? parsedTemplate.defaultRoom ?? '';
      if (parsedTemplate.kind === 'academic_weekly' && row.item.dayOfWeek != null) {
        const entry = newTimetableEntry({
          day: row.item.dayOfWeek,
          startTime: row.item.startTime,
          endTime: row.item.endTime,
          subject: row.title,
          room,
          note: row.item.notes ?? '',
        });
        timetable.add(entry);
        addedClasses.push(entry);
      } else if (parsedTemplate.kind === 'exam' && row.item.date) {
        exams.add({
          id: createId(),
          subject: row.title,
          courseCode: row.item.shortCode ?? '',
          semester: row.item.semester ?? 'Unassigned',
          date: row.item.date,
          startTime: row.item.startTime,
          endTime: row.item.endTime,
          room,
          note: row.item.notes ?? '',
          validFrom: parsedTemplate.effectiveFrom ?? '2020-01-01',
          validUntil: '2099-12-31',
          completed: false,
        });
      } else if (parsedTemplate.kind === 'event' && row.item.date) {
        calendarEvents.add({
          id: createId(),
          title: row.title,
          description: row.item.notes ?? '',
          location: room,
          startDate: row.item.date,
          endDate: row.item.date,
          allDay: false,
          startTime: row.item.startTime,
          endTime: row.item.endTime,
          createdAt: now,
          updatedAt: now,
        });
      } else {
        continue;
      }
      added += 1;
    }

    if (
      parsedTemplate.kind === 'academic_weekly' &&
      saveImportedTemplate &&
      addedClasses.length > 0
    ) {
      const name = uniqueTemplateName(parsedTemplate.name, semesterTemplates.items);
      semesterTemplates.add(createSemesterTemplate(createId(), name, addedClasses));
    }

    toast({
      message: `Imported ${added} item${added === 1 ? '' : 's'}${
        skipped > 0 ? `; skipped ${skipped} duplicate${skipped === 1 ? '' : 's'}` : ''
      }. Existing records were not changed.`,
      tone: added > 0 ? 'success' : 'info',
    });
    closeImporter();
  };

  const loadPreset = (template: UniversalTemplate) => {
    setImportKindChoice(template.kind);
    const text = JSON.stringify(template, null, 2);
    setImportText(text);
    parseImport(text, undefined, template.kind);
  };

  return (
    <Modal
      open={open}
      onClose={closeImporter}
      title="Import template"
      description="Preview every class, exam or event before appending it to your local data."
      width="max-w-2xl"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={closeImporter}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!parsedTemplate || includedCount === 0}
            onClick={importTemplate}
          >
            Import {includedCount} item{includedCount === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <input
          ref={fileRef}
          className="sr-only"
          type="file"
          accept=".json,.csv,.tsv,.txt,application/json,text/csv,text/plain"
          aria-label="Choose a template file"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) void readTemplateFile(file);
            event.currentTarget.value = '';
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn--ghost" onClick={() => void copyAiPrompt()}>
            <Copy className="h-4 w-4" aria-hidden="true" /> Copy AI Prompt
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => fileRef.current?.click()}>
            <FileUp className="h-4 w-4" aria-hidden="true" /> Choose JSON / CSV file
          </button>
          {presets?.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="btn btn--ghost"
              onClick={() => loadPreset(preset.template)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <p className="text-subtle text-xs">
          Paste a generated template JSON or CSV, or choose a file. Copy the AI prompt to convert a
          timetable image or PDF outside StudyDesk, then paste the returned JSON here. Nothing is
          imported until you confirm the preview.
        </p>
        <TextArea
          label="Template JSON or CSV"
          rows={7}
          value={importText}
          onChange={(event) => {
            request.current++;
            setImportText(event.currentTarget.value);
            setParsedTemplate(null);
            setImportRows([]);
            setSelectedRows({});
            setImportError(null);
          }}
          placeholder='{"format":"studydesk-template","version":1,...} or title,dayOfWeek,startTime,endTime'
          hint="CSV headers such as title, dayOfWeek/day, date, startTime, endTime and room are mapped automatically."
        />
        <div className="flex flex-wrap items-end gap-2">
          <Select
            label="Template kind (CSV)"
            className="min-w-44 flex-1"
            value={importKindChoice}
            options={[
              { value: 'auto', label: 'Auto-detect' },
              { value: 'academic_weekly', label: 'Weekly classes' },
              { value: 'exam', label: 'Exam timetable' },
              { value: 'event', label: 'Dated events' },
            ]}
            onChange={(event) => {
              request.current++;
              setImportKindChoice(event.currentTarget.value as CsvKindChoice);
              setParsedTemplate(null);
              setImportRows([]);
              setSelectedRows({});
              setImportError(null);
            }}
          />
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => parseImport(importText)}
          >
            Preview items
          </button>
        </div>
        {importError && (
          <p role="alert" className="text-danger text-sm">
            {importError}
          </p>
        )}
        {parsedTemplate && (
          <div className="space-y-2">
            <div className="border-border rounded-md border p-2.5 text-sm">
              <p className="text-fg font-semibold">{parsedTemplate.name}</p>
              <p className="text-subtle text-xs">
                {KIND_LABEL[parsedTemplate.kind]} · {parsedTemplate.items.length} item
                {parsedTemplate.items.length === 1 ? '' : 's'} · {includedCount} selected
                {duplicateCount > 0
                  ? ` · ${duplicateCount} possible duplicate${duplicateCount === 1 ? '' : 's'} skipped by default`
                  : ''}
              </p>
              {parsedTemplate.effectiveFrom && (
                <p className="text-subtle text-xs">Effective from {parsedTemplate.effectiveFrom}</p>
              )}
            </div>
            {duplicateCount > 0 && (
              <label className="border-border flex gap-2 rounded-md border p-2.5 text-xs">
                <input
                  type="checkbox"
                  aria-label="Include possible duplicate items"
                  checked={duplicateOptIn}
                  onChange={(event) => toggleDuplicateOptIn(event.currentTarget.checked)}
                />
                <span>
                  Include {duplicateCount} possible duplicate
                  {duplicateCount === 1 ? '' : 's'} as new records (does not replace existing data)
                </span>
              </label>
            )}
            <ul className="max-h-72 space-y-1 overflow-auto">
              {parsedTemplate.items.map((item, itemIndex) => {
                const rows = importRows.filter((row) => row.itemIndex === itemIndex);
                if (item.isElectiveChoice === true && rows.some((row) => row.option != null)) {
                  return (
                    <li key={`elective-${itemIndex}`}>
                      <fieldset className="border-border rounded-md border p-2.5">
                        <legend className="text-muted px-1 text-xs font-semibold">
                          {item.title} · {scheduleLabel(parsedTemplate, item)} · choose elective
                          {rows.length === 1 ? '' : 's'}
                        </legend>
                        <div className="space-y-1">
                          {rows.map((row) => (
                            <label key={row.id} className="flex gap-2 text-sm">
                              <input
                                type="checkbox"
                                aria-label={`Import ${row.title} for ${item.title}`}
                                checked={selectedRows[row.id] ?? false}
                                disabled={row.duplicate && !duplicateOptIn}
                                onChange={(event) => {
                                  const checked = event.currentTarget.checked;
                                  setSelectedRows((current) => ({
                                    ...current,
                                    [row.id]: checked,
                                  }));
                                }}
                              />
                              <span className="min-w-0 flex-1">
                                {row.option}
                                {row.duplicate ? ' · possible duplicate' : ''}
                              </span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    </li>
                  );
                }
                return rows.map((row) => (
                  <li key={row.id}>
                    <label className="border-border flex gap-2 rounded-md border p-2.5 text-sm">
                      <input
                        type="checkbox"
                        aria-label={`Import ${row.title}`}
                        checked={selectedRows[row.id] ?? false}
                        disabled={row.duplicate && !duplicateOptIn}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setSelectedRows((current) => ({
                            ...current,
                            [row.id]: checked,
                          }));
                        }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="text-fg block truncate font-medium">{row.title}</span>
                        <span className="text-subtle block text-xs">
                          {scheduleLabel(parsedTemplate, item)}
                          {item.shortCode ? ` · ${item.shortCode}` : ''}
                          {row.duplicate ? ' · possible duplicate' : ''}
                        </span>
                        {item.notes && (
                          <span className="text-subtle block text-xs">{item.notes}</span>
                        )}
                      </span>
                    </label>
                  </li>
                ));
              })}
            </ul>
            {parsedTemplate.kind === 'academic_weekly' && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={saveImportedTemplate}
                  onChange={(event) => setSaveImportedTemplate(event.currentTarget.checked)}
                />
                Also save selected classes as a reusable semester template
              </label>
            )}
            <p className="text-subtle text-xs">
              Weekly snapshots retain rooms and notes locally. Importing appends new records with
              fresh IDs. Existing records are never overwritten or deleted.
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function SemesterTemplatesPanel() {
  const { timetable, semesterTemplates, toast } = useStore();
  const [nameMode, setNameMode] = useState<NameMode>(null);
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [selectedIndexes, setSelectedIndexes] = useState<number[]>([]);
  const [applyMode, setApplyMode] = useState<ApplyMode>('append');
  const [pendingReplace, setPendingReplace] = useState<{
    template: SemesterTemplate;
    indexes: number[];
    previous: TimetableEntry[];
  } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SemesterTemplate | null>(null);
  const [pendingRefresh, setPendingRefresh] = useState<SemesterTemplate | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const previewTemplate = useMemo(
    () => semesterTemplates.items.find((template) => template.id === previewId) ?? null,
    [semesterTemplates.items, previewId],
  );

  const openCreate = () => {
    setName('');
    setNameError(null);
    setEditingId(null);
    setNameMode('create');
  };

  const openRename = (template: SemesterTemplate) => {
    setName(template.name);
    setNameError(null);
    setEditingId(template.id);
    setNameMode('rename');
  };

  const saveName = () => {
    const error = validateTemplateName(name, semesterTemplates.items, editingId ?? undefined);
    setNameError(error);
    if (error) return;
    if (nameMode === 'create') {
      semesterTemplates.add(createSemesterTemplate(createId(), name, timetable.items));
      toast({ message: 'Semester template saved', tone: 'success' });
    } else if (editingId) {
      const template = semesterTemplates.items.find((item) => item.id === editingId);
      if (template) semesterTemplates.update(editingId, renameSemesterTemplate(template, name));
      toast({ message: 'Template renamed', tone: 'success' });
    }
    setNameMode(null);
  };

  const openPreview = (template: SemesterTemplate) => {
    setPreviewId(template.id);
    setSelectedIndexes(template.timetable.map((_entry, index) => index));
    setApplyMode('append');
  };

  const apply = (template: SemesterTemplate, indexes: number[], mode: ApplyMode) => {
    const previous = timetable.items;
    if (
      !semesterTemplates.items.includes(template) ||
      !indexes.length ||
      indexes.some((i) => {
        const entry = template.timetable[i];
        if (!entry || !entry.subject.trim()) return true;
        const start = toMinutes(entry.startTime),
          end = toMinutes(entry.endTime);
        return start == null || end == null || end <= start;
      })
    ) {
      toast({
        message: 'Review the selected template again. A class is invalid or has changed.',
        tone: 'danger',
      });
      return;
    }
    const result = applySemesterTemplate(template, previous, indexes, mode, createId);
    if (!result.added) {
      toast({ message: 'All selected classes are already scheduled.' });
      return;
    }
    const added = new Set(result.items.slice(mode === 'append' ? previous.length : 0));
    timetable.setItems(result.items);
    toast({
      message: `Applied ${result.added} class${result.added === 1 ? '' : 'es'}${result.skippedDuplicates ? `; skipped ${result.skippedDuplicates} duplicate${result.skippedDuplicates === 1 ? '' : 's'}` : ''}`,
      tone: 'success',
      undoLabel: 'Undo',
      onUndo: () =>
        timetable.setItems((current) => {
          // Keep additions that have since been edited, plus unrelated new classes.
          const keep = current.filter((item) => !added.has(item));
          if (mode === 'append') return keep;
          const ids = new Set(keep.map((item) => item.id));
          return [...previous.filter((item) => !ids.has(item.id)), ...keep];
        }),
    });
  };

  const commitPreview = () => {
    if (!previewTemplate) return;
    if (applyMode === 'replace') {
      setPendingReplace({
        template: previewTemplate,
        indexes: selectedIndexes,
        previous: timetable.items,
      });
      setPreviewId(null);
      return;
    }
    apply(previewTemplate, selectedIndexes, 'append');
    setPreviewId(null);
  };

  return (
    <>
      <Card>
        <CardHeader
          title="Semester templates"
          action={
            <>
              <button
                type="button"
                className="btn btn--ghost !min-h-9 !py-1.5"
                onClick={() => setImportOpen(true)}
              >
                <FileUp className="h-4 w-4" aria-hidden="true" /> Import Template (JSON / CSV)
              </button>
              <button
                type="button"
                className="btn btn--primary !min-h-9 !py-1.5"
                onClick={openCreate}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Save current
              </button>
            </>
          }
        />
        <p className="text-subtle -mt-2 mb-3.5 text-xs">
          Save and reuse a copy of your weekly timetable.
        </p>
        {semesterTemplates.items.length === 0 ? (
          <p className="text-subtle text-sm">
            Save this timetable as a named template to reuse it next semester.
          </p>
        ) : (
          <ul className="divide-border divide-y">
            {semesterTemplates.items.map((template) => (
              <li
                data-search-row={'template:' + template.id}
                key={template.id}
                className="flex flex-wrap items-center gap-2 py-3 first:pt-0"
              >
                <div className="min-w-0 flex-1">
                  <h3 className="text-fg truncate text-sm font-semibold">{template.name}</h3>
                  <p className="text-subtle text-xs">
                    {template.timetable.length} class{template.timetable.length === 1 ? '' : 'es'}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn--ghost !min-h-9 !px-2.5 !py-1.5 !text-xs"
                  onClick={() => openPreview(template)}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Preview
                </button>
                <button
                  type="button"
                  className="btn btn--ghost !min-h-9 !px-2.5 !py-1.5 !text-xs"
                  onClick={() => openRename(template)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Rename
                </button>
                <button
                  type="button"
                  className="btn btn--ghost !min-h-9 !px-2.5 !py-1.5 !text-xs"
                  onClick={() => setPendingRefresh(template)}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Update snapshot
                </button>
                <button
                  type="button"
                  className="btn btn--ghost text-danger !min-h-9 !px-2.5 !py-1.5 !text-xs"
                  aria-label={`Delete template ${template.name}`}
                  onClick={() => setPendingDelete(template)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <TemplateImportModal open={importOpen} onClose={() => setImportOpen(false)} />

      <Modal
        open={nameMode != null}
        onClose={() => setNameMode(null)}
        title={nameMode === 'rename' ? 'Rename semester template' : 'Save semester template'}
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setNameMode(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn--primary" onClick={saveName}>
              {nameMode === 'rename' ? 'Save name' : 'Save template'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <TextField
            label="Template name"
            required
            autoComplete="off"
            maxLength={60}
            value={name}
            error={nameError ?? undefined}
            onChange={(event) => setName(event.currentTarget.value)}
            placeholder="e.g. Autumn semester"
          />
          {nameMode === 'create' && (
            <p className="text-subtle text-xs">
              Saves a copy of the current {timetable.items.length} timetable class
              {timetable.items.length === 1 ? '' : 'es'}. Existing templates are not changed.
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={previewTemplate != null}
        onClose={() => setPreviewId(null)}
        title={previewTemplate ? `Preview ${previewTemplate.name}` : 'Preview template'}
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setPreviewId(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn--primary"
              disabled={selectedIndexes.length === 0}
              onClick={commitPreview}
            >
              {applyMode === 'replace' ? 'Start new semester' : 'Add selected classes'}
            </button>
          </>
        }
      >
        {previewTemplate && (
          <div className="space-y-3">
            <p className="text-subtle text-sm">
              {previewTemplate.timetable.length} saved classes · {timetable.items.length} classes
              currently in your timetable. Applying creates new class records; the template stays
              unchanged.
            </p>
            <fieldset className="border-border flex flex-wrap gap-4 rounded-md border p-3">
              <legend className="text-muted px-1 text-xs font-semibold">Apply as</legend>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="template-apply-mode"
                  value="replace"
                  checked={applyMode === 'replace'}
                  onChange={() => setApplyMode('replace')}
                />
                Start new semester (replace current timetable)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="template-apply-mode"
                  value="append"
                  checked={applyMode === 'append'}
                  onChange={() => setApplyMode('append')}
                />
                Add selected classes to current timetable
              </label>
            </fieldset>
            <ul className="max-h-64 space-y-1 overflow-auto">
              {previewTemplate.timetable.map((entry, index) => (
                <li key={`${entry.day}-${entry.startTime}-${entry.subject}-${index}`}>
                  <label className="border-border flex gap-2 rounded-md border p-2.5 text-sm">
                    <input
                      type="checkbox"
                      aria-label={`Include ${entry.subject}, ${entry.startTime}`}
                      checked={selectedIndexes.includes(index)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setSelectedIndexes((indexes) =>
                          checked ? [...indexes, index] : indexes.filter((item) => item !== index),
                        );
                      }}
                    />
                    <span className="text-fg min-w-0 flex-1">
                      {entry.subject} ·{' '}
                      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][entry.day]}{' '}
                      {entry.startTime}–{entry.endTime}
                      {entry.room ? ` · ${entry.room}` : ''}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {applyMode === 'replace' && (
              <p className="text-warning text-xs">
                Starting a new semester replaces the current timetable after confirmation.
              </p>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={pendingReplace != null}
        title="Replace current timetable?"
        description={`This replaces ${timetable.items.length} current class${timetable.items.length === 1 ? '' : 'es'} with the selected classes from “${pendingReplace?.template.name ?? ''}”. The template itself will not change.`}
        confirmLabel="Replace timetable"
        onCancel={() => setPendingReplace(null)}
        onConfirm={() => {
          if (pendingReplace && pendingReplace.previous !== timetable.items)
            toast({ message: 'Timetable changed. Review the replacement again.', tone: 'danger' });
          else if (pendingReplace)
            apply(pendingReplace.template, pendingReplace.indexes, 'replace');
          setPendingReplace(null);
        }}
      />
      <ConfirmDialog
        open={pendingDelete != null}
        title="Delete this semester template?"
        description={pendingDelete?.name}
        confirmLabel="Delete template"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) semesterTemplates.remove(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
      <ConfirmDialog
        open={pendingRefresh != null}
        title="Update saved timetable snapshot?"
        description={`This replaces the classes saved in “${pendingRefresh?.name ?? ''}” with the current timetable.`}
        confirmLabel="Update snapshot"
        onCancel={() => setPendingRefresh(null)}
        onConfirm={() => {
          if (pendingRefresh)
            semesterTemplates.update(
              pendingRefresh.id,
              refreshSemesterTemplate(pendingRefresh, timetable.items),
            );
          setPendingRefresh(null);
          toast({ message: 'Template snapshot updated', tone: 'success' });
        }}
      />
    </>
  );
}
