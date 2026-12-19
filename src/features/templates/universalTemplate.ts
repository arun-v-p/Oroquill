/**
 * Canonical schedule template schema and parsers.
 *
 * One JSON shape ("studydesk-template" v1) covers weekly academic timetables,
 * exam timetables and dated events. Parsing is preview-first: nothing in this
 * module writes to the stores. The UI inspects the returned template, lets the
 * student choose electives/items, and only then appends records with fresh IDs.
 */
import { isResolvableDayKey, toMinutes } from '../../lib/dates';
import type { CalendarEvent, ExamTimetableEntry, TimetableEntry } from '../../types';

export const TEMPLATE_FORMAT = 'studydesk-template' as const;
export const TEMPLATE_VERSION = 1 as const;

export const MAX_TEMPLATE_TEXT_LENGTH = 1_000_000;
export const MAX_TEMPLATE_ITEMS = 500;
export const MAX_TEMPLATE_OPTIONS = 25;

const MAX_NAME_LENGTH = 120;
const MAX_TITLE_LENGTH = 200;
const MAX_SHORT_CODE_LENGTH = 40;
const MAX_ROOM_LENGTH = 120;
const MAX_NOTES_LENGTH = 2_000;
const MAX_OPTION_LENGTH = 120;

export type TemplateKind = 'academic_weekly' | 'exam' | 'event';

export interface ParsedScheduleItem {
  title: string;
  shortCode?: string;
  /** Normalized exam semester (`S1`–`S8` or `Unassigned`) for exam items. */
  semester?: string;
  /** 0 = Sunday … 6 = Saturday. Required for academic_weekly items. */
  dayOfWeek?: number;
  /** Local yyyy-MM-dd. Required for exam/event items. */
  date?: string;
  /** 24-hour HH:mm. */
  startTime: string;
  /** 24-hour HH:mm. */
  endTime: string;
  room?: string;
  notes?: string;
  isElectiveChoice?: boolean;
  options?: string[];
}

export interface UniversalTemplate {
  format: typeof TEMPLATE_FORMAT;
  version: typeof TEMPLATE_VERSION;
  name: string;
  kind: TemplateKind;
  /** Local yyyy-MM-dd. Optional effective date for the imported schedule. */
  effectiveFrom?: string;
  defaultRoom?: string;
  items: ParsedScheduleItem[];
}

export class TemplateValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateValidationError';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const KINDS: readonly TemplateKind[] = ['academic_weekly', 'exam', 'event'];

export function isTemplateKind(value: unknown): value is TemplateKind {
  return typeof value === 'string' && (KINDS as readonly string[]).includes(value);
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const EXAM_SEMESTER_NUMERALS: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
};

/** Normalizes explicit exam semester labels (`s5`, `Sem 5`, `Semester 5` → `S5`). */
export function normalizeExamSemester(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  if (value.toLocaleLowerCase() === 'unassigned') return 'Unassigned';
  const numeric = /^(?:s(?:em(?:ester)?)?[\s._-]*)?([1-8])$/i.exec(value);
  if (numeric) return `S${Number(numeric[1])}`;
  const numeral = value.replace(/[.\s_-]+$/g, '').toUpperCase();
  const numeralNumber = EXAM_SEMESTER_NUMERALS[numeral];
  if (numeralNumber != null) return `S${numeralNumber}`;
  const prefixedNumeral =
    /^(?:semester|sem|s)[\s._-]*([ivx]+)\.?$/i.exec(value)?.[1]?.toUpperCase() ?? '';
  const prefixedNumeralNumber = EXAM_SEMESTER_NUMERALS[prefixedNumeral];
  if (prefixedNumeralNumber != null) return `S${prefixedNumeralNumber}`;
  return value;
}

/** Infers an exam semester from the title, then the course code, else Unassigned. */
export function inferExamSemester(title: string, courseCode?: string): string {
  for (const text of [title, courseCode ?? '']) {
    const named = /\bSem(?:ester)?[\s._-]*([1-8])\b/i.exec(text);
    if (named) return `S${named[1]}`;
    const short = /\bS([1-8])\b/i.exec(text);
    if (short) return `S${short[1]}`;
  }
  return 'Unassigned';
}

export function resolveExamSemester(
  explicit: string | undefined,
  title: string,
  courseCode?: string,
): string {
  const normalized = normalizeExamSemester(explicit);
  return normalized || inferExamSemester(title, courseCode);
}

function assertTextSize(text: string): void {
  if (typeof text !== 'string') throw new TemplateValidationError('Template content must be text.');
  if (text.length > MAX_TEMPLATE_TEXT_LENGTH) {
    throw new TemplateValidationError(
      `Template content exceeds the ${MAX_TEMPLATE_TEXT_LENGTH.toLocaleString()} character import limit.`,
    );
  }
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== 'string') throw new TemplateValidationError(`${label} is required.`);
  const trimmed = value.trim();
  if (!trimmed) throw new TemplateValidationError(`${label} is required.`);
  if (trimmed.length > maxLength) {
    throw new TemplateValidationError(`${label} must be ${maxLength} characters or fewer.`);
  }
  return trimmed;
}

function optionalText(value: unknown, label: string, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new TemplateValidationError(`${label} must be text.`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLength) {
    throw new TemplateValidationError(`${label} must be ${maxLength} characters or fewer.`);
  }
  return trimmed;
}

function requiredTime(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new TemplateValidationError(`${label} is required.`);
  const trimmed = value.trim();
  if (!TIME_PATTERN.test(trimmed)) {
    throw new TemplateValidationError(`${label} must be a valid 24-hour HH:mm time.`);
  }
  return trimmed;
}

function validateItem(raw: unknown, kind: TemplateKind, index: number): ParsedScheduleItem {
  const label = `Item ${index + 1}`;
  if (!isRecord(raw)) throw new TemplateValidationError(`${label} must be an object.`);

  const title = requiredText(raw.title, `${label} title`, MAX_TITLE_LENGTH);
  const startTime = requiredTime(raw.startTime, `${label} startTime`);
  const endTime = requiredTime(raw.endTime, `${label} endTime`);
  if ((toMinutes(startTime) ?? 0) >= (toMinutes(endTime) ?? 0)) {
    throw new TemplateValidationError(`${label} endTime must be later than startTime.`);
  }

  const shortCode = optionalText(raw.shortCode, `${label} shortCode`, MAX_SHORT_CODE_LENGTH);
  const room = optionalText(raw.room, `${label} room`, MAX_ROOM_LENGTH);
  const notes = optionalText(raw.notes, `${label} notes`, MAX_NOTES_LENGTH);

  let isElectiveChoice: boolean | undefined;
  if (raw.isElectiveChoice !== undefined && raw.isElectiveChoice !== null) {
    if (typeof raw.isElectiveChoice !== 'boolean') {
      throw new TemplateValidationError(`${label} isElectiveChoice must be true or false.`);
    }
    if (raw.isElectiveChoice) isElectiveChoice = true;
  }

  let options: string[] | undefined;
  if (raw.options !== undefined && raw.options !== null) {
    if (!Array.isArray(raw.options)) {
      throw new TemplateValidationError(`${label} options must be an array of labels.`);
    }
    if (raw.options.length > MAX_TEMPLATE_OPTIONS) {
      throw new TemplateValidationError(
        `${label} options must contain ${MAX_TEMPLATE_OPTIONS} or fewer choices.`,
      );
    }
    const cleaned: string[] = [];
    for (const option of raw.options) {
      if (typeof option !== 'string') {
        throw new TemplateValidationError(`${label} options must be text labels.`);
      }
      const trimmed = option.trim();
      if (!trimmed) throw new TemplateValidationError(`${label} options cannot be empty.`);
      if (trimmed.length > MAX_OPTION_LENGTH) {
        throw new TemplateValidationError(
          `${label} options must be ${MAX_OPTION_LENGTH} characters or fewer.`,
        );
      }
      if (!cleaned.includes(trimmed)) cleaned.push(trimmed);
    }
    if (cleaned.length > 0) options = cleaned;
  }
  if (isElectiveChoice && (!options || options.length === 0)) {
    throw new TemplateValidationError(
      `${label} is an elective choice and needs at least one option.`,
    );
  }

  if (kind === 'academic_weekly') {
    if (
      typeof raw.dayOfWeek !== 'number' ||
      !Number.isInteger(raw.dayOfWeek) ||
      raw.dayOfWeek < 0 ||
      raw.dayOfWeek > 6
    ) {
      throw new TemplateValidationError(
        `${label} dayOfWeek must be a whole number from 0 (Sunday) to 6 (Saturday).`,
      );
    }
    if (raw.date !== undefined && raw.date !== null && String(raw.date).trim() !== '') {
      throw new TemplateValidationError(`${label} is weekly and must not include a date.`);
    }
    return {
      title,
      ...(shortCode ? { shortCode } : {}),
      dayOfWeek: raw.dayOfWeek,
      startTime,
      endTime,
      ...(room ? { room } : {}),
      ...(notes ? { notes } : {}),
      ...(isElectiveChoice ? { isElectiveChoice } : {}),
      ...(options ? { options } : {}),
    };
  }

  if (!isResolvableDayKey(raw.date)) {
    throw new TemplateValidationError(`${label} date must be a real local yyyy-MM-dd date.`);
  }
  if (raw.dayOfWeek !== undefined && raw.dayOfWeek !== null) {
    throw new TemplateValidationError(`${label} is a dated item and must not include dayOfWeek.`);
  }
  if (kind === 'exam') {
    const explicitSemester = optionalText(raw.semester, `${label} semester`, MAX_SHORT_CODE_LENGTH);
    return {
      title,
      ...(shortCode ? { shortCode } : {}),
      date: raw.date,
      startTime,
      endTime,
      ...(room ? { room } : {}),
      ...(notes ? { notes } : {}),
      ...(isElectiveChoice ? { isElectiveChoice } : {}),
      ...(options ? { options } : {}),
      semester: resolveExamSemester(explicitSemester, title, shortCode),
    };
  }
  return {
    title,
    ...(shortCode ? { shortCode } : {}),
    date: raw.date,
    startTime,
    endTime,
    ...(room ? { room } : {}),
    ...(notes ? { notes } : {}),
    ...(isElectiveChoice ? { isElectiveChoice } : {}),
    ...(options ? { options } : {}),
  };
}

/** Strictly validates untrusted parsed JSON and returns a trimmed canonical copy. */
export function validateUniversalTemplate(value: unknown): UniversalTemplate {
  if (!isRecord(value)) {
    throw new TemplateValidationError('Template must be a JSON object.');
  }
  if (value.format !== TEMPLATE_FORMAT) {
    throw new TemplateValidationError(`Template format must be "${TEMPLATE_FORMAT}".`);
  }
  if (value.version !== TEMPLATE_VERSION) {
    throw new TemplateValidationError(`Template version must be ${TEMPLATE_VERSION}.`);
  }
  const name = requiredText(value.name, 'Template name', MAX_NAME_LENGTH);
  if (!isTemplateKind(value.kind)) {
    throw new TemplateValidationError(
      'Template kind must be "academic_weekly", "exam" or "event".',
    );
  }
  const kind = value.kind;

  let effectiveFrom: string | undefined;
  if (value.effectiveFrom !== undefined && value.effectiveFrom !== null) {
    if (!isResolvableDayKey(value.effectiveFrom)) {
      throw new TemplateValidationError('effectiveFrom must be a real local yyyy-MM-dd date.');
    }
    effectiveFrom = value.effectiveFrom;
  }
  const defaultRoom = optionalText(value.defaultRoom, 'defaultRoom', MAX_ROOM_LENGTH);

  if (!Array.isArray(value.items)) {
    throw new TemplateValidationError('Template items must be an array.');
  }
  if (value.items.length === 0) {
    throw new TemplateValidationError('Template must contain at least one item.');
  }
  if (value.items.length > MAX_TEMPLATE_ITEMS) {
    throw new TemplateValidationError(
      `Template must contain ${MAX_TEMPLATE_ITEMS} items or fewer.`,
    );
  }
  const items = value.items.map((item, index) => validateItem(item, kind, index));

  return {
    format: TEMPLATE_FORMAT,
    version: TEMPLATE_VERSION,
    name,
    kind,
    ...(effectiveFrom ? { effectiveFrom } : {}),
    ...(defaultRoom ? { defaultRoom } : {}),
    items,
  };
}

export type RegionalHolidayType = 'public_holiday' | 'transfer_workday';

export interface RegionalHolidayEntry {
  date: string;
  name: string;
  name_en?: string;
  type: RegionalHolidayType;
}

export interface RegionalHolidayCalendar {
  year: number;
  region: string;
  dates: RegionalHolidayEntry[];
}

const REGIONAL_HOLIDAY_TYPES: readonly RegionalHolidayType[] = [
  'public_holiday',
  'transfer_workday',
];

function isRegionalHolidayType(value: unknown): value is RegionalHolidayType {
  return typeof value === 'string' && (REGIONAL_HOLIDAY_TYPES as readonly string[]).includes(value);
}

function looksLikeRegionalHolidayJson(value: unknown): boolean {
  return (
    isRecord(value) &&
    value.format === undefined &&
    ('year' in value || 'region' in value || 'dates' in value)
  );
}

/** Validates the compact `{ year, region, dates }` holiday calendar format. */
export function validateRegionalHolidayCalendar(value: unknown): RegionalHolidayCalendar {
  if (!isRecord(value)) {
    throw new TemplateValidationError('Holiday calendar must be a JSON object.');
  }
  if (
    typeof value.year !== 'number' ||
    !Number.isInteger(value.year) ||
    value.year < 1000 ||
    value.year > 9999
  ) {
    throw new TemplateValidationError('Holiday calendar year must be a four-digit year.');
  }
  const region = requiredText(value.region, 'Holiday calendar region', MAX_NAME_LENGTH);
  if (!Array.isArray(value.dates)) {
    throw new TemplateValidationError('Holiday calendar dates must be an array.');
  }
  if (value.dates.length === 0) {
    throw new TemplateValidationError('Holiday calendar must contain at least one date.');
  }
  if (value.dates.length > MAX_TEMPLATE_ITEMS) {
    throw new TemplateValidationError(
      `Holiday calendar must contain ${MAX_TEMPLATE_ITEMS} dates or fewer.`,
    );
  }
  const dates = value.dates.map((raw, index): RegionalHolidayEntry => {
    const label = `Holiday ${index + 1}`;
    if (!isRecord(raw)) throw new TemplateValidationError(`${label} must be an object.`);
    if (!isResolvableDayKey(raw.date)) {
      throw new TemplateValidationError(`${label} date must be a real local yyyy-MM-dd date.`);
    }
    const name = requiredText(raw.name, `${label} name`, MAX_TITLE_LENGTH);
    const nameEn = optionalText(raw.name_en, `${label} name_en`, MAX_TITLE_LENGTH);
    if (!isRegionalHolidayType(raw.type)) {
      throw new TemplateValidationError(
        `${label} type must be "public_holiday" or "transfer_workday".`,
      );
    }
    return {
      date: raw.date,
      name,
      ...(nameEn ? { name_en: nameEn } : {}),
      type: raw.type,
    };
  });
  return { year: value.year, region, dates };
}

function regionalHolidayTemplate(calendar: RegionalHolidayCalendar): UniversalTemplate {
  return {
    format: TEMPLATE_FORMAT,
    version: TEMPLATE_VERSION,
    name: `${calendar.region} holidays ${calendar.year}`,
    kind: 'event',
    items: calendar.dates.map((entry) => {
      const typeLabel = entry.type === 'public_holiday' ? 'Public holiday' : 'Transfer workday';
      return {
        title: entry.name_en || entry.name,
        date: entry.date,
        startTime: '00:00',
        endTime: '23:59',
        notes: `${typeLabel} (${entry.type}) · Regional name: ${entry.name} · Region: ${calendar.region} · Year: ${calendar.year}`,
      };
    }),
  };
}

/** Parses structured JSON text. Throws TemplateValidationError on any problem. */
export function parseTemplateJson(text: string): UniversalTemplate {
  assertTextSize(text);
  if (!text.trim()) throw new TemplateValidationError('Paste or choose a template first.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TemplateValidationError('Template JSON could not be parsed.');
  }
  if (looksLikeRegionalHolidayJson(parsed)) {
    return regionalHolidayTemplate(validateRegionalHolidayCalendar(parsed));
  }
  return validateUniversalTemplate(parsed);
}

export interface CsvColumnMapping {
  title?: string;
  shortCode?: string;
  semester?: string;
  dayOfWeek?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  room?: string;
  notes?: string;
  isElectiveChoice?: string;
  options?: string;
  kind?: string;
}

export interface CsvParseOptions {
  /** Required when a CSV has no kind column and its columns are ambiguous (e.g. exam vs event). */
  kind?: TemplateKind;
  name?: string;
  /** Header names keyed by canonical field. Unspecified fields are auto-detected. */
  mapping?: CsvColumnMapping;
  effectiveFrom?: string;
  defaultRoom?: string;
}

type CsvField = keyof CsvColumnMapping;

const CSV_ALIASES: Record<CsvField, readonly string[]> = {
  title: ['title', 'subject', 'class', 'course', 'name'],
  shortCode: ['shortcode', 'code', 'coursecode', 'subjectcode'],
  semester: ['semester', 'sem', 'term'],
  dayOfWeek: ['dayofweek', 'day', 'weekday'],
  date: ['date', 'examdate', 'eventdate'],
  startTime: ['starttime', 'start', 'from', 'begin'],
  endTime: ['endtime', 'end', 'to', 'finish'],
  room: ['room', 'location', 'venue', 'hall'],
  notes: ['notes', 'note', 'description', 'details'],
  isElectiveChoice: ['iselectivechoice', 'elective', 'iselective', 'choice'],
  options: ['options', 'electiveoptions', 'alternatives', 'choices'],
  kind: ['kind', 'type'],
};

const CSV_FIELDS = Object.keys(CSV_ALIASES) as CsvField[];

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase()
    .replace(/[\s_-]+/g, '');
}

/** Matches CSV headers to canonical fields using common aliases. */
export function resolveCsvColumnMapping(headers: string[]): CsvColumnMapping {
  const mapping: CsvColumnMapping = {};
  const normalized = headers.map((header) => ({ raw: header, key: normalizeHeader(header) }));
  for (const field of CSV_FIELDS) {
    const found = normalized.find((header) => CSV_ALIASES[field].includes(header.key));
    if (found) mapping[field] = found.raw;
  }
  return mapping;
}

function parseDelimited(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  const delimiter = firstLine.includes('\t')
    ? '\t'
    : firstLine.includes(',')
      ? ','
      : firstLine.includes(';')
        ? ';'
        : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === '') {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || (char === '\r' && source[index + 1] !== '\n')) {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows
    .map((cells) => cells.map((cell) => cell.trim()))
    .filter((cells) => cells.some((cell) => cell.length > 0));
}

const WEEKDAY_NAMES: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

function parseWeekday(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const numeric = Number(trimmed);
    return Number.isInteger(numeric) && numeric >= 0 && numeric <= 6 ? numeric : undefined;
  }
  return WEEKDAY_NAMES[trimmed.toLocaleLowerCase()];
}

function normalizeCsvTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return value.trim();
  return `${match[1]!.padStart(2, '0')}:${match[2]}`;
}

function parseCsvBoolean(value: string): boolean | undefined {
  const normalized = value.trim().toLocaleLowerCase();
  if (!normalized) return undefined;
  if (['true', '1', 'yes', 'y'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n'].includes(normalized)) return false;
  throw new TemplateValidationError(`"${value}" is not a valid true/false value.`);
}

function splitOptions(value: string): string[] {
  return value
    .split(/[;|]/)
    .map((option) => option.trim())
    .filter(Boolean);
}

/**
 * Parses CSV/TSV rows (or pasted spreadsheet rows) into the canonical schema.
 * Header names are auto-mapped; pass `mapping` to override specific columns.
 */
export function parseTemplateCsv(text: string, options: CsvParseOptions = {}): UniversalTemplate {
  assertTextSize(text);
  if (!text.trim()) throw new TemplateValidationError('Paste or choose a template first.');

  const table = parseDelimited(text);
  if (table.length < 2) {
    throw new TemplateValidationError('CSV needs a header row and at least one item row.');
  }
  const headers = table[0]!;
  if (headers.length > 40) throw new TemplateValidationError('CSV has too many columns.');

  const auto = resolveCsvColumnMapping(headers);
  const mapping: CsvColumnMapping = { ...auto };
  for (const field of CSV_FIELDS) {
    const requested = options.mapping?.[field];
    if (requested === undefined) continue;
    const matched = headers.find(
      (header) => normalizeHeader(header) === normalizeHeader(requested),
    );
    if (!matched) {
      throw new TemplateValidationError(`CSV is missing the "${requested}" column.`);
    }
    mapping[field] = matched;
  }

  const dataRows = table.slice(1);
  if (dataRows.length > MAX_TEMPLATE_ITEMS) {
    throw new TemplateValidationError(
      `Template must contain ${MAX_TEMPLATE_ITEMS} items or fewer.`,
    );
  }
  const objects = dataRows.map((cells) =>
    Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ''])),
  );
  const valueOf = (row: Record<string, string>, field: CsvField): string =>
    mapping[field] ? (row[mapping[field]!] ?? '') : '';

  let kind = options.kind;
  if (mapping.kind) {
    for (const row of objects) {
      const rowKind = valueOf(row, 'kind').trim();
      if (!rowKind) continue;
      if (!isTemplateKind(rowKind)) {
        throw new TemplateValidationError(
          `CSV kind "${rowKind}" must be "academic_weekly", "exam" or "event".`,
        );
      }
      if (kind && kind !== rowKind) {
        throw new TemplateValidationError('CSV rows must all use the same template kind.');
      }
      kind = rowKind;
    }
  }
  if (!kind) {
    if (mapping.dayOfWeek) kind = 'academic_weekly';
    else if (mapping.date) kind = 'event';
    else {
      throw new TemplateValidationError(
        'Could not determine the template kind from the CSV headers. Add a kind column or choose a kind.',
      );
    }
  }

  if (!mapping.title) throw new TemplateValidationError('CSV is missing a title column.');
  if (!mapping.startTime) throw new TemplateValidationError('CSV is missing a start time column.');
  if (!mapping.endTime) throw new TemplateValidationError('CSV is missing an end time column.');
  if (kind === 'academic_weekly' && !mapping.dayOfWeek) {
    throw new TemplateValidationError('Weekly CSV templates need a dayOfWeek column.');
  }
  if (kind !== 'academic_weekly' && !mapping.date) {
    throw new TemplateValidationError('Dated CSV templates need a date column.');
  }

  const items = objects.map((row, index) => {
    const rowLabel = `Row ${index + 2}`;
    const title = valueOf(row, 'title');
    const shortCode = valueOf(row, 'shortCode');
    const room = valueOf(row, 'room');
    const notes = valueOf(row, 'notes');
    const startTime = normalizeCsvTime(valueOf(row, 'startTime'));
    const endTime = normalizeCsvTime(valueOf(row, 'endTime'));
    const isElectiveChoice = parseCsvBoolean(valueOf(row, 'isElectiveChoice'));
    const options = splitOptions(valueOf(row, 'options'));
    const base = {
      title,
      ...(shortCode.trim() ? { shortCode } : {}),
      ...(room.trim() ? { room } : {}),
      ...(notes.trim() ? { notes } : {}),
      startTime,
      endTime,
      ...(isElectiveChoice ? { isElectiveChoice } : {}),
      ...(options.length > 0 ? { options } : {}),
    };
    if (kind === 'academic_weekly') {
      const rawDay = valueOf(row, 'dayOfWeek');
      const dayOfWeek = parseWeekday(rawDay);
      if (dayOfWeek === undefined) {
        throw new TemplateValidationError(
          `${rowLabel} dayOfWeek must be 0–6 or a weekday name (Sun–Sat).`,
        );
      }
      return { ...base, dayOfWeek };
    }
    return {
      ...base,
      date: valueOf(row, 'date'),
      ...(kind === 'exam' ? { semester: valueOf(row, 'semester').trim() } : {}),
    };
  });

  return validateUniversalTemplate({
    format: TEMPLATE_FORMAT,
    version: TEMPLATE_VERSION,
    name: options.name?.trim() || 'Imported template',
    kind,
    ...(options.effectiveFrom ? { effectiveFrom: options.effectiveFrom } : {}),
    ...(options.defaultRoom ? { defaultRoom: options.defaultRoom } : {}),
    items,
  });
}

/** Auto-detects canonical JSON vs CSV for pasted text. */
export function parseTemplateText(text: string, options: CsvParseOptions = {}): UniversalTemplate {
  const trimmed = text.trim();
  if (!trimmed) throw new TemplateValidationError('Paste or choose a template first.');
  return trimmed.startsWith('{') ? parseTemplateJson(trimmed) : parseTemplateCsv(trimmed, options);
}

/** Duplicate identity matching the existing iCalendar import rules. */
export function templateItemDuplicateKey(
  kind: TemplateKind,
  item: ParsedScheduleItem,
  titleOverride?: string,
): string {
  const title = (titleOverride ?? item.title).trim().toLocaleLowerCase();
  if (kind === 'academic_weekly') {
    return ['weekly', title, item.dayOfWeek ?? '', item.startTime, item.endTime].join('|');
  }
  return ['event', title, item.date ?? '', item.startTime, item.date ?? '', item.endTime].join('|');
}

export interface ExistingScheduleRecords {
  timetable?: TimetableEntry[];
  exams?: ExamTimetableEntry[];
  calendarEvents?: CalendarEvent[];
}

export function existingTemplateDuplicateKeys(
  kind: TemplateKind,
  records: ExistingScheduleRecords,
): Set<string> {
  const keys = new Set<string>();
  if (kind === 'academic_weekly') {
    for (const entry of records.timetable ?? []) {
      keys.add(
        [
          'weekly',
          entry.subject.trim().toLocaleLowerCase(),
          entry.day,
          entry.startTime,
          entry.endTime,
        ].join('|'),
      );
    }
  } else if (kind === 'exam') {
    for (const exam of records.exams ?? []) {
      keys.add(
        [
          'event',
          exam.subject.trim().toLocaleLowerCase(),
          exam.date,
          exam.startTime,
          exam.date,
          exam.endTime,
        ].join('|'),
      );
    }
  } else {
    for (const event of records.calendarEvents ?? []) {
      keys.add(
        event.allDay
          ? [
              'event',
              event.title.trim().toLocaleLowerCase(),
              event.startDate,
              'all-day',
              event.endDate,
              '',
            ].join('|')
          : [
              'event',
              event.title.trim().toLocaleLowerCase(),
              event.startDate,
              event.startTime ?? '',
              event.endDate,
              event.endTime ?? '',
            ].join('|'),
      );
    }
  }
  return keys;
}

export interface ExpandedTemplateItem {
  sourceIndex: number;
  option: string | null;
  title: string;
  item: ParsedScheduleItem;
}

/**
 * Expands a template into concrete importable rows. Elective slots only emit
 * rows for the options the student selected.
 */
export function expandElectiveItems(
  template: UniversalTemplate,
  selections: Record<number, readonly string[]>,
): ExpandedTemplateItem[] {
  const expanded: ExpandedTemplateItem[] = [];
  template.items.forEach((item, sourceIndex) => {
    if (item.isElectiveChoice === true && item.options && item.options.length > 0) {
      const chosen = new Set(selections[sourceIndex] ?? []);
      for (const option of item.options) {
        if (!chosen.has(option)) continue;
        expanded.push({ sourceIndex, option, title: option, item });
      }
      return;
    }
    expanded.push({ sourceIndex, option: null, title: item.title, item });
  });
  return expanded;
}

export const HOLIDAY_PRESET_NAME = 'India / Kerala public holidays 2026–2027';

type HolidayPresetEntry = { date: string; title: string };

const HOLIDAY_PRESET_ENTRIES: readonly HolidayPresetEntry[] = [
  { date: '2026-01-01', title: 'New Year’s Day' },
  { date: '2026-01-14', title: 'Makar Sankranti / Pongal' },
  { date: '2026-01-26', title: 'Republic Day' },
  { date: '2026-02-15', title: 'Maha Shivaratri' },
  { date: '2026-03-04', title: 'Holi' },
  { date: '2026-03-21', title: 'Ramzan Id / Eid-ul-Fitr' },
  { date: '2026-04-03', title: 'Good Friday' },
  { date: '2026-04-14', title: 'Vishu' },
  { date: '2026-05-01', title: 'May Day / Buddha Purnima' },
  { date: '2026-05-28', title: 'Bakrid / Eid al-Adha' },
  { date: '2026-08-15', title: 'Independence Day' },
  { date: '2026-08-26', title: 'Onam / Thiruvonam' },
  { date: '2026-10-02', title: 'Gandhi Jayanti' },
  { date: '2026-10-20', title: 'Dussehra / Vijayadashami' },
  { date: '2026-11-08', title: 'Diwali / Deepavali' },
  { date: '2026-11-24', title: 'Guru Nanak Jayanti' },
  { date: '2026-12-25', title: 'Christmas' },
  { date: '2027-01-01', title: 'New Year’s Day' },
  { date: '2027-01-14', title: 'Makar Sankranti / Pongal' },
  { date: '2027-01-26', title: 'Republic Day' },
  { date: '2027-03-06', title: 'Maha Shivaratri' },
  { date: '2027-03-10', title: 'Ramzan Id / Eid-ul-Fitr' },
  { date: '2027-03-22', title: 'Holi' },
  { date: '2027-03-26', title: 'Good Friday' },
  { date: '2027-04-14', title: 'Vishu' },
  { date: '2027-05-01', title: 'May Day' },
  { date: '2027-05-17', title: 'Bakrid / Eid al-Adha' },
  { date: '2027-08-15', title: 'Independence Day' },
  { date: '2027-09-12', title: 'Onam / Thiruvonam' },
  { date: '2027-10-02', title: 'Gandhi Jayanti' },
  { date: '2027-10-09', title: 'Dussehra / Vijayadashami' },
  { date: '2027-10-29', title: 'Diwali / Deepavali' },
  { date: '2027-11-14', title: 'Guru Nanak Jayanti' },
  { date: '2027-12-25', title: 'Christmas' },
];

/** Optional Calendar preset using the same event schema as arbitrary imports. */
export function createHolidayPresetTemplate(): UniversalTemplate {
  return {
    format: TEMPLATE_FORMAT,
    version: TEMPLATE_VERSION,
    name: HOLIDAY_PRESET_NAME,
    kind: 'event',
    effectiveFrom: '2026-01-01',
    items: HOLIDAY_PRESET_ENTRIES.map((entry) => ({
      title: entry.title,
      date: entry.date,
      startTime: '00:00',
      endTime: '23:59',
      notes: 'Public holiday (India / Kerala)',
    })),
  };
}

export const AI_TEMPLATE_PROMPT = `Convert the attached timetable image or PDF into StudyDesk template JSON. Return JSON only, with no markdown.

Schema:
{"format":"studydesk-template","version":1,"name":"Template name","kind":"academic_weekly | exam | event","effectiveFrom":"YYYY-MM-DD","defaultRoom":"Room","items":[{"title":"Subject or event","shortCode":"CODE","semester":"S5","dayOfWeek":0,"date":"YYYY-MM-DD","startTime":"09:00","endTime":"10:00","room":"Room","notes":"Details","isElectiveChoice":false,"options":["Option A","Option B"]}]}

Rules:
- Use kind "academic_weekly" for weekly classes: set dayOfWeek (0=Sunday, 1=Monday ... 6=Saturday) and omit date.
- Use kind "exam" for exam dates and "event" for other dated events: set date as YYYY-MM-DD and omit dayOfWeek.
- For exam items, include semester like "S1" through "S8" when visible; omit it when unknown.
- Use 24-hour HH:mm startTime and endTime for every item; endTime must be later than startTime.
- For elective slots, set isElectiveChoice true, give the slot title/times, and list the available subjects in options.
- Include every class, exam or event visible; do not invent missing ones.`;
