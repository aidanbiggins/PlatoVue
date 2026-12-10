/**
 * Scenario Library Types
 *
 * TypeScript interfaces for the Scenario Library feature.
 * These define the contract between scenario engine, services, and UI.
 */

import { MetricFilters, HiringManagerFriction } from './metrics';
import type { ForecastingBenchmarks } from './forecastingTypes';
import type { DashboardConfig } from './config';
import { ActionItem } from './actionTypes';

// =============================================================================
// Scenario Identifiers and Parameters
// =============================================================================

export type ScenarioId = 'spin_up_team' | 'hiring_freeze' | 'recruiter_leaves';

export type ScenarioParameters =
  | SpinUpTeamParams
  | HiringFreezeParams
  | RecruiterLeavesParams;

export interface SpinUpTeamParams {
  /** Target team size */
  headcount: number; // Default: 5, Range: 1-20

  /** Role profile for hires */
  role_profile: {
    function: string; // A req.function value: the field time to fill is matched on (as on Hiring blueprint)
    level: string; // A req.level value
    location_type: 'Remote' | 'Hybrid' | 'Onsite'; // Default: 'Hybrid'
  };

  /** Assigned hiring manager (optional, for HM weight) */
  hiring_manager_id?: string;

  /** Assigned recruiters (optional, for capacity impact) */
  assigned_recruiter_ids?: string[];

  /** Days from start to target completion */
  target_days: number; // Default: 60, Range: 30-180
}

export interface HiringFreezeParams {
  /** Number of weeks to freeze hiring */
  freeze_weeks: number; // Default: 4, Range: 1-26

  /** What happens to candidates during freeze */
  candidate_action: 'HOLD' | 'REJECT_SOFT' | 'WITHDRAW'; // Default: 'HOLD'

  /** Scope of freeze */
  scope: {
    type: 'ALL' | 'FUNCTION' | 'LEVEL' | 'SPECIFIC_REQS';
    filter_value?: string; // Job family ('FUNCTION' filters req.job_family), level, or req IDs
  };
}

export interface RecruiterLeavesParams {
  /** ID of the departing recruiter */
  recruiter_id: string; // Required

  /** Last day of the recruiter */
  departure_date: Date; // Default: 14 days from now

  /** Reassignment strategy */
  reassignment_strategy: 'OPTIMIZE_FIT' | 'BALANCE_LOAD' | 'MANUAL'; // Default: 'OPTIMIZE_FIT'

  /** If MANUAL, specific assignments */
  manual_assignments?: {
    req_id: string;
    to_recruiter_id: string;
  }[];
}

// =============================================================================
// Scenario Input
// =============================================================================

export interface ScenarioInput {
  /** Unique scenario identifier */
  scenario_id: ScenarioId;

  /** Date context for the scenario */
  date_range: {
    /** Scenario start date (typically "today") */
    start_date: Date;
    /** Scenario end date (target completion) */
    end_date: Date;
  };

  /** Scenario-specific parameters (validated per scenario type) */
  parameters: ScenarioParameters;

  /** Current dashboard context (auto-populated) */
  context: {
    org_id: string;
    dataset_id: string;
    current_filters: MetricFilters;
  };
}

// =============================================================================
// Scenario Output
// =============================================================================

export type Feasibility = 'ON_TRACK' | 'AT_RISK' | 'IMPOSSIBLE' | 'NOT_ENOUGH_DATA';

export interface ScenarioOutput {
  /** Scenario metadata */
  scenario_id: ScenarioId;
  scenario_name: string;
  generated_at: Date;

  /** Overall feasibility assessment */
  feasibility: Feasibility;

  /** Quantified deltas from baseline (nullable when unavailable) */
  deltas: ScenarioDeltas;

  /** Top constraints blocking/risking success */
  bottlenecks: Bottleneck[];

  /** Recruiter capacity impact (nullable when unavailable) */
  resource_impact: ResourceImpact | null;

  /** Actionable plan items (deduped, ready for Action Queue) */
  action_plan: ActionItem[];

  /** Confidence assessment */
  confidence: ConfidenceAssessment;

  /** Fact keys used for every computed claim */
  citations: Citation[];

  /** Routes to relevant evidence views */
  deep_links: DeepLink[];

  /** Blocking conditions preventing scenario execution */
  blocked: BlockedInfo | null;

  /**
   * Every real person name embedded in this output's human-readable strings
   * (scenario_name, action titles, rationales). The UI runs each of them
   * through useMask() so privacy mode covers composed sentences too; nothing
   * here is ever sent to an AI provider.
   */
  person_names?: string[];
}

export interface ScenarioDeltas {
  /** Change in expected hires within scenario window */
  expected_hires_delta: number | null;
  /** Change in offer count projection */
  offers_delta: number | null;
  /** Change in pipeline gap (negative = improvement) */
  pipeline_gap_delta: number | null;
  /** Change in time-to-offer days (negative = faster) */
  time_to_offer_delta: number | null;
}

export interface Bottleneck {
  rank: 1 | 2 | 3;
  constraint_type: ConstraintType;
  description: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  evidence: {
    metric_key: string;
    current_value: number | string;
    threshold: number | string;
    source_citation: string;
  };
  mitigation: string;
}

export type ConstraintType =
  | 'CAPACITY_GAP' // Insufficient recruiter capacity
  | 'PIPELINE_DEPTH' // Not enough candidates in funnel
  | 'VELOCITY_DECAY' // Decay curve too steep
  | 'HM_FRICTION' // HM latency blocking progress
  | 'FORECAST_CONFIDENCE' // Low confidence in TTF predictions
  | 'MISSING_DATA'; // Required data not available

export interface ResourceImpact {
  /** Team-wide utilization change */
  team_utilization_delta: number;
  /** Per-recruiter impact */
  recruiter_impacts: RecruiterImpact[];
}

export interface RecruiterImpact {
  recruiter_id: string;
  /**
   * The recruiter's real name, as the rest of the app shows it. The UI runs it
   * through useMask() so privacy mode pseudonymizes it; anything bound for an
   * AI provider goes through aiPiiGateway (this field name is on its redaction
   * list). A fabricated "Recruiter N" label was removed — it named nobody.
   */
  recruiter_name: string;
  /** null when the workload model has no open-req load on record for them. */
  current_utilization: number | null;
  /** null when the recruiter has no capacity on record (no divisor) — render "–", never Infinity. */
  projected_utilization: number | null;
  status_change: 'BECOMES_OVERLOADED' | 'BECOMES_AVAILABLE' | 'NO_CHANGE';
}

export interface ConfidenceAssessment {
  level: 'HIGH' | 'MED' | 'LOW';
  reasons: string[];
  sample_sizes: SampleSize[];
}

export interface SampleSize {
  metric_key: string;
  n: number;
  threshold: number;
  sufficient: boolean;
}

export interface Citation {
  key_path: string; // e.g., "capacity.team_demand"
  label: string; // Human-readable label
  value: number | string;
  source_service: string; // Service that computed this value
}

export interface DeepLink {
  label: string;
  tab: string;
  params: Record<string, string>;
  rationale: string;
}

export interface BlockedInfo {
  reason: string;
  missing_data: MissingDataItem[];
  fix_instructions: string[];
}

export interface MissingDataItem {
  field: string;
  description: string;
  required_for: string;
}

// =============================================================================
// Scenario Context (Internal)
// =============================================================================

export interface ScenarioContext {
  org_id: string;
  dataset_id: string;
  requisitions: RequisitionForScenario[];
  candidates: CandidateForScenario[];
  events: EventForScenario[];
  recruiters: RecruiterForScenario[];
  hiringManagers: HiringManagerForScenario[];
  capacityAnalysis: CapacityAnalysisForScenario | null;
  fitMatrix: FitMatrixForScenario | null;
  benchmarks: BenchmarksForScenario | null;
  /**
   * What `predictTimeToFill` needs (the same TTF engine Blueprint, Forecasting
   * and On-track use). Absent until the forecasting benchmark pass has finished;
   * Spin up team does not run without it.
   */
  forecasting?: ScenarioForecastingInputs | null;
}

export interface ScenarioForecastingInputs {
  benchmarks: ForecastingBenchmarks;
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
}

export interface RequisitionForScenario {
  req_id: string;
  title: string;
  status: string;
  recruiter_id: string | null;
  hiring_manager_id: string | null;
  job_family: string | null;
  level: string | null;
  location_type: string | null;
  opened_at: Date | null;
  closed_at: Date | null;
  /**
   * Modelled weekly recruiter hours for this req, from the same lifecycle
   * workload model the Capacity tab uses (build + run hours).
   * null when the model has no breakdown for it (closed req, unassigned,
   * or the analysis was unavailable) — never a stand-in constant.
   */
  workload_hours?: number | null;
}

export interface CandidateForScenario {
  candidate_id: string;
  req_id: string;
  current_stage: string;
  current_stage_entered_at: Date | null;
  applied_at: Date | null;
  /**
   * Terminal facts, from the source columns only (null = the source gave none;
   * never derived). They let the hiring-freeze scenario measure how fast
   * candidates withdraw. Optional so older fixtures still type-check.
   */
  disposition?: string | null;
  hired_at?: Date | null;
  rejected_at?: Date | null;
  withdrawn_at?: Date | null;
}

export interface EventForScenario {
  event_id: string;
  candidate_id: string;
  from_stage: string | null;
  to_stage: string;
  timestamp: Date;
}

/**
 * A member of the recruiting staff, as the scenario engine sees them.
 *
 * Roster rule: `makeRecruiterRowFilter(users, requisitions)` — owning at least
 * one requisition is the only evidence an ATS gives that someone recruits, and
 * departed / placeholder users are excluded. An ATS that mirrors every employee
 * into a "Recruiter" role must not put 2,000 people in this list.
 *
 * Units are WEEKLY HOURS from the lifecycle workload model
 * (`lifecycleWorkloadService`), so every number here matches the Capacity tab.
 */
export interface RecruiterForScenario {
  recruiter_id: string;
  /** Real name (masked in the UI by useMask, redacted before any AI call). */
  name: string;
  capacity_hours: number;
  demand_hours: number;
  /**
   * demand_hours / capacity_hours, or null when the workload model has no
   * load on record for this recruiter (they own no open req). Unknown renders
   * "–" — never 0%.
   */
  utilization: number | null;
  /** Open requisitions they own right now. */
  open_req_count: number;
}

export interface HiringManagerForScenario {
  hm_id: string;
  /** Real name (masked in the UI by useMask, redacted before any AI call). */
  name: string;
  /**
   * Median days from each completed interview's scheduled end to its own
   * first matched scorecard (interviewFeedbackMatch, the hmMetricsEngine
   * feedback-latency rule). An interview recorded only by a scorecard has no
   * end, so it is never measured.
   * null when this HM has no completed interview with matching feedback —
   * no observation means no TTF adjustment and no HM-friction sentence.
   */
  avg_feedback_days: number | null;
}

/** Team totals in weekly hours, mirroring the Capacity tab's team summary. */
export interface CapacityAnalysisForScenario {
  team_capacity: number;
  team_demand: number;
  /**
   * The part of team_demand that is screen time at estimated lengths
   * (unbooked screens held, priced at the interviewer's or the org's median
   * booked length). null when not known (no lifecycle team summary).
   */
  estimated_screen_hours?: number | null;
  team_utilization: number;
  capacity_gap: number;
  recruiter_loads: RecruiterForScenario[];
}

export interface FitMatrixForScenario {
  scores: Record<string, Record<string, number>>; // recruiter_id -> req_id -> fit_score
}

export interface BenchmarksForScenario {
  /** Median days opened_at -> closed_at over closed reqs. null when unobserved. */
  median_ttf_days: number | null;
  /**
   * Observed stage -> next-stage conversion. A stage with no candidates in it
   * has NO entry (unknown), never an assumed rate.
   */
  funnel_conversion_rates: Record<string, number>; // stage -> rate
  /** Accepted / offered over the same offer cohort. null when no offers observed. */
  accept_rate: number | null;
  /** Candidates per effective hire. null when no hires observed. */
  candidates_per_hire: number | null;
}

// =============================================================================
// Gating
// =============================================================================

export interface GatingResult {
  passed: boolean;
  blocked: BlockedInfo | null;
}

export interface GatingRequirement {
  name: string;
  check: (context: ScenarioContext, params: ScenarioParameters) => boolean;
  fix_instruction: string;
  missing_data_item: MissingDataItem;
}

// =============================================================================
// Reassignment Plan (for Recruiter Leaves)
// =============================================================================

export interface RebalanceRecommendation {
  req_id: string;
  req_title: string;
  from_recruiter_id: string;
  to_recruiter_id: string;
  /** Weekly hours this req adds to whoever takes it (measured, never a constant). */
  demand_impact: number;
  fit_score: number;
  rationale: string;
}

// =============================================================================
// AI Narration Types
// =============================================================================

export interface ScenarioNarrationInput {
  /** Scenario type */
  scenario_id: ScenarioId;
  scenario_name: string;

  /** Redacted scenario parameters (no PII) */
  parameters_redacted: Record<string, unknown>;

  /** Deterministic output to narrate */
  output: {
    feasibility: Feasibility;
    deltas: ScenarioDeltas;
    bottlenecks: Array<{
      rank: number;
      constraint_type: string;
      description: string;
      severity: string;
      mitigation: string;
    }>;
    resource_impact: {
      team_utilization_delta: number;
    } | null;
    confidence: {
      level: string;
      reasons: string[];
    };
    action_plan_summary: {
      total_actions: number;
      p0_count: number;
      p1_count: number;
      p2_count: number;
    };
  };

  /** Citations for AI to reference */
  citations: Citation[];
}

export interface ScenarioNarrationOutput {
  headline: string;
  bullets: Array<{
    text: string;
    citation: string;
  }>;
  asks: string[];
  caveats: string[];
}

// =============================================================================
// Constants
// =============================================================================

// Gating thresholds - relaxed for real-world data
export const MIN_RECRUITERS = 2; // Lowered from 3
export const MIN_OPEN_REQS = 5;  // Lowered from 10
export const MIN_RECRUITER_ID_COVERAGE = 0.3; // 30% - lowered from 50%

// Sample size thresholds - relaxed to produce insights with less data
export const MIN_HIRES_FOR_TTF = 3;   // Lowered from 5
export const MIN_OFFERS_FOR_DECAY = 3; // Lowered from 10
export const MIN_STABLE_WEEKS_FOR_CAPACITY = 8;
export const MIN_FIT_OBSERVATIONS = 3;

// Confidence multipliers
export const HIGH_CONFIDENCE_MULTIPLIER = 2.0;
export const MED_CONFIDENCE_MULTIPLIER = 1.5;

// Feasibility thresholds
export const TTF_IMPOSSIBLE_MULTIPLIER = 1.5; // TTF > target × 1.5 = IMPOSSIBLE
export const TTF_AT_RISK_MULTIPLIER = 1.2; // TTF > target × 1.2 = AT_RISK
export const CAPACITY_AT_RISK_THRESHOLD = 0.3; // Gap > 30% of current = AT_RISK
export const TEAM_UTILIZATION_IMPOSSIBLE = 1.3; // >130% = IMPOSSIBLE
export const TEAM_UTILIZATION_AT_RISK = 1.1; // >110% = AT_RISK

// Accept rate thresholds
export const ACCEPT_RATE_DROP_IMPOSSIBLE = -0.5; // -50% = IMPOSSIBLE
export const ACCEPT_RATE_DROP_AT_RISK = -0.2; // -20% = AT_RISK

// Recruiter status thresholds
export const UTILIZATION_OVERLOADED = 1.1; // 110%
