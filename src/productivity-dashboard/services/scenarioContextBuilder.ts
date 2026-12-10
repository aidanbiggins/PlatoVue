/**
 * Scenario Context Builder
 *
 * Transforms dashboard state into the ScenarioContext required by the scenario engine.
 */

import { DashboardState, DataStore } from '../types';
import { CanonicalStage, EventType, User } from '../types/entities';
import { calendarDays } from '../../shared/calendarDays';
import { assignFeedbackByApplication } from './interviewFeedbackMatch';
import { isNoScorecardStepEvent } from './interviewCalendarService';
import { collectStagesReached } from './enrichment/stageEntry';
import { getActiveRecruiters, isEffectiveHire, makeActionableHMFilter, makeRecruiterRowFilter } from './enrichment/selectors';
import { analyzeWorkload, DEFAULT_WORKLOAD_CONFIG } from './lifecycleWorkloadService';
import { interviewSittingsForView, observeScreenLoad, type InterviewViewInput, type ScreenSittings } from './screenLoad';
import { interviewContextOf } from './interviewContext';
import type {
  HMWorkloadMetrics,
  RecruiterWorkloadSummary,
  WorkloadAnalysisResult,
} from '../types/workloadTypes';
import {
  ScenarioContext,
  RequisitionForScenario,
  CandidateForScenario,
  EventForScenario,
  RecruiterForScenario,
  HiringManagerForScenario,
  CapacityAnalysisForScenario,
  FitMatrixForScenario,
  BenchmarksForScenario,
} from '../types/scenarioTypes';

/**
 * The store before the source filter and the kits ever booked
 * (useDashboard().hiringDataStore / bookedKits): the workload fallback reads
 * held screens from the store's classification, as Capacity does (R3, R7).
 */
export interface ScenarioInterviewStore {
  store: InterviewViewInput['store'];
  bookedKits?: ReadonlySet<string>;
}

/**
 * Build a ScenarioContext from the current dashboard state
 */
export function buildScenarioContext(state: DashboardState, interviewStore?: ScenarioInterviewStore): ScenarioContext {
  const dataStore = state.dataStore;
  const workload = resolveWorkloadAnalysis(state, interviewStore);
  const requisitions = buildRequisitions(dataStore, workload);
  const candidates = buildCandidates(dataStore);
  const events = buildEvents(dataStore);
  const recruiters = buildRecruiters(dataStore, requisitions, workload);
  const hiringManagers = buildHiringManagers(dataStore, requisitions);
  const capacityAnalysis = buildCapacityAnalysis(recruiters, workload);
  const fitMatrix = buildFitMatrix(recruiters, requisitions);
  const benchmarks = buildBenchmarks(requisitions, dataStore);

  return {
    org_id: 'default',
    dataset_id: 'default',
    requisitions,
    candidates,
    events,
    recruiters,
    hiringManagers,
    capacityAnalysis,
    fitMatrix,
    benchmarks,
  };
}

/**
 * The capacity model the scenarios run on is the SAME lifecycle workload model
 * the Capacity tab shows (weekly hours per req, per recruiter). Reuse the
 * Worker's result when the dashboard already has one so the two tabs can never
 * disagree; otherwise compute it here.
 *
 * HM metrics are only taken from the Worker payload — recomputing HM fact
 * tables over a full ATS pull on the main thread would cost seconds, and the
 * workload model degrades to its default HM-quality factor without them.
 */
function resolveWorkloadAnalysis(state: DashboardState, interviewStore?: ScenarioInterviewStore): WorkloadAnalysisResult | null {
  const fromWorker = state.ccWorkerData?.workloadAnalysis as WorkloadAnalysisResult | undefined;
  if (fromWorker && !fromWorker.blocked) return fromWorker;

  const { requisitions, candidates, users, events } = state.dataStore;
  if (requisitions.length === 0) return null;

  const hmMetrics = new Map<string, HMWorkloadMetrics>(
    Object.entries(state.ccWorkerData?.hmMetricsMap ?? {})
  );

  try {
    // Screens held. With the store given: the store's classification (kept
    // per array) and its kits and medians, narrowed to this view, the path
    // Capacity takes. Without it (the legacy tab): these rows' own
    // classification, with medians built only when the rows are the store;
    // under a source filter the lengths of unbooked screens fall back to the
    // screen-load rungs instead.
    const asOf = state.weeklyTrendsAsOf ?? new Date();
    const interviews: ScreenSittings = interviewStore
      ? interviewSittingsForView({
          store: interviewStore.store,
          viewCandidates: candidates,
          config: state.dataStore.config,
          users,
          bookedKits: interviewStore.bookedKits,
          asOf,
        })
      : (() => {
          const context = interviewContextOf(events, candidates, asOf, {
            countScorecardOnly: state.dataStore.config.countScorecardOnlyInterviews ?? true,
            timezone: state.dataStore.config.timezone,
            interviewSteps: state.dataStore.config.interviewSteps,
            users,
            rowsAreStore: !(state.filters?.sources && state.filters.sources.length > 0),
          });
          return { sittings: context.classification.sittings, lengthMedians: context.lengthMedians };
        })();
    const analysis = analyzeWorkload(
      requisitions,
      candidates,
      users,
      hmMetrics,
      DEFAULT_WORKLOAD_CONFIG,
      undefined,
      observeScreenLoad(interviews, DEFAULT_WORKLOAD_CONFIG.screenObservationWeeks, asOf)
    );
    return analysis.blocked ? null : analysis;
  } catch (e) {
    console.warn('Scenario context: workload analysis unavailable', e);
    return null;
  }
}

/**
 * Build requisitions for scenario
 */
function buildRequisitions(
  dataStore: DataStore,
  workload: WorkloadAnalysisResult | null
): RequisitionForScenario[] {
  const hoursByReq = new Map<string, number>();
  for (const breakdown of workload?.reqBreakdowns ?? []) {
    hoursByReq.set(breakdown.reqId, breakdown.totalHours);
  }

  return dataStore.requisitions.map(req => ({
    req_id: req.req_id,
    title: req.req_title || 'Untitled Requisition',
    status: req.status,
    recruiter_id: req.recruiter_id || null,
    hiring_manager_id: req.hiring_manager_id || null,
    job_family: req.job_family || null,
    level: req.level || null,
    location_type: req.location_type || null,
    opened_at: req.opened_at ? new Date(req.opened_at) : null,
    closed_at: req.closed_at ? new Date(req.closed_at) : null,
    // Unmodelled reqs stay null; consumers fall back to a measured mean.
    workload_hours: hoursByReq.get(req.req_id) ?? null,
  }));
}

/**
 * Build candidates for scenario
 */
function buildCandidates(dataStore: DataStore): CandidateForScenario[] {
  return dataStore.candidates.map(cand => ({
    candidate_id: cand.candidate_id,
    req_id: cand.req_id,
    current_stage: cand.current_stage,
    current_stage_entered_at: cand.current_stage_entered_at
      ? new Date(cand.current_stage_entered_at)
      : null,
    applied_at: cand.applied_at ? new Date(cand.applied_at) : null,
    disposition: cand.disposition ?? null,
    hired_at: cand.hired_at ? new Date(cand.hired_at) : null,
    rejected_at: cand.rejected_at ? new Date(cand.rejected_at) : null,
    withdrawn_at: cand.withdrawn_at ? new Date(cand.withdrawn_at) : null,
  }));
}

/**
 * Build events for scenario
 */
function buildEvents(dataStore: DataStore): EventForScenario[] {
  return dataStore.events
    .filter(event => event.to_stage !== null)
    .map(event => ({
      event_id: event.event_id,
      candidate_id: event.candidate_id,
      from_stage: event.from_stage || null,
      to_stage: event.to_stage!,
      timestamp: new Date(event.event_at),
    }));
}

/**
 * Check if a requisition is open using flexible status detection
 */
function isOpenReq(req: RequisitionForScenario): boolean {
  if (req.status === 'Open' || req.status === 'OPEN') return true;
  const statusLower = req.status?.toLowerCase() || '';
  if (statusLower.includes('open') || statusLower === 'active') return true;
  if (req.status !== 'Closed' && req.status !== 'CLOSED' && !req.closed_at) return true;
  return false;
}

/**
 * Check if a requisition is closed using flexible status detection.
 * The normalized enum value is 'Closed', so an exact 'CLOSED' comparison
 * matched nothing on real data and silently emptied every closed-req cohort.
 */
function isClosedReq(req: RequisitionForScenario): boolean {
  if (req.closed_at) return true;
  const statusLower = req.status?.toLowerCase() || '';
  return statusLower.includes('closed') || statusLower === 'filled';
}

/**
 * Build the recruiting-staff roster with its capacity metrics.
 *
 * Roster: the Capacity roster (decision OD-03) — the lifecycle workload
 * model's recruiter rows (actionable owners of an open requisition) kept to
 * active recruiters (`getActiveRecruiters`), as useCommandCenterData builds
 * Team capacity. Without a workload result, the same rule from the reqs:
 * active recruiters who own an open requisition (`makeRecruiterRowFilter`
 * keeps departed and placeholder users out). Greenhouse mirrors every
 * employee with a "Recruiter" role, so listing role holders put thousands of
 * non-recruiters in the picker.
 *
 * Load: weekly hours from the lifecycle workload model, so the utilization here
 * is the number the Capacity tab shows. A recruiter with no open req has no
 * modelled load: utilization stays null (unknown), never a misleading 0%.
 */
function buildRecruiters(
  dataStore: DataStore,
  requisitions: RequisitionForScenario[],
  workload: WorkloadAnalysisResult | null
): RecruiterForScenario[] {
  const openReqCounts = new Map<string, number>();
  for (const req of requisitions) {
    if (req.recruiter_id && isOpenReq(req)) {
      openReqCounts.set(req.recruiter_id, (openReqCounts.get(req.recruiter_id) || 0) + 1);
    }
  }

  // A CSV import with no users table has no status to read: everyone stays.
  const active = dataStore.users.length === 0
    ? null
    : new Set(getActiveRecruiters(dataStore.users).map(u => u.user_id));
  const recruiterIds = new Set<string>();
  if (workload) {
    for (const s of workload.recruiterSummaries) {
      if (!active || active.has(s.recruiterId)) recruiterIds.add(s.recruiterId);
    }
  } else {
    const isRecruiterRow = makeRecruiterRowFilter(dataStore.users, dataStore.requisitions);
    for (const req of requisitions) {
      if (isOpenReq(req) && isRecruiterRow(req.recruiter_id) && (!active || active.has(req.recruiter_id!))) {
        recruiterIds.add(req.recruiter_id!);
      }
    }
  }

  const summaries = new Map<string, RecruiterWorkloadSummary>(
    (workload?.recruiterSummaries ?? []).map(s => [s.recruiterId, s])
  );
  const usersById = new Map<string, User>(dataStore.users.map(u => [u.user_id, u]));
  const defaultCapacityHours = workload?.config.weeklyCapacityHours
    ?? DEFAULT_WORKLOAD_CONFIG.weeklyCapacityHours;

  return Array.from(recruiterIds)
    .map(recruiterId => {
      const summary = summaries.get(recruiterId);
      const capacity_hours = summary?.capacityHours ?? defaultCapacityHours;

      return {
        recruiter_id: recruiterId,
        name: usersById.get(recruiterId)?.name?.trim() || recruiterId,
        capacity_hours,
        demand_hours: summary?.totalHours ?? 0,
        // No workload summary = the model measured nothing for them.
        utilization: summary ? summary.utilization : null,
        open_req_count: openReqCounts.get(recruiterId) || 0,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Median of a list of numbers; null when there is nothing to measure. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Build hiring managers for scenario.
 *
 * Feedback latency is the measured median days from an INTERVIEW_COMPLETED
 * event to its own first FEEDBACK_SUBMITTED on the same candidate + req, by
 * the shared matcher (interviewFeedbackMatch) — the same rule hmMetricsEngine
 * uses for the HM feedback latency. Not just the next card: that one may
 * answer another sitting, and one card must not be counted for two. An
 * interview recorded only by a scorecard (never booked) has no end, so it is
 * never measured: its wait is unknown, not zero.
 * A step the admin answered Ignore or "No scorecard" (hosted: a lunch, a
 * walk-out) is not an interview: its records never enter the latency.
 * An HM with no completed interview that ever received feedback has NO
 * observation: avg_feedback_days stays null and every consumer suppresses
 * the claim rather than substituting a number.
 */
function buildHiringManagers(
  dataStore: DataStore,
  requisitions: RequisitionForScenario[]
): HiringManagerForScenario[] {
  // Get unique HM IDs from requisitions (departed and placeholder users out).
  const isActionableHM = makeActionableHMFilter(dataStore.users);
  const hmIds = new Set<string>();
  requisitions.forEach(req => {
    if (isActionableHM(req.hiring_manager_id)) hmIds.add(req.hiring_manager_id!);
  });

  // req_id -> hm_id, so an interview can be credited to the req's HM
  const hmByReq = new Map<string, string>();
  for (const req of requisitions) {
    if (req.hiring_manager_id) hmByReq.set(req.req_id, req.hiring_manager_id);
  }

  // Each application's interviews and scorecards, matched all at once.
  const latenciesByHm = new Map<string, number[]>();
  const steps = dataStore.config?.interviewSteps;
  const events = steps ? dataStore.events.filter(e => !isNoScorecardStepEvent(e, steps)) : dataStore.events;
  for (const [interview, answer] of assignFeedbackByApplication(events)) {
    const hmId = hmByReq.get(interview.req_id);
    if (!hmId || !answer.first) continue; // still open, or whose card is open: no latency to measure
    // A card filed before the recorded (scheduled) end waited no days.
    const days = Math.max(0, calendarDays(answer.first.event_at, interview.event_at));
    const list = latenciesByHm.get(hmId);
    if (list) list.push(days); else latenciesByHm.set(hmId, [days]);
  }

  const usersById = new Map<string, User>(dataStore.users.map(u => [u.user_id, u]));

  return Array.from(hmIds)
    .map(hmId => ({
      hm_id: hmId,
      // Real name — the UI masks it, aiPiiGateway redacts it before any AI call.
      name: usersById.get(hmId)?.name?.trim() || hmId,
      avg_feedback_days: median(latenciesByHm.get(hmId) || []),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Build capacity analysis for scenario.
 *
 * Prefers the lifecycle model's own team summary so the totals match the
 * Capacity tab exactly; falls back to summing the roster.
 */
function buildCapacityAnalysis(
  recruiters: RecruiterForScenario[],
  workload: WorkloadAnalysisResult | null
): CapacityAnalysisForScenario | null {
  if (recruiters.length === 0) return null;

  const teamSummary = workload?.teamSummary;
  if (teamSummary) {
    const gap = teamSummary.totalWorkloadHours - teamSummary.totalCapacityHours;
    return {
      team_capacity: teamSummary.totalCapacityHours,
      team_demand: teamSummary.totalWorkloadHours,
      estimated_screen_hours: teamSummary.estimatedScreenHours ?? null,
      team_utilization: teamSummary.utilization,
      capacity_gap: gap > 0 ? gap : 0,
      recruiter_loads: recruiters,
    };
  }

  const team_capacity = recruiters.reduce((sum, r) => sum + r.capacity_hours, 0);
  const team_demand = recruiters.reduce((sum, r) => sum + r.demand_hours, 0);
  const team_utilization = team_capacity > 0 ? team_demand / team_capacity : 0;
  const capacity_gap = team_demand - team_capacity;

  return {
    team_capacity,
    team_demand,
    estimated_screen_hours: null,
    team_utilization,
    capacity_gap: capacity_gap > 0 ? capacity_gap : 0,
    recruiter_loads: recruiters,
  };
}

/**
 * Build fit matrix for scenario (simplified)
 *
 * Pre-computes per-recruiter experience indexes (job_family counts, level counts)
 * in a single O(Q) pass, then uses O(1) lookups per cell. Total: O(R + Q + R×Q)
 * instead of the original O(R × Q²).
 */
function buildFitMatrix(
  recruiters: RecruiterForScenario[],
  requisitions: RequisitionForScenario[]
): FitMatrixForScenario | null {
  if (recruiters.length === 0 || requisitions.length === 0) return null;

  // Pre-compute per-recruiter experience from closed reqs: O(Q) single pass
  const recruiterFunctionCounts = new Map<string, Map<string, number>>();
  const recruiterLevelCounts = new Map<string, Map<string, number>>();

  for (const req of requisitions) {
    if (!isClosedReq(req) || !req.recruiter_id) continue;

    if (req.job_family) {
      let fnMap = recruiterFunctionCounts.get(req.recruiter_id);
      if (!fnMap) { fnMap = new Map(); recruiterFunctionCounts.set(req.recruiter_id, fnMap); }
      fnMap.set(req.job_family, (fnMap.get(req.job_family) || 0) + 1);
    }

    if (req.level) {
      let lvMap = recruiterLevelCounts.get(req.recruiter_id);
      if (!lvMap) { lvMap = new Map(); recruiterLevelCounts.set(req.recruiter_id, lvMap); }
      lvMap.set(req.level, (lvMap.get(req.level) || 0) + 1);
    }
  }

  // Build scores: O(R × Q) with O(1) lookups
  const scores: Record<string, Record<string, number>> = {};

  for (const recruiter of recruiters) {
    const rid = recruiter.recruiter_id;
    const fnCounts = recruiterFunctionCounts.get(rid);
    const lvCounts = recruiterLevelCounts.get(rid);
    const reqScores: Record<string, number> = {};

    for (const req of requisitions) {
      let fitScore = 0.5;

      const sameFunction = (fnCounts && req.job_family) ? (fnCounts.get(req.job_family) || 0) : 0;
      const sameLevel = (lvCounts && req.level) ? (lvCounts.get(req.level) || 0) : 0;

      fitScore += Math.min(0.3, sameFunction * 0.05);
      fitScore += Math.min(0.2, sameLevel * 0.03);

      reqScores[req.req_id] = Math.min(1, fitScore);
    }

    scores[rid] = reqScores;
  }

  return { scores };
}

/**
 * Build benchmarks for scenario.
 *
 * Every number here is measured or null. There is no date window: each rate's
 * numerator and denominator come from the same cohort over the whole dataset,
 * so a rate can never exceed 100% by mixing windows.
 */
function buildBenchmarks(
  requisitions: RequisitionForScenario[],
  dataStore: DataStore
): BenchmarksForScenario | null {
  const candidates = dataStore.candidates;

  // --- Median TTF from closed reqs with both timestamps -------------------
  const closedReqs = requisitions.filter(
    r => isClosedReq(r) && r.opened_at && r.closed_at
  );

  const ttfDays = closedReqs
    .map(r => calendarDays(new Date(r.closed_at!), new Date(r.opened_at!)))
    .filter(d => d > 0);

  // No closed req with a usable duration = no observation. Null, not 45.
  const medianTTF = median(ttfDays);

  // --- Funnel conversion, observed only ------------------------------------
  // Stage entry comes from ANY event with a to_stage (plus offer / hire
  // fields and terminal disposition) — never STAGE_CHANGE alone.
  const stagesReached = collectStagesReached(
    candidates,
    dataStore.events,
    dataStore.config.stageMapping
  );
  const stageCounts = new Map<CanonicalStage, number>();
  for (const stages of stagesReached.values()) {
    for (const stage of stages) {
      stageCounts.set(stage, (stageCounts.get(stage) || 0) + 1);
    }
  }

  // Same funnel spine metricsEngine and forecastingService use. FINAL is not a
  // link in the chain: tenants that skip it would otherwise show a 0%
  // ONSITE conversion and wipe out every rate downstream.
  const funnelOrder: CanonicalStage[] = [
    CanonicalStage.APPLIED,
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER,
    CanonicalStage.HIRED,
  ];

  // A stage nobody reached has no denominator, so it gets NO entry — an
  // absent rate means "unknown" downstream, not an assumed conversion.
  const funnelRates: Record<string, number> = {};
  for (let i = 0; i < funnelOrder.length - 1; i++) {
    const fromCount = stageCounts.get(funnelOrder[i]) || 0;
    if (fromCount === 0) continue;
    const toCount = stageCounts.get(funnelOrder[i + 1]) || 0;
    funnelRates[funnelOrder[i]] = Math.min(1, toCount / fromCount);
  }

  // --- Accept rate over the offer cohort -----------------------------------
  // Denominator: every candidate with an offer on record (extended, accepted
  // or declined — by timestamp or by event, because some ATS pulls stamp only
  // one of them). Numerator: the accepted subset of that same cohort, so the
  // rate is always <= 100% and a decline always lands in the denominator.
  const acceptedIds = new Set<string>();
  const offeredIds = new Set<string>();
  for (const event of dataStore.events) {
    if (!event.candidate_id) continue;
    if (
      event.event_type === EventType.OFFER_EXTENDED ||
      event.event_type === EventType.OFFER_ACCEPTED ||
      event.event_type === EventType.OFFER_DECLINED
    ) {
      offeredIds.add(event.candidate_id);
    }
    if (event.event_type === EventType.OFFER_ACCEPTED) {
      acceptedIds.add(event.candidate_id);
    }
  }

  let offers = 0;
  let accepted = 0;
  for (const c of candidates) {
    const wasOffered =
      c.offer_extended_at !== null ||
      c.offer_accepted_at !== null ||
      c.offer_declined_at != null ||
      offeredIds.has(c.candidate_id);
    if (!wasOffered) continue;
    offers++;
    if (c.offer_accepted_at !== null || acceptedIds.has(c.candidate_id)) accepted++;
  }

  // A cohort with no offers has no rate. An observed 0 stays 0.
  const acceptRate = offers > 0 ? accepted / offers : null;

  // --- Candidates per hire -------------------------------------------------
  // Hires are effective hires (enrichment-aware), not "current_stage HIRED".
  const hires = candidates.filter(isEffectiveHire).length;
  const candidatesPerHire = hires > 0 ? Math.ceil(candidates.length / hires) : null;

  return {
    median_ttf_days: medianTTF,
    funnel_conversion_rates: funnelRates,
    accept_rate: acceptRate,
    candidates_per_hire: candidatesPerHire,
  };
}
