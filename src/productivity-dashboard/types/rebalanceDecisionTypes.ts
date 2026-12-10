/**
 * Rebalance Decision Loop Types
 *
 * Types for tracking accept/reject/defer decisions on rebalance recommendations,
 * persisted per ISO-week for meeting-ready export and pilot metrics.
 */

// ===== DECISION STATUS =====

export type RebalanceDecisionStatus = 'ACCEPTED' | 'REJECTED' | 'DEFERRED' | 'PENDING';

export type FollowThroughStatus = 'open' | 'in_progress' | 'done';

// ===== RECOMMENDATION SNAPSHOT =====

/** Immutable snapshot of a recommendation at the time it was shown */
export interface RebalanceRecommendationSnapshot {
  reqId: string;
  reqTitle: string;
  fromRecruiterId: string;
  fromRecruiterName: string;
  fromUtilization: number;
  toRecruiterId: string;
  toRecruiterName: string;
  toUtilization: number;
  rationale: string;
  demandImpact: number;
  rank: number;
}

// ===== DECISION RECORD =====

export interface RebalanceDecision {
  /** Deterministic hash of reqId + weekKey + fromRecruiterId + toRecruiterId */
  decision_id: string;

  /** ISO week string, e.g. "2026-W08" */
  week_key: string;

  /** Snapshot of the recommendation at decision time */
  recommendation: RebalanceRecommendationSnapshot;

  /** Decision outcome */
  status: RebalanceDecisionStatus;

  /** Required for REJECTED/DEFERRED; null for ACCEPTED/PENDING */
  reason: string | null;

  /** When the recommendation was first shown (ISO datetime) */
  shown_at: string;

  /** When the decision was made (null if PENDING) */
  decided_at: string | null;

  /** Projected utilizations if this move were applied (for metric #4) */
  projected_utilizations: {
    from_recruiter_util_after: number;
    to_recruiter_util_after: number;
  };

  /** Follow-through tracking (null for pre-existing records without these fields) */
  owner: string | null;
  due_date: string | null;
  follow_through_status: FollowThroughStatus | null;
  follow_through_note: string | null;
}

// ===== PERSISTENCE =====

export interface RebalanceDecisionWeek {
  week_key: string;
  decisions: Record<string, RebalanceDecision>;
  /** Actual utilizations captured on next data refresh (for metric #4) */
  realized_utilizations?: Record<string, number>;
}

export interface RebalanceDecisionStore {
  weeks: Record<string, RebalanceDecisionWeek>;
  last_updated: string;
}

// ===== PILOT METRICS =====

export interface RebalanceDecisionMetrics {
  /** % of shown recommendations that got a terminal decision (accepted + rejected) */
  percent_decided: number | null;
  /** % of decided recommendations that were accepted */
  percent_accepted: number | null;
  /** Median time from shown_at to decided_at in hours */
  median_time_to_decision_hours: number | null;
  /** Median |predicted util - realized util| across accepted moves */
  median_predicted_vs_realized_delta: number | null;
  /** StdDev of baseline recruiter utilizations (current snapshot) */
  spread_baseline_stddev: number | null;
  /** StdDev of projected utilizations after accepted moves */
  spread_projected_stddev: number | null;
  /** Sample sizes for transparency */
  sample_sizes: {
    total_shown: number;
    total_decided: number;
    total_accepted: number;
    realized_pairs: number;
  };
}

// ===== FOLLOW-THROUGH SUMMARY =====

export type FollowThroughBucket = 'open' | 'in_progress' | 'done' | 'overdue';

export interface FollowThroughSummary {
  open: number;
  in_progress: number;
  done: number;
  overdue: number;
  /** The accepted decisions each count counted (decision_id), so a count opens its moves. */
  decisionIds: Record<FollowThroughBucket, string[]>;
}

// ===== CAPACITY WEEK SNAPSHOT =====

/** Weekly capacity snapshot for delta comparisons across weeks */
export interface CapacityWeekSnapshot {
  week_key: string;
  dataset_id: string;
  captured_at: string;
  /** datasetId (includes lastImportAt) — detects re-import in same week */
  import_fingerprint: string;
  totalReqs: number;
  totalWorkloadHours: number;
  totalCapacityHours: number;
  utilization: number;
  status: string;
  recruiterUtilizations: Record<string, number>;
  /** StdDev of recruiterUtilizations at snapshot time */
  spread_stddev?: number;
  recruiterCounts: {
    critical: number;
    overloaded: number;
    balanced: number;
    available: number;
    underutilized: number;
  };
}
