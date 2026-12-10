/**
 * Stage 4: Hire Classifier
 *
 * Status-driven hire classification that replaces the simple recruitedHireStamper.
 * Determines is_hire, is_recruited_hire, has_erroneous_hire_date, and hire_type
 * for each candidate based on their ATS status string, stage timestamps, and events.
 */
import { Candidate, Event, CanonicalStage, CandidateDisposition } from '../../types';
import type { HireType } from '../../types/enrichmentTypes';

// ===== STATUS PATTERNS =====

/** Statuses that indicate a true hire, case-insensitive */
const HIRE_STATUS_PATTERNS: RegExp[] = [
  /^begin onboarding/i,
  /^onb /i,
  /^onboarding completed/i,
  /^offer accepted/i,
];

/** Statuses that indicate a non-hire even if hire_date is present */
const NON_HIRE_STATUS_PATTERNS: RegExp[] = [
  /offer declined/i,
  /offer rejected/i,
  /offer rescinded/i,
  /candidate withdrew/i,
  /interviewed;\s*not selected/i,
];

/** Statuses that indicate a paperwork-only onboarding (no recruiting) */
const ONB_PAPERWORK_PATTERNS: RegExp[] = [
  /^onb paperwork/i,
  /^begin onboarding.*paperwork/i,
];

/** Recruiting pipeline stages — evidence of recruiter touchpoints */
const RECRUITING_STAGES = new Set<string>([
  CanonicalStage.SCREEN,
  CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE,
  CanonicalStage.FINAL,
  CanonicalStage.OFFER,
]);

/** Sources that indicate internal movement, not external recruiting */
const INTERNAL_SOURCES = new Set(['current employee', 'internal', 'internal transfer']);
const REHIRE_SOURCES = new Set(['re-hire', 're-hire (former employee)', 'rehire', 'former employee']);

// ===== PUBLIC API =====

export interface HireClassifierResult {
  candidates: Candidate[];
  diagnostics: HireClassifierDiagnostics;
}

export interface HireClassifierDiagnostics {
  totalCandidates: number;
  hireCount: number;
  recruitedHireCount: number;
  erroneousHireDateCount: number;
  hireTypeCounts: Record<HireType, number>;
}

/**
 * Classify each candidate's hire status and type.
 *
 * Pure function — does not mutate inputs.
 */
export function classifyHires(
  candidates: Candidate[],
  events: Event[]
): HireClassifierResult {
  // Pre-compute event-based stage evidence per candidate
  const recruitedByEvents = buildRecruitedEventSet(events);

  const diagnostics: HireClassifierDiagnostics = {
    totalCandidates: candidates.length,
    hireCount: 0,
    recruitedHireCount: 0,
    erroneousHireDateCount: 0,
    hireTypeCounts: { recruited: 0, acquisition: 0, internal_transfer: 0, conversion: 0, unknown: 0 },
  };

  const result = candidates.map(c => {
    const classified = classifyCandidate(c, recruitedByEvents);
    if (classified.is_hire) diagnostics.hireCount++;
    if (classified.is_recruited_hire) diagnostics.recruitedHireCount++;
    if (classified.has_erroneous_hire_date) diagnostics.erroneousHireDateCount++;
    if (classified.hire_type) diagnostics.hireTypeCounts[classified.hire_type]++;
    return classified;
  });

  return { candidates: result, diagnostics };
}

// ===== INTERNAL =====

function buildRecruitedEventSet(events: Event[]): Set<string> {
  const recruited = new Set<string>();
  for (const e of events) {
    // Any event that records entering a recruiting stage (ATS pulls store
    // interviews and offers as their own event types).
    if (e.to_stage && RECRUITING_STAGES.has(e.to_stage)) {
      recruited.add(e.candidate_id);
    }
  }
  return recruited;
}

function classifyCandidate(c: Candidate, recruitedByEvents: Set<string>): Candidate {
  const status = c.raw_status?.trim() || '';
  const isHire = determineIsHire(c, status);
  const hasErroneousHireDate = !isHire && c.hired_at != null && matchesAny(status, NON_HIRE_STATUS_PATTERNS);

  if (!isHire) {
    return {
      ...c,
      is_hire: false,
      has_erroneous_hire_date: hasErroneousHireDate,
      is_recruited_hire: false,
      hire_type: undefined,
    };
  }

  const hasStageTimestampEvidence = hasStageTimestamps(c);
  const hasEventEvidence = recruitedByEvents.has(c.candidate_id);
  const hasSubmissionEvidence = c.first_contacted_at != null;
  const hasStageEvidence = hasStageTimestampEvidence || hasEventEvidence;

  const isRecruited = determineIsRecruited(
    hasStageEvidence,
    hasSubmissionEvidence,
    c.source,
    c.raw_source
  );

  const hireType = determineHireType(
    isRecruited,
    status,
    c.source,
    c.raw_source,
    hasStageEvidence,
    hasSubmissionEvidence
  );

  return {
    ...c,
    is_hire: true,
    has_erroneous_hire_date: false,
    is_recruited_hire: isRecruited,
    hire_type: hireType,
  };
}

function determineIsHire(c: Candidate, status: string): boolean {
  // 1. Status-driven: explicit hire statuses
  if (status && matchesAny(status, HIRE_STATUS_PATTERNS)) {
    return true;
  }

  // 2. Status-driven: explicit non-hire statuses override hire_date
  if (status && matchesAny(status, NON_HIRE_STATUS_PATTERNS)) {
    return false;
  }

  // 3. "Closed requisition" with hire_date → hire
  if (status && /^closed requisition/i.test(status) && c.hired_at != null) {
    return true;
  }

  // 4. Fallback: disposition
  if (c.disposition === CandidateDisposition.Hired) {
    return true;
  }

  return false;
}

function determineIsRecruited(
  hasStageEvidence: boolean,
  hasSubmissionEvidence: boolean,
  source: string | null | undefined,
  rawSource: string | null | undefined
): boolean {
  // Has stage timestamps or events → recruited
  if (hasStageEvidence) return true;

  // Has resume submission evidence → recruited
  if (hasSubmissionEvidence) return true;

  // No stage/submission evidence — check source
  const srcLower = (rawSource || source || '').toLowerCase().trim();
  if (!srcLower || srcLower === 'unknown' || srcLower === 'other' || srcLower === 'other (not listed)') {
    return false;
  }

  // Internal/rehire sources without stage evidence → NOT recruited
  if (INTERNAL_SOURCES.has(srcLower) || REHIRE_SOURCES.has(srcLower)) {
    return false;
  }

  // Has a known external source but no stage evidence → benefit of the doubt
  return true;
}

function determineHireType(
  isRecruited: boolean,
  status: string,
  source: string | null | undefined,
  rawSource: string | null | undefined,
  hasStageEvidence: boolean,
  hasSubmissionEvidence: boolean
): HireType {
  if (isRecruited) return 'recruited';

  const isOnbPaperwork = matchesAny(status, ONB_PAPERWORK_PATTERNS);
  const srcLower = (rawSource || source || '').toLowerCase().trim();

  if (isOnbPaperwork || !hasStageEvidence) {
    if (INTERNAL_SOURCES.has(srcLower)) return 'internal_transfer';
    if (REHIRE_SOURCES.has(srcLower)) return 'conversion';
    if (!srcLower || srcLower === 'unknown' || srcLower === 'other' || srcLower === 'other (not listed)') {
      return 'acquisition';
    }
  }

  return 'unknown';
}

function hasStageTimestamps(c: Candidate): boolean {
  if (!c.stage_timestamps) return false;
  const { screen_at, hm_screen_at, onsite_at, final_at, offer_at } = c.stage_timestamps;
  return !!(screen_at || hm_screen_at || onsite_at || final_at || offer_at);
}

function matchesAny(value: string, patterns: RegExp[]): boolean {
  return patterns.some(p => p.test(value));
}
