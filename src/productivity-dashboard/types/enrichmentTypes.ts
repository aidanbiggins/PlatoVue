// Enrichment pipeline types — derived fields computed between parse and analytics
import type { ConfidenceLevel } from './resilientImportTypes';

// ===== PIPELINE ORCHESTRATION =====

export type EnrichmentStageId =
  | 'schema-detector'
  | 'data-boundary-scanner'
  | 'entity-status-tagger'
  | 'recruiter-attribution'
  | 'hire-classifier'
  | 'source-normalizer'
  | 'confidence-scorer';

export interface EnrichmentStageResult {
  stageId: EnrichmentStageId;
  durationMs: number;
  recordsProcessed: number;
  warnings: string[];
}

export interface EnrichmentPipelineResult {
  stages: EnrichmentStageResult[];
  totalDurationMs: number;
}

// ===== STAGE 2: DATA BOUNDARY SCANNER =====

export interface FieldBoundary {
  field: string;
  minDate: Date | null;
  maxDate: Date | null;
  completenessPercent: number;
  nullCount: number;
  totalCount: number;
}

export interface DataBoundaryMeta {
  overallMinDate: Date | null;
  overallMaxDate: Date | null;
  totalRows: number;
  likelyTruncated: boolean;
  fieldBoundaries: FieldBoundary[];
}

// ===== STAGE 3: ENTITY STATUS TAGGER =====

// 'active' | 'inactive' are inferred from activity by the entity status tagger.
// 'disabled' | 'placeholder' come from the ATS (Greenhouse users.disabled, and
// the synthetic "Unassigned" rows) and are authoritative: the tagger never
// promotes them back to 'active'.
export type RecruiterStatus = 'active' | 'inactive' | 'disabled' | 'placeholder';

export type ReqInferredStatus =
  | 'open'
  | 'closed_filled'
  | 'closed_unfilled'
  | 'stale'
  | 'hold';

// ===== STAGE 4: HIRE CLASSIFIER =====

export type HireType =
  | 'recruited'
  | 'acquisition'
  | 'internal_transfer'
  | 'conversion'
  | 'unknown';

// ===== STAGE 5: SOURCE NORMALIZER =====

export type NormalizedSourceCategory =
  | 'Sourced'
  | 'Applied (Job Board)'
  | 'Applied (Career Site)'
  | 'Referral'
  | 'Internal'
  | 'Agency'
  | 'University'
  | 'Unknown';

// ===== STAGE 6: CONFIDENCE SCORER =====

// Re-export ConfidenceLevel from resilientImportTypes to avoid duplicate
export type { ConfidenceLevel } from './resilientImportTypes';

export interface MetricConfidence {
  metricId: string;
  confidence: ConfidenceLevel;
  reasons: string[];
  completenessPercent: number;
}

export interface ConfidenceSummary {
  overallConfidence: ConfidenceLevel;
  metrics: MetricConfidence[];
}

// ===== CONFIG =====

export interface SourceCategoryMapping {
  rawSource: string;
  category: NormalizedSourceCategory;
}

export interface SourceMappingConfig {
  customMappings: SourceCategoryMapping[];
  unmappedSources: string[];
}

export interface EnrichmentConfig {
  inactiveRecruiterThresholdDays: number;   // default 90
  staleReqThresholdDays: number;            // default 120
  sourceCategoryMappings: SourceCategoryMapping[];
  enabledStages: EnrichmentStageId[];
}

export const DEFAULT_ENRICHMENT_CONFIG: EnrichmentConfig = {
  inactiveRecruiterThresholdDays: 90,
  staleReqThresholdDays: 120,
  sourceCategoryMappings: [],
  enabledStages: [
    'schema-detector',
    'data-boundary-scanner',
    'entity-status-tagger',
    'recruiter-attribution',
    'hire-classifier',
    'source-normalizer',
    'confidence-scorer',
  ],
};
