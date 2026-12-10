// Forecasting Types for the Recruiter Productivity Dashboard

import type { EvidenceRef } from './evidence';
import type { InterviewLoadRecord } from '../services/blueprint/interviewLoadIndex';
import type { HireRecord } from '../services/blueprint/hireIndex';

// ===== ROLE PROFILE (Wizard Inputs) =====

export interface RoleProfile {
  function: string;           // e.g., "Engineering"
  level: string;              // e.g., "IC4"
  locationType: string;       // "Remote" | "Hybrid" | "Onsite"
  jobFamily: string;          // e.g., "Backend", "Security"
  /** The job's office ("Lakeside, OR", "USA - Remote"): narrows the match within a function (owner, 2026-10-22). */
  office?: string;
  hiringManagerId?: string;   // Optional - affects HM weight
}

// ===== TTF PREDICTION =====

export interface TTFPrediction {
  medianDays: number;
  p25Days: number;            // Optimistic (25th percentile)
  p75Days: number;            // Pessimistic (75th percentile)
  confidenceLevel: 'high' | 'medium' | 'low';
  sampleSize: number;         // Historical hires used for prediction
  cohortDescription: string;  // e.g., "Engineering IC4 Remote Backend"
  isFallback: boolean;        // True if using global/partial benchmarks
}

// ===== PIPELINE REQUIREMENTS =====

export interface PipelineStageRequirement {
  stage: string;              // "Screen", "HM Screen", "Onsite", "Offer"
  /**
   * Target count at this stage, or null when the target cannot be met at the
   * observed pass rate. A measured 0% pass rate means no number of candidates
   * at this stage yields a hire; `Math.ceil(n / 0)` is Infinity, not a target.
   * Render '—' / "not achievable at the observed pass rate".
   */
  candidatesNeeded: number | null;
  /** Measured pass rate used; null when none is measured anywhere in the data. */
  conversionRateUsed: number | null;
  confidenceLevel: 'high' | 'medium' | 'low';
}

export interface PipelineRequirements {
  /** Top of funnel; null when a stage below it is not achievable (see above). */
  totalCandidatesNeeded: number | null;
  byStage: PipelineStageRequirement[];
  assumptions: string[];          // Explanations of rates used
}

// ===== SOURCE MIX RECOMMENDATION =====

export interface SourceRecommendation {
  source: string;             // "Referral", "Sourced", "Inbound", etc.
  targetPercentage: number;   // Recommended percentage of pipeline
  historicalHireRate: number; // Historical success rate
  historicalTTF: number;      // Median days to hire from this source
  rationale: string;          // Why this source is recommended
}

export interface SourceMixRecommendation {
  recommendations: SourceRecommendation[];
  topRecommendation: string;  // Best source for this role
  insights: string[];         // Key insights about source mix
}

// ===== RISK FACTORS =====

export interface RiskFactor {
  factor: string;             // e.g., "HM Decision Latency"
  severity: 'high' | 'medium' | 'low';
  impact: string;             // e.g., "+12 days TTF"
  mitigation: string;         // Suggested action
  dataPoint: string;          // Evidence, e.g., "HM avg 72hr feedback vs 24hr benchmark"
}

// ===== MILESTONE TIMELINE =====

export interface MilestoneEvent {
  milestone: string;          // e.g., "First Screen", "HM Interview", "Offer Extended"
  targetDay: number;          // Days from req open
  rangeMin: number;           // Optimistic
  rangeMax: number;           // Pessimistic
  isCriticalPath: boolean;    // Affects overall timeline
}

export interface MilestoneTimeline {
  milestones: MilestoneEvent[];
  totalDays: number;
  criticalPathDays: number;
}

// ===== FULL ROLE FORECAST =====

export interface RoleForecast {
  roleProfile: RoleProfile;
  ttfPrediction: TTFPrediction;
  pipelineRequirements: PipelineRequirements;
  sourceMix: SourceMixRecommendation;
  riskFactors: RiskFactor[];
  milestoneTimeline: MilestoneTimeline;
  complexityScore: number;
  generatedAt: Date;
}

// ===== ACTIVE ROLE HEALTH =====

export type HealthStatus = 'on-track' | 'at-risk' | 'off-track';

export interface ActionRecommendation {
  action: string;
  priority: 'urgent' | 'important' | 'suggested';
  expectedImpact: string;
  owner: 'recruiter' | 'hm' | 'ops';
}

export interface RoleHealthMetrics {
  reqId: string;
  reqTitle: string;
  function: string;
  level: string;
  jobFamily: string;
  hiringManagerId: string;
  hiringManagerName: string;
  recruiterId: string;
  recruiterName: string;

  // Timing
  // STRICT: null means insufficient data (no fabrication allowed)
  daysOpen: number | null;
  predictedFillDate: Date | null;
  predictedFillDateRange: { min: Date; max: Date } | null;
  benchmarkTTF: number | null; // What similar roles took historically; null when none measured
  paceVsBenchmark: number | null;    // Ratio: actual pace vs expected pace. null if daysOpen is null.

  // Pipeline health
  currentPipelineDepth: number;
  /** The active candidates `currentPipelineDepth` counted — evidence for the number. */
  pipelineCandidateIds: string[];
  benchmarkPipelineDepth: number | null;
  pipelineGap: number | null; // Negative = behind, positive = ahead; null with no measured depth
  candidatesByStage: Record<string, number>;

  // Velocity
  lastActivityDate: Date | null;
  // STRICT: null means insufficient data (no fabrication allowed)
  daysSinceActivity: number | null;
  velocityTrend: 'improving' | 'stable' | 'declining' | 'stalled';

  // Overall status
  healthStatus: HealthStatus;
  healthScore: number;        // 0-100 composite score
  primaryIssue: string | null;
  actionRecommendations: ActionRecommendation[];
}

// ===== COHORT BENCHMARKS =====

// Stage duration data calculated from historical events
export interface StageDurationBenchmark {
  stage: string;              // Canonical stage name
  /** Days spent in this stage; null when no stay was measured (sampleSize 0). Never a default. */
  medianDays: number | null;
  p25Days: number | null;     // 25th percentile (fast)
  p75Days: number | null;     // 75th percentile (slow)
  sampleSize: number;         // Number of observations
  // For Oracle Empirical Distributions
  histogram?: { days: number; count: number }[];
  /**
   * One ref per observation behind `sampleSize`: the candidate whose stay in
   * this stage was measured and when that stay began. Evidence for the number;
   * absent on benchmarks built before it existed.
   */
  sampleRefs?: EvidenceRef[];
}

export interface CohortBenchmark {
  cohortKey: string;          // e.g., "cohort:Engineering|IC4"
  /** Fill-clock days of the cohort's measured hires; null when it has none. Never a default. */
  medianTTF: number | null;
  p25TTF: number | null;
  p75TTF: number | null;
  /** Closed requisitions in the cohort. NOT the n behind the TTF numbers. */
  sampleSize: number;
  /**
   * Hires the fill clock could measure — the actual n behind medianTTF/p25/p75.
   * Optional so a benchmark built before this field still type-checks; callers
   * fall back to `sampleSize` when it is absent.
   */
  ttfSampleSize?: number;
  /** Hires with no ATS-supplied start, excluded from the TTF numbers. */
  ttfNotMeasurable?: number;
  /** Hired + rejected candidates per closed req; null when the cohort closed none. */
  medianPipelineDepth: number | null;
  /** Observed pass rates only: a stage nobody entered has no key, never a prior. */
  stageConversionRates: Record<string, number>;
  sourceHireRates: Record<string, number>;
  sourceTTF: Record<string, number>;
  /** Candidates behind each source rate; rates below MIN_SOURCE_RATE_SAMPLE are not ranked. */
  sourceSampleSizes?: Record<string, number>;
  stageDurations: StageDurationBenchmark[];  // Time spent in each stage
  /**
   * Final-stage evidence, kept apart from `stageConversionRates` /
   * `stageDurations` because FINAL is not a link in the funnel chain (tenants
   * that skip it would show a 0% ONSITE conversion). The simulation reads it
   * only for candidates sitting AT Final. Absent when no one reached FINAL.
   */
  finalStage?: FinalStageBenchmark;
  /**
   * Of the candidates who applied or were added, the share who reached a
   * recruiter screen or later (owner decision D11). Kept out of
   * `stageConversionRates`, which is the chain the simulation reads.
   */
  appliedToScreen?: { passRate: number; sampleSize: number; sampleIds: string[] };
  /**
   * Set by getCohortBenchmark when the chosen cohort measured nothing for a
   * stage and a wider cohort did: `<STAGE>_rate` / `<STAGE>_duration` → the
   * description of the cohort the value came from. Absent when nothing was
   * borrowed.
   */
  borrowedFrom?: Record<string, string>;
}

/** Observed FINAL → OFFER pass rate and FINAL stay length for one cohort. */
export interface FinalStageBenchmark {
  /** Share of candidates who reached FINAL and later reached OFFER. */
  passRate: number;
  /** Candidates observed at FINAL: the rate's own denominator. */
  sampleSize: number;
  /** The candidates behind `sampleSize`. */
  sampleIds: string[];
  /** Measured FINAL stays; absent when none could be measured. */
  duration?: StageDurationBenchmark;
}

// ===== COHORT TIER =====

export type CohortTier = 'functionLevelFamilyOffice' | 'functionLevelFamily' | 'functionLevelOffice' | 'functionLevel' | 'functionFamily' | 'functionOffice' | 'function' | 'jobFamily' | 'location' | 'level' | 'global';

// ===== BENCHMARK AGGREGATIONS =====

export interface HMBenchmark {
  hmWeight: number;
  feedbackLatency: number;
  decisionLatency: number;
}

export interface ForecastingBenchmarks {
  byFunction: Record<string, CohortBenchmark>;
  byLevel: Record<string, CohortBenchmark>;
  byLocationType: Record<string, CohortBenchmark>;
  byJobFamily: Record<string, CohortBenchmark>;
  /** Function × level cohorts, keyed by cohortKeyOf(function, level). */
  byCohort: Record<string, CohortBenchmark>;
  /** Function × job family, and function × level × job family (owner decision 2026-10-22: job family narrows within a function, as level does). Keyed by cohortKeyOf. */
  byFunctionFamily?: Record<string, CohortBenchmark>;
  byCohortFamily?: Record<string, CohortBenchmark>;
  /** The office cohorts: function × office, function × level × office, function × level × job family × office. */
  byFunctionOffice?: Record<string, CohortBenchmark>;
  byCohortOffice?: Record<string, CohortBenchmark>;
  byCohortFamilyOffice?: Record<string, CohortBenchmark>;
  byHM: Record<string, HMBenchmark>;
  global: CohortBenchmark;
  /**
   * Every measurable hire, for the Hiring Blueprint's milestones and ranges
   * (services/blueprint/hireIndex). Built in the same pass by
   * buildPlanBenchmarks; absent on benchmarks built without it.
   */
  hires?: HireRecord[];
  /** Interview time per candidate and step, from held interviews (Hiring Blueprint team hours). */
  interviewLoad?: InterviewLoadRecord[];
}
