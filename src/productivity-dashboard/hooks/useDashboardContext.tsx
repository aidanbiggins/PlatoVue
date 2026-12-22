// Dashboard Context and State Management
// Provider composes domain-specific hooks extracted into separate files.

import { applySourceFilter } from '../services/sourceFilter';
import { FULL_ACCESS, applyFilterLock, fetchMyAccess, followsHiringManagerTeam, lockedKeys, readAccess, resolveTeamLock, stripOfferPay, type MemberAccessState } from '../services/memberAccessService';
import { loadOrgStructure } from '../services/orgStructureService';
import { reviewQueueIds, withoutReviewQueues } from '../services/requisitionPurpose';
import { withoutRemovedApplications } from '../services/removedInAts';
import { withoutUndoneOffers } from '../services/undoneOffers';
import { bookedKitsOf, finalInterviewsRecorded, interviewStagesRecorded, type InterviewStagesRecorded } from '../services/interviewCalendarService';
import { getSourceCreditId } from '../services/enrichment/selectors';
import type { ProductivityRunInputs } from '../services/recruiterProductivityService';
import type { LoadingProgress } from '../types';
import React, { useReducer, useCallback, useEffect, useRef, useMemo, useState, ReactNode } from 'react';
import { endOfDay, subDays } from 'date-fns';
import { coversToday, endsToday, rollDateRange } from '../utils/rollingDateRange';
import { markRolled, sameFilterValues } from '../utils/filterValues';
import { filtersFingerprint } from '../services/dataVersion';
import {
  DashboardState,
  MetricFilters,
  OverviewMetrics,
  RecruiterSummary,
  HiringManagerFriction,
  QualityMetrics,
  WeeklyTrend,
  Requisition,
  Candidate,
  Event,
  User,
  DataHealth,
  LoadingState,
  BackgroundOperation,
  OperationPhase,
  Freshness,
  createInitialLoadingState,
  calculateOverallProgress,
} from '../types';
import { DEFAULT_CONFIG, DashboardConfig, ColumnMappingConfig, StatusMappingConfig } from '../types/config';
import { saveOrgConfig } from '../services/configService';
import { dataWindowStart } from '../services/dataWindowService';
import { reapplyStatusMappings } from '../services/statusNormalization';
import { ClearProgress, ImportProgress } from '../services/dbService';
import { classifyHires } from '../services/enrichment/hireClassifier';
import { EventGenerationProgress } from '../services';
import { DataSnapshot, SnapshotEvent } from '../types/snapshotTypes';
import { CoverageMetrics, RepairSuggestion, ImportSummary } from '../types/resilientImportTypes';
import { useAuth } from '../../contexts/AuthContext';
import { DashboardContext } from './dashboardContextObject';

// Domain hooks
import { useLoadingOperations } from './useLoadingOperations';
import { useMetricsCalculation } from './useMetricsCalculation';
import { useDataLifecycle, type RefreshReason } from './useDataLifecycle';
import type { CsvImportOptions } from './useDataLifecycle';
import { measureDataCapabilities, type DataCapabilities } from '../services/dataCapabilities';
import { useEventGeneration } from './useEventGeneration';
import { useIcimsEventSynthesis } from './useIcimsEventSynthesis';

// ===== SNAPSHOT PAYLOADS =====

/**
 * A complete, enriched row set — what `IMPORT_DATA` carries, minus the
 * import-only bookkeeping. Shared by the two actions that paint rows without
 * a fresh import: the startup snapshot and the background refresh.
 */
export interface DatasetPayload {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  dataVersion: string;
  isDemo?: boolean;
  snapshots?: DataSnapshot[];
  snapshotEvents?: SnapshotEvent[];
  coverageMetrics?: CoverageMetrics;
  repairSuggestions?: RepairSuggestion[];
  dataBoundary?: import('../types/enrichmentTypes').DataBoundaryMeta;
  confidenceSummary?: import('../types/enrichmentTypes').ConfidenceSummary;
}

/** Last visit's numbers, restored alongside last visit's rows. */
export interface HydratedMetrics {
  metricsVersion: string;
  overview: OverviewMetrics | null;
  hmFriction: HiringManagerFriction[];
  qualityMetrics: QualityMetrics | null;
  weeklyTrends: WeeklyTrend[];
  weeklyTrendsAsOf: Date | null;
  ccWorkerData: import('../types').CCWorkerData | null;
}

// ===== ACTION TYPES =====

export type DashboardAction =
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'IMPORT_DATA'; payload: { requisitions: Requisition[]; candidates: Candidate[]; events: Event[]; users: User[]; isDemo?: boolean; snapshots?: DataSnapshot[]; snapshotEvents?: SnapshotEvent[]; coverageMetrics?: CoverageMetrics; repairSuggestions?: RepairSuggestion[]; pendingIcimsSynthesis?: boolean; dataBoundary?: import('../types/enrichmentTypes').DataBoundaryMeta; confidenceSummary?: import('../types/enrichmentTypes').ConfidenceSummary; dataVersion?: string | null } }
  | { type: 'HYDRATE_SNAPSHOT'; payload: { dataset: DatasetPayload; metrics: HydratedMetrics | null } }
  | { type: 'REPLACE_DATA'; payload: { dataset: DatasetPayload } }
  | { type: 'SET_FRESHNESS'; payload: Freshness }
  | { type: 'SET_SILENT_RECOMPUTE'; payload: boolean }
  | { type: 'SET_REFRESHING'; payload: boolean }
  | { type: 'ADD_EVENTS'; payload: Event[] }
  | { type: 'SET_COVERAGE_METRICS'; payload: { coverageMetrics: CoverageMetrics; repairSuggestions: RepairSuggestion[] } }
  | { type: 'SET_CONFIG'; payload: DashboardConfig }
  /** `rolled`: the day's roll moved the range (rollActions), not a pick. */
  | { type: 'SET_FILTERS'; payload: Partial<MetricFilters>; rolled?: boolean }
  | { type: 'SET_MEMBER_ACCESS'; payload: MemberAccessState }
  | { type: 'SET_OVERVIEW'; payload: OverviewMetrics }
  | { type: 'SELECT_RECRUITER'; payload: string | null }
  | { type: 'SET_RECRUITER_DETAIL'; payload: RecruiterSummary | null }
  | { type: 'SET_HM_FRICTION'; payload: HiringManagerFriction[] }
  | { type: 'SET_QUALITY_METRICS'; payload: QualityMetrics }
  /** `asOf`: the clock the trends were worked out with (the held series read it). */
  | { type: 'SET_WEEKLY_TRENDS'; payload: WeeklyTrend[]; asOf?: Date | null }
  | { type: 'SET_DATA_HEALTH'; payload: DataHealth }
  | { type: 'RESET' }
  // Loading state actions
  | { type: 'START_OPERATION'; payload: { id: string; phase: OperationPhase; label: string; total: number } }
  | { type: 'UPDATE_OPERATION'; payload: { id: string; current: number; total?: number } }
  | { type: 'COMPLETE_OPERATION'; payload: { id: string } }
  | { type: 'FAIL_OPERATION'; payload: { id: string; error: string } }
  | { type: 'CLEAR_OPERATIONS' }
  | { type: 'SET_DATA_READY'; payload: Partial<LoadingState> }
  | { type: 'SET_LOADING_STATUS'; payload: string | null }
  | { type: 'SET_LOADING_PROGRESS'; payload: LoadingProgress | null }
  | { type: 'SET_CC_WORKER_DATA'; payload: import('../types').CCWorkerData }
  | { type: 'SET_PRODUCTIVITY_REPORT'; payload: import('../types/recruiterProductivityTypes').RecruiterProductivityReport | null }
  /** The report re-worked for new Juicebox people, put where productivityReportOf reads it. */
  | { type: 'REPLACE_PRODUCTIVITY_REPORT'; payload: import('../types/recruiterProductivityTypes').RecruiterProductivityReport }
  | { type: 'SET_CC_WORKER_DONE' }
  /** A run fell back to the main thread: no Worker digest is coming for these rows, so drop the old one. */
  | { type: 'DROP_CC_HM_INTERVIEWS' }
  | { type: 'REAPPLY_STATUS_MAPPINGS'; payload: StatusMappingConfig }
  | { type: 'UPDATE_CANDIDATE_STAGES'; payload: { updates: Array<{ candidate_id: string; current_stage: string; current_stage_entered_at: string }> } };

// ===== INITIAL STATE =====

const defaultFilters: MetricFilters = {
  dateRange: {
    startDate: subDays(new Date(), 90),
    // End of today, so a hire accepted later today is inside the window.
    endDate: endOfDay(new Date())
  },
  useWeighted: false,
  normalizeByLoad: false
};

// Exported for integration tests (codexP1Regression.test.ts)
export const initialDashboardState: DashboardState = {
  dataStore: {
    requisitions: [],
    candidates: [],
    events: [],
    users: [],
    config: DEFAULT_CONFIG,
    dataHealth: {
      candidatesMissingFirstContact: { count: 0, percentage: 0 },
      eventsMissingActor: { count: 0, percentage: 0 },
      reqsMissingLevel: { count: 0, percentage: 0 },
      reqsMissingJobFamily: { count: 0, percentage: 0 },
      unmappedStagesCount: 0,
      overallHealthScore: 100,
      lowConfidenceMetrics: []
    },
    lastImportAt: null,
    importSource: null,
    dataVersion: null
  },
  filters: defaultFilters,
  // Read by the provider before any page draws (member access).
  memberAccess: 'pending',
  overview: null,
  selectedRecruiterId: null,
  recruiterDetail: null,
  hmFriction: [],
  qualityMetrics: null,
  weeklyTrends: [],
  weeklyTrendsAsOf: null,
  isLoading: false,
  loadingState: createInitialLoadingState(),
  loadingStatus: null,
  loadingProgress: null,
  error: null,
  ccWorkerData: null,
  workerCCDone: false,
  pendingIcimsSynthesis: false,
  freshness: { state: 'cold', checkedAt: null },
  silentRecompute: false,
  refreshing: false,
  datasetEpoch: 0,
  hydratedMetricsVersion: null,
};

// ===== REDUCER =====

/**
 * The master date range never starts before the admin data window. Rows from
 * before it were never loaded, so a range reaching back there would read the
 * missing days as days when nothing happened. A range that starts earlier
 * starts at the window instead; one that ended before the window becomes the
 * window up to the end of today. Applied wherever the range or the window
 * changes (a preset, a custom date, a shared link, a roll, a config that
 * arrives after the link), so no caller clamps on its own. CSV and demo data
 * set no window and are left alone.
 */
function withinDataWindow(state: DashboardState): DashboardState {
  const range = state.filters.dateRange;
  const now = new Date();
  const start = dataWindowStart(state.dataStore.config.dataWindowDays, now);
  if (!start || !range || range.startDate.getTime() >= start.getTime()) return state;
  const endDate = range.endDate.getTime() < start.getTime() ? endOfDay(now) : range.endDate;
  return { ...state, filters: { ...state.filters, dateRange: { startDate: start, endDate } } };
}

/**
 * Rows loaded under a newer cutoff (a background reconcile, a reload, a
 * snapshot) can move the window past a fixed range: the range is held to the
 * window again whenever rows arrive, not only when the range or config
 * changes.
 */
const ROWS_ARRIVE = new Set<DashboardAction['type']>(['IMPORT_DATA', 'REPLACE_DATA', 'HYDRATE_SNAPSHOT']);

/**
 * What an open tab dispatches when its rolling range has fallen behind today:
 * the same window moved to end today, as a silent recompute, so the numbers
 * on screen stay up while the new ones are counted, as for a sync. Silent
 * only when the days move: the metrics pass skips an unchanged run, which
 * would leave the flag on for the user's next real change. Exported for tests.
 */
export function rollActions(range: MetricFilters['dateRange'], now: Date = new Date()): DashboardAction[] {
  if (coversToday(range, now)) return [];
  const rolled = rollDateRange(range, now);
  const moved = filtersFingerprint({ dateRange: rolled } as MetricFilters) !== filtersFingerprint({ dateRange: range } as MetricFilters);
  return [
    ...(moved ? [{ type: 'SET_SILENT_RECOMPUTE', payload: true } as const] : []),
    { type: 'SET_FILTERS', payload: { dateRange: rolled }, rolled: true },
  ];
}

// Exported for integration tests (codexP1Regression.test.ts)
export function dashboardReducer(state: DashboardState, action: DashboardAction): DashboardState {
  const reduced = reduceDashboard(state, action);
  const next = ROWS_ARRIVE.has(action.type) && reduced !== state ? withinDataWindow(reduced) : reduced;
  // Filters that hold the same values stay the same object: re-applied
  // access or locks, an unchanged clamp or an empty update is no new
  // question, and screens that key on the filters keep their numbers up.
  if (next.filters !== state.filters && sameFilterValues(next.filters, state.filters)) return { ...next, filters: state.filters };
  // The range the roll made (after the clamp) is recorded as rolled from the
  // one before, so a report on screen can stay up through it; a range picked
  // by hand never is.
  if (action.type === 'SET_FILTERS' && action.rolled && next.filters.dateRange && state.filters.dateRange) {
    markRolled(next.filters.dateRange, state.filters.dateRange);
  }
  return next;
}

function reduceDashboard(state: DashboardState, action: DashboardAction): DashboardState {
  switch (action.type) {
    case 'SET_LOADING':
      return { ...state, isLoading: action.payload, loadingStatus: action.payload ? state.loadingStatus : null, loadingProgress: action.payload ? state.loadingProgress : null };

    case 'SET_ERROR':
      // A real error ends loading; clearing the error (payload null) must
      // not, or "Try again" flips isLoading off right after turning it on and
      // the first-run screen appears mid-fetch.
      return action.payload === null
        ? { ...state, error: null }
        : { ...state, error: action.payload, isLoading: false };

    case 'IMPORT_DATA': {
      // Candidates arrive pre-enriched from useDataLifecycle (enrichment pipeline).
      // No need to stamp is_recruited_hire here — it's already set.
      return {
        ...state,
        ccWorkerData: null, // Reset — Worker will recompute
        productivityReport: null,
        workerCCDone: false, // Reset — new computation starting
        pendingIcimsSynthesis: action.payload.pendingIcimsSynthesis ?? false,
        dataBoundary: action.payload.dataBoundary,
        confidenceSummary: action.payload.confidenceSummary,
        // These rows came from a fetch or an import, not from a snapshot:
        // there is nothing to say about freshness and nothing to skip.
        freshness: { state: 'cold', checkedAt: null },
        silentRecompute: false,
        datasetEpoch: state.datasetEpoch + 1,
        hydratedMetricsVersion: null,
        dataStore: {
          ...state.dataStore,
          requisitions: action.payload.requisitions,
          candidates: action.payload.candidates,
          events: action.payload.events,
          users: action.payload.users,
          lastImportAt: new Date(),
          importSource: action.payload.isDemo ? 'demo' : 'csv',
          dataVersion: action.payload.dataVersion ?? null,
          // Include snapshot data if provided (for SLA tracking in demo mode)
          snapshots: action.payload.snapshots,
          snapshotEvents: action.payload.snapshotEvents,
          // Include coverage metrics and repair suggestions
          coverageMetrics: action.payload.coverageMetrics,
          repairSuggestions: action.payload.repairSuggestions,
        },
        // Set loading state flags for base data
        loadingState: {
          ...state.loadingState,
          hasBaseData: action.payload.requisitions.length > 0 || action.payload.candidates.length > 0,
          hasEvents: action.payload.events.length > 0,
          // Reset metric flags since we'll need to recalculate
          hasOverviewMetrics: false,
          hasRecruiterMetrics: false,
          hasHMMetrics: false,
          hasQualityMetrics: false,
          hasTrendMetrics: false,
          isFullyReady: false,
          overallProgress: 0
        }
      };
    }

    case 'HYDRATE_SNAPSHOT': {
      // Last visit's rows, and — when the filters and config still match —
      // last visit's numbers. Nothing is in flight, so nothing skeletons:
      // this is real data, and the server check that follows is silent.
      const { dataset, metrics } = action.payload;
      const base = {
        ...state,
        pendingIcimsSynthesis: false,
        dataBoundary: dataset.dataBoundary,
        confidenceSummary: dataset.confidenceSummary,
        freshness: { state: 'snapshot' as const, checkedAt: null },
        silentRecompute: false,
        datasetEpoch: state.datasetEpoch + 1,
        isLoading: false,
        loadingStatus: null,
        loadingProgress: null,
        dataStore: {
          ...state.dataStore,
          requisitions: dataset.requisitions,
          candidates: dataset.candidates,
          events: dataset.events,
          users: dataset.users,
          lastImportAt: new Date(),
          importSource: dataset.isDemo ? ('demo' as const) : ('csv' as const),
          dataVersion: dataset.dataVersion,
          snapshots: dataset.snapshots,
          snapshotEvents: dataset.snapshotEvents,
          coverageMetrics: dataset.coverageMetrics,
          repairSuggestions: dataset.repairSuggestions,
        },
      };
      const hasRows = dataset.requisitions.length > 0 || dataset.candidates.length > 0;
      if (!metrics) {
        // Rows only: the metrics pass has to run, so the screens skeleton
        // exactly as they do after a normal load.
        return {
          ...base,
          hydratedMetricsVersion: null,
          ccWorkerData: null,
          productivityReport: null,
          workerCCDone: false,
          loadingState: {
            ...state.loadingState,
            hasBaseData: hasRows,
            hasEvents: dataset.events.length > 0,
            hasOverviewMetrics: false,
            hasRecruiterMetrics: false,
            hasHMMetrics: false,
            hasQualityMetrics: false,
            hasTrendMetrics: false,
            isFullyReady: false,
            overallProgress: 0,
          },
        };
      }
      return {
        ...base,
        hydratedMetricsVersion: metrics.metricsVersion,
        overview: metrics.overview,
        hmFriction: metrics.hmFriction,
        qualityMetrics: metrics.qualityMetrics,
        weeklyTrends: metrics.weeklyTrends,
        weeklyTrendsAsOf: metrics.weeklyTrendsAsOf,
        ccWorkerData: metrics.ccWorkerData,
        workerCCDone: true,
        loadingState: {
          ...state.loadingState,
          hasBaseData: hasRows,
          hasEvents: dataset.events.length > 0,
          hasOverviewMetrics: true,
          hasRecruiterMetrics: true,
          hasHMMetrics: true,
          hasQualityMetrics: true,
          hasTrendMetrics: true,
          isFullyReady: true,
          overallProgress: 100,
        },
      };
    }

    case 'REPLACE_DATA': {
      // Newer rows behind numbers the user is already reading. Everything the
      // metrics pass produced stays on screen (including `workerCCDone`, so
      // no screen flips to a skeleton) until the silent recompute replaces it.
      const { dataset } = action.payload;
      return {
        ...state,
        dataBoundary: dataset.dataBoundary,
        confidenceSummary: dataset.confidenceSummary,
        silentRecompute: true,
        hydratedMetricsVersion: null,
        dataStore: {
          ...state.dataStore,
          requisitions: dataset.requisitions,
          candidates: dataset.candidates,
          events: dataset.events,
          users: dataset.users,
          lastImportAt: new Date(),
          importSource: dataset.isDemo ? 'demo' : 'csv',
          dataVersion: dataset.dataVersion,
          snapshots: dataset.snapshots,
          snapshotEvents: dataset.snapshotEvents,
          coverageMetrics: dataset.coverageMetrics,
          repairSuggestions: dataset.repairSuggestions,
        },
      };
    }

    case 'SET_FRESHNESS':
      return { ...state, freshness: action.payload };

    // Both are idempotent: every metrics run states what it is, and a run
    // that changes nothing must not cost a render of the whole provider.
    case 'SET_SILENT_RECOMPUTE':
      return state.silentRecompute === action.payload
        ? state
        : { ...state, silentRecompute: action.payload };

    case 'SET_REFRESHING':
      return state.refreshing === action.payload
        ? state
        : { ...state, refreshing: action.payload };

    case 'SET_COVERAGE_METRICS':
      return {
        ...state,
        dataStore: {
          ...state.dataStore,
          coverageMetrics: action.payload.coverageMetrics,
          repairSuggestions: action.payload.repairSuggestions,
        },
      };

    case 'ADD_EVENTS': {
      // Skip state update if no events to add — prevents cascading metrics recalculation
      if (action.payload.length === 0) return state;
      const mergedEvents = [...state.dataStore.events, ...action.payload];
      // Re-run hire classifier (Stage 4) with new events to update is_recruited_hire
      const { candidates: reclassified } = classifyHires(state.dataStore.candidates, mergedEvents);
      return {
        ...state,
        dataStore: {
          ...state.dataStore,
          candidates: reclassified,
          events: mergedEvents,
          lastImportAt: new Date() // Trigger metrics recalculation
        }
      };
    }

    case 'SET_CONFIG':
      return withinDataWindow({
        ...state,
        dataStore: {
          ...state.dataStore,
          config: action.payload
        }
      });

    case 'REAPPLY_STATUS_MAPPINGS':
      return {
        ...state,
        dataStore: {
          ...state.dataStore,
          requisitions: reapplyStatusMappings(state.dataStore.requisitions, action.payload),
        }
      };

    case 'SET_FILTERS':
      // A filter an admin locked for this member stays what they locked it to.
      return withinDataWindow({
        ...state,
        filters: applyFilterLock({ ...state.filters, ...action.payload }, readAccess(state.memberAccess)?.lockedFilters)
      });

    case 'SET_MEMBER_ACCESS': {
      // A dimension the previous access locked and this one does not is
      // freed, so one organization's lock never stays on as a plain filter.
      const freed: Partial<MetricFilters> = {};
      const next = readAccess(action.payload);
      for (const k of lockedKeys(readAccess(state.memberAccess)?.lockedFilters)) {
        if (!lockedKeys(next?.lockedFilters).includes(k)) freed[k] = undefined;
      }
      return withinDataWindow({
        ...state,
        memberAccess: action.payload,
        filters: applyFilterLock({ ...state.filters, ...freed }, next?.lockedFilters),
      });
    }

    case 'SET_OVERVIEW':
      return { ...state, overview: action.payload };

    case 'SELECT_RECRUITER':
      return { ...state, selectedRecruiterId: action.payload };

    case 'SET_RECRUITER_DETAIL':
      return { ...state, recruiterDetail: action.payload };

    case 'SET_HM_FRICTION':
      return { ...state, hmFriction: action.payload };

    case 'SET_QUALITY_METRICS':
      return { ...state, qualityMetrics: action.payload };

    case 'SET_WEEKLY_TRENDS':
      return { ...state, weeklyTrends: action.payload, weeklyTrendsAsOf: action.asOf ?? null };

    case 'SET_DATA_HEALTH':
      return {
        ...state,
        dataStore: {
          ...state.dataStore,
          dataHealth: action.payload
        }
      };

    case 'SET_CC_WORKER_DATA':
      return { ...state, ccWorkerData: action.payload, workerCCDone: true };

    case 'SET_PRODUCTIVITY_REPORT':
      return { ...state, productivityReport: action.payload };

    case 'REPLACE_PRODUCTIVITY_REPORT':
      // The Worker's report (in its CC data) wins over the main thread's, so
      // the new one replaces whichever the screen reads.
      return state.ccWorkerData?.recruiterProductivity
        ? { ...state, ccWorkerData: { ...state.ccWorkerData, recruiterProductivity: action.payload } }
        : { ...state, productivityReport: action.payload };

    case 'SET_CC_WORKER_DONE':
      return { ...state, workerCCDone: true };

    case 'DROP_CC_HM_INTERVIEWS':
      // The Hiring Managers tab waits for a covering digest while one is
      // coming; after a main-thread fallback none is, so it must classify
      // for itself rather than keep showing the tables of older rows.
      if (!state.ccWorkerData?.hmInterviews) return state;
      return { ...state, ccWorkerData: { ...state.ccWorkerData, hmInterviews: undefined, hmInterviewsKey: undefined, hmInterviewsUntil: undefined } };

    case 'UPDATE_CANDIDATE_STAGES': {
      const updates = new Map(action.payload.updates.map(u => [u.candidate_id, u]));
      return {
        ...state,
        pendingIcimsSynthesis: false, // Clear the flag — synthesis is done
        dataStore: {
          ...state.dataStore,
          candidates: updates.size > 0
            ? state.dataStore.candidates.map(c => {
                const update = updates.get(c.candidate_id);
                return update
                  ? { ...c, current_stage: update.current_stage, current_stage_entered_at: new Date(update.current_stage_entered_at) }
                  : c;
              })
            : state.dataStore.candidates,
        },
      };
    }

    case 'RESET':
      // Clearing the data does not lift what an admin set for this member.
      return {
        ...initialDashboardState,
        pendingIcimsSynthesis: false,
        // Counts on, never back to 0: the next org's import must not land on
        // the epoch the last org's reports were measured in.
        datasetEpoch: state.datasetEpoch + 1,
        memberAccess: state.memberAccess,
        filters: applyFilterLock(initialDashboardState.filters, readAccess(state.memberAccess)?.lockedFilters),
      };

    // Loading state actions
    case 'START_OPERATION': {
      const newOp: BackgroundOperation = {
        id: action.payload.id,
        phase: action.payload.phase,
        label: action.payload.label,
        current: 0,
        total: action.payload.total,
        startTime: Date.now(),
        status: 'running'
      };
      const operations = [...state.loadingState.operations, newOp];
      return {
        ...state,
        loadingState: {
          ...state.loadingState,
          operations,
          overallProgress: calculateOverallProgress(operations),
          isFullyReady: false
        }
      };
    }

    case 'UPDATE_OPERATION': {
      const operations = state.loadingState.operations.map(op =>
        op.id === action.payload.id
          ? { ...op, current: action.payload.current, total: action.payload.total ?? op.total }
          : op
      );
      return {
        ...state,
        loadingState: {
          ...state.loadingState,
          operations,
          overallProgress: calculateOverallProgress(operations)
        }
      };
    }

    case 'COMPLETE_OPERATION': {
      const operations = state.loadingState.operations.map(op =>
        op.id === action.payload.id
          ? { ...op, status: 'complete' as const, current: op.total }
          : op
      );
      const allComplete = operations.every(op => op.status === 'complete');
      return {
        ...state,
        loadingState: {
          ...state.loadingState,
          operations,
          overallProgress: calculateOverallProgress(operations),
          isFullyReady: allComplete
        }
      };
    }

    case 'FAIL_OPERATION': {
      const operations = state.loadingState.operations.map(op =>
        op.id === action.payload.id
          ? { ...op, status: 'error' as const, error: action.payload.error }
          : op
      );
      return {
        ...state,
        loadingState: {
          ...state.loadingState,
          operations,
          overallProgress: calculateOverallProgress(operations)
        }
      };
    }

    case 'CLEAR_OPERATIONS':
      return {
        ...state,
        loadingState: {
          ...state.loadingState,
          operations: [],
          overallProgress: 0
        }
      };

    case 'SET_DATA_READY': {
      const newLoadingState = {
        ...state.loadingState,
        ...action.payload
      };
      // Calculate progress based on completed flags
      const flagsToCheck = [
        newLoadingState.hasBaseData,
        newLoadingState.hasEvents,
        newLoadingState.hasOverviewMetrics,
        newLoadingState.hasHMMetrics,
        newLoadingState.hasQualityMetrics,
        newLoadingState.hasTrendMetrics
      ];
      const completedFlags = flagsToCheck.filter(Boolean).length;
      const overallProgress = Math.round((completedFlags / flagsToCheck.length) * 100);
      const isFullyReady = completedFlags === flagsToCheck.length;

      return {
        ...state,
        loadingState: {
          ...newLoadingState,
          isFullyReady,
          overallProgress
        }
      };
    }

    case 'SET_LOADING_PROGRESS':
      return { ...state, loadingProgress: action.payload };
    case 'SET_LOADING_STATUS':
      return { ...state, loadingStatus: action.payload };

    default:
      return state;
  }
}

// ===== CONTEXT =====

// Progress info for database persistence
export interface PersistenceProgress {
  phase: 'generating' | 'persisting';
  current: number;
  total: number;
  eventsGenerated: number;
  startTime: number;
}

export interface DashboardContextType {
  /**
   * The store as every report sees it: review-queue requisitions (with their
   * applications and events) left out, and the source filter applied.
   */
  state: DashboardState;
  /**
   * Every loaded row, review queues included, before the source filter — the
   * data footprint reads this. Applications deleted in the ATS are already
   * out (they count nowhere); only the import and persistence hooks see them.
   */
  rawDataStore: DashboardState['dataStore'];
  /**
   * What the loaded data can measure (services/dataCapabilities): pages and
   * sections that need interviews or a stage history the data lacks are hidden.
   */
  dataCapabilities: DataCapabilities;
  /**
   * Before the source filter, review queues already out — what a reader that
   * applies the source filter itself (filter-bar channel counts, the
   * interview calendar's whole-history build) starts from.
   */
  hiringDataStore: DashboardState['dataStore'];
  /**
   * The source filter applied, review queues kept. Only Open Req Status (and
   * the drawers it opens) reads it: it lists review queues behind its toggle
   * and restores them to hiring.
   */
  storeWithReviewQueues: DashboardState['dataStore'];
  /**
   * Which stages the loaded data records interviews at, asked of the store
   * before the source filter. Every held screen / HM screen / onsite count
   * takes it, so a channel with no interview at a recorded stage reads 0,
   * and only a stage the data has none at reads unknown.
   */
  interviewStages: InterviewStagesRecorded;
  /**
   * The interview kits ever booked (bookedKitsOf), asked of the same store
   * as `interviewStages`. A surface that classifies sittings from the
   * source-filtered view passes it as SittingRuleOptions.bookedKits, so the
   * interview steps that need an admin's answer are found from the whole
   * data, not a channel's slice. Optional only for hand-built contexts.
   */
  bookedKits?: ReadonlySet<string>;
  /**
   * The first whole day the admin data window loads (`dataWindowStart`); the
   * master date range never starts before it. Null with no window.
   */
  dataWindowStart: Date | null;
  /**
   * The Productivity page passes the PlatoVue people Juicebox matched with
   * outreach in the range, and those with outreach in the recent weeks
   * (whatever the range); the next metrics run gives each a sourcer row in
   * its own window.
   */
  setProductivitySourcerIds: (ids: string[], recentIds: string[]) => void;
  importCSVs: (
    requisitionsCsv: string,
    candidatesCsv: string,
    eventsCsv: string,
    usersCsv: string,
    isDemo?: boolean,
    onProgress?: (progress: ImportProgress) => void,
    /** Keep the candidate names found in the file (sent to the protected store). */
    storeNames?: boolean,
    columnMappingOverride?: ColumnMappingConfig,
    /** replace: clear the organization's imported rows first (the upload asks). */
    importOptions?: CsvImportOptions
  ) => Promise<{ success: boolean; errors: string[]; summary?: ImportSummary }>;
  /**
   * Persists the config, then applies it. Resolves `{ saved: true }` only when
   * the write actually landed — callers must not claim "Saved" before it does.
   * On failure the previous config stays in effect and `error` explains why.
   */
  updateConfig: (config: DashboardConfig) => Promise<{ saved: boolean; error?: string }>;
  updateFilters: (filters: Partial<MetricFilters>) => void;
  selectRecruiter: (recruiterId: string | null) => void;
  refreshMetrics: () => void;
  refetchData: () => Promise<{ success: boolean; error?: string }>;
  /**
   * Check the server and, only if something changed, swap the rows in behind
   * the numbers on screen. Never clears what is rendered.
   */
  refreshFromServer: (reason: RefreshReason) => Promise<{ success: boolean; error?: string }>;
  reset: () => void;
  clearPersistedData: (onProgress?: (progress: ClearProgress) => void) => Promise<{ success: boolean; error?: string }>;
  generateEvents: (
    onProgress?: (progress: EventGenerationProgress) => void,
    onPersistProgress?: (progress: PersistenceProgress) => void,
    options?: { skipPersist?: boolean }
  ) => Promise<{ success: boolean; eventsGenerated: number; error?: string }>;
  needsEventGeneration: boolean;
  canImportData: boolean;
  // Loading state helpers
  startOperation: (id: string, phase: OperationPhase, label: string, total: number) => void;
  updateOperation: (id: string, current: number, total?: number) => void;
  completeOperation: (id: string) => void;
  failOperation: (id: string, error: string) => void;
  clearOperations: () => void;
  setDataReady: (flags: Partial<LoadingState>) => void;
  regenerateDemoSnapshots: () => { success: boolean; snapshotCount: number; eventCount: number };
  dispatch: React.Dispatch<DashboardAction>;
}

// ===== PROVIDER =====

/**
 * `withoutRemovedApplications` over the loaded store: applications a
 * Greenhouse presence sweep found deleted in the ATS leave with every event
 * of theirs, then `withoutUndoneOffers`: a move into Offer that was moved
 * back with no offer ever sent reaches no stage. Keyed on the rows, so a store whose candidates, events and
 * snapshot events did not change hands back the same arrays, and with
 * nothing removed the store itself comes back.
 */
export function useWithoutRemovedApplications(store: DashboardState['dataStore']): DashboardState['dataStore'] {
  const { candidates, events, snapshotEvents } = store;
  const rows = useMemo(
    () => withoutUndoneOffers(withoutRemovedApplications({ candidates, events, snapshotEvents })),
    [candidates, events, snapshotEvents]
  );
  return useMemo(
    () => (rows.candidates === store.candidates && rows.events === store.events && rows.snapshotEvents === store.snapshotEvents
      ? store
      : { ...store, ...rows }),
    [store, rows]
  );
}

/**
 * `withoutReviewQueues` over the loaded store, keyed on the rows and the
 * marked ids rather than on the store object: a config save or a data-health
 * update that changes neither hands back the same arrays, so the metrics
 * Worker is not re-sent 100k rows and nothing keyed on them rebuilds.
 */
export function useWithoutReviewQueues(store: DashboardState['dataStore']): DashboardState['dataStore'] {
  const key = JSON.stringify(reviewQueueIds(store.config));
  const { requisitions, candidates, events, snapshotEvents } = store;
  const rows = useMemo(
    () => withoutReviewQueues({ requisitions, candidates, events, snapshotEvents }, JSON.parse(key) as string[]),
    [requisitions, candidates, events, snapshotEvents, key]
  );
  return useMemo(
    () => (rows.requisitions === store.requisitions && rows.candidates === store.candidates && rows.events === store.events && rows.snapshotEvents === store.snapshotEvents
      ? store
      : { ...store, ...rows }),
    [store, rows]
  );
}

export function DashboardProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(dashboardReducer, initialDashboardState);
  const { currentOrg, canImportData, userRole, supabaseUser } = useAuth();

  // Compose domain hooks (AI config is now in AiContext)
  const { startOperation, updateOperation, completeOperation, failOperation, clearOperations, setDataReady } = useLoadingOperations(dispatch);
  // Applications deleted in the ATS (a Greenhouse presence sweep marked them
  // removed_in_ats_at) are no applications at all: they leave first, with
  // their events, so not even Open Req Status or the data footprint sees them.
  const withoutRemoved = useWithoutRemovedApplications(state.dataStore);
  // Offer pay an admin hid from this member is blanked here, before anything
  // reads it: every page, the metrics worker and the assistant alike.
  const hideOfferPay = !!readAccess(state.memberAccess)?.hideOfferPay;
  const presentDataStore = useMemo(
    () => (hideOfferPay ? { ...withoutRemoved, candidates: stripOfferPay(withoutRemoved.candidates) } : withoutRemoved),
    [withoutRemoved, hideOfferPay]
  );

  // What this member may see. Admins are never restricted; a member reads
  // their own row (none is full access). A failed or timed-out read fails
  // closed: the app shows no page and offers a retry, never full access.
  const orgIdForAccess = currentOrg?.id ?? null;
  const userIdForAccess = supabaseUser?.id ?? null;
  const isAdminForAccess = userRole === 'admin' || userRole === 'super_admin';
  useEffect(() => {
    if (!orgIdForAccess || !userIdForAccess || isAdminForAccess) { dispatch({ type: 'SET_MEMBER_ACCESS', payload: null }); return; }
    // Not read yet for this organization: no page draws until it is.
    dispatch({ type: 'SET_MEMBER_ACCESS', payload: 'pending' });
    let live = true;
    fetchMyAccess(orgIdForAccess, userIdForAccess)
      // A lock that follows a hiring manager's team is resolved against the
      // published org chart before any page draws; a chart that cannot be
      // read fails closed like the access read itself.
      .then(async access => followsHiringManagerTeam(access.lockedFilters)
        ? resolveTeamLock(access, (await loadOrgStructure(orgIdForAccess))?.payload)
        : access)
      .then(access => { if (live) dispatch({ type: 'SET_MEMBER_ACCESS', payload: access === FULL_ACCESS ? null : access }); })
      .catch(err => { console.warn('[access] could not read member access', err); if (live) dispatch({ type: 'SET_MEMBER_ACCESS', payload: 'error' }); });
    return () => { live = false; };
  }, [orgIdForAccess, userIdForAccess, isAdminForAccess]);
  // Review queues (requisitions the org marked as a talent pool / review
  // queue) are no hiring, so they leave the store once, here, before
  // anything counts: their requisition, applications and events.
  const hiringDataStore = useWithoutReviewQueues(presentDataStore);
  // The source master filter is a candidate attribute, so it is applied to
  // the store once, here, and every consumer (metrics worker included) sees
  // the same view. Hooks that persist or import data keep the raw `state`.
  const sourceFilteredStore = useMemo(
    () => applySourceFilter(hiringDataStore, state.filters.sources),
    [hiringDataStore, state.filters.sources]
  );
  const viewState = useMemo<DashboardState>(
    () => (sourceFilteredStore === state.dataStore ? state : { ...state, dataStore: sourceFilteredStore }),
    [state, sourceFilteredStore]
  );
  // Open Req Status keeps the queues (its list, toggle and restore).
  const storeWithReviewQueues = useMemo(
    () => (hiringDataStore === presentDataStore ? sourceFilteredStore : applySourceFilter(presentDataStore, state.filters.sources)),
    [hiringDataStore, sourceFilteredStore, presentDataStore, state.filters.sources]
  );
  // Unset means on: a saved org config is not merged with the defaults.
  const countScorecardOnly = hiringDataStore.config.countScorecardOnlyInterviews ?? true;
  const orgTimezone = hiringDataStore.config.timezone;
  const orgInterviewSteps = hiringDataStore.config.interviewSteps;
  // Kits ever booked, over the whole loaded data (R3): before the review-queue
  // drop and the source filter, so a kit booked only on a review-queue role
  // still counts as booked, on Open Req Status (which keeps the queues) and
  // everywhere else. One pattern pass over the interview records, kept per
  // events array. Worked out with the switch off too: Data Health's
  // scorecard-only panel always applies the rule.
  const bookedKits = useMemo(() => bookedKitsOf(presentDataStore.events), [presentDataStore.events]);
  const interviewStages = useMemo(() => interviewStagesRecorded(hiringDataStore.events, { countScorecardOnly, timezone: orgTimezone, interviewSteps: orgInterviewSteps, bookedKits }), [hiringDataStore.events, countScorecardOnly, orgTimezone, orgInterviewSteps, bookedKits]);
  // The Productivity report's facts about the store before the source filter,
  // and the Juicebox-matched people the Productivity page passes in.
  const finalRecorded = useMemo(() => finalInterviewsRecorded(hiringDataStore.events, { interviewSteps: orgInterviewSteps }), [hiringDataStore.events, orgInterviewSteps]);
  const sourceCreditRecorded = useMemo(() => hiringDataStore.candidates.some(c => !!getSourceCreditId(c)), [hiringDataStore.candidates]);
  // Who sources (rule c) is asked of the store before the source filter (with
  // only Referral picked, the Sourced-channel applications that show someone
  // sources are filtered out, yet their credited referral hire must keep
  // their row). It is a pass over every candidate, so it is not done here
  // while rendering: the store's candidates go to the metrics pipeline, which
  // asks inside a run (useMetricsCalculation `storeCandidates`).
  const [productivitySourcerIds, setProductivitySourcerIdsState] = useState<string[]>([]);
  const [productivityRecentSourcerIds, setProductivityRecentSourcerIdsState] = useState<string[]>([]);
  const setProductivitySourcerIds = useCallback((ids: string[], recentIds: string[]) => {
    // Kept by value: the same people again changes nothing.
    const keep = (next: string[]) => (prev: string[]) => (prev.length === next.length && prev.every((id, i) => id === next[i]) ? prev : next);
    setProductivitySourcerIdsState(keep([...new Set(ids)].sort()));
    setProductivityRecentSourcerIdsState(keep([...new Set(recentIds)].sort()));
  }, []);
  const productivityInputs = useMemo<ProductivityRunInputs>(
    () => ({
      finalInterviewsRecorded: finalRecorded,
      sourceCreditRecorded,
      sourcerIds: productivitySourcerIds,
      recentSourcerIds: productivityRecentSourcerIds,
    }),
    [finalRecorded, sourceCreditRecorded, productivitySourcerIds, productivityRecentSourcerIds]
  );
  const { refreshMetrics } = useMetricsCalculation(
    viewState, dispatch, currentOrg?.id ?? null, interviewStages, productivityInputs, hiringDataStore.candidates, bookedKits, hiringDataStore.events
  );
  const { importCSVs: lifecycleImportCSVs, refetchData, refreshFromServer, reset, clearPersistedData } = useDataLifecycle(dispatch, currentOrg, canImportData, state.dataStore.config, state);
  const { generateEvents, needsEventGeneration, regenerateDemoSnapshots } = useEventGeneration(state, dispatch, currentOrg);
  const { synthesizeIcimsEvents } = useIcimsEventSynthesis(state, dispatch, currentOrg);
  const importScopeRef = useRef({ orgId: currentOrg?.id ?? null });
  if (importScopeRef.current.orgId !== (currentOrg?.id ?? null)) {
    importScopeRef.current = { orgId: currentOrg?.id ?? null };
  }
  const configScope = importScopeRef.current;
  const configSaves = useRef(new Set<string>());
  const providerActive = useRef(true);
  useEffect(() => {
    providerActive.current = true;
    return () => { providerActive.current = false; };
  }, []);

  // Wrap importCSVs to run iCIMS synthesis as a BLOCKING part of the import flow.
  // The user waits for synthesis + persistence to finish before seeing the dashboard.
  const importCSVs = useCallback(async (
    requisitionsCsv: string,
    candidatesCsv: string,
    eventsCsv: string,
    usersCsv: string,
    isDemo?: boolean,
    onProgress?: (progress: ImportProgress) => void,
    /** Keep the candidate names found in the file (sent to the protected store). */
    storeNames?: boolean,
    columnMappingOverride?: ColumnMappingConfig,
    importOptions?: CsvImportOptions
  ): Promise<{ success: boolean; errors: string[]; summary?: ImportSummary }> => {
    const scope = importScopeRef.current;
    const isCurrent = () => importScopeRef.current === scope;
    const changedOrganization = () => ({ success: false, errors: ['The organization changed during import. Switch back to the original organization to check its records.'] });
    const result = await lifecycleImportCSVs(
      requisitionsCsv, candidatesCsv, eventsCsv, usersCsv,
      isDemo, onProgress, storeNames, columnMappingOverride, importOptions
    );
    if (!isCurrent()) return changedOrganization();

    // If iCIMS synthesis is pending, run it BLOCKING with progress
    if (result.candidatesCsvForWorker && result.acceptedCandidatesForWorker) {
      try {
        const synthResult = await synthesizeIcimsEvents(
          result.candidatesCsvForWorker,
          result.acceptedCandidatesForWorker,
          result.customMappingsForWorker,
          result.importContextForWorker,
          (phase, current, total) => {
            if (!isCurrent()) return;
            // Map synthesis sub-phases to ImportProgress
            if (phase === 'compute') {
              onProgress?.({
                phase: 'synthesis',
                step: 1,
                totalSteps: 2,
                table: 'Generating',
                rowsProcessed: current,
                totalRows: total,
                status: 'processing',
              });
            } else {
              onProgress?.({
                phase: 'synthesis',
                step: 2,
                totalSteps: 2,
                table: 'Saving',
                rowsProcessed: current,
                totalRows: total,
                status: 'processing',
              });
            }
          }
        );

        if (!isCurrent()) return changedOrganization();
        if (synthResult.cancelled) {
          return { success: false, errors: ['The organization changed during event processing. Switch back to the original organization to check the import.'] };
        }
        if (!synthResult.success && !synthResult.persistPartialFailure) {
          return { success: false, errors: ['The records were imported, but their activity history could not be completed. Retry the import before relying on event-based metrics.'] };
        }

        console.log(`[Provider] iCIMS synthesis complete: ${synthResult.eventsGenerated} events${synthResult.persistPartialFailure ? ' (partial persist failure)' : ''}`);

        // Report synthesis complete
        onProgress?.({
          phase: 'synthesis',
          step: 2,
          totalSteps: 2,
          table: 'Events',
          rowsProcessed: synthResult.eventsGenerated,
          totalRows: synthResult.eventsGenerated,
          status: 'complete',
        });

        // Patch the summary with synthesis results
        if (result.summary) {
          result.summary.counts.events = (result.summary.counts.events || 0) + synthResult.eventsGenerated;
          result.summary.pendingEventSynthesis = false;
          if (synthResult.persistPartialFailure) {
            result.summary.persistPartialFailure = true;
          }
          if (synthResult.coverageMetrics) {
            result.summary.coverageMetrics = synthResult.coverageMetrics;
            result.summary.repairSuggestions = synthResult.repairSuggestions ?? result.summary.repairSuggestions;
          }
        }
      } catch (err) {
        if (!isCurrent()) return changedOrganization();
        console.error('[Provider] iCIMS synthesis failed:', err);
        // Safety net: clear pendingIcimsSynthesis so auto-trigger can fire as fallback
        dispatch({ type: 'UPDATE_CANDIDATE_STAGES', payload: { updates: [] } });
        // Mark summary as not pending
        if (result.summary) {
          result.summary.pendingEventSynthesis = false;
        }
        return { success: false, errors: ['The records were imported, but their activity history could not be completed. Retry the import before relying on event-based metrics.'], summary: result.summary };
      }
    }

    return { success: result.success, errors: result.errors, summary: result.summary };
  }, [lifecycleImportCSVs, synthesizeIcimsEvents, dispatch]);

  // Auto-trigger event generation when needed (V2 seamless behavior)
  // Persist events to Supabase so they don't need regeneration on next page load.
  // By the time this effect fires, candidates are already in DB (either loaded from
  // Supabase by useDataLifecycle, or persisted during CSV import before IMPORT_DATA dispatch).
  // When pendingIcimsSynthesis is true, the coarse event generator does NOT fire —
  // iCIMS synthesis produces strictly higher-fidelity events from timestamp columns.
  const autoGenRef = useRef(false);
  useEffect(() => {
    if (needsEventGeneration && !state.isLoading && !autoGenRef.current && !state.pendingIcimsSynthesis) {
      autoGenRef.current = true;
      generateEvents(undefined, undefined, { skipPersist: false }).then(result => {
        // Only allow re-trigger if events were actually generated.
        // Prevents infinite loop when event gen can't produce events
        // (e.g., candidates with no stage history to synthesize).
        if (result.eventsGenerated > 0) {
          autoGenRef.current = false;
        }
      }).catch(() => {
        // Allow retry on error
        autoGenRef.current = false;
      });
    }
  }, [needsEventGeneration, state.isLoading, state.pendingIcimsSynthesis, generateEvents]);

  // Simple dispatch wrappers (too small to extract)
  // Save first, then apply. Dispatching optimistically made every settings panel
  // show "Saved" (and recompute metrics) even when the write was rejected, so the
  // mapping the user saw was not the mapping the org had.
  const updateConfig = useCallback(async (config: DashboardConfig): Promise<{ saved: boolean; error?: string }> => {
    const isCurrent = () => providerActive.current && configScope === importScopeRef.current;
    if (!isCurrent()) return { saved: false, error: 'The workspace changed. Review its settings before saving.' };
    if (!currentOrg?.id) {
      // No org (demo / local session) — nothing to persist to.
      dispatch({ type: 'SET_CONFIG', payload: config });
      return { saved: true };
    }

    const organizationId = currentOrg.id;
    if (configSaves.current.has(organizationId)) return { saved: false, error: 'Another settings change is still saving. Please try again when it finishes.' };
    configSaves.current.add(organizationId);

    let saved = false;
    try {
      saved = await saveOrgConfig(organizationId, config);
    } catch (err) {
      console.error('[Dashboard] Config save threw:', err);
      return { saved: false, error: err instanceof Error ? err.message : 'Failed to save settings' };
    } finally {
      configSaves.current.delete(organizationId);
    }

    if (!isCurrent()) return { saved: false, error: 'The workspace changed while saving. Reload its settings to confirm the result.' };

    if (!saved) {
      console.warn('[Dashboard] Failed to save config to Supabase');
      return { saved: false, error: 'Could not save settings to the server. Your previous settings are still in effect.' };
    }

    console.log('[Dashboard] Config saved to Supabase');
    dispatch({ type: 'SET_CONFIG', payload: config });
    return { saved: true };
  }, [currentOrg?.id, configScope]);

  const updateFilters = useCallback((filters: Partial<MetricFilters>) => {
    dispatch({ type: 'SET_FILTERS', payload: filters });
  }, []);

  // A range that ended "today" when it was set (the default, or a preset
  // such as 90d) keeps ending today while the tab stays open: it moves
  // forward when the day changes, checked on focus and every few minutes.
  // A range the user fixed in the past is left alone.
  const rolling = useRef<{ range: MetricFilters['dateRange'] | null; rolls: boolean }>({ range: null, rolls: false });
  const currentRange = state.filters.dateRange;
  if (rolling.current.range !== currentRange) rolling.current = { range: currentRange, rolls: endsToday(currentRange) };
  useEffect(() => {
    const roll = () => {
      const { range, rolls } = rolling.current;
      if (!range || !rolls) return;
      for (const action of rollActions(range)) dispatch(action);
    };
    roll();
    const onVisible = () => { if (document.visibilityState === 'visible') roll(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', roll);
    const timer = window.setInterval(roll, 5 * 60 * 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', roll);
      window.clearInterval(timer);
    };
  }, [currentRange]);

  const selectRecruiter = useCallback((recruiterId: string | null) => {
    dispatch({ type: 'SELECT_RECRUITER', payload: recruiterId });
  }, []);

  // Keyed by its time, so the value stays the same object all day.
  const windowStartMs = dataWindowStart(state.dataStore.config.dataWindowDays)?.getTime() ?? null;
  const windowStart = useMemo(() => (windowStartMs === null ? null : new Date(windowStartMs)), [windowStartMs]);

  const dataCapabilities = useMemo(
    () => measureDataCapabilities(presentDataStore.events, presentDataStore.config.stageMapping),
    [presentDataStore.events, presentDataStore.config.stageMapping],
  );

  const value: DashboardContextType = useMemo(() => ({
    state: viewState,
    rawDataStore: presentDataStore,
    dataCapabilities,
    hiringDataStore,
    storeWithReviewQueues,
    interviewStages,
    bookedKits,
    dataWindowStart: windowStart,
    setProductivitySourcerIds,
    importCSVs,
    updateConfig,
    updateFilters,
    selectRecruiter,
    refreshMetrics,
    refetchData,
    refreshFromServer,
    reset,
    clearPersistedData,
    generateEvents,
    needsEventGeneration,
    canImportData,
    startOperation,
    updateOperation,
    completeOperation,
    failOperation,
    clearOperations,
    setDataReady,
    regenerateDemoSnapshots,
    dispatch,
  }), [
    viewState,
    presentDataStore,
    dataCapabilities,
    hiringDataStore,
    storeWithReviewQueues,
    interviewStages,
    bookedKits,
    windowStart,
    setProductivitySourcerIds,
    importCSVs,
    updateConfig,
    updateFilters,
    selectRecruiter,
    refreshMetrics,
    refetchData,
    refreshFromServer,
    reset,
    clearPersistedData,
    generateEvents,
    needsEventGeneration,
    canImportData,
    startOperation,
    updateOperation,
    completeOperation,
    failOperation,
    clearOperations,
    setDataReady,
    regenerateDemoSnapshots,
    dispatch,
  ]);

  // Expose dispatch for perf testing (only when dev bypass is enabled)
  useEffect(() => {
    if (process.env.REACT_APP_DEV_BYPASS_AUTH === 'true') {
      (window as any).__PERF_DISPATCH__ = dispatch;
      return () => { delete (window as any).__PERF_DISPATCH__; };
    }
  }, [dispatch]);

  return (
    <DashboardContext.Provider value={value}>
      {children}
    </DashboardContext.Provider>
  );
}

// ===== HOOK =====

export { useDashboard } from './dashboardContextObject';
