// On-Track Plan types and constants

import { CanonicalStage } from './entities';

// ===== UTC DATE-ONLY UTILITY =====

/**
 * Normalize a Date to UTC date-only (midnight UTC).
 * Prevents off-by-one errors from local timezone interpretation.
 * Do NOT use date-fns startOfDay() — it uses local timezone.
 */
export function toUTCDateOnly(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Format a UTC date-only value as "MMM d, yyyy" using UTC components.
 * Prevents off-by-one errors from local timezone interpretation.
 * Do NOT use date-fns format() for UTC date-only values — it uses local timezone.
 */
const UTC_MONTH_ABBREVS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export function formatUTCDate(d: Date): string {
  return `${UTC_MONTH_ABBREVS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/**
 * Add (or subtract) whole calendar days to a UTC date-only value.
 * Do NOT use date-fns addDays() here — it walks LOCAL wall-clock days, so any
 * span crossing a DST boundary lands on the wrong UTC date (off by one in
 * America/New_York and every other DST zone).
 */
export function addUTCDays(d: Date, n: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));
}

// ===== CONSTANTS =====

export const ON_TRACK_PLAN_CONSTANTS = {
  MIN_SAMPLE_HIGH_CONFIDENCE: 50,
  MIN_SAMPLE_MEDIUM_CONFIDENCE: 20,
  CV_THRESHOLD_HIGH: 0.5,
  CV_THRESHOLD_MEDIUM: 1.0,
  PRIOR_CONTRIBUTION_LOW_THRESHOLD: 0.5,
  PERF_BUDGET_BENCHMARK_MS: 500,  // benchmark precompute budget (once per dataset)
  PERF_BUDGET_KERNEL_MS: 150,     // per-req kernel budget
  DEFAULT_TARGET_HIRES: 1,
  MIN_CONVERSION_RATE: 0.01,      // clamp near-zero rates
} as const;

// Shared ordinal maps — consumed by service ranking AND tests
export const COST_ORDINAL: Record<string, number> = {
  'none': 0, 'low': 1, 'medium': 2, 'high': 3,
};
export const TIME_TO_EFFECT_ORDINAL: Record<string, number> = {
  'immediate': 0, '1-2 weeks': 1, '2-4 weeks': 2, '4+ weeks': 3,
};
export const CONFIDENCE_ORDINAL: Record<string, number> = {
  'high': 0, 'medium': 1, 'low': 2,  // lower = better
};

// ===== STAGE KEY MAPPERS =====
// Single source of truth for label ↔ canonical stage mapping.
// Used by controls, overrides, service, and tests.

export const STAGE_KEY_MAP: Record<string, string> = {
  'Screen': CanonicalStage.SCREEN,
  'HM Screen': CanonicalStage.HM_SCREEN,
  'Onsite': CanonicalStage.ONSITE,
  'Offer': CanonicalStage.OFFER,
};

/**
 * The plan has no Final step: a candidate in FINAL is counted at ONSITE, the
 * last interview step the plan models (owner decision OD-02, 2026-10-04).
 */
export function toPlanStage(stage: string): string {
  return stage === CanonicalStage.FINAL ? CanonicalStage.ONSITE : stage;
}

export const STAGE_LABEL_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(STAGE_KEY_MAP).map(([label, key]) => [key, label])
);

// ===== CONSTRAINT TYPES =====

export type ConstraintType =
  | 'recruiter-capacity'
  | 'hm-responsiveness'
  | 'panel-debrief-capacity'
  | 'pipeline-volume';

/** Reader-facing name for each constraint. Used in prose, not just labels. */
export const CONSTRAINT_LABELS: Record<ConstraintType, string> = {
  'recruiter-capacity': 'Screen',
  'hm-responsiveness': 'HM screen',
  'panel-debrief-capacity': 'Onsite',
  'pipeline-volume': 'Pipeline volume',
};

/**
 * A lever has to move the projected date by at least this many days to be
 * offered as a recommendation. Below it the card said "ETA: +0d", which is an
 * action with no stated effect.
 */
export const MIN_MEANINGFUL_ETA_DELTA_DAYS = 1;

/** Precedence for tie-breaking constraints with equal gap ratio */
export const CONSTRAINT_PRECEDENCE: Record<ConstraintType, number> = {
  'recruiter-capacity': 0,      // most actionable
  'hm-responsiveness': 1,
  'panel-debrief-capacity': 2,
  'pipeline-volume': 3,         // least specific
};

// ===== VERDICT =====

export type OnTrackStatus = 'on-track' | 'at-risk' | 'no-target-date';

// ===== CONFIDENCE =====

export type ConfidenceLevel = 'high' | 'medium' | 'low';

// ===== INTERVENTION MULTIPLIERS (shown in ShowYourWork) =====

export const INTERVENTION_MULTIPLIERS: Record<ConstraintType, number> = {
  'recruiter-capacity': 2.0,      // add a recruiter
  'hm-responsiveness': 1.5,       // enforce response SLA
  'panel-debrief-capacity': 1.5,  // add onsite/debrief slots
  'pipeline-volume': 2.0,         // double sourcing effort
};

// ===== RECOMMENDATION =====

export type CostLevel = 'none' | 'low' | 'medium' | 'high';
export type TimeToEffect = 'immediate' | '1-2 weeks' | '2-4 weeks' | '4+ weeks';

export interface FeasibilityImpact {
  constraintStage: string;    // canonical stage key
  constraintLabel: string;    // display label
  beforeBottleneck: boolean;  // baseline sim: utilization > 0.95 OR backlog growth > 0
  afterBottleneck: boolean;   // counterfactual sim: same criteria
  fixed: boolean;             // before && !after
}

export interface Recommendation {
  /** null when the action is not tied to a measured stage constraint. */
  constraintType: ConstraintType | null;
  action: string;
  why: string;
  etaDeltaDaysP50: number;    // negative = saves time
  etaDeltaDaysP75: number;    // negative = saves time
  cost: CostLevel;
  timeToEffect: TimeToEffect;
  confidence: ConfidenceLevel;
  feasibilityImpact: FeasibilityImpact | null;
}

// ===== CONSTRAINT =====

export interface ConstraintAnalysis {
  constraintType: ConstraintType;
  gapRatio: number;            // (required - available) / required; 0 = no gap, 1 = 100% gap
  required: number;
  available: number;
  stage: string;               // which stage this constraint applies to
}

// ===== BACKWARD PLAN MILESTONES =====

export interface BackwardPlanMilestone {
  stage: string;
  /**
   * null when the stage is not achievable at the observed pass rate (a
   * measured 0%). There is no target to state, so the UI renders '—'.
   */
  requiredP50: number | null;
  requiredP75: number | null;
  milestoneDateP50: Date | null;
  milestoneDateP75: Date | null;
  current: number;
  gap: number | null;          // positive = surplus (good), negative = deficit
  /**
   * The active candidates `current` counted (evidence for the number). Absent
   * when the plan inputs carried no ids and the kernel could not collect them.
   */
  currentCandidateIds?: string[];
}

// ===== SHOW YOUR WORK =====

export interface ShowYourWork {
  segment: string;             // cohort description
  sampleSizes: Record<string, number>;  // key = data point name, value = sample size
  priorsUsed: string[];        // which global priors were used
  priorContribution: number;   // 0-1 fraction of estimate from prior vs observed
  conversionRates: Record<string, number>;  // stage → rate used
  stageDurations: Record<string, { p50: number; p75: number }>;  // stage → days
  formulas: string[];          // formula descriptions used in computation
  notes: string[];             // free-form notes (e.g., "Missing HM — skipped HM constraints")
  calibration?: {
    p75Coverage: number;
    etaMAE: number;
    sampleSize: number;
    lookbackDays: number;
    calibrationConfidence: ConfidenceLevel;
  };
}

// ===== CALIBRATION (backtest trust layer) =====

export interface CalibrationMetrics {
  p75Coverage: number;           // % of reqs where actual closed_at <= etaP75
  etaMAE: number;                // mean absolute error in days
  onTrackPrecision: number;      // TP / (TP + FP)
  onTrackRecall: number;         // TP / (TP + FN)
  bottleneckHitRate: number;     // correct constraint prediction rate
  sampleSize: number;
  lookbackDays: number;
  calibrationConfidence: ConfidenceLevel;
}

export interface BacktestResult {
  reqId: string;
  evaluationDate: Date;
  actualClosedAt: Date;
  predictedEtaP75: Date | null;
  predictedStatus: OnTrackStatus;
  actualOnTrack: boolean;        // closed_at <= target_start_date
  etaErrorDays: number | null;   // etaP75 - closed_at (positive = pessimistic)
  p75Hit: boolean;               // closed_at <= etaP75
  predictedPrimaryConstraint: ConstraintType | null;
  actualBindingConstraint: ConstraintType | null;
}

export interface CalibrationReport {
  metrics: CalibrationMetrics;
  results: BacktestResult[];
  evaluationWindows: number[];
  computedAt: Date;
}

export const CALIBRATION_THRESHOLDS = {
  HIGH_P75_COVERAGE: 0.70,
  HIGH_MIN_SAMPLE: 20,
  HIGH_MAX_MAE: 15,
  MEDIUM_P75_COVERAGE: 0.50,
  MEDIUM_MIN_SAMPLE: 10,
} as const;

// ===== PLAN INPUTS =====

export interface PlanInputs {
  reqId: string;
  targetStartDate: Date | null;
  roleProfile: {
    function: string;
    level: string;
    locationType: string;
    jobFamily: string;
    /** The job's one office, when it has one (see officeOf). */
    office?: string;
    hiringManagerId?: string;
  };
  currentPipelineByStage: Record<string, number>;  // stage → active candidate count
  /** stage → the candidate ids behind `currentPipelineByStage` (same predicate, same order). */
  currentCandidateIdsByStage?: Record<string, string[]>;
  openedAt: Date | null;
  recruiterId: string;
  hmId: string;
}

// ===== PLAN OUTPUTS =====

export interface PlanOutputs {
  status: OnTrackStatus;
  etaP50: Date | null;
  etaP75: Date | null;
  etaDaysP50: number;
  etaDaysP75: number;
  confidence: ConfidenceLevel;
  primaryConstraint: ConstraintType | null;
  constraints: ConstraintAnalysis[];
  primaryRecommendation: Recommendation | null;
  alternativeRecommendations: Recommendation[];
  milestones: BackwardPlanMilestone[];
  showYourWork: ShowYourWork;
}

// ===== PLAN OVERRIDES (session-only what-if) =====

export interface PlanOverrides {
  targetStartDate?: Date | null;   // undefined = use req value; null = clear target date
  recruiterId?: string;            // undefined = use req value
  conversionRateOverrides?: Record<string, number>; // canonical stage -> decimal rate [0.01, 1.0]
  stageDurationOverrides?: Record<string, StageDurationOverride>; // canonical stage -> duration overrides
}

export interface StageDurationOverride {
  medianDays?: number;
  p75Days?: number;
}

// ===== CAPACITY FEASIBILITY =====

export interface StageFeasibility {
  stage: string;           // canonical stage key (e.g. 'SCREEN')
  label: string;           // display label (e.g. 'Screen')
  requiredPerWeek: number;
  availablePerWeek: number;
  feasible: boolean;
}

export interface CapacityFeasibility {
  stages: StageFeasibility[];
  overallFeasible: boolean;
  weeksRemaining: number;
}

// ===== SCENARIO RESULT =====

export interface ScenarioResult {
  plan: PlanOutputs;
  feasibility: CapacityFeasibility;
}

// ===== PIPELINE SIMULATION =====

export interface SimStageConfig {
  stage: string;           // canonical stage key
  latencyWeeks: number;    // weeks for candidate to traverse stage (min 1)
  capacityPerWeek: number; // max candidates processed per week
  conversionRate: number;  // fraction passing to next stage [0, 1]
  initialBacklog: number;  // current pipeline at this stage (float)
}

export interface SimConfig {
  stages: SimStageConfig[];
  weeklyInflow: number;    // candidates per week at top of funnel (float)
  maxWeeks: number;        // safety cap (e.g. 52)
  targetHires: number;     // usually 1
}

export interface SimResult {
  etaDays: number;                            // (week+1) × 7 when targetHires reached
  feasible: boolean;                          // hires reached within maxWeeks
  stageUtilization: Record<string, number>;   // avg utilization per stage [0, 1]
  stageBacklogGrowth: Record<string, number>; // endingBacklog - initialBacklog per stage
  peakBacklogs: Record<string, number>;       // peak backlog per stage
}
