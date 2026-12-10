// On-Track Calibration Service — backtest engine for trust layer
//
// Backtests historical closed reqs to measure prediction accuracy.
// Feeds calibration metrics into runtime confidence gating.

import type { Requisition, Candidate, Event, User } from '../types/entities';
import { EventType, CandidateDisposition, RequisitionStatus, CanonicalStage } from '../types/entities';
import type { HiringManagerFriction } from '../types/metrics';
import type { DashboardConfig, StageMappingConfig } from '../types/config';
import { DEFAULT_CONFIG } from '../types/config';
import { stageEnteredBy } from './enrichment/stageEntry';
import type { ForecastingBenchmarks } from '../types/forecastingTypes';
import type {
  CalibrationMetrics,
  BacktestResult,
  CalibrationReport,
  ConstraintType,
  ConfidenceLevel,
} from '../types/onTrackPlanTypes';
import { CALIBRATION_THRESHOLDS, toPlanStage, toUTCDateOnly } from '../types/onTrackPlanTypes';
import { buildForecastingBenchmarks } from './forecastingService';
import { officeOf } from './enrichment/selectors';
import { computeOnTrackPlan } from './onTrackPlanService';
import { buildHireIndex } from './blueprint/hireIndex';
import { calendarDays } from '../../shared/calendarDays';

// Stages that end a candidate's run through the pipeline. Entering one is an
// outcome, not a pipeline position.
const TERMINAL_STAGES: ReadonlySet<CanonicalStage> = new Set([
  CanonicalStage.HIRED,
  CanonicalStage.REJECTED,
  CanonicalStage.WITHDREW,
]);

// ===== PUBLIC API =====

export interface CalibrationInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
  evaluationWindowDays?: number[];  // default: [14, 28]
  lookbackDays?: number;            // default: 180
  maxReqs?: number;                 // default: 50
}

/**
 * Synchronous backtest — unchanged behaviour, used by tests and by callers that
 * are already off the main thread (the forecasting-benchmarks Worker).
 */
export function runCalibrationBacktest(input: CalibrationInput): CalibrationReport {
  const steps = backtestSteps(input);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * Same backtest, driven one requisition at a time with a yield between reqs.
 *
 * The main-thread fallback (dev, or a browser where the Worker failed to load)
 * has to run this pass without freezing the tab: on a 1,500-req tenant a single
 * synchronous call blocks for minutes, which is what made selecting a req on
 * On-Track Plan look like a hang. Driving the same generator with an `await`
 * between reqs lets the browser paint between slices. The results are
 * bit-identical to `runCalibrationBacktest` — same generator, same order.
 */
export async function runCalibrationBacktestChunked(
  input: CalibrationInput,
  yieldToHost: () => Promise<void>,
  isCancelled: () => boolean = () => false
): Promise<CalibrationReport | null> {
  const steps = backtestSteps(input);
  let step = steps.next();
  while (!step.done) {
    await yieldToHost();
    if (isCancelled()) return null;
    step = steps.next();
  }
  return step.value;
}

/**
 * The backtest itself, as a generator that yields after every requisition so a
 * caller can decide whether to run it straight through or in slices.
 */
function* backtestSteps(input: CalibrationInput): Generator<void, CalibrationReport, void> {
  const {
    requisitions, candidates, events, users, hmFriction, config,
    evaluationWindowDays = [14, 28],
    lookbackDays = 180,
    maxReqs = 50,
  } = input;

  // 1. Select backtest-eligible reqs
  const backtestReqs = selectBacktestReqs(requisitions, candidates, events, lookbackDays, maxReqs);

  if (backtestReqs.length === 0) {
    return {
      metrics: emptyCalibrationMetrics(lookbackDays),
      results: [],
      evaluationWindows: evaluationWindowDays,
      computedAt: new Date(),
    };
  }

  // 2. Cache benchmarks by evaluation date key (multiple reqs share same window)
  const benchmarkCache = new Map<string, ForecastingBenchmarks>();

  // 3. Run backtest for each req × evaluation window
  const results: BacktestResult[] = [];

  for (const req of backtestReqs) {
    const closedAt = req.closed_at!;
    const openedAt = req.opened_at!;

    for (const windowDays of evaluationWindowDays) {
      // Evaluation date = closedAt - windowDays
      // (simulate having run the model windowDays before close)
      const evalDate = new Date(closedAt.getTime() - windowDays * 86400000);

      // Skip if evaluation date is before req opened
      if (evalDate.getTime() <= openedAt.getTime()) continue;

      // 3a. Build or retrieve cached benchmarks as-of evalDate. Keyed by
      // month: each build scans every candidate and event, and a per-day key
      // built up to 100 of them on one tab load. Month-level "as-of"
      // benchmarks are more than fine for a calibration backtest.
      const cacheKey = evalDate.toISOString().slice(0, 7);
      let benchmarks: ForecastingBenchmarks;
      if (benchmarkCache.has(cacheKey)) {
        benchmarks = benchmarkCache.get(cacheKey)!;
      } else {
        benchmarks = buildBenchmarksAsOf(
          evalDate, requisitions, candidates, events, users, hmFriction, config
        );
        benchmarkCache.set(cacheKey, benchmarks);
      }

      // 3b. Reconstruct pipeline at evaluation date
      const pipeline = reconstructPipelineAtDate(req.req_id, candidates, events, evalDate, config.stageMapping);

      // 3c. Run the on-track plan kernel with as-of data (asOfDate anchors inflow computation)
      let predictedEtaP75: Date | null = null;
      let predictedStatus: BacktestResult['predictedStatus'] = 'no-target-date';
      let predictedPrimaryConstraint: ConstraintType | null = null;

      try {
        const planResult = computeOnTrackPlan({
          plan: {
            reqId: req.req_id,
            targetStartDate: req.target_start_date,
            roleProfile: {
              // Boundary coercion: null → 'Unspecified' for report profile.
              function: (typeof req.function === 'string' ? req.function : req.function ? String(req.function) : null) ?? 'Unspecified',
              level: req.level ?? 'Unspecified',
              locationType: req.location_type ?? 'Unspecified',
              jobFamily: req.job_family ?? 'Unspecified',
              office: officeOf(req) ?? undefined,
              hiringManagerId: req.hiring_manager_id,
            },
            currentPipelineByStage: pipeline,
            openedAt: req.opened_at,
            recruiterId: req.recruiter_id,
            hmId: req.hiring_manager_id,
          },
          benchmarks,
          hmFriction,
          config,
          events: events.filter(e => e.event_at && e.event_at.getTime() <= evalDate.getTime()),
          candidates: candidates.filter(c => c.req_id === req.req_id),
          // Only include reqs that existed as-of evalDate: opened before evalDate
          // (both still-open and already-closed are fine — they represent real workload)
          requisitions: requisitions.filter(r =>
            r.opened_at && r.opened_at.getTime() <= evalDate.getTime()
          ),
          users,
          asOfDate: evalDate,
        });

        predictedEtaP75 = planResult.etaP75;
        predictedStatus = planResult.status;
        predictedPrimaryConstraint = planResult.primaryConstraint;
      } catch {
        // Model failed for this req — record as null prediction
      }

      // 3e. Compute actual outcomes
      const actualOnTrack = req.target_start_date
        ? closedAt.getTime() <= req.target_start_date.getTime()
        : false;

      const etaErrorDays = predictedEtaP75
        ? calendarDays(predictedEtaP75, toUTCDateOnly(closedAt))
        : null;

      const p75Hit = predictedEtaP75
        ? closedAt.getTime() <= predictedEtaP75.getTime()
        : false;

      const actualBindingConstraint = determineActualBindingConstraint(
        req.req_id, events, candidates, config.stageMapping
      );

      results.push({
        reqId: req.req_id,
        evaluationDate: evalDate,
        actualClosedAt: closedAt,
        predictedEtaP75,
        predictedStatus,
        actualOnTrack,
        etaErrorDays,
        p75Hit,
        predictedPrimaryConstraint,
        actualBindingConstraint,
      });
    }

    // One slice per requisition — the chunked driver paints here.
    yield;
  }

  // 4. Compute aggregate calibration metrics
  const metrics = computeCalibrationMetrics(results, lookbackDays);

  return {
    metrics,
    results,
    evaluationWindows: evaluationWindowDays,
    computedAt: new Date(),
  };
}

// ===== INTERNAL FUNCTIONS =====

/**
 * Select closed reqs eligible for backtesting.
 * Requirements: Closed, non-null opened_at/closed_at, closed within lookback window,
 * at least 1 candidate and 1 event on the req.
 */
export function selectBacktestReqs(
  reqs: Requisition[],
  candidates: Candidate[],
  events: Event[],
  lookbackDays: number,
  maxReqs: number
): Requisition[] {
  const cutoff = new Date(Date.now() - lookbackDays * 86400000);

  // Pre-compute which reqs have candidates and events
  const reqsWithCandidates = new Set<string>();
  for (const c of candidates) reqsWithCandidates.add(c.req_id);
  const reqsWithEvents = new Set<string>();
  for (const e of events) reqsWithEvents.add(e.req_id);

  const eligible = reqs.filter(r =>
    r.status === 'Closed' &&
    r.opened_at !== null &&
    r.closed_at !== null &&
    r.closed_at.getTime() >= cutoff.getTime() &&
    reqsWithCandidates.has(r.req_id) &&
    reqsWithEvents.has(r.req_id)
  );

  // Sort by closed_at desc (most recent first) and take maxReqs
  eligible.sort((a, b) => b.closed_at!.getTime() - a.closed_at!.getTime());
  return eligible.slice(0, maxReqs);
}

/**
 * Reconstruct the active pipeline at a given date by replaying events.
 * Returns canonical stage → active candidate count.
 */
export function reconstructPipelineAtDate(
  reqId: string,
  candidates: Candidate[],
  events: Event[],
  asOfDate: Date,
  stageMapping: StageMappingConfig = DEFAULT_CONFIG.stageMapping
): Record<string, number> {
  const asOfMs = asOfDate.getTime();

  // Find candidates for this req
  const reqCandidates = candidates.filter(c => c.req_id === reqId);
  if (reqCandidates.length === 0) return {};

  const reqCandidateIds = new Set(reqCandidates.map(c => c.candidate_id));

  // Replay events up to asOfDate
  const candidateStage = new Map<string, string>();
  const terminalCandidates = new Set<string>();

  // Sort events by event_at for correct replay order
  const relevantEvents = events
    .filter(e =>
      reqCandidateIds.has(e.candidate_id) &&
      e.event_at &&
      e.event_at.getTime() <= asOfMs
    )
    .sort((a, b) => a.event_at.getTime() - b.event_at.getTime());

  for (const e of relevantEvents) {
    // Stage entry comes from any event carrying a destination stage, not from
    // STAGE_CHANGE alone: an ATS records interviews, offers and hires as their
    // own event types and never writes a STAGE_CHANGE for OFFER or HIRED.
    const entered = stageEnteredBy(e, stageMapping);
    if (entered) {
      candidateStage.set(e.candidate_id, entered);
    }

    // Terminal events
    if (
      e.event_type === EventType.REJECTION_SENT ||
      e.event_type === EventType.CANDIDATE_WITHDREW ||
      e.event_type === EventType.OFFER_DECLINED
    ) {
      terminalCandidates.add(e.candidate_id);
    }

    // OFFER_ACCEPTED = hired
    if (e.event_type === EventType.OFFER_ACCEPTED) {
      terminalCandidates.add(e.candidate_id);
    }
  }

  // Build pipeline: active candidates (not terminal) at their last known stage
  const pipeline: Record<string, number> = {};
  for (const c of reqCandidates) {
    if (terminalCandidates.has(c.candidate_id)) continue;

    const stage = candidateStage.get(c.candidate_id) ?? CanonicalStage.APPLIED;
    // Skip terminal stages
    if (stage === CanonicalStage.REJECTED || stage === CanonicalStage.WITHDREW || stage === CanonicalStage.HIRED) continue;

    const planStage = toPlanStage(stage);
    pipeline[planStage] = (pipeline[planStage] ?? 0) + 1;
  }

  return pipeline;
}

/**
 * Build forecasting benchmarks using only data available before asOfDate.
 * Pre-filters reqs to those closed before asOfDate, events to before asOfDate.
 * `withHireIndex` also attaches the Blueprint hire index (as of the same date).
 */
export function buildBenchmarksAsOf(
  asOfDate: Date,
  allReqs: Requisition[],
  allCandidates: Candidate[],
  allEvents: Event[],
  users: User[],
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig,
  options: { withHireIndex?: boolean } = {}
): ForecastingBenchmarks {
  const asOfMs = asOfDate.getTime();

  // Reqs that were closed before asOfDate (known historical outcomes)
  const closedBeforeReqs = allReqs.filter(r =>
    r.closed_at && r.closed_at.getTime() < asOfMs
  );

  // Reqs that were open AS OF asOfDate (opened before asOfDate, not yet closed by asOfDate)
  // This avoids temporal leakage from using current r.status which reflects future state.
  const openAsOfReqs = allReqs.filter(r =>
    r.opened_at &&
    r.opened_at.getTime() <= asOfMs &&
    (!r.closed_at || r.closed_at.getTime() > asOfMs)
  );

  // Snapshot reqs to their as-of state: open-as-of reqs must appear as Open with null closed_at
  // so buildForecastingBenchmarks doesn't treat them as closed (line 1161: r.status === 'Closed').
  const snapshotReqs: Requisition[] = [
    ...closedBeforeReqs, // already have correct final state
    ...openAsOfReqs.map(r => ({
      ...r,
      status: RequisitionStatus.Open,
      closed_at: null,
    })),
  ];

  const reqSet = new Set(snapshotReqs.map(r => r.req_id));

  // Filter events to before asOfDate, and note which candidates they touch.
  // One pass: the previous `filteredEvents.some(...)` per candidate walked
  // every pre-as-of event for every candidate without an applied_at, which
  // on a large tenant is seconds of blocked main
  // thread per as-of month.
  const filteredEvents: Event[] = [];
  const candidatesWithEvents = new Set<string>();
  for (const e of allEvents) {
    if (!e.event_at || e.event_at.getTime() >= asOfMs) continue;
    filteredEvents.push(e);
    candidatesWithEvents.add(e.candidate_id);
  }

  // Filter candidates to those on included reqs AND that existed as of asOfDate.
  // A candidate "existed" if applied_at <= asOfDate, or if they have any event <= asOfDate,
  // or if applied_at is null and they have at least one pre-asOfDate event (sparse data).
  const reqCandidates = allCandidates.filter(c => {
    if (!reqSet.has(c.req_id)) return false;
    // Check applied_at
    if (c.applied_at && c.applied_at.getTime() <= asOfMs) return true;
    // Fallback: any event before asOfDate (handles null applied_at)
    return candidatesWithEvents.has(c.candidate_id);
  });

  // Snapshot candidates to their as-of state.
  // buildForecastingBenchmarks reads disposition, current_stage, hired_at — all of which can
  // reflect post-asOfDate outcomes. We replay events to reconstruct the as-of state.
  const filteredCandidates = snapshotCandidatesAsOf(
    reqCandidates,
    filteredEvents,
    asOfDate,
    config.stageMapping
  );

  const benchmarks = buildForecastingBenchmarks(
    snapshotReqs,
    filteredCandidates,
    filteredEvents,
    users,
    hmFriction,
    config
  );
  // The Hiring Blueprint's hire index, built on the same as-of snapshot so it
  // holds only hires made before asOfDate (snapshotted candidates carry no
  // hire date that is later than it).
  return options.withHireIndex
    ? { ...benchmarks, hires: buildHireIndex(snapshotReqs, filteredCandidates, filteredEvents, config) }
    : benchmarks;
}

/**
 * Snapshot candidates to their state as of a given date.
 *
 * buildForecastingBenchmarks reads `disposition`, `current_stage`, `hired_at`,
 * `rejected_at`, `withdrawn_at` directly from candidate objects. Without
 * snapshotting, post-asOfDate outcomes (hires, rejections) leak into benchmarks.
 *
 * Strategy — timestamps-first, events as backup:
 * 1. Use timestamps (hired_at, rejected_at, withdrawn_at) as primary signal for
 *    whether a terminal outcome occurred before asOfDate. This handles messy ATS
 *    data where terminal events may be missing but timestamps exist.
 * 2. Fall back to terminal events only when timestamps are null.
 * 3. Replay stage-entry events to determine current_stage at asOfDate.
 */
function snapshotCandidatesAsOf(
  candidates: Candidate[],
  filteredEvents: Event[],  // already filtered to <= asOfDate
  asOfDate: Date,
  stageMapping: StageMappingConfig = DEFAULT_CONFIG.stageMapping
): Candidate[] {
  const asOfMs = asOfDate.getTime();

  // Build event index by candidate from pre-filtered events
  const eventsByCand = new Map<string, Event[]>();
  for (const e of filteredEvents) {
    const arr = eventsByCand.get(e.candidate_id);
    if (arr) arr.push(e);
    else eventsByCand.set(e.candidate_id, [e]);
  }

  return candidates.map(c => {
    const candEvents = eventsByCand.get(c.candidate_id) ?? [];

    // Determine current_stage at asOfDate by replaying every event that
    // carries a destination stage (an ATS records interviews, offers and hires
    // as their own event types). Terminal stages are excluded: disposition
    // carries the outcome, and current_stage holds the last pipeline stage.
    let stageAtDate: string = CanonicalStage.APPLIED;
    const stageEntries = candEvents
      .map(e => ({ at: e.event_at, stage: stageEnteredBy(e, stageMapping) }))
      .filter(x => x.stage !== null && !TERMINAL_STAGES.has(x.stage))
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    if (stageEntries.length > 0) {
      stageAtDate = stageEntries[stageEntries.length - 1].stage!;
    }

    // Determine disposition at asOfDate using timestamps-first approach.
    // For each terminal outcome, check if the timestamp existed AND was <= asOfDate.
    const rejectedAt = (c as any).rejected_at as Date | null ?? null;
    const withdrawnAt = (c as any).withdrawn_at as Date | null ?? null;

    const hiredBeforeAsOf = c.hired_at && c.hired_at.getTime() <= asOfMs;
    const rejectedBeforeAsOf = rejectedAt && rejectedAt.getTime() <= asOfMs;
    const withdrawnBeforeAsOf = withdrawnAt && withdrawnAt.getTime() <= asOfMs;

    // If timestamp says terminal before asOfDate — trust it (even without event)
    if (hiredBeforeAsOf) {
      return {
        ...c,
        current_stage: stageAtDate,
        disposition: CandidateDisposition.Hired,
        hired_at: c.hired_at,
        rejected_at: null,
        withdrawn_at: null,
      };
    }
    if (rejectedBeforeAsOf) {
      return {
        ...c,
        current_stage: stageAtDate,
        disposition: CandidateDisposition.Rejected,
        hired_at: null,
        rejected_at: rejectedAt,
        withdrawn_at: null,
      };
    }
    if (withdrawnBeforeAsOf) {
      return {
        ...c,
        current_stage: stageAtDate,
        disposition: CandidateDisposition.Withdrawn,
        hired_at: null,
        rejected_at: null,
        withdrawn_at: withdrawnAt,
      };
    }

    // Event fallback: only use terminal events when the corresponding timestamp is
    // truly absent (null). If a timestamp exists but is post-asOfDate, that timestamp
    // is the authoritative signal that the outcome hadn't happened yet — do NOT let
    // a pre-asOfDate event override it.
    const hasHireEvent = !c.hired_at &&
      candEvents.some(e => e.event_type === EventType.OFFER_ACCEPTED);
    const hasRejectEvent = !rejectedAt &&
      candEvents.some(e => e.event_type === EventType.REJECTION_SENT);
    const hasWithdrawEvent = !withdrawnAt &&
      candEvents.some(e =>
        e.event_type === EventType.CANDIDATE_WITHDREW || e.event_type === EventType.OFFER_DECLINED
      );

    if (hasHireEvent) {
      return {
        ...c,
        current_stage: stageAtDate,
        disposition: CandidateDisposition.Hired,
        hired_at: null,
        rejected_at: null,
        withdrawn_at: null,
      };
    }
    if (hasRejectEvent) {
      return {
        ...c,
        current_stage: stageAtDate,
        disposition: CandidateDisposition.Rejected,
        hired_at: null,
        rejected_at: null,
        withdrawn_at: null,
      };
    }
    if (hasWithdrawEvent) {
      return {
        ...c,
        current_stage: stageAtDate,
        disposition: CandidateDisposition.Withdrawn,
        hired_at: null,
        rejected_at: null,
        withdrawn_at: null,
      };
    }

    // No terminal signal before asOfDate — candidate was Active
    return {
      ...c,
      current_stage: stageAtDate,
      disposition: CandidateDisposition.Active,
      hired_at: null,
      rejected_at: null,
      withdrawn_at: null,
    };
  });
}

/**
 * Determine the actual binding constraint for a closed req by finding
 * the hired candidate's longest stage dwell time.
 */
export function determineActualBindingConstraint(
  reqId: string,
  events: Event[],
  candidates: Candidate[],
  stageMapping: StageMappingConfig = DEFAULT_CONFIG.stageMapping
): ConstraintType | null {
  // Find the hired candidate
  const hiredCandidate = candidates.find(
    c => c.req_id === reqId && c.disposition === CandidateDisposition.Hired
  );
  if (!hiredCandidate) return null;

  // Every event carrying a destination stage records where the candidate was,
  // not only STAGE_CHANGE — offers and hires never carry one from an ATS.
  const entries = events
    .filter(e => e.candidate_id === hiredCandidate.candidate_id && e.event_at != null)
    .map(e => ({ at: e.event_at, stage: stageEnteredBy(e, stageMapping) }))
    .filter((x): x is { at: Date; stage: CanonicalStage } => x.stage !== null)
    .sort((a, b) => a.at.getTime() - b.at.getTime());

  // Collapse runs of same-stage events: the first entry anchors the stay, so
  // the dwell is the whole stay rather than the tail of it.
  const stays: Array<{ at: Date; stage: CanonicalStage }> = [];
  for (const entry of entries) {
    if (stays.length > 0 && stays[stays.length - 1].stage === entry.stage) continue;
    stays.push(entry);
  }

  if (stays.length < 2) return null;

  // Compute dwell time per stage
  let longestDwell = 0;
  let longestStage: string | null = null;

  for (let i = 0; i < stays.length - 1; i++) {
    const dwell = stays[i + 1].at.getTime() - stays[i].at.getTime();
    if (dwell > longestDwell) {
      longestDwell = dwell;
      longestStage = stays[i].stage;
    }
  }

  if (!longestStage) return null;

  return mapStageToConstraint(longestStage);
}

/**
 * Map a canonical stage to a constraint type.
 */
function mapStageToConstraint(stage: string): ConstraintType {
  switch (stage) {
    case CanonicalStage.SCREEN:
      return 'recruiter-capacity';
    case CanonicalStage.HM_SCREEN:
      return 'hm-responsiveness';
    case CanonicalStage.ONSITE:
    case CanonicalStage.FINAL:
      return 'panel-debrief-capacity';
    case CanonicalStage.APPLIED:
    case CanonicalStage.LEAD:
      return 'pipeline-volume';
    default:
      return 'pipeline-volume';
  }
}

/**
 * Compute aggregate calibration metrics from backtest results.
 */
export function computeCalibrationMetrics(
  results: BacktestResult[],
  lookbackDays: number
): CalibrationMetrics {
  if (results.length === 0) return emptyCalibrationMetrics(lookbackDays);

  // P75 coverage: fraction where actual closed_at <= predicted etaP75
  const withPredictions = results.filter(r => r.predictedEtaP75 !== null);
  const p75Coverage = withPredictions.length > 0
    ? withPredictions.filter(r => r.p75Hit).length / withPredictions.length
    : 0;

  // ETA MAE: mean absolute error in days (excluding nulls)
  const etaErrors = results
    .map(r => r.etaErrorDays)
    .filter((d): d is number => d !== null);
  const etaMAE = etaErrors.length > 0
    ? etaErrors.reduce((sum, d) => sum + Math.abs(d), 0) / etaErrors.length
    : 0;

  // On-track precision and recall
  // TP: predicted on-track AND actually on-track
  // FP: predicted on-track BUT actually NOT on-track
  // FN: predicted NOT on-track BUT actually on-track
  const onTrackResults = results.filter(r => r.predictedStatus !== 'no-target-date');
  let tp = 0, fp = 0, fn = 0;
  for (const r of onTrackResults) {
    const predictedOnTrack = r.predictedStatus === 'on-track';
    if (predictedOnTrack && r.actualOnTrack) tp++;
    else if (predictedOnTrack && !r.actualOnTrack) fp++;
    else if (!predictedOnTrack && r.actualOnTrack) fn++;
  }
  const onTrackPrecision = (tp + fp) > 0 ? tp / (tp + fp) : 0;
  const onTrackRecall = (tp + fn) > 0 ? tp / (tp + fn) : 0;

  // Bottleneck hit rate: matching constraint predictions
  const withBothConstraints = results.filter(
    r => r.predictedPrimaryConstraint !== null && r.actualBindingConstraint !== null
  );
  const bottleneckHitRate = withBothConstraints.length > 0
    ? withBothConstraints.filter(
        r => r.predictedPrimaryConstraint === r.actualBindingConstraint
      ).length / withBothConstraints.length
    : 0;

  // Determine calibration confidence from thresholds
  const sampleSize = results.length;
  const calibrationConfidence = computeCalibrationConfidence(p75Coverage, sampleSize, etaMAE);

  return {
    p75Coverage,
    etaMAE,
    onTrackPrecision,
    onTrackRecall,
    bottleneckHitRate,
    sampleSize,
    lookbackDays,
    calibrationConfidence,
  };
}

/**
 * Determine calibration confidence level from thresholds.
 */
export function computeCalibrationConfidence(
  p75Coverage: number,
  sampleSize: number,
  etaMAE: number
): ConfidenceLevel {
  if (
    p75Coverage >= CALIBRATION_THRESHOLDS.HIGH_P75_COVERAGE &&
    sampleSize >= CALIBRATION_THRESHOLDS.HIGH_MIN_SAMPLE &&
    etaMAE <= CALIBRATION_THRESHOLDS.HIGH_MAX_MAE
  ) {
    return 'high';
  }
  if (
    p75Coverage >= CALIBRATION_THRESHOLDS.MEDIUM_P75_COVERAGE &&
    sampleSize >= CALIBRATION_THRESHOLDS.MEDIUM_MIN_SAMPLE
  ) {
    return 'medium';
  }
  return 'low';
}

function emptyCalibrationMetrics(lookbackDays: number): CalibrationMetrics {
  return {
    p75Coverage: 0,
    etaMAE: 0,
    onTrackPrecision: 0,
    onTrackRecall: 0,
    bottleneckHitRate: 0,
    sampleSize: 0,
    lookbackDays,
    calibrationConfidence: 'low',
  };
}
