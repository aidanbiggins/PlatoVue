import { transformRawData, type RawRowSet } from './rowTransform';
import { computeCoverageMetrics } from './coverageMetricsService';
import { generateRepairSuggestions } from './repairSuggestionsService';
import { runEnrichmentPipeline } from './enrichment';
import { generateSnapshotsFromLoadedData } from '../utils/sampleDataGenerator';
import type { Requisition, Candidate, Event, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { DataSnapshot, SnapshotEvent } from '../types/snapshotTypes';
import type { CoverageMetrics, RepairSuggestion } from '../types/resilientImportTypes';
import type { DataBoundaryMeta, ConfidenceSummary } from '../types/enrichmentTypes';

// ===== TYPES =====

export interface IngestInput {
  raw: RawRowSet;
  orgId: string;
  /** Demo orgs get synthesized snapshots so SLA tracking has something to read. */
  isDemo: boolean;
  /**
   * The org's config. Carried with the message so a config-dependent stage can
   * be added to the pipeline without changing the Worker protocol; no stage
   * reads it today.
   */
  config?: DashboardConfig;
}

export interface IngestResult {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  dataBoundary: DataBoundaryMeta;
  confidenceSummary: ConfidenceSummary;
  coverageMetrics: CoverageMetrics;
  repairSuggestions: RepairSuggestion[];
  snapshots?: DataSnapshot[];
  snapshotEvents?: SnapshotEvent[];
}

// ===== THE PIPELINE =====

/**
 * The whole ingest, synchronously. Runs in the Worker and, unchanged, on the
 * main thread whenever there is no Worker — so both paths produce the same
 * result by construction.
 */
export function ingestSync(input: IngestInput): IngestResult {
  const { raw, orgId, isDemo } = input;
  const data = transformRawData(raw.requisitions, raw.candidates, raw.events, raw.users);

  let snapshots: DataSnapshot[] | undefined;
  let snapshotEvents: SnapshotEvent[] | undefined;
  if (isDemo && data.candidates.length > 0) {
    const snapshotData = generateSnapshotsFromLoadedData(data.candidates, data.events, orgId);
    snapshots = snapshotData.snapshots;
    snapshotEvents = snapshotData.snapshotEvents;
  }

  const snapshotCount = snapshots?.length ?? 1;
  const coverageMetrics = computeCoverageMetrics(
    data.requisitions,
    data.candidates,
    data.events,
    data.users,
    snapshotCount
  );
  const repairSuggestions = generateRepairSuggestions(
    { unmappedColumns: [], unmappedStages: [], snapshotDate: new Date(), snapshotDateSource: 'import_date' },
    coverageMetrics
  );

  const enriched = runEnrichmentPipeline({
    requisitions: data.requisitions,
    candidates: data.candidates,
    events: data.events,
    users: data.users,
  });

  return {
    requisitions: enriched.requisitions,
    candidates: enriched.candidates,
    // Enrichment does not rewrite events; the transformed list is the one to keep.
    events: data.events,
    users: enriched.users,
    dataBoundary: enriched.dataBoundary,
    confidenceSummary: enriched.confidenceSummary,
    coverageMetrics,
    repairSuggestions,
    snapshots,
    snapshotEvents,
  };
}

// ===== DATE TRANSPORT =====
// Structured clone preserves Dates, but a Date is ~20x more expensive to clone
// than a number. The four big arrays cross as epoch ms; everything else
// (boundaries, coverage, snapshots) is small enough to cross as-is.

const REQ_DATE_FIELDS = ['opened_at', 'closed_at', 'target_start_date'] as const;
const CANDIDATE_DATE_FIELDS = [
  'applied_at', 'first_contacted_at', 'current_stage_entered_at', 'hired_at',
  'offer_extended_at', 'offer_accepted_at', 'offer_declined_at', 'rejected_at', 'withdrawn_at',
] as const;
const EVENT_DATE_FIELDS = ['event_at'] as const;
const USER_DATE_FIELDS = ['last_activity_at', 'ats_created_at'] as const;

function mapFields(rows: any[], fields: readonly string[], fn: (v: any) => any): void {
  for (const row of rows) {
    for (const field of fields) {
      if (field in row) row[field] = fn(row[field]);
    }
  }
}

const dateToEpoch = (v: any): any => (v instanceof Date ? v.getTime() : v);
const epochToDate = (v: any): any => (typeof v === 'number' ? new Date(v) : v);

/** Worker side: swap Dates for epoch ms before posting the result back. */
export function epochifyIngestResult(result: IngestResult): IngestResult {
  mapFields(result.requisitions, REQ_DATE_FIELDS, dateToEpoch);
  mapFields(result.candidates, CANDIDATE_DATE_FIELDS, dateToEpoch);
  mapFields(result.events, EVENT_DATE_FIELDS, dateToEpoch);
  mapFields(result.users, USER_DATE_FIELDS, dateToEpoch);
  return result;
}

/** Main-thread side: turn those epochs back into Dates, in place. */
export function rehydrateIngestResult(result: IngestResult): IngestResult {
  mapFields(result.requisitions, REQ_DATE_FIELDS, epochToDate);
  mapFields(result.candidates, CANDIDATE_DATE_FIELDS, epochToDate);
  mapFields(result.events, EVENT_DATE_FIELDS, epochToDate);
  mapFields(result.users, USER_DATE_FIELDS, epochToDate);
  return result;
}
