// Data Hygiene Types - For filtering out zombie reqs and ghost candidates

// Requisition, Candidate, Event, CandidateDisposition, RequisitionStatus imports removed — were unused

// ===== REQ HEALTH STATUS =====

export enum ReqHealthStatus {
  ACTIVE = 'ACTIVE',           // Normal, healthy req
  STALLED = 'STALLED',         // No activity in 14-30 days (Yellow)
  ZOMBIE = 'ZOMBIE',           // No activity in 30+ days (Red)
  AT_RISK = 'AT_RISK'          // Open 120+ days with <5 candidates
}

export interface ReqHealthAssessment {
  reqId: string;
  status: ReqHealthStatus;
  daysSinceLastActivity: number | null;
  daysOpen: number | null;  // STRICT: null if opened_at is missing
  activeCandidateCount: number;
  lastActivityDate: Date | null;
  reasons: string[];
  excludedFromMetrics: boolean;
}

// ===== GHOST CANDIDATE STATUS =====

export enum GhostCandidateStatus {
  ACTIVE = 'ACTIVE',           // Normal progression
  STAGNANT = 'STAGNANT',       // Stuck 10+ days without action
  ABANDONED = 'ABANDONED'      // Stuck 30+ days without action
}

export interface GhostCandidateAssessment {
  candidateId: string;
  reqId: string;
  reqTitle: string;
  currentStage: string;
  status: GhostCandidateStatus;
  daysInCurrentStage: number;
  lastActionDate: Date | null;
  recruiterName: string;
  hiringManagerName: string;
}

// ===== DATA HYGIENE SUMMARY =====

export interface DataHygieneSummary {
  // Req health breakdown
  activeReqCount: number;
  stalledReqCount: number;
  zombieReqCount: number;
  atRiskReqCount: number;

  // Ghost candidates
  stagnantCandidateCount: number;
  abandonedCandidateCount: number;

  // TTF comparison
  rawMedianTTF: number | null;      // All reqs
  trueMedianTTF: number | null;     // Excluding zombies
  ttfDifferencePercent: number | null;

  // Data quality score
  /** 0-100, higher is cleaner; null when no open (assessed) req is in scope. */
  hygieneScore: number | null;

  /** The hires behind each median: every hire with a hire date, and those on non-zombie, non-excluded reqs. */
  rawHireIds: string[];
  trueHireIds: string[];
}

/**
 * The hygiene score's bands, one rule for the Data health tile, its help and
 * the Ask fact pack: `good` and above is healthy, `fair` and above needs
 * attention, below `fair` is poor.
 */
export const HYGIENE_SCORE_BANDS = { good: 80, fair: 60 } as const;

// ===== DATE SEQUENCE ISSUES =====

/**
 * A pair of source timestamps that cannot both be true. Metrics already drop
 * these records; the Data Health tab names them so the exclusion is visible.
 */
export type DateSequenceRuleId =
  | 'OFFER_BEFORE_APPLIED'
  | 'HIRE_BEFORE_APPLIED'
  | 'HIRE_BEFORE_REQ_OPENED'
  | 'EXIT_BEFORE_APPLIED'
  | 'OFFER_ACCEPTED_BEFORE_EXTENDED'
  | 'REQ_CLOSED_BEFORE_OPENED';

/** Identifiers only — never candidate names or any other PII. */
export interface DateSequenceSample {
  /** Requisition number when the ATS supplied one, else the internal req id. */
  reqLabel: string;
  /** Candidate id. Null for requisition-level rules. */
  candidateId: string | null;
}

export interface DateSequenceIssue {
  ruleId: DateSequenceRuleId;
  /** Human-readable rule, e.g. "Offer extended before application". */
  label: string;
  /** One sentence on what the broken sequence does to metrics. */
  effect: string;
  /** Records that carried both timestamps, so the rule could be checked. */
  evaluated: number;
  /** Violations, or null when nothing could be evaluated (UI shows "—"). */
  count: number | null;
  /** Up to DATE_SEQUENCE_SAMPLE_LIMIT offending records. */
  samples: DateSequenceSample[];
}

export const DATE_SEQUENCE_SAMPLE_LIMIT = 25;

// ===== EXCLUSION SETTINGS =====

export interface DataHygieneExclusions {
  excludedReqIds: Set<string>;
  excludeZombiesFromTTF: boolean;
  excludeStalledFromTTF: boolean;
  zombieThresholdDays: number;      // Default: 30
  stalledThresholdDays: number;     // Default: 14
  ghostThresholdDays: number;       // Default: 10
  atRiskDaysOpen: number;           // Default: 120
  atRiskMinCandidates: number;      // Default: 5
}

export const DEFAULT_HYGIENE_SETTINGS: DataHygieneExclusions = {
  excludedReqIds: new Set(),
  excludeZombiesFromTTF: true,
  excludeStalledFromTTF: false,
  zombieThresholdDays: 30,
  stalledThresholdDays: 14,
  ghostThresholdDays: 10,
  atRiskDaysOpen: 120,
  atRiskMinCandidates: 5
};

/**
 * The one stalled/zombie rule, expressed as reqHealthService settings.
 * `stalledReqDays` is the only piece the dashboard config owns; the zombie
 * ceiling and the at-risk rule belong to reqHealthService so the Overview KPI,
 * the leaderboard column and the Data Health tab cannot disagree.
 */
export function reqHealthSettingsFor(stalledDays: number): DataHygieneExclusions {
  if (stalledDays === DEFAULT_HYGIENE_SETTINGS.stalledThresholdDays) return DEFAULT_HYGIENE_SETTINGS;
  return { ...DEFAULT_HYGIENE_SETTINGS, stalledThresholdDays: stalledDays };
}
