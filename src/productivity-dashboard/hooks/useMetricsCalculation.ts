// Metrics calculation pipeline hook
// Tries Web Worker first (keeps UI responsive with large datasets).
// Falls back to main-thread calculation with yields if Worker fails
// or doesn't respond within WORKER_ACK_TIMEOUT_MS.
//
// Data is transferred to the Worker as a JSON string (faster than
// structured clone for 178K+ entities with Date objects).

import { useEffect, useRef, useCallback, useMemo } from 'react';
import {
  DashboardState,
  MetricFilters,
  RecruiterSummary,
  Candidate,
  CanonicalStage,
  Event,
  Requisition,
  User,
  DashboardConfig,
} from '../types';
import {
  normalizeEventStages,
  calculateOverviewMetrics,
  calculateRecruiterSummaries,
  calculateRecruiterSummary,
  calculateWeeklyTrends,
  calculateHMFrictionMetrics,
  createHMWeightsMap,
  calculateAllComplexityScores,
  calculateQualityMetrics,
} from '../services';
import { buildEventIndex, calculateFunnelConversionMetrics, calculateTeamScreenYield, calculateTimeAttribution, collectScreensByPerformer, datasetRecordsOutreach, funnelStagesRecorded, isOnRecruiterBoard, screenYieldClockFor, type EventIndex, type ScreenUnit, type ScreenYieldClock } from '../services/metricsEngine';
import { interviewContextOf } from '../services/interviewContext';
import type { BookedLengthMedians } from '../services/interviewLength';
import { buildPriorPeriods, earliestRecordMs, priorPeriodWindow } from '../services/priorPeriod';
import type { NormalizedEvent } from '../services/stageNormalization';
import type { DashboardAction } from './useDashboardContext';
import { getMetricsWorker, terminateMetricsWorker } from '../workers/metricsWorkerLoader';
import { getCandidateRecruiterId } from '../services/enrichment/selectors';
import { configFingerprint, filtersFingerprint, interviewRowsKey, makeMetricsVersion, reviewQueueFingerprint } from '../services/dataVersion';
import { saveMetricsSnapshot } from '../services/snapshotStore';
import type { InterviewStagesRecorded } from '../services/interviewCalendarService';
import { lengthMediansFromWire, lengthMediansToWire, type LengthMediansWire } from '../services/interviewLengthWire';
import {
  establishedSourcerIdsOf,
  measureRecruiterProductivity,
  type ProductivityRunInputs,
  type RecruiterProductivityInput,
} from '../services/recruiterProductivityService';
import { productivityReportOf, type RecruiterProductivityReport } from '../types/recruiterProductivityTypes';
import { dataWindowStart } from '../services/dataWindowService';
import type { HMInterviewSource } from '../services/hmHeldInterviews';

// Safety net: if Worker doesn't send an ack within this time, fall back.
// Normally the Worker `error` event triggers fallback within milliseconds.
// This timeout only fires if the error event is somehow swallowed.
// NOTE: The actual computation can take 20+s for large datasets — that's fine
// as long as the Worker sends an ack proving it's alive.
const WORKER_ACK_TIMEOUT_MS = 5_000;

/** Yield to the main thread so the browser can paint and handle events. */
const yieldToMain = (): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, 0));

// ===== HELPERS =====

function groupByRecruiter<T>(items: T[], getRecruiterId: (item: T) => string | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const rid = getRecruiterId(item);
    if (!rid) continue;
    let list = map.get(rid);
    if (!list) { list = []; map.set(rid, list); }
    list.push(item);
  }
  return map;
}

const EMPTY_ARRAY: readonly any[] = [];

/**
 * Store keys for the Worker's kept sourcer ids. Module-wide, like the Worker
 * itself, so a remounted Provider never reuses a key the Worker already holds
 * for another store.
 */
let storeKeyCounter = 0;
/** The key the Worker and the hook keep the store's medians and sourcer ids under: one per store candidates array. */
function storeKeyOf(ref: { current: { candidates: Candidate[]; key: number } | null }, store: Candidate[]): number {
  if (ref.current?.candidates !== store) ref.current = { candidates: store, key: ++storeKeyCounter };
  return ref.current.key;
}

/**
 * The event index for a recruiter computed outside the leaderboard, as the
 * Worker builds it: their own-req events plus every event of a candidate they
 * screened, wherever it sits. Screen yield asks what happened to the
 * candidate after the screen, and a quiet recruiter's screens are mostly on
 * other people's reqs.
 */
function detailEventIndex(ownReqEvents: Event[], screens: readonly ScreenUnit[], events: Event[]): EventIndex {
  if (screens.length === 0) return buildEventIndex(ownReqEvents);
  const own = new Set(ownReqEvents);
  const screened = new Set(screens.map(s => s.candidateId));
  return buildEventIndex(events.filter(e => own.has(e) || screened.has(e.candidate_id)));
}

// ===== HOOK =====

export function useMetricsCalculation(
  state: DashboardState,
  dispatch: React.Dispatch<DashboardAction>,
  /** Org whose metrics snapshot to write. Omitted (CSV/demo) means none. */
  orgId?: string | null,
  /**
   * Which stages the loaded data records interviews at, asked of the store
   * before the source filter (`state` here is the filtered view). Omitted,
   * the weekly trends ask the rows they are given.
   */
  interviewStages?: InterviewStagesRecorded,
  /**
   * What the Productivity report asks of the main thread (sent beside the
   * rows): facts about the store before the source filter, and the people
   * Juicebox matched with outreach in the range and in the recent weeks,
   * which the Productivity page sets. Read when a run is sent, so a change
   * never starts a run by itself, except the case below (a Juicebox sourcer
   * the report on screen was built without), which re-works only the report.
   */
  productivity?: ProductivityRunInputs,
  /**
   * The candidates before the source filter (`state` here is the filtered
   * view). Who the store shows sourcing (establishedSourcerIdsOf) is asked of
   * them inside a run, never during render: the Worker works it out from
   * rows that are the store and keeps it for source-filtered runs, and the
   * main-thread path asks it once per array. Omitted, the rows given are
   * asked.
   */
  storeCandidates?: Candidate[],
  /**
   * The interview kits ever booked (bookedKitsOf over the same store as
   * `interviewStages`). The held rule drops a scorecard for a kit never
   * booked by the whole data, not by the filtered rows here. Sent to the
   * Worker as a sorted list (the JSON path cannot carry a Set). Omitted, the
   * rows given are asked.
   */
  storeBookedKits?: ReadonlySet<string>,
  /**
   * The events before the source filter, the same store as `storeCandidates`.
   * Read only when a Worker on a source-filtered run asks for the store's
   * booked-length medians (`medians-required`) and none were posted back by
   * a store run: they are worked out once from the store, here.
   */
  storeEvents?: Event[]
) {
  const metricsDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const productivityRef = useRef(productivity);
  productivityRef.current = productivity;
  const storeCandidatesRef = useRef(storeCandidates);
  storeCandidatesRef.current = storeCandidates;
  // Read when a run starts: it changes only with the store, which re-runs anyway.
  const bookedKitsRef = useRef(storeBookedKits);
  bookedKitsRef.current = storeBookedKits;
  /** One key per store candidates array, so the Worker can keep its sourcer ids under it. */
  const storeKeyRef = useRef<{ candidates: Candidate[]; key: number } | null>(null);
  /**
   * The store's booked-length medians, built on a main-thread run whose rows
   * were the store, for a later run on a source-filtered slice of it (never
   * built from a slice: one person, one estimate).
   */
  const storeLengthMediansRef = useRef<{ store: Candidate[]; medians: BookedLengthMedians } | null>(null);
  /** The Worker instance that was sent the store's own rows under this key, and so holds its sourcer ids. */
  const establishedHeldRef = useRef<{ worker: Worker; storeKey: number } | null>(null);
  const storeEventsRef = useRef(storeEvents);
  storeEventsRef.current = storeEvents;
  /**
   * The store's booked-length medians in wire form, under the store key: posted
   * back by a Worker run on the store rows (`length-medians`), or worked out
   * here when a Worker on a slice asked (`medians-required`). Sent with every
   * slice run, so a fresh Worker never has to ask twice.
   */
  const storeMediansRef = useRef<{ storeKey: number; medians: LengthMediansWire | null } | null>(null);
  /**
   * The last main-thread run's Productivity inputs but the Juicebox people,
   * under its dataset version, so new people re-work only the report.
   */
  const mainThreadProductivityRef = useRef<{
    datasetVersion: string;
    input: Omit<RecruiterProductivityInput, 'sourcerIds' | 'recentSourcerIds'>;
  } | null>(null);
  /** The latest productivity-only request; an older reply is dropped. */
  const productivityRequestRef = useRef(0);
  /** Stops listening for a productivity-only reply (unmount). */
  const productivityCleanupRef = useRef<(() => void) | null>(null);
  /** A run has been claimed and has not ended (endRun). */
  const runActiveRef = useRef(false);
  const workerTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const loadingSafetyRef = useRef<NodeJS.Timeout | null>(null);
  const calculationIdRef = useRef(0);

  // Worker in-flight tracking for terminate/recreate
  const workerInFlightRef = useRef(false);
  const cleanupWorkerRef = useRef<(() => void) | null>(null);

  // Deduplication: skip computation when data/filters/config haven't actually changed.
  // Prevents cascading Worker invocations caused by sequential dispatches
  // (IMPORT_DATA → SET_CONFIG → Worker results → event gen) that all trigger the effect.
  const lastComputedVersionRef = useRef<string>('');

  // Ref for current selectedRecruiterId — used in message handlers to gate
  // stale Phase 8 results and retry after full calc completes.
  const selectedRecruiterIdRef = useRef(state.selectedRecruiterId);
  selectedRecruiterIdRef.current = state.selectedRecruiterId;

  // Refs for callbacks — prevents effect from refiring when callbacks are recreated
  const mainThreadRef = useRef<(() => Promise<void>) | null>(null);
  const runInWorkerRef = useRef<((calcId: number) => boolean) | null>(null);
  const runCalculationRef = useRef<((silent: boolean) => void) | null>(null);

  // Main-thread mirror of the Worker's Phase 4 cache. Lets the recruiter-detail
  // fast path compute the selected recruiter's summary the same way the Worker
  // does, instead of looking it up in the filtered overview.recruiterSummaries
  // (which drops recruiters with no hires/offers/load and returned null for them).
  const mainThreadPhase4Ref = useRef<{
    datasetVersion: string;
    reqsByRecruiter: Map<string, Requisition[]>;
    candidatesByRecruiter: Map<string, Candidate[]>;
    eventsByRecruiter: Map<string, Event[]>;
    normalizedEventsByRecruiter: Map<string, NormalizedEvent[]>;
    /**
     * The leaderboard rows exactly as calculateRecruiterSummaries built them,
     * so the detail pane serves the same numbers the clicked row showed.
     */
    summariesById: Map<string, RecruiterSummary>;
    /**
     * Dataset-wide, asked once: does this ATS record outreach at all? The
     * fallback below sees only one recruiter's events, which would make an org
     * that logs outreach look like one that does not (a hard 0 instead of "—").
     */
    datasetHasOutreachEvents: boolean;
    /**
     * Screens each recruiter performed, over the whole dataset. The fallback
     * sees only events on the recruiter's own reqs, and a screen they sat on
     * someone else's req is theirs too.
     */
    screensByPerformer: Map<string, ScreenUnit[]>;
    /**
     * The funnel's dataset-wide inputs (see the Worker's cachedPhase4): the
     * stages the data records anyone reaching, and every candidate.
     */
    funnelStagesRecorded: ReadonlySet<CanonicalStage>;
    candidates: Candidate[];
    /**
     * The clock the leaderboard judged screens at (see the Worker's
     * cachedPhase4), and every event for the fallback's index.
     */
    screenClock: ScreenYieldClock;
    events: Event[];
    /** The run's interview classification, for the fallback's decision wait (its rows are a slice). */
    interviews: HMInterviewSource | null;
    users: DashboardState['dataStore']['users'];
    filters: MetricFilters;
    config: DashboardState['dataStore']['config'];
    complexityScores: ReturnType<typeof calculateAllComplexityScores>;
    hmWeights: ReturnType<typeof createHMWeightsMap>;
  } | null>(null);

  // Deterministic dataset version — identifies the data+filters+config that produced
  // cached Phase 4 indexes in the Worker. Used by recruiter-detail fast path.
  // Includes config fingerprint so cache invalidates on stage mapping / threshold edits.
  //
  // For rows loaded from the org's database this is exactly the
  // `metricsVersion` a snapshot is keyed by (`dataVersion|filters`), so a
  // hydrated snapshot and a fresh run compare as equal strings. CSV and demo
  // imports have no server mark, so they fall back to the import timestamp.
  // The review queues left out of the rows are part of it either way: marking
  // one changes the rows the run reads without changing `dataVersion`.
  const datasetVersion = useMemo(() => {
    const dataVersion = state.dataStore.dataVersion;
    if (dataVersion) return makeMetricsVersion(dataVersion, state.filters, state.dataStore.config);
    const filterKey = filtersFingerprint(state.filters);
    const importAt = state.dataStore.lastImportAt;
    const importKey = importAt instanceof Date ? importAt.getTime() : String(importAt ?? 0);
    // Config fingerprint — stage mapping affects normalization, thresholds affect scoring
    return `${importKey}|${filterKey}|cfg:${configFingerprint(state.dataStore.config)}${reviewQueueFingerprint(state.dataStore.config)}`;
  }, [state.dataStore.lastImportAt, state.dataStore.dataVersion, state.filters, state.dataStore.config]);
  const datasetVersionRef = useRef(datasetVersion);
  datasetVersionRef.current = datasetVersion;

  // The row arrays the live Worker already holds. A filter or config change
  // re-runs the pipeline on the same rows, so the Worker is sent only the
  // filters and config and reuses the rows it retained: on a 100k-candidate
  // org the structured clone alone costs ~700 MB of transient memory and
  // 1-2 s, which is what pushed Safari over its per-tab limit (see
  // docs/memory-footprint-2026-09-12.md). Keyed by array identity: every
  // reducer branch that changes rows allocates new arrays.
  const sentRowsRef = useRef<{ worker: Worker; key: number; requisitions: unknown[]; candidates: unknown[]; events: unknown[] } | null>(null);
  const rowsKeyCounterRef = useRef(0);

  // The metrics run currently in flight was started silently: swap numbers in
  // without skeletons, and mark the result "updated" instead of "loaded".
  const silentRunRef = useRef(false);
  const silentRecomputeRef = useRef(state.silentRecompute);
  silentRecomputeRef.current = state.silentRecompute;
  const hydratedMetricsVersionRef = useRef(state.hydratedMetricsVersion);
  hydratedMetricsVersionRef.current = state.hydratedMetricsVersion;
  /** True while the version on screen was painted, not computed, this session. */
  const paintedWithoutComputeRef = useRef(false);
  const orgIdRef = useRef<string | null | undefined>(orgId);
  orgIdRef.current = orgId;

  // Results as they are dispatched, so a completed run can be written to the
  // metrics snapshot in one piece. Cleared when a new run claims a version.
  const runResultsRef = useRef<{
    version: string;
    overview: DashboardState['overview'];
    hmFriction: DashboardState['hmFriction'];
    qualityMetrics: DashboardState['qualityMetrics'];
    weeklyTrends: DashboardState['weeklyTrends'];
    weeklyTrendsAsOf: DashboardState['weeklyTrendsAsOf'];
    ccWorkerData: DashboardState['ccWorkerData'];
  } | null>(null);

  /** Keep each phase's output so a completed run can be snapshotted whole. */
  const recordResult = useCallback((
    key: 'overview' | 'hmFriction' | 'qualityMetrics' | 'weeklyTrends' | 'weeklyTrendsAsOf' | 'ccWorkerData',
    value: any
  ) => {
    const version = datasetVersionRef.current;
    if (!runResultsRef.current || runResultsRef.current.version !== version) {
      runResultsRef.current = {
        version,
        overview: null,
        hmFriction: [],
        qualityMetrics: null,
        weeklyTrends: [],
        weeklyTrendsAsOf: null,
        ccWorkerData: null,
      };
    }
    (runResultsRef.current as any)[key] = value;
  }, []);

  /** End a run: the refreshing flag and the freshness line, never a skeleton. */
  const endRun = useCallback((silent: boolean) => {
    runActiveRef.current = false;
    if (silent) {
      dispatch({ type: 'SET_REFRESHING', payload: false });
      dispatch({ type: 'SET_FRESHNESS', payload: { state: 'updated', checkedAt: new Date() } });
    } else {
      dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [dispatch]);

  /**
   * Persist the numbers this run produced so the next visit can paint them.
   * Only for org-loaded data: a CSV or demo dataset has no `dataVersion` to
   * key a snapshot by, and re-importing it is not a return visit.
   */
  const persistRunResults = useCallback((version: string) => {
    const results = runResultsRef.current;
    const org = orgIdRef.current;
    if (!org || !results || results.version !== version) return;
    if (!state.dataStore.dataVersion) return;
    saveMetricsSnapshot(org, version, {
      overview: results.overview,
      hmFriction: results.hmFriction,
      qualityMetrics: results.qualityMetrics,
      weeklyTrends: results.weeklyTrends,
      weeklyTrendsAsOf: results.weeklyTrendsAsOf,
      ccWorkerData: results.ccWorkerData,
    });
  }, [state.dataStore.dataVersion]);
  const persistRunResultsRef = useRef(persistRunResults);
  persistRunResultsRef.current = persistRunResults;

  /** Keeps the store's medians in both forms, so a later main-thread slice run and a Worker slice run both read them. */
  const keepStoreMedians = useCallback((store: Candidate[], medians: BookedLengthMedians) => {
    storeLengthMediansRef.current = { store, medians };
    storeMediansRef.current = { storeKey: storeKeyOf(storeKeyRef, store), medians: lengthMediansToWire(medians) };
  }, []);
  /**
   * The store's booked-length medians for a main-thread run on a
   * source-filtered slice, by the Worker path's rule: the ones a main-thread
   * store run kept; else the last a Worker store run posted back (kept across
   * new store arrays until newer ones come); else, only when none were ever
   * kept, worked out once from the store at the run's clock. "None to give"
   * holds only for the store it was found on.
   */
  const mainThreadStoreMedians = useCallback((store: Candidate[] | undefined, asOf: Date, config: DashboardConfig, users: User[]): BookedLengthMedians | null => {
    if (!store) return null;
    const kept = storeLengthMediansRef.current;
    if (kept?.store === store) return kept.medians;
    const posted = storeMediansRef.current;
    if (posted?.medians) return lengthMediansFromWire(posted.medians, users);
    if (posted && posted.storeKey === storeKeyOf(storeKeyRef, store)) return null;
    const storeEventRows = storeEventsRef.current;
    if (!storeEventRows) return null;
    try {
      const built = interviewContextOf(storeEventRows, store, asOf, {
        countScorecardOnly: config.countScorecardOnlyInterviews ?? true,
        timezone: config.timezone,
        interviewSteps: config.interviewSteps,
        users,
        bookedKits: bookedKitsRef.current,
      }).lengthMedians;
      if (built) keepStoreMedians(store, built);
      else storeMediansRef.current = { storeKey: storeKeyOf(storeKeyRef, store), medians: null };
      return built;
    } catch (err) {
      console.error('[Metrics] store interview-length medians failed:', err);
      return null;
    }
  }, [keepStoreMedians]);

  // ===== MAIN-THREAD COMPUTATION (batched dispatch) =====
  // All computation runs synchronously (~300ms for 10k candidates), then
  // dispatches ALL results in a single React batch to avoid 10+ re-renders.
  const runOnMainThread = useCallback(async () => {
    console.log('[Metrics] Main thread: starting pipeline');
    console.time('[Metrics] Main thread total');
    // No Worker digest is coming for this run's rows, even if this pipeline
    // fails part-way: the Hiring Managers tab classifies for itself.
    dispatch({ type: 'DROP_CC_HM_INTERVIEWS' });
    if (typeof performance !== 'undefined' && performance.mark) performance.mark('metrics-pipeline-start');
    try {

    const { requisitions, candidates, events, users, config } = state.dataStore;
    // The run's one clock: screens held, the held series and Productivity
    // read the same instant (one classification, R7).
    const runAsOf = new Date();

    console.time('[Metrics] normalize + index');
    const normalizedEvents = normalizeEventStages(events, config.stageMapping);
    const eventIndex = buildEventIndex(events);
    console.timeEnd('[Metrics] normalize + index');

    await yieldToMain();

    // The run's one interview context (R7), built once at the run's clock as
    // the Worker builds it before Phase 2: the held rule's classification
    // over these rows with the store's booked kits, and the store's
    // booked-length medians (never built from a slice: one person, one
    // estimate). Friction, the Overview, the recruiter rows' decision waits,
    // screens held and Productivity all read this one classification.
    const storeRows = storeCandidatesRef.current;
    const rowsAreStore = !storeRows || storeRows === candidates;
    const interview = interviewContextOf(events, candidates, runAsOf, {
      countScorecardOnly: config.countScorecardOnlyInterviews ?? true,
      timezone: config.timezone,
      interviewSteps: config.interviewSteps,
      users,
      bookedKits: bookedKitsRef.current,
      rowsAreStore,
      storeLengthMedians: rowsAreStore ? null : mainThreadStoreMedians(storeRows, runAsOf, config, users),
    });
    if (rowsAreStore && storeRows && interview.lengthMedians) keepStoreMedians(storeRows, interview.lengthMedians);
    const runInterviews = interview.classification;

    console.time('[Metrics] HM friction');
    const hmFriction = calculateHMFrictionMetrics(requisitions, events, users, state.filters, config, candidates, {
      classification: runInterviews, bookedKits: interview.bookedKits, asOf: runAsOf,
    });
    console.timeEnd('[Metrics] HM friction');

    await yieldToMain();

    console.time('[Metrics] overview base');
    const hmWeights = createHMWeightsMap(hmFriction);
    const complexityScores = calculateAllComplexityScores(requisitions, hmWeights, config);
    const overview = calculateOverviewMetrics(
      requisitions, candidates, events, normalizedEvents, users,
      state.filters, config, complexityScores, hmWeights, eventIndex,
      { skipRecruiterSummaries: true, interviews: runInterviews }
    );
    console.timeEnd('[Metrics] overview base');

    await yieldToMain();

    // Pre-group by recruiter (single O(n) pass)
    console.time('[Metrics] pre-group');
    const reqToRecruiter = new Map<string, string>();
    for (const r of requisitions) reqToRecruiter.set(r.req_id, r.recruiter_id);
    const reqsByRecruiter = groupByRecruiter(requisitions, r => r.recruiter_id);
    // Candidates belong to the credited / attributed recruiter, not whoever
    // owns the req today (see recruiterAttribution.ts).
    const reqByIdForAttribution = new Map(requisitions.map(r => [r.req_id, r]));
    const candidatesByRecruiter = groupByRecruiter(candidates, c => getCandidateRecruiterId(c, reqByIdForAttribution.get(c.req_id)) ?? undefined);
    const eventsByRecruiter = groupByRecruiter(events, e => reqToRecruiter.get(e.req_id));
    const normalizedEventsByRecruiter = groupByRecruiter(normalizedEvents, (ne: NormalizedEvent) => reqToRecruiter.get(ne.req_id));
    console.timeEnd('[Metrics] pre-group');

    console.time('[Metrics] recruiter summaries');
    // Same call the Worker makes, so both paths produce identical rows —
    // including the residual "Unattributed" row that makes the leaderboard
    // hires sum to the hires KPI above it.
    const recordedStages = funnelStagesRecorded(candidates, events, config.stageMapping);
    // Worked out once (the rows would otherwise do it inside) and kept for the
    // detail pane: the clock, held bookings and maturity window screens are
    // judged with, and the screens held with their store medians, read from
    // the run's interview context at the run's one clock (the Worker's
    // rule: medians only from the store rows, kept for a source-filtered run).
    const screenClock = screenYieldClockFor(events, candidates, config, runAsOf, {
      sittings: interview.classification.sittings,
      lengthMedians: interview.lengthMedians,
    });
    const allSummaries: RecruiterSummary[] = calculateRecruiterSummaries(
      requisitions, candidates, events, normalizedEvents, users,
      state.filters, config, complexityScores, hmWeights, eventIndex, recordedStages, screenClock, runInterviews
    );
    const summariesById = new Map(allSummaries.map(s => [s.recruiterId, s]));
    // One dataset-wide question, asked once — see mainThreadPhase4Ref.
    const datasetHasOutreachEvents = datasetRecordsOutreach(events);
    const screensByPerformer = collectScreensByPerformer(screenClock, requisitions, state.filters);
    // The team funnel, once, as the Worker computes it (never the rows added up).
    const teamFunnel = calculateFunnelConversionMetrics(
      normalizedEvents, requisitions, null, state.filters,
      { candidates, stageMapping: config.stageMapping, recordedStages }
    );
    const teamScreenYield = calculateTeamScreenYield(screenClock, requisitions, state.filters, eventIndex, config);
    // The team's waits, as the Worker computes them (over the team funnel's reqs).
    const teamTimeAttribution = calculateTimeAttribution(events, candidates, requisitions, null, state.filters, config, eventIndex, runInterviews);
    console.log(`[Metrics] Computed ${allSummaries.length} recruiter summaries`);
    console.timeEnd('[Metrics] recruiter summaries');

    // Cache the groupings so the recruiter-detail effect can compute a summary
    // for ANY recruiter (mirrors the Worker's Phase 4 cache).
    mainThreadPhase4Ref.current = {
      datasetVersion: datasetVersionRef.current,
      reqsByRecruiter,
      candidatesByRecruiter,
      eventsByRecruiter,
      normalizedEventsByRecruiter,
      summariesById,
      datasetHasOutreachEvents,
      screensByPerformer,
      funnelStagesRecorded: recordedStages,
      candidates,
      screenClock,
      events,
      interviews: runInterviews,
      users,
      filters: state.filters,
      config,
      complexityScores,
      hmWeights,
    };

    await yieldToMain();

    overview.recruiterSummaries = allSummaries.filter(isOnRecruiterBoard);
    overview.funnelConversion = teamFunnel;
    overview.teamScreenYield = teamScreenYield;
    overview.teamTimeAttribution = teamTimeAttribution;

    // Prior period comparison — the same window and rules as the Worker
    // (services/priorPeriod.ts). Nothing before the admin data window was
    // loaded, so a prior that reaches back there is skipped; with no admin
    // window, so is one that starts before the data's first hire or offer.
    const windowStart = dataWindowStart(config.dataWindowDays);
    const prior = priorPeriodWindow(state.filters.dateRange, windowStart ? windowStart.getTime() : null, earliestRecordMs(overview.dataDateRange));

    if (prior) {
      console.time('[Metrics] prior period');
      const priorFilters: MetricFilters = { ...state.filters, dateRange: prior.range };

      const priorOverview = calculateOverviewMetrics(
        requisitions, candidates, events, normalizedEvents, users,
        priorFilters, config, complexityScores, hmWeights, eventIndex,
        { skipRecruiterSummaries: true, interviews: runInterviews }
      );

      // Prior rows come from the same engine call as the current rows, so a
      // recruiter's delta compares like with like (same attribution rule).
      // The recorded stages are the dataset's, whatever the window: reuse them.
      const priorSummaries = calculateRecruiterSummaries(
        requisitions, candidates, events, normalizedEvents, users,
        priorFilters, config, complexityScores, hmWeights, eventIndex, recordedStages, screenClock, runInterviews
      );
      await yieldToMain();
      const built = buildPriorPeriods({
        priorOverview,
        priorSummaries,
        boardIds: overview.recruiterSummaries.map(s => s.recruiterId),
        reqsByRecruiter,
        users,
        priorFilters,
        label: prior.label,
      });
      overview.priorPeriod = built.priorPeriod;
      overview.recruiterPriorPeriods = built.recruiterPriorPeriods;
      console.timeEnd('[Metrics] prior period');
    }

    await yieldToMain();

    console.time('[Metrics] trends');
    // The clock the held series read; the week drawer re-derives at it.
    const trendsAsOf = runAsOf;
    const trends = calculateWeeklyTrends(candidates, events, requisitions, state.filters, complexityScores, eventIndex, {
      interviewStages, now: trendsAsOf, countScorecardOnlyInterviews: config.countScorecardOnlyInterviews ?? true, timezone: config.timezone, interviewSteps: config.interviewSteps,
      bookedKits: bookedKitsRef.current,
    });
    console.timeEnd('[Metrics] trends');

    await yieldToMain();

    // The Productivity report, as the Worker's Phase 9g works it out (same
    // clock, weights and inputs), so the page and Overview's columns have
    // numbers with no Worker (development) or after it fell back.
    console.time('[Metrics] recruiter productivity');
    let productivityReport: RecruiterProductivityReport | null = null;
    mainThreadProductivityRef.current = null;
    try {
      const inputs = productivityRef.current;
      // Who the store shows sourcing, asked here (cached per store array),
      // not while the Provider renders.
      const store = storeCandidatesRef.current;
      const input: Omit<RecruiterProductivityInput, 'sourcerIds' | 'recentSourcerIds'> = {
        requisitions, candidates, events, users, config, filters: state.filters, complexityScores,
        asOf: trendsAsOf,
        interviewStages,
        bookedKits: bookedKitsRef.current,
        finalInterviewsRecorded: inputs?.finalInterviewsRecorded,
        sourceCreditRecorded: inputs?.sourceCreditRecorded,
        establishedSourcerIds: inputs?.establishedSourcerIds ?? (store ? [...establishedSourcerIdsOf(store)] : undefined),
        dataWindowStart: dataWindowStart(config.dataWindowDays, trendsAsOf),
        eventsByCandidate: eventIndex?.byCandidateId,
      };
      productivityReport = measureRecruiterProductivity({
        ...input,
        sourcerIds: inputs?.sourcerIds,
        recentSourcerIds: inputs?.recentSourcerIds,
      });
      mainThreadProductivityRef.current = { datasetVersion: datasetVersionRef.current, input };
    } catch (err) {
      console.error('[Metrics] recruiter productivity failed:', err);
    }
    console.timeEnd('[Metrics] recruiter productivity');

    await yieldToMain();

    console.time('[Metrics] quality');
    const quality = calculateQualityMetrics(requisitions, candidates, events, users, state.filters, config);
    console.timeEnd('[Metrics] quality');

    // Recruiter detail
    let recruiterDetail: RecruiterSummary | null = null;
    if (state.selectedRecruiterId) {
      const rid = state.selectedRecruiterId;
      // Serve the leaderboard row when the recruiter has one.
      recruiterDetail = summariesById.get(rid) ?? null;
    }
    if (state.selectedRecruiterId && !recruiterDetail) {
      const rid = state.selectedRecruiterId;
      const rReqs = reqsByRecruiter.get(rid) || EMPTY_ARRAY as Requisition[];
      const rCands = candidatesByRecruiter.get(rid) || EMPTY_ARRAY as Candidate[];
      const rEvents = eventsByRecruiter.get(rid) || EMPTY_ARRAY as Event[];
      const rNormEvents = normalizedEventsByRecruiter.get(rid) || EMPTY_ARRAY as NormalizedEvent[];
      const rScreens = screensByPerformer.get(rid) ?? EMPTY_ARRAY as ScreenUnit[];
      const rIndex = detailEventIndex(rEvents, rScreens, events);
      // candidatesByRecruiter was grouped with the FULL req map, so it already
      // is the credited set. Recomputing it from rReqs (this recruiter's own
      // reqs) would drop credit that resolves through a req they do not own,
      // and with it the placeholder-actor rescue Screens/Submittals rely on.
      const rCredited = new Set(rCands.map(c => c.candidate_id));
      recruiterDetail = calculateRecruiterSummary(
        rid, rReqs, rCands, rEvents, rNormEvents, users,
        state.filters, config, complexityScores, hmWeights, rIndex,
        datasetHasOutreachEvents, rCredited, screenClock.screenMaturityHours, rScreens,
        { recordedStages, candidates }, screenClock.heldBookings, screenClock.asOf, screenClock.lengthMedians,
        runInterviews
      );
    }

    if (typeof performance !== 'undefined' && performance.mark) {
      performance.mark('metrics-pipeline-end');
      performance.measure('metrics-pipeline', 'metrics-pipeline-start', 'metrics-pipeline-end');
    }
    console.timeEnd('[Metrics] Main thread total');

    // ── SINGLE BATCHED DISPATCH ──────────────────────────────
    // All results are dispatched together so React only re-renders ONCE.
    const finalOverview = { ...overview };
    dispatch({ type: 'SET_HM_FRICTION', payload: hmFriction });
    dispatch({ type: 'SET_OVERVIEW', payload: finalOverview });
    dispatch({ type: 'SET_WEEKLY_TRENDS', payload: trends, asOf: trendsAsOf });
    dispatch({ type: 'SET_QUALITY_METRICS', payload: quality });
    dispatch({ type: 'SET_RECRUITER_DETAIL', payload: recruiterDetail });
    dispatch({ type: 'SET_PRODUCTIVITY_REPORT', payload: productivityReport });
    runResultsRef.current = {
      version: datasetVersionRef.current,
      overview: finalOverview,
      hmFriction,
      qualityMetrics: quality,
      weeklyTrends: trends,
      weeklyTrendsAsOf: trendsAsOf,
      // The main-thread path does not build CC data; the screens compute it.
      ccWorkerData: null,
    };
    dispatch({ type: 'SET_DATA_READY', payload: {
      hasHMMetrics: true,
      hasOverviewMetrics: true,
      hasRecruiterMetrics: true,
      hasTrendMetrics: true,
      hasQualityMetrics: true,
      isFullyReady: true,
    } });
    // Main-thread path doesn't compute CC data — signal useCommandCenterData to compute locally
    dispatch({ type: 'SET_CC_WORKER_DONE' });

    persistRunResultsRef.current(datasetVersionRef.current);

    } catch (err) {
      console.error('[Metrics] Main thread pipeline error:', err);
    } finally {
      // ALWAYS end the run — even if the pipeline throws
      if (loadingSafetyRef.current) {
        clearTimeout(loadingSafetyRef.current);
        loadingSafetyRef.current = null;
      }
      endRun(silentRunRef.current);
    }
  }, [state.dataStore, state.filters, state.selectedRecruiterId, dispatch, endRun, interviewStages, mainThreadStoreMedians, keepStoreMedians]);

  // Keep refs in sync so the effect always calls the latest versions
  mainThreadRef.current = runOnMainThread;

  /**
   * The Productivity inputs a Worker run carries. Who the store shows
   * sourcing is never worked out here while a Worker can: rows that are the
   * store let it work the ids out itself, and a source-filtered slice reads
   * the ids it kept from them. Only when this Worker never saw the store
   * (a source filter from the first load, or it asked: `established-required`)
   * does the main thread ask the store, once per store array.
   */
  const productivityFor = (worker: Worker, viewCandidates: Candidate[]): ProductivityRunInputs | undefined => {
    const inputs = productivityRef.current;
    const store = storeCandidatesRef.current;
    if (!store || inputs?.establishedSourcerIds) return inputs;
    const storeKey = storeKeyOf(storeKeyRef, store);
    if (store === viewCandidates) {
      establishedHeldRef.current = { worker, storeKey };
      return { ...inputs, establishedSourcersOf: { storeKey, rowsAreStore: true } };
    }
    const held = establishedHeldRef.current;
    if (held && held.worker === worker && held.storeKey === storeKey) {
      return { ...inputs, establishedSourcersOf: { storeKey, rowsAreStore: false } };
    }
    return { ...inputs, establishedSourcerIds: [...establishedSourcerIdsOf(store)] };
  };

  /**
   * Which store a Worker run's rows belong to and whether they are it (no
   * source filter): the Worker builds booked-length medians only on the
   * store rows and keeps them under the key for slice runs.
   */
  const interviewStoreFor = (viewCandidates: Candidate[]): { storeKey: number; rowsAreStore: boolean } | undefined => {
    const store = storeCandidatesRef.current;
    if (!store) return undefined;
    return { storeKey: storeKeyOf(storeKeyRef, store), rowsAreStore: store === viewCandidates };
  };

  // ===== WORKER COMPUTATION =====
  const runInWorker = useCallback((
    calculationId: number
  ): boolean => {
    // Terminate in-flight Worker to avoid burning CPU on stale calculation
    if (workerInFlightRef.current) {
      cleanupWorkerRef.current?.();
      cleanupWorkerRef.current = null;
      terminateMetricsWorker();
      sentRowsRef.current = null;
      workerInFlightRef.current = false;
      console.log('[Metrics] Terminated in-flight Worker for new calculation');
    }

    const worker = getMetricsWorker();
    if (!worker) {
      console.log('[Metrics] Worker: not available');
      return false;
    }

    workerInFlightRef.current = true;
    const id = `calc_${calculationId}`;
    const { requisitions, candidates, events, users, config } = state.dataStore;
    const productivityInputs = productivityFor(worker, candidates);
    const interviewStore = interviewStoreFor(candidates);
    // The rows this run's HM interview digest covers: the Hiring Managers tab
    // reads it only while it shows these rows (a sync or a source-filter
    // change waits for the next run's digest).
    const hmInterviewsKey = interviewRowsKey(state.dataStore, state.filters.sources);
    // The clock the Worker's held series read, kept beside the trends so the
    // week drawer re-derives a week at the same clock.
    const trendsAsOf = new Date();
    // A slice run carries the store's booked-length medians when they are
    // known here, under this run's store key: the last a store run posted
    // back (or worked out here), kept across new store arrays (a sync, a
    // refresh) until a store run posts newer ones, so a source filter never
    // classifies the whole store again on the main thread. "None to give"
    // (null) holds only for the store it was found on: a later store may
    // have booked lengths. A Worker that holds neither them nor the store asks.
    const kept = storeMediansRef.current;
    const storeLengthMedians = interviewStore && !interviewStore.rowsAreStore && kept
      && (kept.medians !== null || kept.storeKey === interviewStore.storeKey)
      ? { storeKey: interviewStore.storeKey, medians: kept.medians }
      : undefined;
    // Where the admin data window starts (epoch ms); the Worker skips a prior
    // period that would reach before it.
    const windowStartMs = dataWindowStart(config.dataWindowDays, trendsAsOf)?.getTime() ?? null;

    // Does this Worker instance already hold exactly these rows?
    const sent = sentRowsRef.current;
    const reuseRows = !!sent && sent.worker === worker && sent.requisitions === requisitions && sent.candidates === candidates && sent.events === events;
    const rowsKey = reuseRows ? sent!.key : ++rowsKeyCounterRef.current;
    console.log(reuseRows
      ? `[Metrics] Worker: rows unchanged (key=${rowsKey}), sending filters and config only`
      : `[Metrics] Worker: sending ${requisitions.length} reqs, ${candidates.length} cands, ${events.length} events`);

    let ccDataReceived = false;

    // Cleanup helper shared by message handler, error handler, and timeout
    const cleanup = () => {
      worker.removeEventListener('message', messageHandler);
      worker.removeEventListener('error', errorHandler);
      if (workerTimeoutRef.current) {
        clearTimeout(workerTimeoutRef.current);
        workerTimeoutRef.current = null;
      }
      workerInFlightRef.current = false;
      cleanupWorkerRef.current = null;
    };

    // Store cleanup ref so terminateInFlight can clean up listeners/timeouts
    cleanupWorkerRef.current = cleanup;

    // Worker-level error handler — fires immediately on MIME type errors,
    // script load failures, etc. Triggers fallback without waiting for timeout.
    const errorHandler = () => {
      console.warn('[Metrics] Worker error event — immediate fallback to main thread');
      cleanup();
      ++calculationIdRef.current; // invalidate any late Worker messages
      requestAnimationFrame(async () => {
        try {
          if (mainThreadRef.current) await mainThreadRef.current();
        } catch (err) {
          console.error('[Metrics] Fallback after Worker error failed:', err);
          endRun(silentRunRef.current);
        }
      });
    };

    const messageHandler = (event: MessageEvent) => {
      // Ignore stale results
      if (event.data.id !== id) return;
      // The store's booked-length medians belong to the store, not the run:
      // kept even from a run another calculation replaced (the Worker posts
      // them once per medians object, so a dropped post is never resent).
      // A later store's medians are never replaced by an older store's.
      if (event.data.type === 'length-medians') {
        const posted = event.data.data as { storeKey: number; medians: LengthMediansWire | null };
        if (!storeMediansRef.current || posted.storeKey >= storeMediansRef.current.storeKey) storeMediansRef.current = posted;
      }
      // Another calculation started — discard
      if (calculationIdRef.current !== calculationId) {
        cleanup();
        return;
      }

      const { type, data } = event.data;

      // Any message from the Worker proves it's alive — cancel the ack timeout.
      if (workerTimeoutRef.current) {
        clearTimeout(workerTimeoutRef.current);
        workerTimeoutRef.current = null;
      }

      switch (type) {
        case 'ack':
          console.log('[Metrics] Worker: ack received, computation starting');
          break;

        case 'hm-friction':
          console.log('[Metrics] Worker: HM friction done');
          recordResult('hmFriction', data);
          dispatch({ type: 'SET_HM_FRICTION', payload: data });
          dispatch({ type: 'SET_DATA_READY', payload: { hasHMMetrics: true } });
          break;

        case 'overview-base':
          console.log('[Metrics] Worker: overview base done');
          recordResult('overview', data);
          // The base has no prior period and no recruiter rows yet. On a first
          // load it fills an empty screen early; on a silent run (a sync swapped
          // newer rows in) it would replace complete numbers with partial ones
          // for a second: the comparisons and leaderboard blinked out and the
          // page jumped. Silent runs keep the screen until overview-complete.
          if (silentRunRef.current) break;
          dispatch({ type: 'SET_OVERVIEW', payload: data });
          dispatch({ type: 'SET_DATA_READY', payload: { hasOverviewMetrics: true } });
          break;

        case 'overview-complete':
          console.log('[Metrics] Worker: overview + recruiter summaries done');
          recordResult('overview', data);
          dispatch({ type: 'SET_OVERVIEW', payload: data });
          dispatch({ type: 'SET_DATA_READY', payload: { hasOverviewMetrics: true, hasRecruiterMetrics: true } });
          break;

        case 'trends':
          console.log('[Metrics] Worker: trends done');
          recordResult('weeklyTrends', data);
          recordResult('weeklyTrendsAsOf', trendsAsOf);
          dispatch({ type: 'SET_WEEKLY_TRENDS', payload: data, asOf: trendsAsOf });
          dispatch({ type: 'SET_DATA_READY', payload: { hasTrendMetrics: true } });
          break;

        case 'quality':
          console.log('[Metrics] Worker: quality done');
          recordResult('qualityMetrics', data);
          dispatch({ type: 'SET_QUALITY_METRICS', payload: data });
          dispatch({ type: 'SET_DATA_READY', payload: { hasQualityMetrics: true } });
          break;

        case 'recruiter-detail':
          // Phase 8 from full calc: only apply if the Worker happened to have
          // a selectedRecruiterId AND it still matches current selection.
          // selectedRecruiterId is intentionally omitted from full calc postMessage,
          // so this is typically null. Recruiter detail is handled by the fast-path effect.
          if (data && data.recruiterId === selectedRecruiterIdRef.current) {
            dispatch({ type: 'SET_RECRUITER_DETAIL', payload: data });
          }
          break;

        case 'cc-data': {
          ccDataReceived = true;
          console.log('[Metrics] Worker: CC data done');
          const ccData = data?.hmInterviews ? { ...data, hmInterviewsKey } : data;
          recordResult('ccWorkerData', ccData);
          dispatch({ type: 'SET_CC_WORKER_DATA', payload: ccData });
          break;
        }

        case 'complete': {
          cleanup();
          if (loadingSafetyRef.current) {
            clearTimeout(loadingSafetyRef.current);
            loadingSafetyRef.current = null;
          }
          if (!ccDataReceived) {
            console.warn('[Metrics] Worker completed without sending cc-data — CC will compute on main thread');
            dispatch({ type: 'DROP_CC_HM_INTERVIEWS' });
          }
          // Signal that the Worker CC phase is done (either cc-data was sent, or it wasn't).
          // This unblocks useCommandCenterData's production fallback.
          dispatch({ type: 'SET_CC_WORKER_DONE' });
          dispatch({ type: 'SET_DATA_READY', payload: { isFullyReady: true } });
          persistRunResultsRef.current(datasetVersionRef.current);
          endRun(silentRunRef.current);
          console.log('[Metrics] Worker: all calculations complete');
          console.timeEnd('[Ingest] 7-metrics-worker-total');
          if (typeof performance !== 'undefined' && performance.mark) {
            performance.mark('platovue-worker-complete');
            performance.measure('metrics-worker', 'platovue-worker-start', 'platovue-worker-complete');
          }

          // Re-request recruiter detail from fresh Phase 4 cache.
          // Handles the race where user changed recruiter during full calc
          // and the fast-path got stale-cache.
          const rid = selectedRecruiterIdRef.current;
          if (rid) {
            const freshWorker = getMetricsWorker();
            if (freshWorker) {
              const retryId = `detail_retry_${Date.now()}`;
              const retryHandler = (evt: MessageEvent) => {
                if (evt.data.id !== retryId) return;
                if (evt.data.type === 'ack') return; // the reply follows; keep listening
                freshWorker.removeEventListener('message', retryHandler);
                clearTimeout(retryCleanup);
                if (evt.data.type === 'recruiter-detail' &&
                    evt.data.data?.recruiterId === selectedRecruiterIdRef.current) {
                  dispatch({ type: 'SET_RECRUITER_DETAIL', payload: evt.data.data });
                }
              };
              // Safety: clean up listener if Worker doesn't respond within 5s
              const retryCleanup = setTimeout(() => {
                freshWorker.removeEventListener('message', retryHandler);
              }, 5000);
              freshWorker.addEventListener('message', retryHandler);
              freshWorker.postMessage({
                type: 'recruiter-detail',
                id: retryId,
                datasetVersion: datasetVersionRef.current,
                selectedRecruiterId: rid,
              });
            }
          }
          break;
        }

        case 'rows-required':
          // The Worker no longer holds the rows we thought it had (a fresh
          // instance, or a different row set). Send them once and carry on.
          // A Worker that asks again after receiving them is broken: fall
          // back to the main thread rather than loop.
          cleanup();
          sentRowsRef.current = null;
          if (reuseRows) {
            console.log('[Metrics] Worker: rows required, resending the dataset');
            runInWorkerRef.current?.(calculationId);
          } else {
            console.error('[Metrics] Worker asked for rows it was just sent; falling back to main thread');
            requestAnimationFrame(async () => {
              try {
                if (mainThreadRef.current) await mainThreadRef.current();
              } catch (err) {
                console.error('[Metrics] Fallback after rows-required failed:', err);
                endRun(silentRunRef.current);
              }
            });
          }
          break;

        case 'established-required':
          // The Worker no longer holds the store's sourcer ids it was said to
          // (a fresh instance, or a run that failed before working them out).
          // Send the ids themselves: the next message cannot ask again.
          cleanup();
          establishedHeldRef.current = null;
          console.log('[Metrics] Worker: store sourcer ids required, sending them');
          runInWorkerRef.current?.(calculationId);
          break;

        case 'length-medians':
          // A run on the store rows built the store's booked-length medians:
          // kept above, before the stale check, for slice runs on a Worker
          // that never saw the store.
          break;

        case 'medians-required': {
          // The Worker is on a source-filtered slice and holds no store
          // medians (a fresh instance, or a filter from the first load). Send
          // the ones kept here; only when none are kept (no store run yet
          // this session, or the last store had none to give) work them out
          // from the store: a whole-store pass on the main thread
          // (feedback_main_thread_budget), so once while medians exist.
          // The next message cannot ask again.
          cleanup();
          const storeKey = interviewStore?.storeKey;
          const store = storeCandidatesRef.current;
          const storeRows = storeEventsRef.current;
          let medians: LengthMediansWire | null = storeMediansRef.current?.medians ?? null;
          if (!medians && store && storeRows) {
            try {
              const built = interviewContextOf(storeRows, store, trendsAsOf, {
                countScorecardOnly: config.countScorecardOnlyInterviews ?? true,
                timezone: config.timezone,
                interviewSteps: config.interviewSteps,
                users,
                bookedKits: bookedKitsRef.current,
              }).lengthMedians;
              medians = built ? lengthMediansToWire(built) : null;
            } catch (err) {
              console.error('[Metrics] store interview-length medians failed:', err);
            }
          }
          if (storeKey !== undefined) storeMediansRef.current = { storeKey, medians };
          console.log('[Metrics] Worker: store interview-length medians required, sending them');
          runInWorkerRef.current?.(calculationId);
          break;
        }

        case 'error':
          cleanup();
          console.error('[Metrics] Worker computation error:', event.data.error);
          console.log('[Metrics] Falling back to main thread after Worker error');
          requestAnimationFrame(async () => {
            try {
              if (mainThreadRef.current) await mainThreadRef.current();
            } catch (err) {
              console.error('[Metrics] Fallback after Worker computation error failed:', err);
              endRun(silentRunRef.current);
            }
          });
          break;
      }
    };

    worker.addEventListener('message', messageHandler);
    worker.addEventListener('error', errorHandler);

    try {
      if (reuseRows) {
        worker.postMessage({
          type: 'calculate',
          id,
          datasetVersion: datasetVersionRef.current,
          rowsKey,
          users,
          config,
          filters: state.filters,
          interviewStages,
          bookedKits: bookedKitsRef.current ? [...bookedKitsRef.current].sort() : undefined,
          interviewStore,
          storeLengthMedians,
          productivity: productivityInputs,
          heldAsOf: trendsAsOf.getTime(),
          dataWindowStart: windowStartMs,
        });
        if (typeof performance !== 'undefined' && performance.mark) {
          performance.mark('platovue-worker-start');
        }
        console.time('[Ingest] 7-metrics-worker-total');
        return true;
      }
      // Convert Date objects to epoch numbers before structured clone.
      // Numbers are ~20x cheaper to clone than Dates. We mutate in place
      // (safe: postMessage clone is synchronous) and restore in finally.
      console.time('[Metrics] Worker: epochify');
      const d2e = (d: any): any => d instanceof Date ? d.getTime() : d;
      for (const r of requisitions) {
        r.opened_at = d2e(r.opened_at);
        r.closed_at = d2e(r.closed_at);
        r.target_start_date = d2e(r.target_start_date);
      }
      for (const c of candidates) {
        c.applied_at = d2e(c.applied_at);
        c.first_contacted_at = d2e(c.first_contacted_at);
        c.current_stage_entered_at = d2e(c.current_stage_entered_at);
        c.hired_at = d2e(c.hired_at);
        c.offer_extended_at = d2e(c.offer_extended_at);
        c.offer_accepted_at = d2e(c.offer_accepted_at);
        c.rejected_at = d2e(c.rejected_at);
        c.withdrawn_at = d2e(c.withdrawn_at);
        c.offer_declined_at = d2e(c.offer_declined_at);
      }
      for (const e of events) {
        e.event_at = d2e(e.event_at);
      }
      console.timeEnd('[Metrics] Worker: epochify');

      console.time('[Metrics] Worker: postMessage');
      worker.postMessage({
        type: 'calculate',
        id,
        datasetVersion: datasetVersionRef.current,
        rowsKey,
        requisitions,
        candidates,
        events,
        users,
        config,
        filters: state.filters,
        interviewStages,
        bookedKits: bookedKitsRef.current ? [...bookedKitsRef.current].sort() : undefined,
        interviewStore,
        storeLengthMedians,
        productivity: productivityInputs,
        heldAsOf: trendsAsOf.getTime(),
        dataWindowStart: windowStartMs,
        // selectedRecruiterId intentionally omitted — recruiter detail comes
        // exclusively from the fast-path recruiter-detail effect to prevent
        // stale Phase 8 output from overwriting the current selection.
      });
      sentRowsRef.current = { worker, key: rowsKey, requisitions, candidates, events };
      console.timeEnd('[Metrics] Worker: postMessage');
      if (typeof performance !== 'undefined' && performance.mark) {
        performance.mark('platovue-worker-start');
      }
      console.time('[Ingest] 7-metrics-worker-total');
    } catch (err) {
      console.error('[Metrics] Worker: postMessage failed:', err);
      cleanup();
      return false;
    } finally {
      // Restore epoch numbers back to Date objects on state arrays.
      // postMessage structured clone is synchronous, so this is safe.
      const e2d = (v: any): any => typeof v === 'number' ? new Date(v) : v;
      if (!reuseRows) for (const r of requisitions) {
        r.opened_at = e2d(r.opened_at);
        r.closed_at = e2d(r.closed_at);
        r.target_start_date = e2d(r.target_start_date);
      }
      if (!reuseRows) for (const c of candidates) {
        c.applied_at = e2d(c.applied_at);
        c.first_contacted_at = e2d(c.first_contacted_at);
        c.current_stage_entered_at = e2d(c.current_stage_entered_at);
        c.hired_at = e2d(c.hired_at);
        c.offer_extended_at = e2d(c.offer_extended_at);
        c.offer_accepted_at = e2d(c.offer_accepted_at);
        c.rejected_at = e2d(c.rejected_at);
        c.withdrawn_at = e2d(c.withdrawn_at);
        c.offer_declined_at = e2d(c.offer_declined_at);
      }
      if (!reuseRows) for (const e of events) {
        e.event_at = e2d(e.event_at);
      }
    }

    return true;
  }, [state.dataStore, state.filters, dispatch, endRun, recordResult, interviewStages]);

  // Keep Worker ref in sync
  runInWorkerRef.current = runInWorker;

  // ===== EFFECT: trigger recalculation on data/filter changes =====
  // Dependencies are stable values only (not callbacks) to prevent spurious refires.
  // Callbacks are accessed through refs which are always current.
  useEffect(() => {
    if (state.dataStore.requisitions.length === 0) return;

    // Deduplication: skip if data/filters/config haven't actually changed.
    // The datasetVersion includes lastImportAt, all filters, and config JSON,
    // so it changes iff the computation inputs change.
    const currentVersion = datasetVersionRef.current;
    if (currentVersion === lastComputedVersionRef.current) {
      console.log(`[Metrics] Effect fired but datasetVersion unchanged — skipping`);
      return;
    }

    // Skip rule: HYDRATE_SNAPSHOT already put this exact version's results on
    // screen (`metricsVersion === dataVersion|filters === datasetVersion`), so
    // there is nothing to compute. Claim the version so a later filter change
    // still triggers a run.
    if (hydratedMetricsVersionRef.current === currentVersion) {
      lastComputedVersionRef.current = currentVersion;
      paintedWithoutComputeRef.current = true;
      console.log('[Metrics] Painted from snapshot — nothing to compute');
      return;
    }

    // Claim this version immediately to prevent cascading re-fires
    // from coalesced dispatches (IMPORT_DATA + SET_CONFIG + SET_DATA_HEALTH).
    lastComputedVersionRef.current = currentVersion;
    paintedWithoutComputeRef.current = false;
    runActiveRef.current = true;

    // Clear pending timers
    if (metricsDebounceRef.current) clearTimeout(metricsDebounceRef.current);
    if (workerTimeoutRef.current) {
      clearTimeout(workerTimeoutRef.current);
      workerTimeoutRef.current = null;
    }
    if (loadingSafetyRef.current) {
      clearTimeout(loadingSafetyRef.current);
      loadingSafetyRef.current = null;
    }

    // A silent run replaces numbers the user is already reading: no skeleton
    // and no app-wide bar, just the sidebar's freshness line and a quiet
    // "Updated" when it lands.
    const silent = silentRecomputeRef.current;
    silentRunRef.current = silent;
    // Stated every run, not only the silent ones: a loud run that supersedes a
    // silent one has to clear `refreshing`, or it never clears.
    dispatch({ type: 'SET_REFRESHING', payload: silent });
    if (silent) {
      // Consumed: the next run is only silent if something asks for it again.
      dispatch({ type: 'SET_SILENT_RECOMPUTE', payload: false });
    } else {
      // Show loading state immediately
      dispatch({ type: 'SET_LOADING', payload: true });
    }

    // Safety net: if the run hasn't ended after 30s, force it. This prevents
    // the UI from being stuck on "Loading..." indefinitely if Worker + main
    // thread + all fallback paths somehow all fail.
    loadingSafetyRef.current = setTimeout(() => {
      console.warn('[Metrics] Safety timeout (30s) — force-clearing loading state');
      endRun(silent);
      // Release the CC gate too. Screens skeleton while `workerCCDone` is
      // false (see useMetricsReadiness); if every path failed we must fall
      // through to the main-thread computation and the real empty states
      // rather than pulse forever.
      dispatch({ type: 'DROP_CC_HM_INTERVIEWS' });
      dispatch({ type: 'SET_CC_WORKER_DONE' });
    }, 30_000);

    // Increment calculation ID to invalidate any in-flight results
    const calcId = ++calculationIdRef.current;

    console.log(`[Metrics] Effect fired (id=${calcId}): ${state.dataStore.requisitions.length} reqs, ${state.dataStore.candidates.length} cands, ${state.dataStore.events.length} events`);

    // Short debounce to coalesce rapid state changes (filter updates, etc.)
    // Trigger Worker creation early so MIME errors can fire during the debounce.
    // This avoids wasting 600ms+ on JSON.stringify for a Worker that will fail.
    getMetricsWorker();

    metricsDebounceRef.current = setTimeout(() => {
      if (calculationIdRef.current !== calcId) return; // stale

      // Yield to browser so React can paint imported data before the
      // expensive Worker structured clone blocks the main thread.
      // rAF schedules for next frame; setTimeout(0) defers past the paint.
      requestAnimationFrame(() => { setTimeout(() => {
        if (calculationIdRef.current !== calcId) return; // stale after yield

        console.log(`[Metrics] Debounce fired (id=${calcId}), trying Worker...`);

        // Try Worker first — runs entirely off main thread
        const workerStarted = runInWorkerRef.current?.(calcId) ?? false;

        if (!workerStarted) {
          // Fallback: run on main thread with yields
          console.log('[Metrics] Worker unavailable, computing on main thread');
          requestAnimationFrame(async () => {
            if (calculationIdRef.current !== calcId) return;
            try {
              if (mainThreadRef.current) await mainThreadRef.current();
            } catch (err) {
              console.error('[Metrics] Main thread fallback failed:', err);
              endRun(silent);
            }
          });
        } else {
          // Safety timeout: if Worker doesn't respond, fall back to main thread.
          // This catches: Worker crash during init, import errors, hangs, etc.
          workerTimeoutRef.current = setTimeout(() => {
            if (calculationIdRef.current === calcId) {
              console.warn(`[Metrics] Worker timeout (${WORKER_ACK_TIMEOUT_MS / 1000}s), falling back to main thread`);
              // Invalidate Worker results so they're discarded if they arrive later
              ++calculationIdRef.current;
              requestAnimationFrame(async () => {
                try {
                  if (mainThreadRef.current) await mainThreadRef.current();
                } catch (err) {
                  console.error('[Metrics] Main thread fallback after timeout failed:', err);
                  endRun(silent);
                }
              });
            }
          }, WORKER_ACK_TIMEOUT_MS);
        }
      }, 0); });
    }, 300);

    // NOTE: no cleanup that clears the timers here. SET_FILTERS always allocates
    // a new filters object, so this effect re-runs on a no-op "Clear all filters"
    // and the cleanup would tear down the in-flight Worker-ack fallback (5s) and
    // the force-clear safety net (30s) before the datasetVersion dedupe returns
    // early — leaving a permanent spinner if the Worker then died. A run that
    // actually starts a calculation clears the stale timers itself (above), and
    // every scheduled callback is gated on calculationIdRef. Unmount teardown
    // lives in its own effect below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.dataStore.lastImportAt, state.dataStore.dataVersion, state.filters, state.dataStore.config, dispatch, endRun]);

  // Unmount-only teardown for the pipeline timers.
  useEffect(() => () => {
    productivityCleanupRef.current?.();
    if (metricsDebounceRef.current) {
      clearTimeout(metricsDebounceRef.current);
      metricsDebounceRef.current = null;
    }
    if (workerTimeoutRef.current) {
      clearTimeout(workerTimeoutRef.current);
      workerTimeoutRef.current = null;
    }
    if (loadingSafetyRef.current) {
      clearTimeout(loadingSafetyRef.current);
      loadingSafetyRef.current = null;
    }
  }, []);

  // ===== EFFECT: recruiter selection (lightweight, Worker fast path) =====
  // Separated from the main effect so selecting a recruiter doesn't trigger
  // a full 9-phase recalculation. In production, sends a 'recruiter-detail'
  // message that uses cached Phase 4 indexes (~50ms vs ~20s).
  useEffect(() => {
    if (!state.selectedRecruiterId) {
      dispatch({ type: 'SET_RECRUITER_DETAIL', payload: null });
      return;
    }

    // Try Worker fast path (production only — dev has no Worker)
    const worker = getMetricsWorker();
    if (worker) {
      const detailId = `detail_${Date.now()}`;
      let cleaned = false;

      const handler = (event: MessageEvent) => {
        if (event.data.id !== detailId) return;
        if (event.data.type === 'ack') return; // the reply follows; keep listening
        cleanup();

        if (event.data.type === 'recruiter-detail') {
          // Gate: only dispatch if data still matches current selection
          if (event.data.data?.recruiterId === selectedRecruiterIdRef.current) {
            dispatch({ type: 'SET_RECRUITER_DETAIL', payload: event.data.data });
          }
        } else if (event.data.type === 'stale-cache') {
          if (paintedWithoutComputeRef.current) {
            // The numbers came from a snapshot, so no pass ever built the
            // Worker's Phase 4 indexes. Build them now — quietly, because
            // everything on screen is still valid while it runs.
            console.log('[Metrics] recruiter-detail: no Phase 4 cache after a snapshot paint — computing quietly');
            runCalculationRef.current?.(true);
          } else {
            // Keep last recruiter detail — a full calculate is in-flight and
            // will produce new Phase 4 indexes + recruiter detail.
            console.log('[Metrics] recruiter-detail: stale cache, keeping last detail');
          }
        }
      };

      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        worker.removeEventListener('message', handler);
      };

      worker.addEventListener('message', handler);
      try {
        worker.postMessage({
          type: 'recruiter-detail',
          id: detailId,
          datasetVersion: datasetVersionRef.current,
          selectedRecruiterId: state.selectedRecruiterId,
        });
      } catch {
        cleanup();
      }

      return cleanup;
    }

    // Dev mode / no Worker: compute the summary for the selected recruiter from
    // the cached groupings — exactly what the Worker's fast path does. Reading
    // overview.recruiterSummaries instead would return null for quiet recruiters
    // (that list is filtered to hires/offers/load), so the same recruiter showed
    // a detail pane in production and "no data" in dev.
    const cache = mainThreadPhase4Ref.current;
    if (!cache || cache.datasetVersion !== datasetVersionRef.current) {
      if (paintedWithoutComputeRef.current) {
        // Painted from a snapshot: nothing has grouped these rows yet.
        console.log('[Metrics] recruiter-detail: no main-thread cache after a snapshot paint — computing quietly');
        runCalculationRef.current?.(true);
        return;
      }
      // A full calculation is in flight (or hasn't run yet); it will produce the
      // detail. Keep the last one, same as the Worker's 'stale-cache' response.
      console.log('[Metrics] recruiter-detail: stale main-thread cache, keeping last detail');
      return;
    }

    const rid = state.selectedRecruiterId;
    const cachedRow = cache.summariesById.get(rid);
    if (cachedRow) {
      // Serve the leaderboard row verbatim — same numbers the clicked row showed.
      dispatch({ type: 'SET_RECRUITER_DETAIL', payload: cachedRow });
      return;
    }
    const rReqs = cache.reqsByRecruiter.get(rid) || EMPTY_ARRAY as Requisition[];
    const rCands = cache.candidatesByRecruiter.get(rid) || EMPTY_ARRAY as Candidate[];
    const rEvents = cache.eventsByRecruiter.get(rid) || EMPTY_ARRAY as Event[];
    const rNormEvents = cache.normalizedEventsByRecruiter.get(rid) || EMPTY_ARRAY as NormalizedEvent[];
    const rCredited = new Set(rCands.map(c => c.candidate_id));
    const rScreens = cache.screensByPerformer.get(rid) ?? EMPTY_ARRAY as ScreenUnit[];
    const detail = calculateRecruiterSummary(
      rid, rReqs, rCands, rEvents, rNormEvents, cache.users,
      cache.filters, cache.config, cache.complexityScores, cache.hmWeights,
      detailEventIndex(rEvents, rScreens, cache.events), cache.datasetHasOutreachEvents, rCredited,
      cache.screenClock.screenMaturityHours, rScreens,
      { recordedStages: cache.funnelStagesRecorded, candidates: cache.candidates },
      cache.screenClock.heldBookings, cache.screenClock.asOf, cache.screenClock.lengthMedians,
      cache.interviews
    );
    dispatch({ type: 'SET_RECRUITER_DETAIL', payload: detail });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.selectedRecruiterId, dispatch]);

  /**
   * Start a full pass outside the effect. `silent` runs it behind the numbers
   * already on screen (no skeleton, no bar); otherwise it is a normal run and the
   * screens skeleton while it works.
   */
  const runCalculation = useCallback((silent: boolean) => {
    if (state.dataStore.requisitions.length === 0) return;
    // Force recompute by clearing the dedup version
    lastComputedVersionRef.current = '';
    paintedWithoutComputeRef.current = false;
    runActiveRef.current = true;
    silentRunRef.current = silent;
    dispatch({ type: 'SET_REFRESHING', payload: silent });
    if (!silent) {
      dispatch({ type: 'SET_LOADING', payload: true });
    }

    // Safety net: force the run to end if nothing resolves within 30s
    if (loadingSafetyRef.current) clearTimeout(loadingSafetyRef.current);
    loadingSafetyRef.current = setTimeout(() => {
      console.warn('[Metrics] runCalculation safety timeout (30s) — force-clearing loading state');
      endRun(silent);
    }, 30_000);

    const calcId = ++calculationIdRef.current;
    const workerStarted = runInWorkerRef.current?.(calcId) ?? false;
    if (!workerStarted) {
      requestAnimationFrame(async () => {
        try {
          if (mainThreadRef.current) await mainThreadRef.current();
        } catch (err) {
          console.error('[Metrics] Manual refresh failed:', err);
          endRun(silent);
        }
      });
    } else {
      // Worker ack timeout — fall back if Worker doesn't respond
      if (workerTimeoutRef.current) clearTimeout(workerTimeoutRef.current);
      workerTimeoutRef.current = setTimeout(() => {
        if (calculationIdRef.current === calcId) {
          console.warn(`[Metrics] runCalculation Worker timeout (${WORKER_ACK_TIMEOUT_MS / 1000}s), falling back`);
          ++calculationIdRef.current;
          requestAnimationFrame(async () => {
            try {
              if (mainThreadRef.current) await mainThreadRef.current();
            } catch (err) {
              console.error('[Metrics] Fallback after refresh timeout failed:', err);
              endRun(silent);
            }
          });
        }
      }, WORKER_ACK_TIMEOUT_MS);
    }
  }, [state.dataStore.requisitions.length, dispatch, endRun]);
  runCalculationRef.current = runCalculation;

  // Manual invocation (e.g., StageMappingSettingsV2) — a config edit is an
  // explicit action, so it shows the normal loading state.
  const refreshMetrics = useCallback(() => runCalculation(false), [runCalculation]);

  // ===== PRODUCTIVITY ONLY: new Juicebox people for the report on screen =====
  // The Juicebox people change nothing but the Productivity report, so they
  // re-work only it, from the inputs of the run that built the report on
  // screen (same rows, clock, scores and filters): the Worker's `productivity`
  // message, or the main-thread run's kept inputs. When neither holds that
  // run (a snapshot paint, a Worker that was replaced), the whole pass runs
  // quietly, once per version and set of people, so a report that cannot be
  // built never loops.
  const productivityPendingRef = useRef<string | null>(null);
  const productivityFullRunRef = useRef<string | null>(null);
  const reworkProductivity = useCallback((requestKey: string) => {
    const version = datasetVersionRef.current;
    const inputs = productivityRef.current;
    const sourcerIds = inputs?.sourcerIds;
    const recentSourcerIds = inputs?.recentSourcerIds;
    const request = ++productivityRequestRef.current;
    const calcId = calculationIdRef.current;
    productivityPendingRef.current = requestKey;
    // A run started since, or a later request, answers instead.
    const current = () => productivityRequestRef.current === request && calculationIdRef.current === calcId && datasetVersionRef.current === version;
    const settle = () => {
      if (productivityRequestRef.current === request) productivityPendingRef.current = null;
    };
    const fullRun = () => {
      settle();
      if (!current() || productivityFullRunRef.current === requestKey) return;
      productivityFullRunRef.current = requestKey;
      runCalculationRef.current?.(true);
    };
    const land = (report: RecruiterProductivityReport) => {
      settle();
      if (!current()) return;
      dispatch({ type: 'REPLACE_PRODUCTIVITY_REPORT', payload: report });
      // The snapshot of this run carries the report the next visit paints.
      const results = runResultsRef.current;
      if (results?.version === version && results.ccWorkerData) {
        results.ccWorkerData = { ...results.ccWorkerData, recruiterProductivity: report };
        persistRunResultsRef.current(version);
      }
    };

    const worker = getMetricsWorker();
    if (!worker) {
      const kept = mainThreadProductivityRef.current;
      if (!kept || kept.datasetVersion !== version) {
        fullRun();
        return;
      }
      try {
        land(measureRecruiterProductivity({ ...kept.input, sourcerIds, recentSourcerIds }));
      } catch (err) {
        settle();
        console.error('[Metrics] recruiter productivity failed:', err);
      }
      return;
    }

    const id = `productivity_${request}`;
    let ackTimer: NodeJS.Timeout | null = null;
    const cleanup = () => {
      worker.removeEventListener('message', handler);
      if (ackTimer) clearTimeout(ackTimer);
      ackTimer = null;
      if (productivityCleanupRef.current === cleanup) productivityCleanupRef.current = null;
    };
    productivityCleanupRef.current?.();
    productivityCleanupRef.current = cleanup;
    const handler = (event: MessageEvent) => {
      if (event.data.id !== id) return;
      if (event.data.type === 'ack') {
        if (ackTimer) clearTimeout(ackTimer);
        ackTimer = null;
        return;
      }
      cleanup();
      if (event.data.type === 'productivity') land(event.data.data);
      else fullRun(); // stale-cache: this Worker did not build the report on screen; error: let the whole pass try
    };
    worker.addEventListener('message', handler);
    ackTimer = setTimeout(() => { cleanup(); fullRun(); }, WORKER_ACK_TIMEOUT_MS);
    try {
      worker.postMessage({ type: 'productivity', id, datasetVersion: version, sourcerIds, recentSourcerIds });
    } catch {
      cleanup();
      fullRun();
    }
  }, [dispatch]);

  // ===== EFFECT: a Juicebox sourcer the report was built without =====
  // The Productivity page passes the people Juicebox matched once outreach
  // loads, which can be after the report on screen was built. In the range,
  // with no Recruiters filter, the page reads their cells from the report's
  // own rows, so nothing needs to run; under a filter the report holds only
  // the selected people's items, so a selected sourcer it was not given has
  // no row and no counts. The recent weeks' rows come only from the report,
  // so a recent-weeks person it was not given and has no row for needs a
  // new report with or without a filter. Re-work it (reworkProductivity)
  // once the pipeline is idle. The report records the ids it was given, so
  // this cannot loop.
  const sourcerKey = [...(productivity?.sourcerIds ?? [])].sort().join('\u0000');
  const recentSourcerKey = [...(productivity?.recentSourcerIds ?? [])].sort().join('\u0000');
  const productivityReport = productivityReportOf(state);
  useEffect(() => {
    if (runActiveRef.current || state.isLoading || state.refreshing || !productivityReport) return;
    if (!sourcerKey && !recentSourcerKey) return;
    const selected = productivityReport.selection ? new Set(productivityReport.selection) : null;
    const inputs = productivityRef.current;
    const given = new Set(productivityReport.sourcerIds ?? []);
    const missing = !!selected && (inputs?.sourcerIds ?? []).some(id => selected.has(id) && !given.has(id));
    const givenRecent = new Set(productivityReport.recentSourcerIds ?? []);
    const recentRows = productivityReport.recentRowKinds ?? {};
    const missingRecent = (inputs?.recentSourcerIds ?? [])
      .some(id => (!selected || selected.has(id)) && !givenRecent.has(id) && !(id in recentRows));
    if (!missing && !missingRecent) return;
    const requestKey = `${datasetVersionRef.current}\u0001${sourcerKey}\u0001${recentSourcerKey}`;
    if (productivityPendingRef.current === requestKey) return; // already on its way
    reworkProductivity(requestKey);
  }, [sourcerKey, recentSourcerKey, productivityReport, state.isLoading, state.refreshing, reworkProductivity]);

  return { refreshMetrics };
}
