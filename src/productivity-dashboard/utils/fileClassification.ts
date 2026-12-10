/**
 * File classification utility for multi-file import.
 *
 * Classifies uploaded files into data slots (requisitions, candidates, events, users)
 * based on filename patterns. This was extracted from inline CSVUpload.tsx logic to
 * make it testable and to unify patterns with excelParser.ts sheet classification.
 */

export type FileSlot = 'requisitions' | 'candidates' | 'events' | 'users';

export interface ClassifyFilesResult extends Record<FileSlot, string | null> {
  unclassified: string[];
}

/**
 * Classify a single filename into a data slot based on keyword patterns.
 * Patterns are aligned with excelParser.ts classifySheetName.
 * Returns null if no pattern matches.
 */
export function classifyFileName(fileName: string): FileSlot | null {
  const name = fileName.toLowerCase().replace(/\.(csv|xlsx?|xls)$/i, '');

  // Requisitions patterns
  if (name.includes('req') || name.includes('job') || name.includes('universal') ||
      name.includes('position') || name.includes('opening') || name.includes('vacancy')) {
    return 'requisitions';
  }

  // Events patterns — checked before candidates because filenames like
  // "Candidate_history.csv" contain both "cand" and "history"; the file is
  // event/history data, so event keywords should win.
  if (name.includes('event') || name.includes('activity') || name.includes('history') ||
      name.includes('action') || name.includes('log') || name.includes('stage')) {
    return 'events';
  }

  // Candidates patterns
  if (name.includes('cand') || name.includes('applicant') || name.includes('person') ||
      name.includes('talent') || name.includes('submittal')) {
    return 'candidates';
  }

  // Users patterns
  if (name.includes('user') || name.includes('recruiter') || name.includes('team') ||
      name.includes('employee') || name.includes('staff')) {
    return 'users';
  }

  return null;
}

/**
 * Classify multiple files into their respective slots.
 *
 * Handles conflicts: when both a "submittal" and "person" file are present,
 * submittal gets the candidates slot (it contains candidate application data)
 * and person gets the users slot (it's a recruiter directory).
 *
 * Unrecognized files are returned in the `unclassified` array instead of being
 * silently dropped.
 */
export function classifyFiles(fileNames: string[]): ClassifyFilesResult {
  const result: ClassifyFilesResult = {
    requisitions: null,
    candidates: null,
    events: null,
    users: null,
    unclassified: [],
  };

  // First pass: classify each file independently, tracking conflicts
  const slotAssignments: { fileName: string; slot: FileSlot }[] = [];
  const unclassified: string[] = [];

  for (const fileName of fileNames) {
    const slot = classifyFileName(fileName);
    if (slot) {
      slotAssignments.push({ fileName, slot });
    } else {
      unclassified.push(fileName);
    }
  }

  // Detect and resolve person+submittal conflict:
  // When both "submittal" and "person" files want the candidates slot,
  // give candidates to submittal and reassign person to users.
  const candidateContenders = slotAssignments.filter(a => a.slot === 'candidates');
  if (candidateContenders.length > 1) {
    const nameLower = (fn: string) => fn.toLowerCase();
    const hasSubmittal = candidateContenders.some(a => nameLower(a.fileName).includes('submittal'));
    const hasPerson = candidateContenders.some(a => nameLower(a.fileName).includes('person'));

    if (hasSubmittal && hasPerson) {
      // Reassign person to users
      for (const assignment of slotAssignments) {
        if (assignment.slot === 'candidates' && nameLower(assignment.fileName).includes('person')) {
          assignment.slot = 'users';
        }
      }
    }
  }

  // Second pass: assign to result (last one wins if still conflicting)
  for (const { fileName, slot } of slotAssignments) {
    result[slot] = fileName;
  }

  result.unclassified = unclassified;

  return result;
}
