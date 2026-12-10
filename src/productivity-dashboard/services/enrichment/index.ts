/**
 * Enrichment Pipeline
 *
 * Pure function, 6 sequential stages. Runs between CSV parse and analytics dispatch.
 * Each stage is standalone and can be re-run independently.
 *
 * Pipeline: CSV → parse → persist raw → runEnrichmentPipeline → persist derived → dispatch IMPORT_DATA
 */
import { Candidate, Event, Requisition, User } from '../../types';
import type {
  EnrichmentConfig,
  EnrichmentPipelineResult,
  EnrichmentStageResult,
  DataBoundaryMeta,
  ConfidenceSummary,
  SourceCategoryMapping,
} from '../../types/enrichmentTypes';
import { DEFAULT_ENRICHMENT_CONFIG } from '../../types/enrichmentTypes';
import { scanDataBoundaries } from './dataBoundaryScanner';
import { tagEntityStatuses } from './entityStatusTagger';
import { attributeRecruiters } from './recruiterAttribution';
import { classifyHires } from './hireClassifier';
import { normalizeSources } from './sourceNormalizer';
import { scoreConfidence } from './confidenceScorer';

// Re-export stage modules and selectors
export { scanDataBoundaries } from './dataBoundaryScanner';
export { tagEntityStatuses } from './entityStatusTagger';
export { classifyHires } from './hireClassifier';
export { normalizeSources } from './sourceNormalizer';
export { scoreConfidence } from './confidenceScorer';
export * from './selectors';

// ===== PIPELINE INPUT/OUTPUT =====

export interface EnrichmentInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config?: Partial<EnrichmentConfig>;
  customSourceMappings?: SourceCategoryMapping[];
  referenceDate?: Date;
}

export interface EnrichmentOutput {
  requisitions: Requisition[];
  candidates: Candidate[];
  users: User[];
  dataBoundary: DataBoundaryMeta;
  confidenceSummary: ConfidenceSummary;
  pipelineResult: EnrichmentPipelineResult;
  unmappedSources: string[];
}

// ===== PIPELINE =====

/**
 * Run the full enrichment pipeline.
 *
 * Stages execute sequentially — each stage's output feeds the next.
 * Pure function — does not mutate inputs.
 */
export function runEnrichmentPipeline(input: EnrichmentInput): EnrichmentOutput {
  const config = { ...DEFAULT_ENRICHMENT_CONFIG, ...input.config };
  const stages: EnrichmentStageResult[] = [];
  const enabled = new Set(config.enabledStages);

  let { requisitions, candidates, users } = input;
  const { events } = input;

  // Stage 2: Data Boundary Scanner
  let dataBoundary: DataBoundaryMeta;
  if (enabled.has('data-boundary-scanner')) {
    const start = performance.now();
    dataBoundary = scanDataBoundaries(requisitions, candidates, events);
    stages.push({
      stageId: 'data-boundary-scanner',
      durationMs: performance.now() - start,
      recordsProcessed: dataBoundary.totalRows,
      warnings: dataBoundary.likelyTruncated ? ['Data may be truncated near iCIMS export limit'] : [],
    });
  } else {
    dataBoundary = { overallMinDate: null, overallMaxDate: null, totalRows: 0, likelyTruncated: false, fieldBoundaries: [] };
  }

  // "Recent" is judged against the data's own clock, never later than now:
  // a historical CSV uploaded a quarter after it ends would otherwise tag
  // every recruiter inactive and empty the Overview table. Live ATS data
  // has a max date at or near now, so nothing changes for it.
  const now = new Date();
  const referenceDate = input.referenceDate
    ?? (dataBoundary.overallMaxDate && dataBoundary.overallMaxDate < now ? dataBoundary.overallMaxDate : now);

  // Stage 3: Entity Status Tagger
  if (enabled.has('entity-status-tagger')) {
    const start = performance.now();
    const result = tagEntityStatuses(requisitions, users, events, candidates, {
      inactiveRecruiterThresholdDays: config.inactiveRecruiterThresholdDays,
      staleReqThresholdDays: config.staleReqThresholdDays,
    }, referenceDate);
    requisitions = result.requisitions;
    users = result.users;
    stages.push({
      stageId: 'entity-status-tagger',
      durationMs: performance.now() - start,
      recordsProcessed: result.requisitions.length + result.users.length,
      warnings: [],
    });
  }

  // Stage 3b: Recruiter attribution (credit, else owner bounded by join date)
  if (enabled.has('recruiter-attribution')) {
    const start = performance.now();
    const result = attributeRecruiters(candidates, requisitions, users);
    candidates = result.candidates;
    stages.push({
      stageId: 'recruiter-attribution',
      durationMs: performance.now() - start,
      recordsProcessed: candidates.length,
      warnings: result.unattributedOutcomes > 0
        ? [`${result.unattributedOutcomes} outcomes predate the req owner joining the ATS and are unattributed`]
        : [],
    });
  }

  // Stage 4: Hire Classifier
  if (enabled.has('hire-classifier')) {
    const start = performance.now();
    const result = classifyHires(candidates, events);
    candidates = result.candidates;
    stages.push({
      stageId: 'hire-classifier',
      durationMs: performance.now() - start,
      recordsProcessed: result.diagnostics.totalCandidates,
      warnings: result.diagnostics.erroneousHireDateCount > 0
        ? [`${result.diagnostics.erroneousHireDateCount} candidates have erroneous hire dates`]
        : [],
    });
  }

  // Stage 5: Source Normalizer
  let unmappedSources: string[] = [];
  if (enabled.has('source-normalizer')) {
    const start = performance.now();
    const result = normalizeSources(candidates, input.customSourceMappings ?? config.sourceCategoryMappings);
    candidates = result.candidates;
    unmappedSources = result.unmappedSources;
    stages.push({
      stageId: 'source-normalizer',
      durationMs: performance.now() - start,
      recordsProcessed: candidates.length,
      warnings: unmappedSources.length > 0
        ? [`${unmappedSources.length} unmapped source values`]
        : [],
    });
  }

  // Stage 6: Confidence Scorer
  let confidenceSummary: ConfidenceSummary;
  if (enabled.has('confidence-scorer')) {
    const start = performance.now();
    confidenceSummary = scoreConfidence(dataBoundary);
    stages.push({
      stageId: 'confidence-scorer',
      durationMs: performance.now() - start,
      recordsProcessed: dataBoundary.fieldBoundaries.length,
      warnings: confidenceSummary.overallConfidence === 'low'
        ? ['Overall data confidence is LOW — some metrics may be unreliable']
        : [],
    });
  } else {
    confidenceSummary = { overallConfidence: 'high', metrics: [] };
  }

  const totalDurationMs = stages.reduce((sum, s) => sum + s.durationMs, 0);

  return {
    requisitions,
    candidates,
    users,
    dataBoundary,
    confidenceSummary,
    pipelineResult: { stages, totalDurationMs },
    unmappedSources,
  };
}
