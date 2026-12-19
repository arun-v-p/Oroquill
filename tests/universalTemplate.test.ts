import { describe, expect, it } from 'vitest';
import { collectIcsExportEvents, icsDuplicateKey } from '../src/features/ics/ical';
import {
  AI_TEMPLATE_PROMPT,
  MAX_TEMPLATE_ITEMS,
  MAX_TEMPLATE_TEXT_LENGTH,
  TEMPLATE_FORMAT,
  TEMPLATE_VERSION,
  TemplateValidationError,
  existingTemplateDuplicateKeys,
  expandElectiveItems,
  parseTemplateCsv,
  parseTemplateJson,
  parseTemplateText,
  inferExamSemester,
  normalizeExamSemester,
  resolveCsvColumnMapping,
  templateItemDuplicateKey,
  validateUniversalTemplate,
  type UniversalTemplate,
} from '../src/features/templates/universalTemplate';
import type { CalendarEvent, ExamTimetableEntry, TimetableEntry } from '../src/types';

const baseWeekly = {
  format: TEMPLATE_FORMAT,
  version: TEMPLATE_VERSION,
  name: 'Autumn 2026',
  kind: 'academic_weekly',
  effectiveFrom: '2026-09-01',
  defaultRoom: 'Hall A',
  items: [
    {
      title: ' Physics ',
      shortCode: 'PHY101',
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '10:30',
      room: 'B-204',
      notes: 'Lecture',
      isElectiveChoice: false,
    },
    {
      title: 'Elective slot',
      dayOfWeek: 3,
      startTime: '11:00',
      endTime: '12:00',
      isElectiveChoice: true,
      options: ['Chemistry', 'Biology', 'Chemistry'],
    },
  ],
};

describe('universal template JSON parsing and validation', () => {
  it('parses a valid weekly template into a trimmed canonical shape', () => {
    const template = parseTemplateJson(JSON.stringify(baseWeekly));
    expect(template).toEqual({
      format: 'studydesk-template',
      version: 1,
      name: 'Autumn 2026',
      kind: 'academic_weekly',
      effectiveFrom: '2026-09-01',
      defaultRoom: 'Hall A',
      items: [
        {
          title: 'Physics',
          shortCode: 'PHY101',
          dayOfWeek: 1,
          startTime: '09:00',
          endTime: '10:30',
          room: 'B-204',
          notes: 'Lecture',
        },
        {
          title: 'Elective slot',
          dayOfWeek: 3,
          startTime: '11:00',
          endTime: '12:00',
          isElectiveChoice: true,
          options: ['Chemistry', 'Biology'],
        },
      ],
    });
  });

  it('accepts dated exam and event templates with local dates', () => {
    const exam = parseTemplateJson(
      JSON.stringify({
        format: 'studydesk-template',
        version: 1,
        name: 'Midterms',
        kind: 'exam',
        items: [
          {
            title: 'Calculus',
            date: '2030-02-03',
            startTime: '09:00',
            endTime: '11:00',
            room: 'Hall 2',
          },
        ],
      }),
    );
    expect(exam.kind).toBe('exam');
    expect(exam.items[0]).toMatchObject({ date: '2030-02-03', startTime: '09:00' });

    const event = parseTemplateJson(
      JSON.stringify({
        format: 'studydesk-template',
        version: 1,
        name: 'Orientation',
        kind: 'event',
        items: [
          {
            title: 'Campus tour',
            date: '2030-01-10',
            startTime: '10:00',
            endTime: '11:00',
          },
        ],
      }),
    );
    expect(event.kind).toBe('event');
    expect(event.items[0]?.date).toBe('2030-01-10');
  });

  it('normalizes and infers exam semesters and falls back to Unassigned', () => {
    expect(normalizeExamSemester('s5')).toBe('S5');
    expect(normalizeExamSemester('Sem 5')).toBe('S5');
    expect(normalizeExamSemester('Semester 5')).toBe('S5');
    expect(normalizeExamSemester('IV')).toBe('S4');
    expect(inferExamSemester('Physics Sem 4', '')).toBe('S4');
    expect(inferExamSemester('Algorithms', 'CSE301-S6')).toBe('S6');
    expect(inferExamSemester('Humanities', 'HUM101')).toBe('Unassigned');

    const parsed = parseTemplateJson(
      JSON.stringify({
        format: 'studydesk-template',
        version: 1,
        name: 'Semester exams',
        kind: 'exam',
        items: [
          {
            title: 'Signals',
            semester: 's5',
            date: '2030-01-02',
            startTime: '09:00',
            endTime: '10:00',
          },
          {
            title: 'Networks',
            semester: 'Sem 5',
            date: '2030-01-03',
            startTime: '09:00',
            endTime: '10:00',
          },
          {
            title: 'Control',
            semester: 'Semester 5',
            date: '2030-01-04',
            startTime: '09:00',
            endTime: '10:00',
          },
          { title: 'Data Structures S6', date: '2030-01-05', startTime: '09:00', endTime: '10:00' },
          {
            title: 'Electronics',
            shortCode: 'ECE201-S6',
            date: '2030-01-06',
            startTime: '09:00',
            endTime: '10:00',
          },
          {
            title: 'Humanities',
            shortCode: 'HUM101',
            date: '2030-01-07',
            startTime: '09:00',
            endTime: '10:00',
          },
        ],
      }),
    );
    expect(parsed.items.map((item) => item.semester)).toEqual([
      'S5',
      'S5',
      'S5',
      'S6',
      'S6',
      'Unassigned',
    ]);
  });

  it('rejects malformed JSON, wrong envelopes, empty payloads and oversized payloads', () => {
    expect(() => parseTemplateJson('')).toThrow(/paste or choose/i);
    expect(() => parseTemplateJson('{bad')).toThrow(/could not be parsed/i);
    expect(() => parseTemplateJson('[]')).toThrow(/must be a JSON object/i);
    expect(() => validateUniversalTemplate({ ...baseWeekly, format: 'other-template' })).toThrow(
      /format must be "studydesk-template"/i,
    );
    expect(() => validateUniversalTemplate({ ...baseWeekly, version: 2 })).toThrow(
      /version must be 1/i,
    );
    expect(() => validateUniversalTemplate({ ...baseWeekly, name: '   ' })).toThrow(
      /Template name is required/i,
    );
    expect(() => validateUniversalTemplate({ ...baseWeekly, kind: 'holiday' })).toThrow(
      /kind must be/i,
    );
    expect(() => validateUniversalTemplate({ ...baseWeekly, items: [] })).toThrow(
      /at least one item/i,
    );
    expect(() => validateUniversalTemplate({ ...baseWeekly, items: 'nope' })).toThrow(
      /items must be an array/i,
    );
    expect(() => parseTemplateJson('x'.repeat(MAX_TEMPLATE_TEXT_LENGTH + 1))).toThrow(
      TemplateValidationError,
    );

    const tooMany = {
      ...baseWeekly,
      items: Array.from({ length: MAX_TEMPLATE_ITEMS + 1 }, (_, index) => ({
        title: `Class ${index}`,
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:00',
      })),
    };
    expect(() => validateUniversalTemplate(tooMany)).toThrow(
      new RegExp(`must contain ${MAX_TEMPLATE_ITEMS} items or fewer`, 'i'),
    );
  });

  it('rejects invalid dates, weekdays and item fields', () => {
    const weekly = (patch: Record<string, unknown>) => ({
      ...baseWeekly,
      items: [{ ...baseWeekly.items[0], ...patch }],
    });
    expect(() => validateUniversalTemplate(weekly({ dayOfWeek: -1 }))).toThrow(/dayOfWeek/i);
    expect(() => validateUniversalTemplate(weekly({ dayOfWeek: 7 }))).toThrow(/dayOfWeek/i);
    expect(() => validateUniversalTemplate(weekly({ dayOfWeek: 1.5 }))).toThrow(/dayOfWeek/i);
    expect(() => validateUniversalTemplate(weekly({ dayOfWeek: '1' }))).toThrow(/dayOfWeek/i);
    expect(() => validateUniversalTemplate(weekly({ dayOfWeek: undefined }))).toThrow(/dayOfWeek/i);
    expect(() => validateUniversalTemplate(weekly({ date: '2026-09-07' }))).toThrow(
      /must not include a date/i,
    );
    expect(() => validateUniversalTemplate(weekly({ title: '   ' }))).toThrow(/title is required/i);
    expect(() => validateUniversalTemplate(weekly({ options: 'A' }))).toThrow(
      /options must be an array/i,
    );
    expect(() =>
      validateUniversalTemplate(weekly({ isElectiveChoice: true, options: [] })),
    ).toThrow(/needs at least one option/i);

    const dated = (patch: Record<string, unknown>) => ({
      format: 'studydesk-template',
      version: 1,
      name: 'Exams',
      kind: 'exam',
      items: [
        {
          title: 'Calculus',
          date: '2030-02-03',
          startTime: '09:00',
          endTime: '11:00',
          ...patch,
        },
      ],
    });
    expect(() => validateUniversalTemplate(dated({ date: '2030-02-30' }))).toThrow(
      /real local yyyy-MM-dd date/i,
    );
    expect(() => validateUniversalTemplate(dated({ date: '2030-13-01' }))).toThrow(
      /real local yyyy-MM-dd date/i,
    );
    expect(() => validateUniversalTemplate(dated({ date: '03/02/2030' }))).toThrow(
      /real local yyyy-MM-dd date/i,
    );
    expect(() => validateUniversalTemplate(dated({ date: undefined }))).toThrow(
      /real local yyyy-MM-dd date/i,
    );
    expect(() => validateUniversalTemplate(dated({ dayOfWeek: 1 }))).toThrow(
      /must not include dayOfWeek/i,
    );
    expect(() => validateUniversalTemplate({ ...dated({}), effectiveFrom: '2030-02-30' })).toThrow(
      /effectiveFrom must be a real local yyyy-MM-dd date/i,
    );
    expect(() => validateUniversalTemplate({ ...dated({}), defaultRoom: 42 })).toThrow(
      /defaultRoom must be text/i,
    );
    expect(() => validateUniversalTemplate(dated({ semester: 5 }))).toThrow(
      /semester must be text/i,
    );
  });

  it('enforces 24-hour HH:mm times with an end later than the start', () => {
    const withTimes = (startTime: unknown, endTime: unknown) => ({
      format: 'studydesk-template',
      version: 1,
      name: 'Times',
      kind: 'event',
      items: [
        {
          title: 'Session',
          date: '2030-01-10',
          startTime,
          endTime,
        },
      ],
    });
    expect(() => validateUniversalTemplate(withTimes('9:00', '10:00'))).toThrow(/24-hour HH:mm/i);
    expect(() => validateUniversalTemplate(withTimes('24:00', '23:00'))).toThrow(/24-hour HH:mm/i);
    expect(() => validateUniversalTemplate(withTimes('09:60', '10:00'))).toThrow(/24-hour HH:mm/i);
    expect(() => validateUniversalTemplate(withTimes('09:00:00', '10:00'))).toThrow(
      /24-hour HH:mm/i,
    );
    expect(() => validateUniversalTemplate(withTimes('10:00', '10:00'))).toThrow(
      /endTime must be later than startTime/i,
    );
    expect(() => validateUniversalTemplate(withTimes('11:00', '10:00'))).toThrow(
      /endTime must be later than startTime/i,
    );
    expect(() => validateUniversalTemplate(withTimes(900, '10:00'))).toThrow(
      /startTime is required/i,
    );
  });

  it('auto-detects JSON versus CSV text', () => {
    expect(parseTemplateText(JSON.stringify(baseWeekly)).name).toBe('Autumn 2026');
    expect(parseTemplateText('title,day,start,end\nPhysics,Mon,09:00,10:00').items).toHaveLength(1);
    expect(() => parseTemplateText('   ')).toThrow(/paste or choose/i);
  });
});

describe('universal template CSV parsing', () => {
  it('maps common headers and parses weekly rows, weekdays, electives and quoted titles', () => {
    const csv = [
      'title,code,day,start,finish,room,notes,elective,options',
      '"Physics, Lecture",PHY101,Mon,9:00,10:30,B-204,Chapter 1,no,',
      'Elective slot,,Wed,11:00,12:00,,,yes,Chemistry;Biology',
    ].join('\n');
    const template = parseTemplateCsv(csv, { name: 'Autumn CSV' });
    expect(template.format).toBe('studydesk-template');
    expect(template.version).toBe(1);
    expect(template.name).toBe('Autumn CSV');
    expect(template.kind).toBe('academic_weekly');
    expect(template.items).toEqual([
      {
        title: 'Physics, Lecture',
        shortCode: 'PHY101',
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '10:30',
        room: 'B-204',
        notes: 'Chapter 1',
      },
      {
        title: 'Elective slot',
        dayOfWeek: 3,
        startTime: '11:00',
        endTime: '12:00',
        isElectiveChoice: true,
        options: ['Chemistry', 'Biology'],
      },
    ]);
    expect(resolveCsvColumnMapping(['Subject', 'Start Time', 'End_Time'])).toEqual({
      title: 'Subject',
      startTime: 'Start Time',
      endTime: 'End_Time',
    });
  });

  it('parses tab-separated pasted rows and explicit CSV kind columns', () => {
    const tsv = ['Subject\tWeekday\tStart\tEnd', 'Maths\t2\t09:00\t10:00'].join('\n');
    const weekly = parseTemplateCsv(tsv, { name: 'Pasted rows' });
    expect(weekly.kind).toBe('academic_weekly');
    expect(weekly.items[0]).toMatchObject({ title: 'Maths', dayOfWeek: 2 });

    const examCsv = [
      'kind,title,date,start,end,room',
      'exam,Calculus,2030-02-03,09:00,11:00,Hall 2',
    ].join('\n');
    const exam = parseTemplateCsv(examCsv, {
      name: 'Midterms',
      effectiveFrom: '2030-01-15',
      defaultRoom: 'Exam hall',
    });
    expect(exam.kind).toBe('exam');
    expect(exam.effectiveFrom).toBe('2030-01-15');
    expect(exam.defaultRoom).toBe('Exam hall');
    expect(exam.items[0]).toMatchObject({
      title: 'Calculus',
      date: '2030-02-03',
      room: 'Hall 2',
    });

    const event = parseTemplateCsv(
      ['title,date,start,end', '"Study, review",2030-01-10,10:00,11:30'].join('\r\n'),
      { kind: 'event' },
    );
    expect(event.kind).toBe('event');
    expect(event.items[0]).toMatchObject({ title: 'Study, review', date: '2030-01-10' });
  });

  it('maps and normalizes exam semesters in CSV rows with inference fallback', () => {
    const examCsv = [
      'kind,title,code,semester,date,start,end',
      'exam,Signals,SIG301,s5,2030-02-03,09:00,10:00',
      'exam,Networks,NET201,Sem 5,2030-02-04,09:00,10:00',
      'exam,Control Systems,CTR301,Semester 5,2030-02-05,09:00,10:00',
      'exam,Algorithms S6,,,2030-02-06,09:00,10:00',
      'exam,Electronics,ECE201-S8,,2030-02-07,09:00,10:00',
      'exam,Humanities,HUM101,,2030-02-08,09:00,10:00',
    ].join('\n');
    const exam = parseTemplateCsv(examCsv, { name: 'Exam CSV' });
    expect(exam.kind).toBe('exam');
    expect(exam.items.map((item) => item.semester)).toEqual([
      'S5',
      'S5',
      'S5',
      'S6',
      'S8',
      'Unassigned',
    ]);
  });

  it('supports manual column mapping and reports malformed CSV', () => {
    const custom = parseTemplateCsv(
      ['Label,Begins,Ends,When', 'Physics,09:00,10:00,Mon'].join('\n'),
      {
        name: 'Mapped',
        mapping: { title: 'Label', startTime: 'Begins', endTime: 'Ends', dayOfWeek: 'When' },
      },
    );
    expect(custom.items[0]).toMatchObject({ title: 'Physics', dayOfWeek: 1 });

    expect(() => parseTemplateCsv('')).toThrow(/paste or choose/i);
    expect(() => parseTemplateCsv('title,start,end')).toThrow(/header row and at least one/i);
    expect(() =>
      parseTemplateCsv('title,start,end\nPhysics,09:00,10:00', { kind: 'academic_weekly' }),
    ).toThrow(/need a dayOfWeek column/i);
    expect(() => parseTemplateCsv('title,start,end\nEvent,09:00,10:00', { kind: 'event' })).toThrow(
      /need a date column/i,
    );
    expect(() => parseTemplateCsv('title,start,end\nEvent,09:00,10:00')).toThrow(
      /could not determine the template kind/i,
    );
    const inferredEvent = parseTemplateCsv('title,date,start,end\nEvent,2030-01-10,09:00,10:00');
    expect(inferredEvent.kind).toBe('event');
    expect(() =>
      parseTemplateCsv('title,date,start,end\nEvent,2030-01-10,09:00,10:00', {
        mapping: { title: 'Missing column' },
      }),
    ).toThrow(/missing the "Missing column" column/i);
    expect(() => parseTemplateCsv('title,day,start,end\nPhysics,Funday,09:00,10:00')).toThrow(
      /dayOfWeek must be 0–6 or a weekday name/i,
    );
    expect(() =>
      parseTemplateCsv('title,day,start,end,elective\nPhysics,Mon,09:00,10:00,maybe'),
    ).toThrow(/not a valid true\/false value/i);
    expect(() =>
      parseTemplateCsv('kind,title,date,start,end\nexam,Calculus,2030-02-03,09:00,11:00'),
    ).not.toThrow();
    expect(() =>
      parseTemplateCsv(
        'kind,title,date,start,end\nexam,A,2030-02-03,09:00,10:00\nevent,B,2030-02-04,09:00,10:00',
      ),
    ).toThrow(/same template kind/i);
    expect(() =>
      parseTemplateCsv('title,date,start,end\nEvent,2030-02-30,09:00,10:00', { kind: 'event' }),
    ).toThrow(/real local yyyy-MM-dd date/i);
  });
});

describe('elective expansion and duplicate detection', () => {
  it('expands only the elective options chosen by the student', () => {
    const template: UniversalTemplate = parseTemplateJson(JSON.stringify(baseWeekly));
    const none = expandElectiveItems(template, {});
    expect(none.map((row) => row.title)).toEqual(['Physics']);

    const chosen = expandElectiveItems(template, { 1: ['Biology'] });
    expect(
      chosen.map((row) => ({ title: row.title, option: row.option, index: row.sourceIndex })),
    ).toEqual([
      { title: 'Physics', option: null, index: 0 },
      { title: 'Biology', option: 'Biology', index: 1 },
    ]);
  });

  it('matches the existing iCalendar weekly, exam and calendar duplicate keys', () => {
    const timetable: TimetableEntry[] = [
      {
        id: 'class-1',
        day: 1,
        startTime: '09:00',
        endTime: '10:30',
        subject: 'Physics',
        room: 'B-204',
        note: '',
      },
    ];
    const exams: ExamTimetableEntry[] = [
      {
        id: 'exam-1',
        subject: 'Calculus',
        courseCode: 'MTH101',
        date: '2030-02-03',
        startTime: '09:00',
        endTime: '11:00',
        room: 'Hall 2',
        note: '',
        validFrom: '2020-01-01',
        validUntil: '2099-12-31',
      },
    ];
    const calendarEvents: CalendarEvent[] = [
      {
        id: 'event-1',
        title: 'Study, review',
        description: '',
        location: 'Library',
        startDate: '2030-01-10',
        endDate: '2030-01-10',
        allDay: false,
        startTime: '10:00',
        endTime: '11:30',
        createdAt: '2030-01-01T00:00:00.000Z',
        updatedAt: '2030-01-01T00:00:00.000Z',
      },
      {
        id: 'event-2',
        title: 'Holiday',
        description: '',
        location: '',
        startDate: '2030-01-20',
        endDate: '2030-01-22',
        allDay: true,
        createdAt: '2030-01-01T00:00:00.000Z',
        updatedAt: '2030-01-01T00:00:00.000Z',
      },
    ];
    const exported = collectIcsExportEvents(
      { timetable, exams, calendarEvents, deadlines: [], planner: [] },
      new Date('2030-01-01T12:00:00Z'),
    );
    const icsKeys = new Set(exported.map(icsDuplicateKey));

    const weeklyKey = templateItemDuplicateKey('academic_weekly', {
      title: ' physics ',
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '10:30',
    });
    expect(icsKeys.has(weeklyKey)).toBe(true);
    expect(existingTemplateDuplicateKeys('academic_weekly', { timetable }).has(weeklyKey)).toBe(
      true,
    );

    const examKey = templateItemDuplicateKey('exam', {
      title: 'calculus',
      date: '2030-02-03',
      startTime: '09:00',
      endTime: '11:00',
    });
    expect(icsKeys.has(examKey)).toBe(true);
    expect(existingTemplateDuplicateKeys('exam', { exams }).has(examKey)).toBe(true);

    const eventKey = templateItemDuplicateKey('event', {
      title: 'Study, review',
      date: '2030-01-10',
      startTime: '10:00',
      endTime: '11:30',
    });
    expect(icsKeys.has(eventKey)).toBe(true);
    expect(existingTemplateDuplicateKeys('event', { calendarEvents }).has(eventKey)).toBe(true);
    const allDayKey = [...existingTemplateDuplicateKeys('event', { calendarEvents })].find((key) =>
      key.includes('Holiday'.toLocaleLowerCase()),
    );
    expect(allDayKey && icsKeys.has(allDayKey)).toBe(true);

    expect(
      existingTemplateDuplicateKeys('academic_weekly', { timetable }).has(
        templateItemDuplicateKey('academic_weekly', {
          title: 'Physics',
          dayOfWeek: 2,
          startTime: '09:00',
          endTime: '10:30',
        }),
      ),
    ).toBe(false);
  });

  it('ships a short copyable AI prompt describing the canonical schema', () => {
    expect(AI_TEMPLATE_PROMPT).toContain('studydesk-template');
    expect(AI_TEMPLATE_PROMPT).toContain('dayOfWeek');
    expect(AI_TEMPLATE_PROMPT).toContain('YYYY-MM-DD');
    expect(AI_TEMPLATE_PROMPT).toContain('isElectiveChoice');
  });
});

describe('regional holiday JSON parsing', () => {
  const regionalHolidayJson = {
    year: 2026,
    region: 'Kerala',
    dates: [
      {
        date: '2026-01-26',
        name: 'Republic Dinam',
        name_en: 'Republic Day',
        type: 'public_holiday',
      },
      {
        date: '2026-02-07',
        name: 'Puthuvalsara Dinam',
        type: 'transfer_workday',
      },
    ],
  };

  it('converts regional holiday dates into event template items', () => {
    const template = parseTemplateJson(JSON.stringify(regionalHolidayJson));

    expect(template).toMatchObject({
      format: TEMPLATE_FORMAT,
      version: TEMPLATE_VERSION,
      kind: 'event',
      name: 'Kerala holidays 2026',
    });
    expect(template.items).toHaveLength(2);
    expect(template.items[0]).toMatchObject({
      title: 'Republic Day',
      date: '2026-01-26',
      startTime: '00:00',
      endTime: '23:59',
    });
    expect(template.items[0]?.notes).toContain('public_holiday');
    expect(template.items[0]?.notes).toContain('Republic Dinam');
    expect(template.items[0]?.notes).toContain('Kerala');
    expect(template.items[1]).toMatchObject({
      title: 'Puthuvalsara Dinam',
      date: '2026-02-07',
      startTime: '00:00',
      endTime: '23:59',
    });
    expect(template.items[1]?.notes).toContain('transfer_workday');
    expect(template.items[1]?.notes).toContain('Puthuvalsara Dinam');
  });

  it('reuses event duplicate keys so re-imported regional holidays are skipped', () => {
    const template = parseTemplateJson(JSON.stringify(regionalHolidayJson));
    const first = template.items[0]!;
    const key = templateItemDuplicateKey(template.kind, first);
    const calendarEvents: CalendarEvent[] = [
      {
        id: 'external-holiday',
        title: 'Republic Day',
        description: first.notes ?? '',
        location: '',
        startDate: '2026-01-26',
        endDate: '2026-01-26',
        allDay: false,
        startTime: '00:00',
        endTime: '23:59',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    expect(existingTemplateDuplicateKeys('event', { calendarEvents }).has(key)).toBe(true);
  });

  it('rejects malformed regional holiday calendars', () => {
    expect(() =>
      parseTemplateJson(JSON.stringify({ ...regionalHolidayJson, region: '   ' })),
    ).toThrow(/region is required/i);
    expect(() => parseTemplateJson(JSON.stringify({ ...regionalHolidayJson, dates: [] }))).toThrow(
      /at least one date/i,
    );
    expect(() =>
      parseTemplateJson(
        JSON.stringify({
          ...regionalHolidayJson,
          dates: [{ date: '2026-02-30', name: 'Bad date', type: 'public_holiday' }],
        }),
      ),
    ).toThrow(/real local yyyy-MM-dd date/i);
    expect(() =>
      parseTemplateJson(
        JSON.stringify({
          ...regionalHolidayJson,
          dates: [{ date: '2026-03-01', name: 'Unknown', type: 'optional_holiday' }],
        }),
      ),
    ).toThrow(/public_holiday.*transfer_workday/i);
  });
});
