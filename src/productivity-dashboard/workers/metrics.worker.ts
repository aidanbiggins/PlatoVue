/**
 * Metrics Calculation Worker
 *
 * Runs the ENTIRE metrics pipeline off the main thread to eliminate
 * "Page Unresponsive" dialogs with large datasets (56K+ candidates).
 *
 * Receives raw data via postMessage, runs all calculations, and posts
 * results back progressively so the UI updates as each metric completes.
 *
 * Date handling: structured clone preserves Date objects, but dates from
 * Supabase arrive as ISO strings. We rehydrate them here if needed.
 */

// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday: the chart said 8 for one week and
// the drawer listed 1 from the week before it.
import '../../weekStart';
import { normalizeEventStages } from '../services/stageNormalization';
import type { NormalizedEvent } from '../services/stageNormalization';
import {
  buildEventIndex,
  calculateOverviewMetrics,
  calculateRecruiterSummaries,
  calculateRecruiterSummary,
  calculateFunnelConversionMetrics,
  calculateTeamScreenYield,
  calculateTimeAttribution,
  calculateWeeklyTrends,
  collectScreensByPerformer,
  datasetRecordsOutreach,
  funnelStagesRecorded,
  isOnRecruiterBoard,
  screenYieldClockFor,
  type EventIndex,
  type ScreenUnit,
  type ScreenYieldClock,
} from '../services/metricsEngine';
import { buildPriorPeriods, earliestRecordMs, priorPeriodWindow } from '../services/priorPeriod';
import {
  calculateHMFrictionMetrics,
  createHMWeightsMap,
  calculateAllComplexityScores,
} from '../services/complexityScoring';
import { calculateQualityMetrics } from '../services/qualityMetrics';
import { assessReqHealth } from '../services/reqHealthService';
import { DEFAULT_HYGIENE_SETTINGS } from '../types/dataHygieneTypes';
import { buildHMFactTables, hmInterviewDigestForCandidates, hmInterviewDigestOf } from '../services/hmFactTables';
import { buildHMReqRollups, buildHMRollups, calculatePendingActions } from '../services/hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../config/hmRules';
import { analyzeWorkload, DEFAULT_WORKLOAD_CONFIG } from '../services/lifecycleWorkloadService';
import { observeScreenLoad, type ScreenSittings } from '../services/screenLoad';
import { lengthMediansFromWire, lengthMediansToWire, type LengthMediansWire } from '../services/interviewLengthWire';
import { measureHiringRunway } from '../services/hiringRunwayService';
import { measurePace } from '../services/paceService';
import { runwayTrackRecord } from '../services/runwayTrackRecord';
import { commandCenterScopedRows, commandCenterScopeKey } from '../services/commandCenterScope';
import {
  establishedSourcerIdsOf,
  measureRecruiterProductivity,
  type ProductivityRunInputs,
  type RecruiterProductivityInput,
} from '../services/recruiterProductivityService';
import type { RecruiterProductivityReport } from '../types/recruiterProductivityTypes';
import type {
  Requisition,
  Candidate,
  CanonicalStage,
  Event,
  User,
  MetricFilters,
  RecruiterSummary,
  CCWorkerData,
} from '../types';
import type { DashboardConfig } from '../types/config';
import type { HMWorkloadMetrics } from '../types/workloadTypes';
import type { InterviewStagesRecorded } from '../services/interviewCalendarService';
import { interviewContextOf, type InterviewContext } from '../services/interviewContext';
import { hmInterviewSourceOf, sittingRulesOf, type HMInterviewSource } from '../services/hmHeldInterviews';
import type { HMInterviewDigest } from '../types/hmTypes';
import type { BookedLengthMedians } from '../services/interviewLength';
import { getCandidateRecruiterId } from '../services/enrichment/selectors';

/* eslint-disable no-restricted-globals */
const ctx: Worker = self as any;

console.log('[Metrics Worker] Module loaded successfully');

// ===== HELPERS =====

function groupByRecruiter<T>(
  items: T[],
  getRecruiterId: (item: T) => string | undefined
): Map<string, T[]> {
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

/**
 * Ensure a value is a Date. Mutates in place where possible to avoid
 * creating 300K+ new objects for large datasets.
 */
function ensureDate(v: any): Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'number') return new Date(v);
  if (typeof v === 'string') return new Date(v);
  return null;
}

/**
 * Rehydrate dates IN PLACE — avoids creating 300K+ new objects via spread.
 * Structured clone preserves Date objects, so for most fields this is a no-op.
 * For JSON-serialized payloads, string dates are converted to Date objects.
 */
function rehydrateDatesInPlace(
  requisitions: any[],
  candidates: any[],
  events: any[],
  filters: any
): void {
  for (const r of requisitions) {
    r.opened_at = ensureDate(r.opened_at);
    r.closed_at = ensureDate(r.closed_at);
    r.target_start_date = ensureDate(r.target_start_date);
  }

  for (const c of candidates) {
    c.applied_at = ensureDate(c.applied_at);
    c.first_contacted_at = ensureDate(c.first_contacted_at);
    c.current_stage_entered_at = ensureDate(c.current_stage_entered_at);
    c.hired_at = ensureDate(c.hired_at);
    c.offer_extended_at = ensureDate(c.offer_extended_at);
    c.offer_accepted_at = ensureDate(c.offer_accepted_at);
    c.rejected_at = ensureDate(c.rejected_at);
    c.withdrawn_at = ensureDate(c.withdrawn_at);
    c.offer_declined_at = ensureDate(c.offer_declined_at);
  }

  for (const e of events) {
    e.event_at = ensureDate(e.event_at);
  }

  if (filters.dateRange) {
    filters.dateRange.startDate = ensureDate(filters.dateRange.startDate) ?? filters.dateRange.startDate;
    filters.dateRange.endDate = ensureDate(filters.dateRange.endDate) ?? filters.dateRange.endDate;
  }
}

// ===== MESSAGE TYPES =====

interface CalculateMessage {
  type: 'calculate' | 'calculate-json';
  id: string;
  datasetVersion?: string;
  /**
   * Identifies the row set. When the rows are omitted the Worker reuses the
   * rows it retained under this key, or answers `rows-required` if it has
   * none, and the main thread sends them once more.
   */
  rowsKey?: number;
  // Structured clone path
  requisitions?: any[];
  candidates?: any[];
  events?: any[];
  users?: User[];
  config?: DashboardConfig;
  filters?: any;
  selectedRecruiterId?: string | null;
  /**
   * Which stages the loaded data records interviews at, asked by the main
   * thread of the store before the source filter (these rows may be a
   * channel's slice). Omitted, the rows here are asked.
   */
  interviewStages?: InterviewStagesRecorded;
  /**
   * The interview kits ever booked (bookedKitsOf), asked by the main thread
   * of the same store as `interviewStages`, sorted. A list, not a Set: the
   * JSON path cannot carry a Set. Omitted, the rows here are asked.
   */
  bookedKits?: string[];
  /**
   * Which store the rows belong to (a key the main thread gives each store
   * candidates array) and whether they are that store, not a source-filtered
   * slice. The booked-length medians are built only on the store rows and
   * kept under the key for slice runs. Omitted: no medians on this run.
   */
  interviewStore?: { storeKey: number; rowsAreStore: boolean };
  /**
   * The store's booked-length medians in wire form, for a run on a slice
   * when this Worker may not hold them (the main thread keeps the ones a
   * store run posted back, `length-medians`, or works them out once when
   * asked, `medians-required`). `medians` null: the store has none to give;
   * the run goes on with lengths of unbooked screens unknown.
   */
  storeLengthMedians?: { storeKey: number; medians: LengthMediansWire | null };
  /**
   * What the Productivity report (Phase 9g) asks of the main thread: whether
   * the store before the source filter records FINAL interviews and source
   * credits, who it shows sourcing (establishedSourcerIdsOf, any date, or
   * `establishedSourcersOf`: work it out here), and the PlatoVue people
   * Juicebox matched with outreach in the range and in the recent weeks (the
   * main thread holds the outreach). Omitted, the rows here are asked and no
   * one is added.
   */
  productivity?: ProductivityRunInputs;
  /** The clock (epoch ms) the held series read; the main thread keeps it beside the trends. */
  heldAsOf?: number;
  /**
   * The first whole day the admin data window loads (epoch ms), null or
   * omitted with no window. A prior period that would start before it is
   * skipped: those rows were never loaded.
   */
  dataWindowStart?: number | null;
  // JSON string path (faster for large payloads)
  json?: string;
}

interface RecruiterDetailMessage {
  type: 'recruiter-detail';
  id: string;
  datasetVersion: string;
  selectedRecruiterId: string;
}

/**
 * The Productivity report again with other Juicebox-matched people, nothing
 * else: the Productivity page passes them once outreach loads, often after
 * the run that built the report on screen. Answered from that run's inputs
 * (cachedProductivityRun), or `stale-cache` when this Worker did not build
 * the version on screen.
 */
interface ProductivityMessage {
  type: 'productivity';
  id: string;
  datasetVersion: string;
  sourcerIds?: string[];
  recentSourcerIds?: string[];
}

/**
 * The event index for a recruiter computed outside the leaderboard: their
 * own-req events plus every event of a candidate they screened, wherever it
 * sits. Screen yield asks what happened to the candidate after the screen. A
 * quiet recruiter's screens are mostly on other people's reqs, so with only
 * their own-req events every matured screen read as missed while the
 * leaderboard, which reads the whole index, called the same screen advanced.
 */
function detailEventIndex(ownReqEvents: Event[], screens: readonly ScreenUnit[], events: Event[]): EventIndex {
  if (screens.length === 0) return buildEventIndex(ownReqEvents);
  const own = new Set(ownReqEvents);
  const screened = new Set(screens.map(s => s.candidateId));
  return buildEventIndex(events.filter(e => own.has(e) || screened.has(e.candidate_id)));
}

// ===== RETAINED ROWS =====
// The last row set this Worker was sent, so a filter or config change does
// not have to clone 100k candidates and 200k events across the thread
// boundary again. Rows are already rehydrated (Date objects).
let retainedRows: { key: number; requisitions: any[]; candidates: any[]; events: any[] } | null = null;

/**
 * Who the store before the source filter shows sourcing
 * (establishedSourcerIdsOf), worked out here from a run whose rows were that
 * store and kept under the main thread's store key, so a run on a
 * source-filtered slice can read it without the main thread walking the
 * store (`establishedSourcersOf`).
 */
let storeEstablished: { storeKey: number; ids: string[] } | null = null;
// The store's booked-length medians, built on a run whose rows were the
// store (or sent by the main thread for a slice run) and read by later runs
// on a slice of the same store (never rebuilt from a slice). Null medians:
// the main thread said the store has none to give.
let storeLengthMedians: { storeKey: number; medians: BookedLengthMedians | null } | null = null;
/** The medians object last posted back to the main thread (`length-medians`), so each is posted once. */
let postedLengthMedians: BookedLengthMedians | null = null;

/**
 * The last run's Productivity inputs but the Juicebox people, under its
 * dataset version, for a `productivity` message: the rows are retained, and
 * the clock, scores, event index and classification caches are the run's,
 * so only the report is worked out again.
 */
let cachedProductivityRun: {
  datasetVersion: string;
  input: Omit<RecruiterProductivityInput, 'sourcerIds' | 'recentSourcerIds'>;
} | null = null;

// ===== PHASE 4 CACHE (for recruiter-detail fast path) =====

let cachedDatasetVersion: string | null = null;
let cachedPhase4: {
  reqsByRecruiter: Map<string, any[]>;
  candidatesByRecruiter: Map<string, any[]>;
  eventsByRecruiter: Map<string, any[]>;
  normalizedEventsByRecruiter: Map<string, NormalizedEvent[]>;
  /**
   * The leaderboard rows exactly as calculateRecruiterSummaries built them.
   * The detail pane serves these verbatim so a recruiter's numbers cannot
   * disagree with the row the user clicked (their slice includes outcomes
   * credited to them on someone else's req; the grouping below does not).
   */
  summariesById: Map<string, RecruiterSummary>;
  /**
   * Dataset-wide, asked once: does this ATS record outreach at all? The
   * fallback path below sees only one recruiter's events, which would make an
   * org that logs outreach look like one that does not.
   */
  datasetHasOutreachEvents: boolean;
  /**
   * Screens each recruiter performed, over the whole dataset. The fallback
   * sees only events on the recruiter's own reqs, and a screen they sat on
   * someone else's req is theirs too.
   */
  screensByPerformer: Map<string, ScreenUnit[]>;
  /**
   * The funnel's dataset-wide inputs: the stages the data records anyone
   * reaching, and every candidate (the fallback's candidates are only the
   * credited set, and the funnel reads everyone on the recruiter's reqs).
   */
  funnelStagesRecorded: ReadonlySet<CanonicalStage>;
  candidates: Candidate[];
  /**
   * The clock the leaderboard judged screens at (instant, held bookings,
   * maturity window), worked out over the whole dataset. The fallback reuses
   * it so a quiet recruiter's screens are judged as the rows' are, not left
   * pending for want of a window.
   */
  screenClock: ScreenYieldClock;
  /** Every event, for the fallback's screened-candidate index (detailEventIndex). */
  events: Event[];
  /** The run's interview classification, for the fallback's decision wait (its rows are a slice). */
  interviews: HMInterviewSource | null;
  users: User[];
  filters: any;
  config: DashboardConfig;
  complexityScores: any;
  hmWeights: any;
} | null = null;

// ===== RECRUITER-DETAIL HANDLER =====

function handleRecruiterDetail(data: RecruiterDetailMessage): void {
  const { id, datasetVersion, selectedRecruiterId } = data;

  ctx.postMessage({ id, type: 'ack' });

  if (!cachedPhase4 || cachedDatasetVersion !== datasetVersion) {
    console.log(`[Metrics Worker] recruiter-detail: stale cache (have=${cachedDatasetVersion}, want=${datasetVersion})`);
    ctx.postMessage({ id, type: 'stale-cache' });
    return;
  }

  console.time('[Metrics Worker] recruiter-detail');
  const {
    reqsByRecruiter, candidatesByRecruiter, eventsByRecruiter,
    normalizedEventsByRecruiter, summariesById, datasetHasOutreachEvents,
    screensByPerformer, funnelStagesRecorded: recordedStages, candidates,
    screenClock, events: allEvents, interviews,
    users, filters, config, complexityScores, hmWeights,
  } = cachedPhase4;

  const cachedRow = summariesById.get(selectedRecruiterId);
  if (cachedRow) {
    console.timeEnd('[Metrics Worker] recruiter-detail');
    ctx.postMessage({ id, type: 'recruiter-detail', data: cachedRow });
    return;
  }

  // Not a leaderboard row (no open req in scope and no outcome in the window).
  // Compute from the owner grouping so quiet recruiters still get a pane.
  const EMPTY: any[] = [];
  const rReqs = reqsByRecruiter.get(selectedRecruiterId) || EMPTY;
  const rCands = candidatesByRecruiter.get(selectedRecruiterId) || EMPTY;
  const rEvents = eventsByRecruiter.get(selectedRecruiterId) || EMPTY;
  const rNormEvents = normalizedEventsByRecruiter.get(selectedRecruiterId) || EMPTY;
  const rScreens = screensByPerformer.get(selectedRecruiterId) ?? [];
  const rIndex = detailEventIndex(rEvents, rScreens, allEvents);
  // candidatesByRecruiter was grouped with the FULL req map, so it already is
  // the credited set. Recomputing it from rReqs (this recruiter's own reqs)
  // would drop credit that resolves through a req they do not own, and with it
  // the placeholder-actor rescue that Screens and Submittals depend on.
  const rCredited = new Set<string>((rCands as Candidate[]).map(c => c.candidate_id));
  const detail = calculateRecruiterSummary(
    selectedRecruiterId, rReqs, rCands, rEvents, rNormEvents, users,
    filters, config, complexityScores, hmWeights, rIndex,
    datasetHasOutreachEvents, rCredited, screenClock.screenMaturityHours, rScreens,
    { recordedStages, candidates }, screenClock.heldBookings, screenClock.asOf, screenClock.lengthMedians,
    interviews
  );
  console.timeEnd('[Metrics Worker] recruiter-detail');

  ctx.postMessage({ id, type: 'recruiter-detail', data: detail });
}

// ===== PRODUCTIVITY-ONLY HANDLER =====

function handleProductivity(data: ProductivityMessage): void {
  const { id, datasetVersion } = data;
  ctx.postMessage({ id, type: 'ack' });
  if (!cachedProductivityRun || cachedProductivityRun.datasetVersion !== datasetVersion) {
    console.log(`[Metrics Worker] productivity: stale cache (have=${cachedProductivityRun?.datasetVersion ?? 'none'}, want=${datasetVersion})`);
    ctx.postMessage({ id, type: 'stale-cache' });
    return;
  }
  console.time('[Metrics Worker] productivity only');
  try {
    const report = measureRecruiterProductivity({
      ...cachedProductivityRun.input,
      sourcerIds: data.sourcerIds,
      recentSourcerIds: data.recentSourcerIds,
    });
    ctx.postMessage({ id, type: 'productivity', data: report });
  } catch (err) {
    console.error('[Metrics Worker] recruiter productivity failed:', err);
    ctx.postMessage({ id, type: 'error', error: err instanceof Error ? err.message : String(err) });
  }
  console.timeEnd('[Metrics Worker] productivity only');
}

// ===== MAIN HANDLER =====

ctx.addEventListener('message', (event: MessageEvent<CalculateMessage | RecruiterDetailMessage | ProductivityMessage>) => {
  const msgType = event.data.type;

  if (msgType === 'recruiter-detail') {
    handleRecruiterDetail(event.data as RecruiterDetailMessage);
    return;
  }

  if (msgType === 'productivity') {
    handleProductivity(event.data as ProductivityMessage);
    return;
  }

  if (msgType !== 'calculate' && msgType !== 'calculate-json') return;

  const data = event.data as CalculateMessage;
  const id = data.id;
  const incomingDatasetVersion = data.datasetVersion ?? null;

  // Send ack immediately to prove the Worker is alive.
  // The main thread uses this to cancel its fallback timeout.
  ctx.postMessage({ id, type: 'ack' });

  console.log(`[Metrics Worker] Received ${msgType} message`);
  console.time('[Metrics Worker] Total calculation');

  let users: User[];
  let config: DashboardConfig;
  let selectedRecruiterId: string | null;
  let requisitions: any[];
  let candidates: any[];
  let events: any[];
  let filters: any;
  let interviewStages: InterviewStagesRecorded | undefined = data.interviewStages;
  let bookedKitList: string[] | undefined = data.bookedKits;
  let interviewStore: CalculateMessage['interviewStore'] = data.interviewStore;
  let sentLengthMedians: CalculateMessage['storeLengthMedians'] = data.storeLengthMedians;
  let productivityInputs: ProductivityRunInputs | undefined = data.productivity;
  let heldAsOf: number | undefined = data.heldAsOf;
  let windowStart: number | null = data.dataWindowStart ?? null;

  if (msgType === 'calculate-json' && data.json) {
    // JSON path: parse the payload string
    console.time('[Metrics Worker] JSON.parse');
    const parsed = JSON.parse(data.json);
    console.timeEnd('[Metrics Worker] JSON.parse');

    requisitions = parsed.requisitions;
    candidates = parsed.candidates;
    events = parsed.events;
    filters = parsed.filters;
    users = parsed.users;
    config = parsed.config;
    selectedRecruiterId = parsed.selectedRecruiterId;
    interviewStages = parsed.interviewStages;
    bookedKitList = parsed.bookedKits;
    interviewStore = parsed.interviewStore;
    sentLengthMedians = parsed.storeLengthMedians;
    productivityInputs = parsed.productivity;
    heldAsOf = parsed.heldAsOf;
    windowStart = parsed.dataWindowStart ?? null;
  } else if (data.candidates === undefined) {
    // Rows omitted: the main thread expects this Worker to still hold them.
    const rowsKey = data.rowsKey;
    if (!retainedRows || rowsKey === undefined || retainedRows.key !== rowsKey) {
      console.log(`[Metrics Worker] rows-required (have=${retainedRows?.key ?? 'none'}, want=${rowsKey})`);
      ctx.postMessage({ id, type: 'rows-required' });
      return;
    }
    console.log(`[Metrics Worker] Reusing retained rows (key=${rowsKey})`);
    requisitions = retainedRows.requisitions;
    candidates = retainedRows.candidates;
    events = retainedRows.events;
    filters = data.filters;
    users = data.users!;
    config = data.config!;
    selectedRecruiterId = data.selectedRecruiterId ?? null;
    // Only the filters carry dates that still need rehydrating.
    rehydrateDatesInPlace([], [], [], filters);
  } else {
    // Structured clone path — Date objects are preserved
    requisitions = data.requisitions!;
    candidates = data.candidates!;
    events = data.events!;
    filters = data.filters;
    users = data.users!;
    config = data.config!;
    selectedRecruiterId = data.selectedRecruiterId ?? null;
  }

  if (data.candidates !== undefined) {
    // Rehydrate dates in place (no-op for Date objects from structured clone,
    // converts strings for JSON path). Avoids 300K+ object allocations.
    console.time('[Metrics Worker] rehydrate dates');
    rehydrateDatesInPlace(requisitions, candidates, events, filters);
    console.timeEnd('[Metrics Worker] rehydrate dates');
    retainedRows = data.rowsKey === undefined ? null : { key: data.rowsKey, requisitions, candidates, events };
  }

  // A source-filtered slice cannot show who the whole store shows sourcing.
  // The main thread says it is a store this Worker worked the ids out of;
  // if this Worker no longer holds them, it asks before computing anything,
  // and the main thread sends the ids themselves.
  const establishedOf = productivityInputs?.establishedSourcersOf;
  if (
    establishedOf && !establishedOf.rowsAreStore && !productivityInputs?.establishedSourcerIds
    && storeEstablished?.storeKey !== establishedOf.storeKey
  ) {
    console.log(`[Metrics Worker] established-required (have=${storeEstablished?.storeKey ?? 'none'}, want=${establishedOf.storeKey})`);
    ctx.postMessage({ id, type: 'established-required' });
    return;
  }
  // The same for the store's booked-length medians (R4): a slice never
  // builds them, so a run on one reads the medians kept from a store run,
  // or the ones the main thread sent; holding neither, this Worker asks
  // before computing anything, and the main thread sends them. Hours of
  // unbooked screens never go unknown just because a source filter is on.
  if (interviewStore && !interviewStore.rowsAreStore) {
    if (sentLengthMedians && sentLengthMedians.storeKey === interviewStore.storeKey) {
      if (storeLengthMedians?.storeKey !== interviewStore.storeKey) {
        storeLengthMedians = {
          storeKey: interviewStore.storeKey,
          medians: sentLengthMedians.medians ? lengthMediansFromWire(sentLengthMedians.medians, users) : null,
        };
      }
    } else if (storeLengthMedians?.storeKey !== interviewStore.storeKey) {
      console.log(`[Metrics Worker] medians-required (have=${storeLengthMedians?.storeKey ?? 'none'}, want=${interviewStore.storeKey})`);
      ctx.postMessage({ id, type: 'medians-required' });
      return;
    }
  }
  // This run replaces the report a `productivity` message would rebuild;
  // dropping the old inputs now keeps two event indexes from living at once.
  cachedProductivityRun = null;
  // The store's booked kits, rebuilt from the list the main thread sent (one Set per run).
  const storeBookedKits: ReadonlySet<string> | undefined = bookedKitList ? new Set(bookedKitList) : undefined;

  try {
    console.log(`[Metrics Worker] Starting: ${requisitions.length} reqs, ${candidates.length} cands, ${events.length} events`);

    // Phase 1: Normalize events + build index
    console.time('[Metrics Worker] normalize + index');
    const normalizedEvents = normalizeEventStages(events as Event[], (config as DashboardConfig).stageMapping);
    const eventIndex = buildEventIndex(events as Event[]);
    console.timeEnd('[Metrics Worker] normalize + index');

    // One clock and one interview context for the run (R7,
    // docs/unbooked-interviews-2026-10-11.md): the held rule's classification
    // (cached per events array, so 9g reuses it), the kits ever booked and the
    // booked-length medians. These rows may be a source-filtered slice; the
    // kits come from the main thread's store when it sent them, and the
    // medians only ever from the store rows (kept here for slice runs, or
    // sent by the main thread when this Worker never saw the store).
    // consumers: 2 HM friction, 3 overview decision wait, 4 recruiter rows
    // (screens held and decision wait), 9b HM fact tables, 9e workload, 9f runway
    const runAsOf = heldAsOf === undefined ? new Date() : new Date(heldAsOf);
    let interviewContext: InterviewContext | undefined;
    console.time('[Metrics Worker] CC 9-: interview context');
    try {
      // No store named: these rows are the store, as the main thread reads
      // it (useMetricsCalculation: no store rows, the run's rows are it).
      const rowsAreStore = interviewStore ? interviewStore.rowsAreStore : true;
      interviewContext = interviewContextOf(events as Event[], candidates as Candidate[], runAsOf, {
        countScorecardOnly: (config as DashboardConfig).countScorecardOnlyInterviews ?? true,
        timezone: (config as DashboardConfig).timezone,
        interviewSteps: (config as DashboardConfig).interviewSteps,
        users,
        bookedKits: storeBookedKits,
        rowsAreStore,
        storeLengthMedians: !rowsAreStore && interviewStore && storeLengthMedians?.storeKey === interviewStore.storeKey
          ? storeLengthMedians.medians : null,
      });
      if (rowsAreStore && interviewStore && interviewContext.lengthMedians) {
        storeLengthMedians = { storeKey: interviewStore.storeKey, medians: interviewContext.lengthMedians };
        // The main thread keeps them for a later Worker that never saw the
        // store (a fresh instance on a source-filtered run): posted once each.
        if (postedLengthMedians !== interviewContext.lengthMedians) {
          postedLengthMedians = interviewContext.lengthMedians;
          ctx.postMessage({ id, type: 'length-medians', data: { storeKey: interviewStore.storeKey, medians: lengthMediansToWire(interviewContext.lengthMedians) } });
        }
      }
    } catch (err) {
      console.error('[Metrics Worker] interview context failed:', err);
    }
    console.timeEnd('[Metrics Worker] CC 9-: interview context');
    const runClassification = interviewContext?.classification ?? null;

    // Phase 2: HM friction (needed for complexity scores)
    console.time('[Metrics Worker] HM friction');
    const hmFriction = calculateHMFrictionMetrics(
      requisitions as Requisition[], events as Event[], users, filters as MetricFilters, config as DashboardConfig, candidates as Candidate[],
      { classification: runClassification, bookedKits: interviewContext?.bookedKits ?? storeBookedKits, asOf: runAsOf }
    );
    console.timeEnd('[Metrics Worker] HM friction');

    // Phase 3: Complexity scores + overview base
    // Post overview-base ASAP so KPI cards render while rest computes
    console.time('[Metrics Worker] overview base');
    const hmWeights = createHMWeightsMap(hmFriction);
    const complexityScores = calculateAllComplexityScores(requisitions as Requisition[], hmWeights, config as DashboardConfig);

    const overview = calculateOverviewMetrics(
      requisitions as Requisition[], candidates as Candidate[], events as Event[], normalizedEvents, users,
      filters as MetricFilters, config as DashboardConfig, complexityScores, hmWeights, eventIndex,
      { skipRecruiterSummaries: true, interviews: runClassification }
    );
    ctx.postMessage({ id, type: 'overview-base', data: overview });
    ctx.postMessage({ id, type: 'hm-friction', data: hmFriction });
    console.timeEnd('[Metrics Worker] overview base');

    // Phase 4: Pre-group by recruiter + batch summaries
    console.time('[Metrics Worker] recruiter summaries');
    const reqToRecruiter = new Map<string, string>();
    for (const r of requisitions) reqToRecruiter.set(r.req_id, r.recruiter_id);

    const reqsByRecruiter = groupByRecruiter(requisitions, r => r.recruiter_id);
    // Candidates belong to the credited / attributed recruiter, not whoever
    // owns the req today (see recruiterAttribution.ts).
    const reqByIdForAttribution = new Map(requisitions.map(r => [r.req_id, r]));
    const candidatesByRecruiter = groupByRecruiter(candidates, c => getCandidateRecruiterId(c, reqByIdForAttribution.get(c.req_id)) ?? undefined);
    const eventsByRecruiter = groupByRecruiter(events, e => reqToRecruiter.get(e.req_id));
    const normalizedEventsByRecruiter = groupByRecruiter(
      normalizedEvents, (ne: NormalizedEvent) => reqToRecruiter.get(ne.req_id)
    );

    const EMPTY: any[] = [];

    // One owner of the row list: the engine. Building it from
    // reqsByRecruiter.keys() dropped every recruiter credited with a hire on a
    // req they do not own, and had no residual row, so the leaderboard summed
    // to less than the hires KPI above it.
    // Dataset-wide, asked once: the stages anyone is recorded reaching.
    const funnelStagesRecordedSet = funnelStagesRecorded(candidates, events, (config as DashboardConfig).stageMapping);
    // Dataset-wide, worked out once and kept for the detail pane: the clock,
    // held bookings and maturity window the rows judge screens with, and the
    // run's interview sittings and store medians the screens held are read
    // from (the run's clock, so the classification is the one 9g reads).
    const screenClock = screenYieldClockFor(
      events as Event[], candidates as Candidate[], config as DashboardConfig, runAsOf,
      interviewContext ? { sittings: interviewContext.classification.sittings, lengthMedians: interviewContext.lengthMedians } : undefined
    );
    const allSummaries: RecruiterSummary[] = calculateRecruiterSummaries(
      requisitions, candidates, events, normalizedEvents, users,
      filters, config, complexityScores, hmWeights, eventIndex, funnelStagesRecordedSet, screenClock, runClassification
    );
    const summariesById = new Map(allSummaries.map(s => [s.recruiterId, s]));
    // One dataset-wide question, asked once — see cachedPhase4.
    const datasetHasOutreachEvents = datasetRecordsOutreach(events);
    const screensByPerformer = collectScreensByPerformer(screenClock, requisitions, filters);

    overview.recruiterSummaries = allSummaries.filter(isOnRecruiterBoard);
    // Character sheets compare each recruiter with the whole team: with the
    // Recruiters filter on, the board rows again without it.
    if (filters.recruiterIds?.length) {
      overview.recruiterSummariesUnfiltered = calculateRecruiterSummaries(
        requisitions, candidates, events, normalizedEvents, users,
        { ...filters, recruiterIds: undefined }, config, complexityScores, hmWeights, eventIndex, funnelStagesRecordedSet, screenClock, runClassification
      ).filter(isOnRecruiterBoard)
        // Character sheets reads these rows and never their waits: not posted.
        .map(s => ({ ...s, timeAttribution: { ...s.timeAttribution, waits: undefined } }));
    }

    // The team funnel, once, over every req the filters allow. Adding up the
    // rows above instead dropped the closed and on-hold reqs whose owner has
    // no row: "All recruiters" read fewer Screen entrants than the team had.
    overview.funnelConversion = calculateFunnelConversionMetrics(
      normalizedEvents, requisitions as Requisition[], null, filters as MetricFilters,
      { candidates: candidates as Candidate[], stageMapping: (config as DashboardConfig).stageMapping, recordedStages: funnelStagesRecordedSet }
    );
    // The team's screens held, once, by the same rule: every held screen on
    // the filtered reqs, whoever sat it (the rows added up drop the screens
    // sat by people with no row).
    overview.teamScreenYield = calculateTeamScreenYield(screenClock, requisitions as Requisition[], filters as MetricFilters, eventIndex, config as DashboardConfig);
    // The team's waits, once, over the same reqs as the team funnel: what a
    // recruiter's "Where time is going" is compared with.
    overview.teamTimeAttribution = calculateTimeAttribution(
      events as Event[], candidates as Candidate[], requisitions as Requisition[], null,
      filters as MetricFilters, config as DashboardConfig, eventIndex, runClassification
    );

    console.timeEnd('[Metrics Worker] recruiter summaries');
    console.log(`[Metrics Worker] ${allSummaries.length} summaries, ${overview.recruiterSummaries.length} active`);

    // Cache Phase 4 indexes for recruiter-detail fast path
    if (incomingDatasetVersion) {
      cachedDatasetVersion = incomingDatasetVersion;
      cachedPhase4 = {
        reqsByRecruiter, candidatesByRecruiter, eventsByRecruiter,
        normalizedEventsByRecruiter, summariesById, datasetHasOutreachEvents,
        screensByPerformer, funnelStagesRecorded: funnelStagesRecordedSet, candidates,
        screenClock, events, interviews: runClassification,
        users, filters, config, complexityScores, hmWeights,
      };
      console.log(`[Metrics Worker] Cached Phase 4 indexes (version=${incomingDatasetVersion})`);
    }

    // Phase 5: Prior period — the same window and rules as the main thread
    // (services/priorPeriod.ts). Nothing before the admin data window was
    // loaded, so a prior that reaches back there is skipped.
    console.time('[Metrics Worker] prior period');
    // With no admin window, a prior that starts before the data's first hire
    // or offer is skipped too (the same rule as the main thread).
    const prior = priorPeriodWindow(filters.dateRange, windowStart, earliestRecordMs(overview.dataDateRange));

    if (prior) {
      const priorFilters: MetricFilters = { ...filters, dateRange: prior.range };

      const priorOverview = calculateOverviewMetrics(
        requisitions, candidates, events, normalizedEvents, users,
        priorFilters, config, complexityScores, hmWeights, eventIndex,
        { skipRecruiterSummaries: true, interviews: runClassification }
      );

      // Prior rows come from the same engine call as the current rows, so a
      // recruiter's delta compares like with like (same attribution rule).
      // The recorded stages are the dataset's, whatever the window: reuse them.
      const priorSummaries = calculateRecruiterSummaries(
        requisitions, candidates, events, normalizedEvents, users,
        priorFilters, config, complexityScores, hmWeights, eventIndex, funnelStagesRecordedSet, screenClock, runClassification
      );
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
    }

    console.timeEnd('[Metrics Worker] prior period');
    ctx.postMessage({ id, type: 'overview-complete', data: overview });

    // Phase 6: Weekly trends
    console.time('[Metrics Worker] trends');
    const trends = calculateWeeklyTrends(
      candidates, events, requisitions, filters, complexityScores, eventIndex,
      {
        interviewStages,
        now: heldAsOf === undefined ? undefined : new Date(heldAsOf),
        countScorecardOnlyInterviews: (config as DashboardConfig).countScorecardOnlyInterviews ?? true,
        timezone: (config as DashboardConfig).timezone,
        interviewSteps: (config as DashboardConfig).interviewSteps,
        bookedKits: storeBookedKits,
      }
    );
    ctx.postMessage({ id, type: 'trends', data: trends });
    console.timeEnd('[Metrics Worker] trends');

    // Phase 7: Quality metrics
    console.time('[Metrics Worker] quality');
    const quality = calculateQualityMetrics(
      requisitions, candidates, events, users, filters, config
    );
    ctx.postMessage({ id, type: 'quality', data: quality });
    console.timeEnd('[Metrics Worker] quality');

    // Phase 8: Selected recruiter detail — serve the leaderboard row when the
    // recruiter has one, so row and detail cannot disagree.
    if (selectedRecruiterId && summariesById.has(selectedRecruiterId)) {
      ctx.postMessage({ id, type: 'recruiter-detail', data: summariesById.get(selectedRecruiterId) });
    } else if (selectedRecruiterId) {
      const rReqs = reqsByRecruiter.get(selectedRecruiterId) || EMPTY;
      const rCands = candidatesByRecruiter.get(selectedRecruiterId) || EMPTY;
      const rEvents = eventsByRecruiter.get(selectedRecruiterId) || EMPTY;
      const rNormEvents = normalizedEventsByRecruiter.get(selectedRecruiterId) || EMPTY;
      const rScreens = screensByPerformer.get(selectedRecruiterId) ?? [];
      const rIndex = detailEventIndex(rEvents, rScreens, events);
      const rCredited = new Set<string>((rCands as Candidate[]).map(c => c.candidate_id));
      const detail = calculateRecruiterSummary(
        selectedRecruiterId, rReqs, rCands, rEvents, rNormEvents, users,
        filters, config, complexityScores, hmWeights, rIndex,
        datasetHasOutreachEvents, rCredited, screenClock.screenMaturityHours, rScreens,
        { recordedStages: funnelStagesRecordedSet, candidates }, screenClock.heldBookings, screenClock.asOf, screenClock.lengthMedians,
        runClassification
      );
      ctx.postMessage({ id, type: 'recruiter-detail', data: detail });
    } else {
      ctx.postMessage({ id, type: 'recruiter-detail', data: null });
    }

    // Phase 9: Command Center data (reqHealth, pendingActions, workload)
    // These were previously computed on the main thread in useCommandCenterData
    // useMemos, causing 7.5s of blocking. Now computed here off-thread.
    console.time('[Metrics Worker] CC data');

    // 9a: Req health assessments (uses pre-built indexes)
    console.time('[Metrics Worker] CC 9a: reqHealth');
    const ccCandsByReq = new Map<string, Candidate[]>();
    for (const c of candidates as Candidate[]) {
      const list = ccCandsByReq.get(c.req_id);
      if (list) list.push(c); else ccCandsByReq.set(c.req_id, [c]);
    }
    const ccEventsByReq = new Map<string, Event[]>();
    for (const e of events as Event[]) {
      const list = ccEventsByReq.get(e.req_id);
      if (list) list.push(e); else ccEventsByReq.set(e.req_id, [e]);
    }
    const EMPTY_C: Candidate[] = [];
    const EMPTY_E: Event[] = [];
    const ccReqHealth = (requisitions as Requisition[]).map(req =>
      assessReqHealth(req, ccCandsByReq.get(req.req_id) || EMPTY_C, ccEventsByReq.get(req.req_id) || EMPTY_E, DEFAULT_HYGIENE_SETTINGS)
    );
    console.timeEnd('[Metrics Worker] CC 9a: reqHealth');

    // 9b: HM fact tables + rollups
    // The HM interviews held, digested once from the run's classification
    // (the org's rule beside it, so a run whose context failed still honours
    // the scorecard-only switch and the timezone). 9b's tables read it, and
    // it crosses to the main thread, cut to the candidates' current stages,
    // so the Hiring Managers tab never classifies the store there
    // (feedback_main_thread_budget). A failure leaves it out: 9b classifies
    // for itself and the tab falls back to its own pass.
    const hmRules = sittingRulesOf(config as DashboardConfig, interviewContext?.bookedKits ?? storeBookedKits);
    let hmInterviewDigest: HMInterviewDigest | undefined;
    let ccHmInterviews: HMInterviewDigest | undefined;
    // Until when the digest holds: the run's classification says; one worked
    // out here (no run context) is only known to hold at this run's clock.
    // JSON has no Infinity, so "never changes" crosses as null.
    const hmUntilMs = runClassification ? runClassification.until : runAsOf.getTime();
    const ccHmInterviewsUntil = Number.isFinite(hmUntilMs) ? hmUntilMs : null;
    console.time('[Metrics Worker] CC 9b: HM interview digest');
    try {
      hmInterviewDigest = hmInterviewDigestOf(hmInterviewSourceOf(runClassification, events as Event[], candidates as Candidate[], runAsOf, hmRules));
      ccHmInterviews = hmInterviewDigestForCandidates(hmInterviewDigest, candidates as Candidate[], (config as DashboardConfig).stageMapping);
    } catch (err) {
      console.error('[Metrics Worker] HM interview digest failed:', err);
    }
    console.timeEnd('[Metrics Worker] CC 9b: HM interview digest');
    console.time('[Metrics Worker] CC 9b: factTables');
    const ccFactTables = buildHMFactTables(
      requisitions as Requisition[], candidates as Candidate[], events as Event[],
      users, (config as DashboardConfig).stageMapping, runAsOf,
      events as Event[], events as Event[],
      { digest: hmInterviewDigest, classification: runClassification, rules: hmRules }
    );
    console.timeEnd('[Metrics Worker] CC 9b: factTables');

    console.time('[Metrics Worker] CC 9b: reqRollups');
    const ccHmReqRollups = buildHMReqRollups(ccFactTables, users);
    console.timeEnd('[Metrics Worker] CC 9b: reqRollups');
    console.time('[Metrics Worker] CC 9b: hmRollups');
    const ccHmRollups = buildHMRollups(ccFactTables, users, ccHmReqRollups);
    console.timeEnd('[Metrics Worker] CC 9b: hmRollups');

    // 9c: HM metrics map for workload
    const ccHmMetricsMap: Record<string, HMWorkloadMetrics> = {};
    for (const rollup of ccHmRollups) {
      const feedbackMedianDays = rollup.latencyMetrics?.feedbackLatency?.median;
      // Data truth: no measured median stays null — never a stand-in 48h.
      const avgFeedbackHours = feedbackMedianDays !== null && feedbackMedianDays !== undefined
        ? feedbackMedianDays * 24 : null;
      ccHmMetricsMap[rollup.hmUserId] = { avgFeedbackHours, rejectionRate: null };
    }

    // 9d: Pending actions (computed here to avoid sending 100K+ factTables objects
    // across the Worker→main-thread boundary via structured clone)
    console.time('[Metrics Worker] CC 9d: pendingActions');
    const ccPendingActions = calculatePendingActions(ccFactTables, users, DEFAULT_HM_RULES);
    console.timeEnd('[Metrics Worker] CC 9d: pendingActions');

    // 9e, 9f and 9g read the run's one clock and interview context (runAsOf,
    // interviewContext), worked out before Phase 4.
    // The interviews 9e and 9f read: held SCREEN loops from the context's
    // classification, priced at the store's medians. A failed context leaves
    // none, so screen load keeps its assumption and the runway has no pace.
    const runInterviews: ScreenSittings = interviewContext
      ? { sittings: interviewContext.classification.sittings, lengthMedians: interviewContext.lengthMedians }
      : { sittings: [], lengthMedians: null };

    // 9e: Workload analysis
    console.time('[Metrics Worker] CC 9e: workload');
    const hmMetricsMapForWorkload = new Map(Object.entries(ccHmMetricsMap));
    const ccWorkload = analyzeWorkload(
      requisitions as Requisition[], candidates as Candidate[], users,
      hmMetricsMapForWorkload, DEFAULT_WORKLOAD_CONFIG, undefined,
      observeScreenLoad(runInterviews, DEFAULT_WORKLOAD_CONFIG.screenObservationWeeks, runAsOf)
    );
    console.timeEnd('[Metrics Worker] CC 9e: workload');

    // 9f: Hiring runway measurements — the one pass over every event and
    // candidate that the Command Center must never do on the main thread.
    console.time('[Metrics Worker] CC 9f: hiring runway');
    const ccHiringRunway = measureHiringRunway({
      requisitions: requisitions as Requisition[], candidates: candidates as Candidate[], events: events as Event[], users,
      config: config as DashboardConfig, now: runAsOf, interviews: runInterviews,
    });
    console.timeEnd('[Metrics Worker] CC 9f: hiring runway');

    // 9f*: the runway's track record — replayed on past Mondays against the
    // hires that landed (a few seconds on a large workspace, capped by its own budget).
    let ccRunwayTrackRecord: CCWorkerData['runwayTrackRecord'];
    try {
      console.time('[Metrics Worker] CC 9f: runway track record');
      ccRunwayTrackRecord = runwayTrackRecord({ requisitions: requisitions as Requisition[], candidates: candidates as Candidate[], events: events as Event[], users, config: config as DashboardConfig, now: runAsOf, interviews: runInterviews });
      console.timeEnd('[Metrics Worker] CC 9f: runway track record');
    } catch (err) {
      console.error('[Metrics Worker] runway track record failed:', err);
    }

    // 9f": pace — who is waiting longer at a step than the organization's
    // hires did. A failure leaves it out; the rest of the payload still goes.
    let ccPace: CCWorkerData['pace'];
    try {
      console.time('[Metrics Worker] CC 9f: pace');
      ccPace = measurePace({ requisitions: requisitions as Requisition[], candidates: candidates as Candidate[], events: events as Event[], config: config as DashboardConfig, now: runAsOf });
      console.timeEnd('[Metrics Worker] CC 9f: pace');
    } catch (err) {
      console.error('[Metrics Worker] pace failed:', err);
    }

    // 9f': the runway for the Command Center's filtered view (a dimension or
    // recruiter filter narrows the reqs). Measured here from the run's own
    // classification narrowed to those reqs, so the page never classifies
    // the whole store's interviews on the main thread.
    let ccHiringRunwayScoped: CCWorkerData['hiringRunwayScoped'];
    try {
      const scoped = commandCenterScopedRows(requisitions as Requisition[], candidates as Candidate[], filters as MetricFilters);
      const scopeKey = commandCenterScopeKey(filters as MetricFilters);
      if (scoped && scopeKey && scoped.requisitions.length > 0) {
        console.time('[Metrics Worker] CC 9f: hiring runway (filtered view)');
        const reqIds = new Set(scoped.requisitions.map(r => r.req_id));
        ccHiringRunwayScoped = {
          scopeKey,
          measurements: measureHiringRunway({
            requisitions: scoped.requisitions, candidates: scoped.candidates,
            events: (events as Event[]).filter(e => reqIds.has(e.req_id)), users,
            config: config as DashboardConfig, now: runAsOf,
            interviews: { sittings: runInterviews.sittings.filter(s => reqIds.has(s.reqId)), lengthMedians: runInterviews.lengthMedians },
          }),
        };
        console.timeEnd('[Metrics Worker] CC 9f: hiring runway (filtered view)');
      }
    } catch (err) {
      console.error('[Metrics Worker] filtered-view hiring runway failed:', err);
    }

    // 9g: Recruiter productivity (the Activity page) — held visits, offers,
    // hires and sourced adds per recruiter, sourcer and week, at the same
    // clock as the held series above. The interview classification is kept
    // per events array, so a filter-only run (retained rows) only re-tallies.
    // A failure here leaves the field out; the rest of the payload still goes.
    console.time('[Metrics Worker] CC 9g: recruiter productivity');
    let ccRecruiterProductivity: RecruiterProductivityReport | undefined;
    try {
      // Who sources: the main thread's list, or worked out here from rows
      // that are the store and kept for later source-filtered runs. Asked
      // again on every such run, never trusted by key alone (cached per
      // candidates array, so a filter-only run on retained rows costs nothing).
      let establishedSourcerIds: readonly string[] | undefined = productivityInputs?.establishedSourcerIds;
      if (!establishedSourcerIds && establishedOf) {
        if (establishedOf.rowsAreStore) {
          storeEstablished = { storeKey: establishedOf.storeKey, ids: [...establishedSourcerIdsOf(candidates as Candidate[])] };
        }
        establishedSourcerIds = storeEstablished!.ids;
      }
      const input: Omit<RecruiterProductivityInput, 'sourcerIds' | 'recentSourcerIds'> = {
        requisitions: requisitions as Requisition[], candidates: candidates as Candidate[], events: events as Event[], users,
        config: config as DashboardConfig, filters: filters as MetricFilters, complexityScores,
        asOf: runAsOf,
        interviewStages,
        bookedKits: interviewContext?.bookedKits ?? storeBookedKits,
        finalInterviewsRecorded: productivityInputs?.finalInterviewsRecorded,
        sourceCreditRecorded: productivityInputs?.sourceCreditRecorded,
        establishedSourcerIds,
        dataWindowStart: windowStart,
        eventsByCandidate: eventIndex.byCandidateId,
      };
      ccRecruiterProductivity = measureRecruiterProductivity({
        ...input,
        sourcerIds: productivityInputs?.sourcerIds,
        recentSourcerIds: productivityInputs?.recentSourcerIds,
      });
      cachedProductivityRun = incomingDatasetVersion ? { datasetVersion: incomingDatasetVersion, input } : null;
    } catch (err) {
      console.error('[Metrics Worker] recruiter productivity failed:', err);
    }
    console.timeEnd('[Metrics Worker] CC 9g: recruiter productivity');

    ctx.postMessage({
      id, type: 'cc-data',
      data: {
        reqHealth: ccReqHealth,
        pendingActions: ccPendingActions,
        hmRollups: ccHmRollups,
        hmMetricsMap: ccHmMetricsMap,
        workloadAnalysis: ccWorkload,
        hiringRunway: ccHiringRunway,
        ...(ccPace ? { pace: ccPace } : {}),
        ...(ccRunwayTrackRecord ? { runwayTrackRecord: ccRunwayTrackRecord } : {}),
        ...(ccHiringRunwayScoped ? { hiringRunwayScoped: ccHiringRunwayScoped } : {}),
        recruiterProductivity: ccRecruiterProductivity,
        ...(ccHmInterviews ? { hmInterviews: ccHmInterviews, hmInterviewsUntil: ccHmInterviewsUntil } : {}),
      }
    });
    console.timeEnd('[Metrics Worker] CC data');

    // Done
    console.timeEnd('[Metrics Worker] Total calculation');
    ctx.postMessage({ id, type: 'complete' });
  } catch (err) {
    ctx.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
