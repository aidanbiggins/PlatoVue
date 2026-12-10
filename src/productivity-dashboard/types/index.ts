// Types index - export all types from a single entry point

import { Requisition, Candidate, Event, User } from './entities';
import { DashboardConfig } from './config';
import { MetricFilters, OverviewMetrics, RecruiterSummary, HiringManagerFriction, QualityMetrics, WeeklyTrend } from './metrics';
import { LoadingState } from './loadingTypes';
import { DataSnapshot, SnapshotEvent } from './snapshotTypes';
import { CoverageMetrics, RepairSuggestion } from './resilientImportTypes';
import { DataBoundaryMeta, ConfidenceSummary } from './enrichmentTypes';

export * from './entities';
export * from './metrics';
export * from './config';
export * from './hmTypes';
export * from './velocityTypes';
export * from './forecastingTypes';
export * from './loadingTypes';
export * from './pipelineTypes';
export * from './dataHygieneTypes';
export * from './canonicalTypes';
export * from './explainTypes';
export * from './actionTypes';
export * from './preMortemTypes';
export * from './aiTypes';
export * from './askTypes';
export * from './snapshotTypes';
export * from './resilientImportTypes';
export * from './enrichmentTypes';

// ===== DATA STORE STATE =====

export interface DataHealth {
  candidatesMissingFirstContact: { count: number; percentage: number };
  eventsMissingActor: { count: number; percentage: number };
  reqsMissingLevel: { count: number; percentage: number };
  reqsMissingJobFamily: { count: number; percentage: number };
  unmappedStagesCount: number;
  overallHealthScore: number;  // 0-100
  lowConfidenceMetrics: string[];
}

export interface DataStore {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  dataHealth: DataHealth;
  lastImportAt: Date | null;
  importSource: 'csv' | 'api' | 'demo' | null;
  /**
   * `${syncMark}|${configFingerprint}|${buildId}` for rows loaded from the
   * org's database (see services/dataVersion.ts). Null for CSV and demo
   * imports, which have no server mark to refresh from.
   */
  dataVersion: string | null;
  // Snapshot data for SLA tracking (optional, generated from demo or snapshots feature)
  snapshots?: DataSnapshot[];
  snapshotEvents?: SnapshotEvent[];
  // Resilient import: coverage metrics and suggestions
  coverageMetrics?: CoverageMetrics;
  repairSuggestions?: RepairSuggestion[];
}

/** Worker-computed data for Command Center (off main thread) */
export interface CCWorkerData {
  reqHealth: any[];
  pendingActions: import('../types/hmTypes').HMPendingAction[];
  hmRollups: any[];
  hmMetricsMap: Record<string, import('./workloadTypes').HMWorkloadMetrics>;
  workloadAnalysis: any;
  /** Hiring runway measurements over the full dataset; absent on payloads cached before it existed. */
  hiringRunway?: import('../services/hiringRunwayService').RunwayMeasurements;
  /** The runway replayed on past Mondays against the hires that landed; absent on payloads cached before it existed. */
  runwayTrackRecord?: import('../services/runwayTrackRecord').RunwayTrackRecord;
  /** Who is waiting past pace at each step; absent on payloads cached before it existed. */
  pace?: import('../services/paceService').PaceReport;
  /**
   * The hiring runway for the Command Center's filtered view (a dimension or
   * recruiter filter narrows the reqs), under the filters' scope key
   * (commandCenterScopeKey). Absent with no such filter.
   */
  hiringRunwayScoped?: { scopeKey: string; measurements: import('../services/hiringRunwayService').RunwayMeasurements };
  /** Interviewer load report for the current master filters; absent on payloads cached before it existed. */
  interviewerLoad?: import('../services/interviewerLoadService').InterviewerLoadReport;
  /** Recruiter productivity report for the current master filters; absent on payloads cached before it existed. */
  recruiterProductivity?: import('./recruiterProductivityTypes').RecruiterProductivityReport;
  /**
   * The HM interviews held, digested from the run's classification and cut to
   * the candidates' current stages (hmInterviewDigestForCandidates): the
   * Hiring Managers tab's fact tables read it instead of classifying the
   * store on the main thread. Absent when the digest failed.
   */
  hmInterviews?: import('./hmTypes').HMInterviewDigest;
  /** The rows `hmInterviews` covers (interviewRowsKey at the run's start), stamped on the main thread. */
  hmInterviewsKey?: string;
  /**
   * The first clock (epoch ms) at which the held rule could read the digest's
   * rows differently (classifyInterviewSittings' heldUntil): a booking whose
   * slot ends later is not held yet. Null: no later clock changes it. A tab
   * reading the digest at or after this clock (a snapshot painted the next
   * day) classifies for itself instead.
   */
  hmInterviewsUntil?: number | null;
}

/**
 * Where the numbers on screen stand relative to the server.
 * - `cold`     — they came straight from a load or an import; nothing to say.
 * - `snapshot` — painted from the last visit, server not asked yet.
 * - `checking` — asking the server now.
 * - `fresh`    — asked, nothing had changed.
 * - `updated`  — asked, something had changed, and the new numbers are in.
 * - `error`    — the check itself failed; the numbers are last known good.
 */
export type FreshnessState = 'cold' | 'snapshot' | 'checking' | 'fresh' | 'updated' | 'error';

export interface Freshness {
  state: FreshnessState;
  /** When the last server check finished. Null until one has. */
  checkedAt: Date | null;
}

export interface DashboardState {
  dataStore: DataStore;
  filters: MetricFilters;
  /**
   * What this member may see (migration 121): pages, locked filters, offer
   * pay. 'pending' until read (the app shows no page yet); null is full
   * access, which every admin has.
   */
  memberAccess?: import('../services/memberAccessService').MemberAccessState;
  overview: OverviewMetrics | null;
  selectedRecruiterId: string | null;
  recruiterDetail: RecruiterSummary | null;
  hmFriction: HiringManagerFriction[];
  qualityMetrics: QualityMetrics | null;
  weeklyTrends: WeeklyTrend[];
  /**
   * The clock `weeklyTrends` was worked out with. The held interview series
   * read it (a booked slot counts only once it has started), so the week
   * drawer re-derives a week at this clock, never at the click.
   */
  weeklyTrendsAsOf: Date | null;
  isLoading: boolean;
  loadingState: LoadingState;
  loadingStatus: string | null;
  /** Structured progress of a first load, for the loading screen. Null when not loading. */
  loadingProgress: LoadingProgress | null;
  error: string | null;
  ccWorkerData: CCWorkerData | null;
  /**
   * The Productivity report worked out on the main thread, when there is no
   * metrics Worker (development) or it fell back. Read it through
   * productivityReportOf, which prefers the Worker's.
   */
  productivityReport?: import('./recruiterProductivityTypes').RecruiterProductivityReport | null;
  /** True when the Worker has either sent cc-data or definitively completed/failed.
   *  Gates main-thread CC fallback in production — prevents early computation
   *  while the Worker is still running. */
  workerCCDone: boolean;
  /** True while iCIMS event synthesis is running in a background Web Worker.
   *  Suppresses the auto-trigger event generation effect to prevent races. */
  pendingIcimsSynthesis: boolean;
  /** Where the numbers on screen stand relative to the server. */
  freshness: Freshness;
  /**
   * The next metrics run must not show skeletons: the numbers on screen are
   * real, they are just about to be replaced. Consumed by the metrics effect.
   */
  silentRecompute: boolean;
  /** A silent recompute is running. Background work: never a skeleton, never the app-wide bar. */
  refreshing: boolean;
  /**
   * Which dataset the rows are. An import, a snapshot paint or a reset (an org
   * switch, cleared data) starts a new one; a background refresh
   * (REPLACE_DATA) does not, its rows being newer rows of the same dataset.
   * The on-demand reports keep what they show across a refresh only within
   * one dataset (hooks/keptReport.ts).
   */
  datasetEpoch: number;
  /**
   * The metricsVersion whose results were painted from a snapshot. While it
   * matches the current version the metrics effect has nothing to compute.
   */
  hydratedMetricsVersion: string | null;
  // Enrichment pipeline outputs
  dataBoundary?: DataBoundaryMeta;
  confidenceSummary?: ConfidenceSummary;
}

// ===== PERMISSIONS =====

export enum DashboardRole {
  Admin = 'Admin',
  Leader = 'Leader',
  Recruiter = 'Recruiter',
  Analyst = 'Analyst'
}

export interface DashboardPermissions {
  role: DashboardRole;
  userId: string;
  canViewAllRecruiters: boolean;
  canViewPeerBenchmark: boolean;
  canExportRawData: boolean;
  canEditConfig: boolean;
  teamIds: string[];  // for Leaders
}

/** One table's progress during a first load. */
export interface LoadingTableProgress {
  /** Rows received so far (exact when `done`). */
  rows: number;
  /** The database planner's size estimate, when it gave one. */
  estimate: number | null;
  done: boolean;
}

/** What a first load is doing, with real counts, for the loading screen. */
export interface LoadingProgress {
  phase: 'connecting' | 'cache' | 'delta' | 'fetching' | 'processing';
  /** ms since epoch when the load began. */
  startedAt: number;
  tables: Record<string, LoadingTableProgress>;
  /** The rows counted came from this browser's saved copy, not the network. */
  fromSaved?: boolean;
}
