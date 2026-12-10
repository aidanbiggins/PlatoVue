// Waterfall Engine Types — v3.0 Operational Hiring Plan
//
// These types describe the time-phased hiring waterfall that works backward
// from a target start date, computing volume, effort, owners, and calendar
// windows at each stage.

import type { CohortBenchmark } from './forecastingTypes';
import type { OracleCapacityProfile } from './capacityTypes';

// ===== OWNER TYPES =====

export type StageOwnerType = 'recruiter' | 'hm' | 'panel' | 'candidate' | 'system';

// ===== STAGE STATUS =====

// 'unknown' = capacity for this stage is not measurable, so no utilization
// verdict is claimed. Data truth: unknown never collapses to 0% / 'ok'.
export type StageStatus = 'ok' | 'tight' | 'breaks' | 'unknown';

// ===== OVERALL STATUS =====

export type WaterfallStatus = 'on_track' | 'at_risk' | 'off_track' | 'infeasible';

// ===== CONFIDENCE =====

export type WaterfallConfidence = 'high' | 'medium' | 'low';

// ===== CALENDAR WINDOW =====

export interface CalendarWindow {
  start: Date;
  end: Date;
  durationBusinessDays: number;
}

// ===== STAGE CAPACITY =====

export interface StageCapacity {
  requiredHoursPerWeek: number;
  /** null when no measurable weekly availability exists for this stage owner. */
  availableHoursPerWeek: number | null;
  /** null when availability is unknown — never 0 as a stand-in. */
  utilizationPercent: number | null;
  source: 'inferred' | 'default';
}

// ===== WATERFALL STAGE =====

export interface WaterfallStage {
  stage: string;
  label: string;
  ownerType: StageOwnerType;
  ownerLabel: string;
  volumeNeeded: number;
  volumeCurrent: number;
  volumeGap: number;
  /** The active candidates `volumeCurrent` counted (evidence). Absent when the input carried no ids. */
  currentCandidateIds?: string[];
  conversionRate: number;
  effortTotalHours: number;
  effortPerCandidateMinutes: number;
  participantCount: number;
  calendarWindow: CalendarWindow;
  capacity: StageCapacity;
  stageStatus: StageStatus;
  compressed?: boolean;
  idealWindowDurationBusinessDays?: number;
}

// ===== BOTTLENECK SUMMARY =====

export interface BottleneckSummary {
  stage: string;
  label: string;
  ownerType: StageOwnerType;
  /** Always a measured value — stages with unknown capacity are not eligible. */
  utilizationPercent: number;
  surplusHoursNeeded: number;
  description: string;
}

// ===== COMMITMENT OWNER =====

export interface CommitmentOwner {
  type: StageOwnerType;
  id: string | null;
  displayName: string;
}

// ===== URGENCY =====

export type CommitmentUrgency = 'immediate' | 'near' | 'strategic';

// ===== COMMITMENT =====

export interface Commitment {
  id: string;
  owner: CommitmentOwner;
  action: string;
  byDate: Date;
  daysFromNow: number;
  urgency: CommitmentUrgency;
  stage: string;
  stageLabel: string;
  volumeTarget: number;
  effortDescription: string;
  isOverdue: boolean;
  isBusinessAsk: boolean;
  stageStatus: StageStatus;
}

// ===== RESOLUTION OPTION =====

export type ResolutionType = 'slide_date' | 'add_capacity' | 'augment_recruiting';

export interface ResolutionOption {
  id: string;
  description: string;
  impact: string;
  type: ResolutionType;
  nearestFeasibleDate?: Date;
  capacityDeltaHoursPerWeek?: number;
}

// ===== PROVENANCE (Show Your Work) =====

export interface WaterfallProvenance {
  cohortKey: string;
  sampleSize: number;
  conversionRatesUsed: Record<string, number>;
  stageDurationsUsed: Record<string, { medianDays: number; p75Days: number }>;
  capacitySources: Record<string, 'inferred' | 'default'>;
  notes: string[];
}

// ===== HIRING WATERFALL (top-level output) =====

export interface HiringWaterfall {
  targetStartDate: Date;
  targetHires: number;
  computedAt: Date;
  stages: WaterfallStage[];
  /** null when any stage's capacity is unknown — no overall verdict is claimed. */
  overallStatus: WaterfallStatus | null;
  bottleneck: BottleneckSummary | null;
  commitments: Commitment[];
  confidence: WaterfallConfidence;
  resolutionOptions: ResolutionOption[];
  provenance: WaterfallProvenance;
}

// ===== INPUT =====

export interface WaterfallInput {
  targetStartDate: Date;
  targetHires: number;
  currentPipelineByStage: Record<string, number>;
  /** stage → the candidate ids behind `currentPipelineByStage` (same predicate). */
  currentCandidateIdsByStage?: Record<string, string[]>;
  benchmark: CohortBenchmark;
  capacityProfile: OracleCapacityProfile | null;
  recruiterId: string;
  hmId: string;
  recruiterName: string | null;
  hmName: string | null;
  asOfDate: Date;
  observedWeeklyInflow: number;
}

// ===== PRECOMPUTED RANGE (for slider) =====

export interface PrecomputedRange {
  sweepStartDate: Date;
  sweepEndDate: Date;
  results: Map<string, HiringWaterfall | null>;
  infeasibleDates: Set<string>;
  sweepDurationMs: number;
}

// ===== STAGE EFFORT CONFIG =====

export interface StageEffortConfig {
  effortPerCandidateMinutes: number;
  ownerType: StageOwnerType;
  participantCount: number;
}

// ===== INFEASIBLE ERROR =====

export type InfeasibleReason = 'calendar' | 'capacity';

export class InfeasibleError extends Error {
  reason: InfeasibleReason;
  stage: string;
  detail: string;

  constructor(reason: InfeasibleReason, stage: string, detail: string) {
    super(`Infeasible (${reason}): ${stage} — ${detail}`);
    this.name = 'InfeasibleError';
    this.reason = reason;
    this.stage = stage;
    this.detail = detail;
  }
}
