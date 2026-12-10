// types/slaTypes.ts
// SLA Attribution V1 - Type definitions for SLA tracking and bottleneck analysis

/**
 * Owner type for SLA attribution
 */
export type SlaOwnerType = 'HM' | 'RECRUITER' | 'OPS' | 'UNKNOWN';

/**
 * Confidence level for attribution
 */
export type AttributionConfidence = 'high' | 'medium' | 'low';

/**
 * SLA Policy - Defines time limits per stage
 * Stored in organization config (org_settings.sla_policies) in V2
 * V1: Hardcoded defaults
 */
export interface SlaPolicy {
  /** Canonical stage key (e.g., 'HM_SCREEN', 'OFFER') */
  stage_key: string;

  /** Maximum hours allowed in this stage before breach */
  sla_hours: number;

  /** Default owner responsible for this stage */
  owner_type: SlaOwnerType;

  /** Whether this SLA is actively tracked */
  enabled: boolean;

  /** Human-readable stage name for display */
  display_name: string;
}

/**
 * Default SLA policies (V1 hardcoded, V2 org-configurable)
 */
export const DEFAULT_SLA_POLICIES: SlaPolicy[] = [
  { stage_key: 'LEAD', sla_hours: 24, owner_type: 'OPS', enabled: true, display_name: 'Lead' },
  { stage_key: 'APPLIED', sla_hours: 72, owner_type: 'RECRUITER', enabled: true, display_name: 'Applied' },
  { stage_key: 'SCREEN', sla_hours: 48, owner_type: 'RECRUITER', enabled: true, display_name: 'Recruiter Screen' },
  { stage_key: 'HM_SCREEN', sla_hours: 72, owner_type: 'HM', enabled: true, display_name: 'HM Screen' },
  { stage_key: 'ONSITE', sla_hours: 120, owner_type: 'HM', enabled: true, display_name: 'Onsite Interview' },
  { stage_key: 'FINAL', sla_hours: 48, owner_type: 'HM', enabled: true, display_name: 'Final Decision' },
  { stage_key: 'OFFER', sla_hours: 72, owner_type: 'RECRUITER', enabled: true, display_name: 'Offer Stage' },
];

/** A saved list of response targets the app can read: named stages, whole hours 1-720, one per stage. */
export function validSlaPolicies(value: unknown): value is SlaPolicy[] {
  if (!Array.isArray(value)) return false;
  const keys = new Set<string>();
  return value.every(policy => {
    if (!policy || typeof policy.stage_key !== 'string' || !policy.stage_key.trim() ||
      typeof policy.display_name !== 'string' || !policy.display_name.trim() ||
      !Number.isInteger(policy.sla_hours) || policy.sla_hours < 1 || policy.sla_hours > 720 ||
      !['RECRUITER', 'HM', 'OPS'].includes(policy.owner_type) || typeof policy.enabled !== 'boolean') return false;
    const key = policy.stage_key.trim().toUpperCase();
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

/**
 * The org's response targets (config.slaPolicies), the one rule the
 * Bottlenecks page, Ask, the Claude connector and Explain resolve them by.
 * A saved empty list is the org's choice (no targets, so nothing breaches);
 * the defaults stand in only when nothing is saved or the saved list cannot
 * be read. Ask used to treat an empty list as "none set" and counted breaches
 * against targets the admin had removed.
 */
export function resolveSlaPolicies(configured?: SlaPolicy[] | null): SlaPolicy[] {
  return configured != null && validSlaPolicies(configured) ? configured : [...DEFAULT_SLA_POLICIES];
}

/**
 * Stage to owner type mapping for attribution
 */
export const STAGE_OWNER_MAP: Record<string, SlaOwnerType> = {
  LEAD: 'OPS',
  APPLIED: 'RECRUITER',
  SCREEN: 'RECRUITER',
  HM_SCREEN: 'HM',
  ONSITE: 'HM',
  FINAL: 'HM',
  OFFER: 'RECRUITER',
  HIRED: 'OPS',
  REJECTED: 'RECRUITER',
  WITHDRAWN: 'OPS',
};

/**
 * Measured dwell time for a candidate in a specific stage
 * Computed from snapshot diff events
 */
export interface StageDwellMetric {
  /** Requisition ID */
  req_id: string;

  /** Candidate ID */
  candidate_id: string;

  /** Candidate name for display */

  /** Canonical stage key */
  stage_key: string;

  /** When candidate entered this stage (from STAGE_CHANGE event) */
  entered_at: Date;

  /** When candidate exited this stage (null if still in stage) */
  exited_at: Date | null;

  /** Total hours in stage (computed or ongoing) */
  dwell_hours: number;

  /** Whether SLA was breached */
  breached: boolean;

  /** Hours over SLA limit (0 if not breached) */
  breach_hours: number;

  /** Applicable SLA policy (null if no policy for this stage) */
  sla_policy: SlaPolicy | null;

  // === Attribution ===

  /** Who is responsible for this stage's time */
  attribution_owner_type: SlaOwnerType;

  /** Attribution owner ID (HM user_id, recruiter user_id, or null for OPS) */
  attribution_owner_id: string | null;

  /** Attribution owner name for display */
  attribution_owner_name: string | null;

  /** Confidence in attribution */
  attribution_confidence: AttributionConfidence;

  /** Reasons for attribution decision */
  attribution_reasons: string[];

  // === Provenance ===

  /** Event ID that started this dwell period */
  enter_event_id: string | null;

  /** Event ID that ended this dwell period */
  exit_event_id: string | null;

  /** Whether this is from snapshot diff (true) or inferred (false) */
  is_observed: boolean;

  // === Regression tracking ===

  /** Whether this is a re-entry to a previously visited stage */
  is_reentry: boolean;

  /** Which visit number this is (1 = first visit) */
  visit_number: number;

  /** Whether a regression occurred during this dwell period */
  has_regression: boolean;
}

/**
 * One dwell record behind a count: who, on which req, in which stage, and
 * when the stay began. Carried beside every count on this screen so the
 * rows behind a number can be opened without recomputing it.
 */
export interface DwellRecordRef {
  candidate_id: string;
  req_id: string;
  stage_key: string;
  entered_at: Date;
  breached: boolean;
  /** Hours over SLA (0 when not breached); absent on records saved before it was carried. */
  breach_hours?: number;
}

/**
 * Aggregated bottleneck statistics for a stage
 */
export interface StageBottleneck {
  /** Canonical stage key */
  stage_key: string;

  /** Human-readable stage name */
  display_name: string;

  /** Median dwell hours across all candidates */
  median_dwell_hours: number;

  /** P90 dwell hours */
  p90_dwell_hours: number;

  /** Total candidates measured in this stage */
  candidate_count: number;

  /** Candidates who breached SLA */
  breach_count: number;

  /** Breach rate (0-1) */
  breach_rate: number;

  /** Total hours lost to breaches */
  total_breach_hours: number;

  /** Default owner type for this stage */
  owner_type: SlaOwnerType;

  /** Bottleneck score (higher = worse, for ranking) */
  bottleneck_score: number;

  /** Every dwell record measured in this stage (`candidate_count`); `breached` marks the `breach_count`. */
  records: DwellRecordRef[];
}

/**
 * Owner-level breach aggregation
 */
export interface OwnerBreachSummary {
  /** Owner type */
  owner_type: SlaOwnerType;

  /** Owner ID (user_id) */
  owner_id: string;

  /** Owner name for display */
  owner_name: string;

  /** Total breaches attributed to this owner */
  breach_count: number;

  /** Total breach hours */
  total_breach_hours: number;

  /** Average breach hours per instance */
  avg_breach_hours: number;

  /** Stages where breaches occurred */
  breach_stages: string[];

  /** Requisitions with breaches */
  req_ids: string[];

  /** The breached dwell records (`breach_count`). */
  records: DwellRecordRef[];
}

/**
 * Requisition-level breach summary
 */
export interface ReqBreachSummary {
  req_id: string;
  /** Company-facing req number when the ATS supplied one. */
  req_number?: string | null;
  req_title: string;
  recruiter_id: string | null;
  recruiter_name: string | null;
  hiring_manager_id: string | null;
  hiring_manager_name: string | null;

  /** Total breaches on this req */
  breach_count: number;

  /** Total breach hours */
  total_breach_hours: number;

  /** Worst breach stage */
  worst_stage: string;

  /** Worst breach hours */
  worst_breach_hours: number;

  /** Days req has been open; null when the req has no opened date */
  days_open: number | null;

  /** Current pipeline count */
  candidate_count: number;

  /** The breached dwell records on this req (`breach_count`). */
  breach_records: DwellRecordRef[];

  /** The distinct candidates measured on this req (`candidate_count`). */
  candidate_ids: string[];
}

/**
 * Coverage statistics for gating
 */
export interface SnapshotCoverage {
  /** Total snapshots in date range */
  snapshot_count: number;

  /** Total diff events generated */
  event_count: number;

  /** Oldest snapshot date */
  oldest_snapshot: Date | null;

  /** Newest snapshot date */
  newest_snapshot: Date | null;

  /** Days spanned by snapshots */
  day_span: number;

  /** Average days between snapshots */
  avg_gap_days: number;

  /** Percentage of days with snapshots */
  coverage_percent: number;

  /** Whether coverage is sufficient for SLA tracking */
  is_sufficient: boolean;

  /** Reasons if insufficient */
  insufficiency_reasons: string[];
}

/**
 * Complete bottleneck summary
 */
export interface BottleneckSummary {
  /** Top bottleneck stages ranked by score */
  top_stages: StageBottleneck[];

  /** Top reqs by breach hours */
  top_reqs: ReqBreachSummary[];

  /** Owner leaderboard (aggregated HMs) */
  top_owners: OwnerBreachSummary[];

  /** Breach counts by stage */
  breach_counts: Record<string, number>;

  /** Breach counts by owner type */
  breach_by_owner_type: Record<SlaOwnerType, number>;

  /** The breached dwell records behind `breach_by_owner_type`. */
  breach_records_by_owner_type: Record<SlaOwnerType, DwellRecordRef[]>;

  /** Coverage statistics */
  coverage: SnapshotCoverage;

  /** Date range for this summary */
  date_range: {
    start: Date;
    end: Date;
  };

  /** Total candidates analyzed */
  total_candidates_analyzed: number;

  /** Total dwell records */
  total_dwell_records: number;

  /** Computation timestamp */
  computed_at: Date;
}

/**
 * Attribution result from delay attribution
 */
export interface AttributionResult {
  owner_type: SlaOwnerType;
  owner_id: string | null;
  owner_name: string | null;
  confidence: AttributionConfidence;
  reasons: string[];
}

/**
 * Internal type for building dwell periods
 */
export interface StageDwellPeriod {
  stage_key: string;
  entered_at: Date;
  exited_at: Date | null;
  enter_event_id: string | null;
  exit_event_id: string | null;
}

/**
 * Dwell period with regression tracking
 */
export interface DwellPeriodWithRegressions extends StageDwellPeriod {
  is_reentry: boolean;
  visit_number: number;
  has_regression: boolean;
  regression_count: number;
}

/**
 * Thresholds for SLA Attribution feature
 */
export const SLA_THRESHOLDS = {
  /** Minimum snapshots required for any dwell calculation */
  MIN_SNAPSHOTS_FOR_DWELL: 2,

  /** Minimum day span for SLA tracking to be meaningful */
  MIN_DAYS_SPAN_FOR_SLA: 7,

  /** Maximum gap between snapshots (days) before warning */
  MAX_SNAPSHOT_GAP_DAYS: 3,

  /** Minimum candidates per stage for bottleneck ranking */
  MIN_CANDIDATES_PER_STAGE: 5,

  /** Minimum coverage percentage for confident reporting */
  MIN_COVERAGE_PERCENT: 50,

  /** Minimum breaches to show owner in leaderboard */
  MIN_BREACHES_FOR_LEADERBOARD: 3,
} as const;

/**
 * Terminal stages that don't need dwell tracking
 */
export const TERMINAL_STAGES = ['HIRED', 'REJECTED', 'WITHDREW', 'WITHDRAWN'] as const;
export type TerminalStage = typeof TERMINAL_STAGES[number];

/**
 * Check if a stage is terminal
 */
export function isTerminalStage(stage: string): stage is TerminalStage {
  return TERMINAL_STAGES.includes(stage as TerminalStage);
}
