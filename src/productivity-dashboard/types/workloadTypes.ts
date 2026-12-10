/**
 * Lifecycle-Based Workload Model Types
 *
 * Models recruiter workload as a recruiting lifecycle with two phases:
 * - Build phase: Front-loaded effort to fill the pipeline
 * - Run phase: Execution and coordination to move candidates through
 */

import type { EvidenceRef } from './evidence';

// ===== HM FRICTION INPUTS =====

/**
 * Per-hiring-manager friction inputs consumed by the workload model.
 *
 * Data truth: `null` means "not measurable from the data" — it is never
 * replaced with a stand-in number. Consumers treat null as "no friction
 * adjustment for this HM" (multiplier 1.0) and exclude the HM from any
 * average over these fields.
 */
export interface HMWorkloadMetrics {
  avgFeedbackHours: number | null;
  rejectionRate: number | null;
}

// ===== CONFIGURATION (Tunable Parameters) =====

export interface WorkloadConfig {
  // Pipeline targets
  defaultPipelineTarget: number;  // Default: 8-10 candidates

  // Build phase time (minutes per candidate)
  buildMinutes: {
    sourceOutreach: number;      // Default: 15
    resumeReview: number;        // Default: 5
    recruiterScreen: number;     // Default: 30
    scheduling: number;          // Default: 10
  };

  // Run phase time (minutes per candidate)
  runMinutes: {
    scheduling: number;          // Default: 10
    coordination: number;        // Default: 15
    debrief: number;             // Default: 10
    feedbackChasing: number;     // Default: 5
  };

  // Offer phase time (minutes per candidate)
  offerMinutes: number;          // Default: 60

  // Complexity multipliers
  seniorityFactors: Record<SeniorityLevel, number>;
  locationFactors: Record<LocationType, number>;
  marketFactors: Record<MarketCompetitiveness, number>;
  hmQualityFactors: Record<HMQualityLevel, number>;
  loopComplexityFactors: Record<LoopComplexity, number>;
  takeHomeAdder: number;         // Added to loop complexity if has take-home

  // Pipeline targets by difficulty
  pipelineTargetsByDifficulty: {
    base: number;             // Default: 8
    seniorityScale: Record<SeniorityLevel, number>;
    marketScale: Record<MarketCompetitiveness, number>;
    maxPipelineTarget: number; // Cap: base × 2.0
  };

  // Build phase amortization
  pipelineFillWeeks: number;     // Default: 4 — weeks to fill pipeline gap (amortizes build cost)
  maxComplexityMultiplier: number; // Default: 2.5 — cap on product of all complexity factors

  // Run phase weekly normalization
  weeklyAttentionFactor: number; // Default: 0.3 — fraction of run-phase candidates needing active work per week

  // Recruiter capacity
  weeklyCapacityHours: number;   // Default: 40
  screenObservationWeeks: number; // Default: 3 — full weeks of observed screens behind the capacity figure
}

export const DEFAULT_WORKLOAD_CONFIG: WorkloadConfig = {
  defaultPipelineTarget: 8,

  pipelineTargetsByDifficulty: {
    base: 8,
    seniorityScale: { Junior: 0.75, Mid: 1.0, Senior: 1.25, Leadership: 1.5 },
    marketScale: { Normal: 1.0, Competitive: 1.2, 'Very Hot': 1.5 },
    maxPipelineTarget: 16,  // base × 2.0
  },

  buildMinutes: {
    sourceOutreach: 15,
    resumeReview: 5,
    recruiterScreen: 30,
    scheduling: 10,
  },

  runMinutes: {
    scheduling: 10,
    coordination: 15,
    debrief: 10,
    feedbackChasing: 5,
  },

  offerMinutes: 60,

  seniorityFactors: {
    'Junior': 1.0,
    'Mid': 1.2,
    'Senior': 1.4,
    'Leadership': 1.8,
  },

  locationFactors: {
    'Single TZ': 1.0,
    'Multi-TZ': 1.2,
    'Global': 1.4,
  },

  marketFactors: {
    'Normal': 1.0,
    'Competitive': 1.3,
    'Very Hot': 1.5,
  },

  hmQualityFactors: {
    'Great': 0.9,
    'Average': 1.0,
    'Slow': 1.3,
    'Problematic': 1.5,
  },

  loopComplexityFactors: {
    'Simple': 1.0,      // 2 rounds
    'Standard': 1.2,    // 3-4 rounds
    'Complex': 1.4,     // 5+ rounds
  },

  takeHomeAdder: 0.2,

  pipelineFillWeeks: 4,
  maxComplexityMultiplier: 2.5,
  weeklyAttentionFactor: 0.3,

  weeklyCapacityHours: 40,
  screenObservationWeeks: 3,
};

// ===== ENUMS =====

export type SeniorityLevel = 'Junior' | 'Mid' | 'Senior' | 'Leadership';
export type LocationType = 'Single TZ' | 'Multi-TZ' | 'Global';
export type MarketCompetitiveness = 'Normal' | 'Competitive' | 'Very Hot';
export type HMQualityLevel = 'Great' | 'Average' | 'Slow' | 'Problematic';
export type LoopComplexity = 'Simple' | 'Standard' | 'Complex';

export type WorkloadStatus = 'critical' | 'overloaded' | 'balanced' | 'available' | 'underutilized';

// ===== PROVENANCE & CONFIDENCE =====

export type WorkloadConfidence = 'HIGH' | 'MED' | 'LOW' | 'INSUFFICIENT';

export type ProvenanceSource = 'inferred' | 'config' | 'overridden' | 'observed';

export interface ProvenanceStep {
  label: string;           // e.g. "Build hours (base)"
  formula: string;         // e.g. "4 needed × 60 min/cand / 4 weeks"
  value: number;           // e.g. 1.0
  source: ProvenanceSource;
  sourceDetail?: string;   // e.g. "Seniority inferred from level 'L5'"
}

export interface WorkloadProvenance {
  steps: ProvenanceStep[];
  confidence: WorkloadConfidence;
  confidenceReasons: string[];  // e.g. ["Seniority inferred (not overridden)", "HM has <3 loops"]
}

export interface ComplexityFactorWithSource {
  level: string;
  factor: number;
  source: ProvenanceSource;
  sourceDetail: string;
}

// ===== OVERRIDES & GOVERNANCE =====

export type OverridableField = 'seniority' | 'location' | 'market' | 'hmQuality' | 'loopComplexity' | 'pipelineTarget';

export interface WorkloadOverride {
  field: OverridableField;
  value: string;              // e.g. 'Senior', 'Very Hot', '12' (for pipelineTarget)
  reason: string;             // Required — why this was overridden
  setBy: string;              // User ID
  setByName: string;          // Display name or email
  setAt: string;              // ISO timestamp
  expiresAt: string;          // ISO timestamp — 90 days from setAt
  dataHashAtCreation?: string; // Hash of req data at override time (for staleness detection)
}

export interface ReqOverrides {
  reqId: string;
  overrides: WorkloadOverride[];
}

/** Map keyed by reqId → overrides for that req */
export type WorkloadOverrideMap = Record<string, WorkloadOverride[]>;

/** Validation result from the override service */
export interface OverrideValidationResult {
  valid: boolean;
  error?: string;
}

// ===== REQ-LEVEL WORKLOAD =====

export interface ReqWorkloadBreakdown {
  reqId: string;
  reqTitle: string;
  recruiterId: string;
  recruiterName: string;
  hiringManagerId: string | null;

  // Pipeline state
  currentPipelineCount: number;
  /** The active candidates counted in `currentPipelineCount` — the rows that drive this req's hours. Absent on older cached payloads. */
  candidateIds?: string[];
  pipelineTarget: number;
  candidatesNeeded: number;

  // Stage counts for Run phase
  stageCounts: {
    hmScreen: number;
    onsite: number;
    final: number;
    offer: number;
  };

  // Complexity factors (individual)
  complexityFactors: {
    seniority: { level: SeniorityLevel; factor: number };
    location: { type: LocationType; factor: number };
    market: { level: MarketCompetitiveness; factor: number };
    hmQuality: { level: HMQualityLevel; factor: number };
    loopComplexity: { level: LoopComplexity; factor: number; hasTakeHome: boolean };
  };
  complexityMultiplier: number;  // Product of all factors

  // Hours breakdown
  buildHoursBase: number;        // Before complexity
  buildHours: number;            // After complexity
  runHoursBase: number;          // Before complexity
  runHours: number;              // After complexity
  totalHours: number;

  // Phase indicator
  phase: 'Build' | 'Run' | 'Mixed';

  // Provenance chain (PR1)
  provenance: WorkloadProvenance;
}

// ===== RECRUITER-LEVEL WORKLOAD =====

/**
 * Screen load: what this recruiter actually spends on screens, or the
 * assumption standing in for it when the ATS recorded none. Observed hours
 * replace the modelled screen bundle inside totalHours, so the verdict is
 * built on what happened; every number here says which it was.
 */
export interface RecruiterScreenLoad {
  /** 'observed' when the ATS recorded screens in the window; 'assumed' otherwise. */
  source: 'observed' | 'assumed';
  /** Median screens per full week over the window. Null when assumed. */
  screensPerWeek: number | null;
  /** The per-week counts behind the median, oldest first. Empty when assumed. */
  weeklyCounts: number[];
  windowWeeks: number;
  /** Minutes per screen used for the hours (median of the recruiter's screens: booked slot, else estimated), and where that figure came from. */
  screenMinutes: number;
  /**
   * observed: the median of this recruiter's booked slots; org-observed: the
   * team's booked slots in the window; estimated: a median that takes in
   * estimated lengths (own, else the org's booked median); config: the default.
   */
  screenMinutesSource: 'observed' | 'org-observed' | 'estimated' | 'config';
  /** Prep and wrap-up around each screen (resume review + scheduling), from config. */
  overheadMinutes: number;
  /** Hours per week now inside totalHours for screens: call + overhead. */
  hoursPerWeek: number;
  /** Modelled screen-bundle hours taken out to make room for the observed figure. 0 when assumed. */
  assumedHoursReplaced: number;
  /** Screens that would still fit in the week at this recruiter's pace. Null when assumed. */
  headroomScreens: number | null;
  steps: ProvenanceStep[];
  /**
   * Observed only (absent on analyses cached before unbooked screens counted):
   * the recruiter's screens in the window by where their length came from —
   * a booked slot, an estimate (their own median booked screen length, else
   * the org's), or unknown (priced at `screenMinutes`) — and the part of
   * `hoursPerWeek` that rests on a length that was not booked.
   */
  bookedScreens?: number;
  estimatedLengthScreens?: number;
  unknownLengthScreens?: number;
  estimatedHoursPerWeek?: number;
  /** When unknownLengthScreens > 0: the figure they were priced at, in words (e.g. "the default screen length in settings (30 min)"). */
  unknownLengthPricedAt?: string;
  /** The screens behind the count, each with its credit, status and length basis. */
  screens?: EvidenceRef[];
}

export interface RecruiterWorkloadSummary {
  recruiterId: string;
  recruiterName: string;

  // Req counts
  reqCount: number;
  totalCandidates: number;

  // Hours by phase
  buildHours: number;
  runHours: number;
  totalHours: number;

  // Capacity
  capacityHours: number;
  utilization: number;           // totalHours / capacityHours
  status: WorkloadStatus;

  // Confidence (PR1) — minimum across all req breakdowns
  confidence: WorkloadConfidence;

  // Activity breakdown (approximate)
  activityBreakdown: {
    sourcing: number;            // Hours
    screens: number;             // Hours (recruiter screen time)
    scheduling: number;          // Hours
    coordination: number;        // Hours
    offers: number;              // Hours
  };

  // Bottleneck indicators
  bottlenecks: WorkloadBottleneck[];

  // Underlying req details
  reqBreakdowns: ReqWorkloadBreakdown[];

  /** Absent only on analyses cached before screen load existed. */
  screenLoad?: RecruiterScreenLoad;
}

export interface WorkloadBottleneck {
  type: 'too_many_build' | 'hm_drag' | 'complex_roles' | 'offer_heavy';
  description: string;
  impactHours: number;
  reqIds: string[];
  /** Set on the team-level list, where the same description can belong to several recruiters. */
  recruiterName?: string;
}

// ===== TEAM-LEVEL SUMMARY =====

export interface TeamWorkloadSummary {
  // Totals
  totalReqs: number;
  totalCandidates: number;
  totalBuildHours: number;
  totalRunHours: number;
  totalWorkloadHours: number;
  totalCapacityHours: number;

  // Team utilization
  utilization: number;
  status: WorkloadStatus;

  // Confidence (PR1) — minimum across all recruiter summaries
  confidence: WorkloadConfidence;

  // Phase distribution
  buildPercentage: number;
  runPercentage: number;

  // Recruiter counts by status
  recruiterCounts: {
    critical: number;
    overloaded: number;
    balanced: number;
    available: number;
    underutilized: number;
  };

  // Team bottlenecks
  topBottlenecks: WorkloadBottleneck[];

  /** Hours inside totalWorkloadHours priced at a screen length that was not booked (Σ estimatedHoursPerWeek). Absent on older cached analyses. */
  estimatedScreenHours?: number;
}

// ===== FULL ANALYSIS RESULT =====

export interface WorkloadAnalysisResult {
  // Blocking state
  blocked: boolean;
  blockReason: string | null;

  // Results
  teamSummary: TeamWorkloadSummary | null;
  recruiterSummaries: RecruiterWorkloadSummary[];
  reqBreakdowns: ReqWorkloadBreakdown[];

  // Config used
  config: WorkloadConfig;

  // Reqs excluded because they have synthetic/placeholder recruiter IDs (e.g. "rec-unknown")
  unassignedReqCount: number;
  /** The open reqs behind unassignedReqCount, so the count opens them. Absent on analyses built before it existed. */
  unassignedReqIds?: string[];
}

// ===== HELPER FUNCTIONS =====

export function getWorkloadStatus(utilization: number): WorkloadStatus {
  if (utilization > 1.2) return 'critical';
  if (utilization > 1.0) return 'overloaded';
  if (utilization > 0.8) return 'balanced';
  if (utilization > 0.5) return 'available';
  return 'underutilized';
}

export function getStatusLabel(status: WorkloadStatus): string {
  const labels: Record<WorkloadStatus, string> = {
    critical: 'Critical',
    overloaded: 'Overloaded',
    balanced: 'Balanced',
    available: 'Available',
    underutilized: 'Has room',
  };
  return labels[status];
}

export function getStatusColor(status: WorkloadStatus): string {
  const colors: Record<WorkloadStatus, string> = {
    critical: 'text-bad',
    overloaded: 'text-warn',
    balanced: 'text-foreground',
    available: 'text-good',
    underutilized: 'text-good',
  };
  return colors[status];
}
