/**
 * Oracle Explainability Types
 * Types for the Oracle flip card back side and what-if knobs
 */

import { CanonicalStage } from '../../../types';
import { DurationDistribution } from '../../../services/probabilisticEngine';
import type { EvidenceRef } from '../../../types/evidence';
import {
  OracleCapacityProfile,
  OracleCapacityPenaltyResult,
  OracleCapacityPenaltyResultV11,
  OracleGlobalDemand,
  OracleCapacityRecommendation,
} from '../../../types/capacityTypes';

/** Preset values for prior weight (m) knob */
export type PriorWeightPreset = 'low' | 'medium' | 'high';
export const PRIOR_WEIGHT_VALUES: Record<PriorWeightPreset, number> = {
  low: 2,
  medium: 5,
  high: 10,
};

/** Preset values for min_n threshold */
export type MinNPreset = 'relaxed' | 'standard' | 'strict';
export const MIN_N_VALUES: Record<MinNPreset, number> = {
  relaxed: 3,
  standard: 5,
  strict: 10,
};

/** Iterations range */
export const ITERATIONS_RANGE = {
  min: 1000,
  max: 10000,
  default: 1000,
  performanceWarningThreshold: 5000,
};

/** Knob settings for what-if analysis */
export interface OracleKnobSettings {
  priorWeight: PriorWeightPreset;
  minNThreshold: MinNPreset;
  iterations: number;
}

/** Default knob settings */
export const DEFAULT_KNOB_SETTINGS: OracleKnobSettings = {
  priorWeight: 'medium',
  minNThreshold: 'standard',
  iterations: 1000,
};

/** Stage rate information for display */
export interface StageRateInfo {
  stage: CanonicalStage;
  stageName: string;
  /** Raw observed rate (0-1), or null when this stage has no observation (n = 0). */
  observed: number | null;
  /** Prior rate used (0-1), or null when no prior was supplied. */
  prior: number | null;
  m: number; // Prior weight used
  /** Final rate the simulation used (0-1), or null when there is no rate at all. */
  shrunk: number | null;
  /** Sample size — the rate's own denominator (candidates who entered the stage). */
  n: number;
  /** The cohort candidates behind `n`; evidence for the observed rate. */
  candidateIds?: string[];
}

/** Stage duration info for display */
export interface StageDurationInfo {
  stage: CanonicalStage;
  stageName: string;
  model: 'empirical' | 'lognormal' | 'constant' | 'global';
  medianDays: number;
  n: number;
  distribution?: DurationDistribution;
  /** One ref per measured stay behind `n`: the candidate and when the stay began. */
  sampleRefs?: EvidenceRef[];
}

/** Pipeline count by stage */
export interface PipelineCountInfo {
  stage: CanonicalStage;
  stageName: string;
  count: number;
  /** The pipeline candidates `count` counted; evidence for the number. */
  candidateIds?: string[];
}

/** Confidence reason */
export interface ConfidenceReason {
  type: 'coverage' | 'shrinkage' | 'sample_size' | 'duration_model';
  message: string;
  impact: 'positive' | 'negative' | 'neutral';
}

/** Calibration data (if available) */
export interface CalibrationData {
  lastRunAt: Date | null;
  score: number | null; // 0-100
  bias: number | null; // Negative = predicts too early, Positive = too late
  isAvailable: boolean;
}

/** Capacity explain data for Oracle backside */
export interface CapacityExplainData {
  /** Whether capacity-aware mode is available */
  isAvailable: boolean;
  /** Inferred capacity profile */
  profile: OracleCapacityProfile | null;
  /** Penalty calculation result */
  penaltyResult: OracleCapacityPenaltyResult | null;
  /** Total queue delay added */
  totalQueueDelayDays: number;
  /** Date range used for inference */
  inferenceWindow: { start: Date; end: Date } | null;
  /** v1.1: Global demand context */
  globalDemand?: OracleGlobalDemand | null;
  /** v1.1: Prescriptive recommendations */
  recommendations?: OracleCapacityRecommendation[];
  /** v1.1: Extended penalty result with global demand diagnostics */
  penaltyResultV11?: OracleCapacityPenaltyResultV11 | null;
}

/** Full explainability data for Oracle backside */
export interface OracleExplainData {
  // Inputs used
  pipelineCounts: PipelineCountInfo[];
  stageRates: StageRateInfo[];
  stageDurations: StageDurationInfo[];
  iterations: number;
  seed: string;

  // Confidence
  confidenceLevel: 'HIGH' | 'MEDIUM' | 'LOW';
  confidenceReasons: ConfidenceReason[];

  // Calibration
  calibration: CalibrationData;

  // Capacity (optional)
  capacity?: CapacityExplainData;
}

/** Cache key components */
export interface OracleCacheKey {
  reqId: string;
  pipelineHash: string; // Hash of pipeline counts
  seed: string;
  knobSettings: OracleKnobSettings;
}

/**
 * Generate a deterministic cache key
 */
export function generateCacheKey(key: OracleCacheKey): string {
  const knobStr = `${key.knobSettings.priorWeight}-${key.knobSettings.minNThreshold}-${key.knobSettings.iterations}`;
  return `oracle-${key.reqId}-${key.pipelineHash}-${key.seed}-${knobStr}`;
}

/** Hash of pipeline counts: one implementation, shared with the per-req forecast pass. */
export { hashPipelineCounts } from '../../../services/reqForecastService';

/** Stage labels for display */
export const STAGE_LABELS: Record<string, string> = {
  [CanonicalStage.SCREEN]: 'Screen',
  [CanonicalStage.HM_SCREEN]: 'HM Interview',
  [CanonicalStage.ONSITE]: 'Onsite',
  [CanonicalStage.OFFER]: 'Offer',
  [CanonicalStage.HIRED]: 'Hired',
};
