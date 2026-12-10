// Configuration types for the Recruiter Productivity Dashboard

import { CanonicalStage, RequisitionStatus } from './entities';
import { PipelineBenchmarkConfig, DEFAULT_PIPELINE_BENCHMARKS, RecruiterGoal } from './pipelineTypes';
import type { WorkloadOverrideMap } from './workloadTypes';
import type { EnrichmentConfig, SourceMappingConfig } from './enrichmentTypes';
import type { SlaPolicy } from './slaTypes';

// ===== STAGE MAPPING =====

export interface StageMapping {
  atsStage: string;
  canonicalStage: CanonicalStage;
}

export interface StageMappingConfig {
  mappings: StageMapping[];
  unmappedStages: string[];
  isComplete: boolean;
}

// ===== REQ STATUS MAPPING =====

export interface ReqStatusMapping {
  atsStatus: string;                    // Raw value from CSV, e.g. "Closed (Filled)"
  canonicalStatus: RequisitionStatus;   // Normalized, e.g. RequisitionStatus.Closed
}

export interface StatusMappingConfig {
  mappings: ReqStatusMapping[];
  unmappedValues: string[];  // Values we defaulted to Open
  isComplete: boolean;       // No unmapped values
}

// ===== COMPLEXITY WEIGHTS CONFIG =====

export interface LevelWeightsConfig {
  [level: string]: number;
}

export interface MarketWeightsConfig {
  Remote: number;
  Hybrid: number;
  Onsite: number;
  hardMarketBonus: number;
  hardMarketsList: string[];  // city names
}

export interface NicheWeightsConfig {
  [jobFamily: string]: number;
}

// ===== THRESHOLDS =====

export interface ThresholdsConfig {
  stalledReqDays: number;
  lowConfidenceThreshold: number;  // percentage
  minLoopsForHMWeight: number;
  offerMultiplier: number;
}

// ===== COLUMN MAPPING =====

export interface ColumnMappingConfig {
  // Key: canonical field name (e.g. "recruiter_id")
  // Value: array of custom column name aliases added by the user
  customAliases: Record<string, string[]>;
  // Raw headers from last CSV import (for visual mapping UI in Settings)
  lastImportHeaders?: string[];
}

// ===== FULL CONFIG =====

export interface FeatureFlags {
  /** Use lifecycle model WU for fit engine (shadow mode → cutover) */
  unifiedWorkload?: boolean;
  /** On-Track Plan tab under /plan/on-track */
  onTrackPlanV1?: boolean;
}

export interface DashboardConfig {
  version: string;
  lastUpdated: Date;
  lastUpdatedBy: string;
  stageMapping: StageMappingConfig;
  openReqStageVisibility?: Partial<Record<CanonicalStage | 'Other', 'auto' | 'show' | 'hide'>>;
  requisitionPurposes?: Record<string, 'hiring' | 'review_queue'>;
  statusMapping: StatusMappingConfig;
  levelWeights: LevelWeightsConfig;
  marketWeights: MarketWeightsConfig;
  nicheWeights: NicheWeightsConfig;
  thresholds: ThresholdsConfig;
  pipelineBenchmarks: PipelineBenchmarkConfig;
  recruiterGoals: RecruiterGoal[];
  columnMapping: ColumnMappingConfig;
  workloadOverrides?: WorkloadOverrideMap;
  featureFlags?: FeatureFlags;
  enrichment?: EnrichmentConfig;
  sourceMapping?: SourceMappingConfig;
  /**
   * How far back the client loads events and candidates, in days. Null loads
   * everything. Set by an org admin from the Data window settings with the
   * tenant's own row counts in front of them; every device honours it.
   */
  dataWindowDays?: number | null;
  /**
   * The organization's IANA timezone (e.g. "America/Los_Angeles"), set by an
   * admin. Server-side computations that bucket by day or week run in it;
   * consumers treat an unset value as UTC (docs/mcp-filters-plan-2026-10-09.md, F1).
   */
  timezone?: string;
  /**
   * An admin's time zone for an office, by the office's name as the ATS
   * gives it ("Riverton, OH" → "America/New_York"). Unset offices take the
   * zone their name points to (services/officeTimeZone.ts). Read only to show
   * the Interview Calendar at each interview's office clock.
   */
  officeTimeZones?: Record<string, string>;
  slaPolicies?: SlaPolicy[];
  openReqThresholds?: { movementBusinessDays: number; stageAgeRatio: number };
  /**
   * The Greenhouse host this tenant's records live on ("app2.greenhouse.io").
   * Greenhouse shards tenants across app, app2, app3, app4…; a link to the
   * wrong host fails. Null means app.greenhouse.io. Every deep link into
   * Greenhouse — every page, every worker — is built with this host.
   */
  greenhouseAppHost?: string | null;
  /**
   * Whether a scorecard filed by an interviewer who was never on a Greenhouse
   * booking stands as the interview it records (the Interview Calendar's
   * 'recorded' status), counted in every held number. Unset means true. An
   * admin turns it off from Settings → Counting rules
   * (docs/scorecard-only-interviews-2026-10-10.md).
   */
  countScorecardOnlyInterviews?: boolean;
  /**
   * Where each Greenhouse interview step (the interview kit, keyed by
   * normalizeKitName) counts: one of the four interview milestones, or not at
   * all. A step with no entry counts at the stage Greenhouse placed it. Set by
   * an admin in Settings › Interview steps or when the app asks about a step
   * (docs/interview-steps-2026-10-11.md). It moves interview counts, hours and
   * latency only; funnel stage entries stay Greenhouse's.
   */
  interviewSteps?: InterviewStepMap;
}

/** The interview milestones a step can count at (CalendarStage). */
export type InterviewMilestone = 'SCREEN' | 'HM_SCREEN' | 'ONSITE' | 'FINAL';

/** An admin's answer for one interview step. */
export interface InterviewStepDecision {
  /** The milestone it counts at, or 'ignore' to count it nowhere. */
  milestone: InterviewMilestone | 'ignore';
  /** Counted like this other step (normalized kit): it takes that step's milestone, whatever it becomes. */
  like?: string;
  /**
   * false: a hosted step (a lunch, a meet and greet, a walk-out), not an
   * interview. Its sittings stay on the calendar at `milestone`, credited to
   * whoever covered them, but no scorecard is expected and none counts as an
   * interview anywhere. Absent: a scorecard is expected. The step's own
   * answer: a step "like" a hosted one does not take it.
   */
  scorecard?: false;
  /** The step's name as Greenhouse shows it. */
  label?: string;
  decidedAt: string;
  decidedBy?: string;
}

export type InterviewStepMap = Record<string, InterviewStepDecision>;

// ===== CONFIG CHANGE LOG =====

export interface ConfigChange {
  id: string;
  timestamp: Date;
  userId: string;
  userName: string;
  changeType: 'stageMapping' | 'statusMapping' | 'levelWeights' | 'marketWeights' | 'nicheWeights' | 'thresholds' | 'columnMapping' | 'workloadOverrides';
  previousValue: string;  // JSON stringified
  newValue: string;  // JSON stringified
}

// ===== DEFAULT CONFIG =====

export const DEFAULT_CONFIG: DashboardConfig = {
  version: '1.0.0',
  lastUpdated: new Date(),
  lastUpdatedBy: 'system',
  stageMapping: {
    mappings: [],
    unmappedStages: [],
    isComplete: false
  },
  statusMapping: {
    mappings: [],
    unmappedValues: [],
    isComplete: true
  },
  levelWeights: {
    'IC1': 0.7,
    'IC2': 0.8,
    'IC3': 1.0,
    'IC4': 1.2,
    'IC5': 1.5,
    'IC6': 1.8,
    'IC7': 2.2,
    'M1': 1.6,
    'M2': 1.9,
    'M3': 2.3,
    'M4': 2.7
  },
  marketWeights: {
    Remote: 1.0,
    Hybrid: 1.1,
    Onsite: 1.2,
    hardMarketBonus: 0.1,
    hardMarketsList: ['San Francisco', 'New York', 'London', 'Singapore', 'Tokyo']
  },
  nicheWeights: {
    'Backend': 1.0,
    'Fullstack': 1.0,
    'Frontend': 1.1,
    'Security': 1.4,
    'Mobile': 1.3,
    'Data': 1.2,
    'Payments': 1.2,
    'ML': 1.3,
    'DevOps': 1.2,
    'SRE': 1.3
  },
  thresholds: {
    stalledReqDays: 14,
    lowConfidenceThreshold: 10,  // percentage
    minLoopsForHMWeight: 3,
    offerMultiplier: 0.6
  },
  pipelineBenchmarks: DEFAULT_PIPELINE_BENCHMARKS,
  recruiterGoals: [],
  columnMapping: {
    customAliases: {}
  },
  featureFlags: {
    onTrackPlanV1: true
  }
};
