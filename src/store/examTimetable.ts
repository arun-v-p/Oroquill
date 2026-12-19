import { createContext, useContext } from 'react';
import { useCollection } from './usePersistentState';
import { isValidExamTimetableEntry } from './validators';
import type { ExamTimetableEntry } from '../types';

export const EXAM_TIMETABLE_KEY = 'studydesk.examTimetable';

// One writer per profile prevents a second consumer's delayed mount write
// from replacing a pending edit or import with its initial snapshot.
export function useExamTimetableStore(onError: (error: unknown) => void) {
  return useCollection<ExamTimetableEntry>({
    key: EXAM_TIMETABLE_KEY,
    fallback: [],
    validateItem: isValidExamTimetableEntry,
    onError,
  });
}

export const ExamTimetableContext = createContext<ReturnType<typeof useExamTimetableStore> | null>(
  null,
);

export function useExamTimetable() {
  const exams = useContext(ExamTimetableContext);
  if (!exams) throw new Error('useExamTimetable must be used inside <AppStoreProvider>');
  return exams;
}

export type ExamStatus = 'upcoming' | 'active' | 'expired';

export function examStatus(exam: ExamTimetableEntry, date: string): ExamStatus {
  if (date < exam.validFrom) return 'upcoming';
  if (date > exam.validUntil) return 'expired';
  return 'active';
}
